"""Marea, la IA de soffice: un modelo de lenguaje que corre en el propio servidor con Ollama.

Nada de lo que se le pide sale del servidor. El modelo es pequeño (por defecto qwen2.5:7b, sin
tarjeta gráfica), así que se le encargan tareas cortas y todo lo que devuelve se comprueba:
  · las fórmulas las escribe en inglés (es lo que mejor conoce) y las traduce soffice; el motor de
    shoja las prueba en el navegador antes de enseñarlas;
  · las hojas nuevas las devuelve en un formato de líneas sencillo y la hoja la construye soffice;
  · en los informes, las tablas y las cifras las calcula soffice; Marea solo redacta.
Las respuestas llegan palabra a palabra (NDJSON) y las peticiones esperan su turno en una cola.
"""

import json
import re
import threading
import time
import urllib.error
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta

from .ooxml import formulas
from .ooxml.docx import desde_texto
from .ooxml.xlsx import pos_a_ref, ref_a_pos

MODELO = "qwen2.5:7b"
URL = "http://127.0.0.1:11434"
USOS_DIA = 80                       # peticiones por cuenta y día
MAX_PETICION = 600                  # caracteres de lo que se pide
MAX_TEXTO = 8000                    # caracteres de texto a reescribir
ORIGEN = datetime(1899, 12, 30)


class ErrorIa(Exception):
    def __init__(self, mensaje, estado=503):
        super().__init__(mensaje)
        self.estado = estado


class Marea:
    def __init__(self, url=URL, modelo=MODELO, usos_dia=USOS_DIA):
        self.url, self.modelo, self.usos_dia = url.rstrip("/"), modelo, usos_dia
        self._turno = threading.Lock()          # Ollama sin tarjeta gráfica: de una en una
        self._cola = 0
        self._cerrojo = threading.Lock()
        self._usos = defaultdict(int)           # (usuario, día) → peticiones

    # ---------- disponibilidad y límites ----------
    def disponible(self):
        try:
            with urllib.request.urlopen(f"{self.url}/api/tags", timeout=3) as r:
                modelos = [m.get("name") for m in json.load(r).get("models", [])]
            return self.modelo in modelos or f"{self.modelo}:latest" in modelos
        except (OSError, ValueError):
            return False

    def estado(self, uid=None):
        dia = datetime.now().strftime("%Y-%m-%d")
        return {"activa": self.disponible(), "modelo": self.modelo, "cola": self._cola,
                "quedan": max(0, self.usos_dia - self._usos[(uid, dia)]) if uid else None}

    def gastar(self, uid):
        dia = datetime.now().strftime("%Y-%m-%d")
        with self._cerrojo:
            if self._usos[(uid, dia)] >= self.usos_dia:
                raise ErrorIa(f"Hoy ya has usado Marea {self.usos_dia} veces. Mañana vuelve a estar disponible.", 429)
            self._usos[(uid, dia)] += 1
            for clave in [k for k in self._usos if k[1] != dia]:
                del self._usos[clave]

    # ---------- hablar con el modelo ----------
    def conversar(self, sistema, usuario, *, max_tokens=400, temperatura=0.2, al_evento=None):
        """Pide una respuesta y la va contando con al_evento({"tipo": "texto", "t": …}). Devuelve el texto entero."""
        avisar = al_evento or (lambda e: None)
        with self._cerrojo:
            self._cola += 1
            delante = self._cola - 1
        try:
            if delante:
                avisar({"tipo": "cola", "delante": delante})
            if not self._turno.acquire(timeout=240):
                raise ErrorIa("Marea está muy ocupada ahora mismo. Vuelve a intentarlo en un rato.")
        finally:
            with self._cerrojo:
                self._cola -= 1
        try:
            avisar({"tipo": "pensando"})
            cuerpo = {
                "model": self.modelo, "stream": True, "keep_alive": "15m",
                "options": {"temperature": temperatura, "num_predict": max_tokens, "num_ctx": 6144},
                "messages": [{"role": "system", "content": sistema}, {"role": "user", "content": usuario}],
            }
            peticion = urllib.request.Request(f"{self.url}/api/chat", data=json.dumps(cuerpo).encode(), headers={"Content-Type": "application/json"})
            partes = []
            try:
                with urllib.request.urlopen(peticion, timeout=300) as r:
                    for linea in r:
                        if not linea.strip():
                            continue
                        dato = json.loads(linea)
                        if dato.get("error"):
                            raise ErrorIa("Marea no ha podido responder: " + str(dato["error"])[:200])
                        trozo = dato.get("message", {}).get("content", "")
                        if trozo:
                            partes.append(trozo)
                            avisar({"tipo": "texto", "t": trozo})
                        if dato.get("done"):
                            break
            except (urllib.error.URLError, TimeoutError, ConnectionError) as err:
                raise ErrorIa("Marea no está disponible ahora mismo (no responde el modelo del servidor).") from err
            return "".join(partes).strip()
        finally:
            self._turno.release()


# =====================================================================
#  fórmulas
# =====================================================================
SISTEMA_FORMULA = """You are an expert in Microsoft Excel formulas. The user explains in Spanish what to calculate.
Write ONE Excel formula with English function names and commas between arguments, using the exact ranges given.
Read the request carefully: an average of several categories together is ONE average of all their values (never a sum of
averages), and "total" means a sum.
Answer with exactly two lines and nothing else:
FORMULA: =...
EXPLICACION: one short sentence in Spanish (Spain) saying what the formula does.

Examples (columns: A "Producto" text, B "Unidades" number, C "Precio" number, data in rows 2 to 50):
User: media del precio de los teclados
FORMULA: =AVERAGEIF(A2:A50,"Teclado",C2:C50)
EXPLICACION: Calcula el precio medio solo de las filas cuyo producto es Teclado.
User: cuántos productos tienen más de 10 unidades
FORMULA: =COUNTIF(B2:B50,">10")
EXPLICACION: Cuenta las filas con más de 10 unidades.
User: unidades de ratones y teclados juntas
FORMULA: =SUMIF(A2:A50,"Ratón",B2:B50)+SUMIF(A2:A50,"Teclado",B2:B50)
EXPLICACION: Suma las unidades de ratones y de teclados.
User: precio medio de ratones y teclados
FORMULA: =(SUMIF(A2:A50,"Ratón",C2:C50)+SUMIF(A2:A50,"Teclado",C2:C50))/(COUNTIF(A2:A50,"Ratón")+COUNTIF(A2:A50,"Teclado"))
EXPLICACION: Suma los precios de ratones y teclados y los divide entre cuántos hay, para sacar la media de todos juntos.
User: el producto más caro
FORMULA: =INDEX(A2:A50,MATCH(MAX(C2:C50),C2:C50,0))
EXPLICACION: Busca el precio más alto y devuelve el nombre de su producto.
User: si hay menos de 100 unidades en total pon Pedir, si no OK
FORMULA: =IF(SUM(B2:B50)<100,"Pedir","OK")
EXPLICACION: Escribe Pedir cuando el total de unidades no llega a 100 y OK en otro caso.
User: el importe de esta fila con el 21 % de IVA
FORMULA: =C2*1.21
EXPLICACION: Multiplica el precio de la fila por 1,21 para sumarle el IVA."""

TIPOS = {"numero": "number", "moneda": "number, euros", "porcentaje": "percentage", "fecha": "date", "texto": "text", "logico": "TRUE/FALSE"}


def describir_tabla(tabla):
    """El contexto de la hoja que recibe Marea: columnas con título, tipo y ejemplos."""
    if not isinstance(tabla, dict):
        return "The sheet is empty."
    lineas = []
    f1, f2 = int(tabla.get("desde") or 2), int(tabla.get("hasta") or 2)
    lineas.append(f"Columns (data in rows {f1} to {f2}):" if f2 >= f1 else "Columns:")
    for col in (tabla.get("columnas") or [])[:26]:
        letra = re.sub(r"[^A-Z]", "", str(col.get("letra", "")).upper())[:3]
        if not letra:
            continue
        titulo = str(col.get("titulo") or "").replace('"', "'")[:60]
        tipo = TIPOS.get(col.get("tipo"), "text")
        ejemplos = ", ".join(str(e)[:30] for e in (col.get("ejemplos") or [])[:3])
        lineas.append(f'{letra} "{titulo}" ({tipo}{", e.g. " + ejemplos if ejemplos else ""})')
    if tabla.get("celda"):
        lineas.append(f"The formula goes in cell {str(tabla['celda'])[:10]}.")
    return "\n".join(lineas)


def leer_formula(texto):
    """FORMULA: =… / EXPLICACION: … → (fórmula en inglés, explicación). Admite respuestas algo desordenadas."""
    m = re.search(r"FORMULA\s*:\s*`*\s*(=[^\n`]+)", texto, re.I) or re.search(r"(?m)^\s*`*(=[A-Z][^\n`]*)", texto)
    e = re.search(r"EXPLICACI[OÓ]N\s*:\s*(.+)", texto, re.I)
    formula = m.group(1).strip().rstrip(".") if m else ""
    # paréntesis sin cerrar al final (el modelo a veces se corta)
    if formula and formula.count("(") > formula.count(")"):
        formula += ")" * (formula.count("(") - formula.count(")"))
    return formula, (e.group(1).strip() if e else "")


def formula(marea, peticion, tabla, anterior=None, fallo=None, al_evento=None):
    peticion = str(peticion or "").strip()[:MAX_PETICION]
    if not peticion:
        raise ErrorIa("Cuéntale a Marea qué quieres calcular.", 400)
    usuario = describir_tabla(tabla) + "\n\nUser: " + peticion
    if anterior:
        usuario += f"\n\n(Your previous answer {str(anterior)[:300]} did not work: {str(fallo or 'error')[:200]}. Write a different, correct formula.)"
    texto = marea.conversar(SISTEMA_FORMULA, usuario, max_tokens=180, temperatura=0.1 if not anterior else 0.4, al_evento=al_evento)
    en, explicacion = leer_formula(texto)
    if not en:
        raise ErrorIa("Marea no ha sabido escribir esa fórmula. Prueba a decirlo de otra manera.", 422)
    return {"formula": formulas.de_xlsx(en.lstrip("=")), "formula_en": en, "explicacion": explicacion}


SISTEMA_EXPLICAR = """Eres un profesor de hojas de cálculo que explica en español de España, con palabras sencillas.
Explica en 2 a 4 frases qué calcula la fórmula que te dan, paso a paso y con los datos de ejemplo si ayudan.
Nombra las funciones en español (SUMA, PROMEDIO.SI, BUSCARV…). No repitas la fórmula entera ni uses Markdown."""

SISTEMA_ARREGLAR = """You are an expert in Microsoft Excel formulas. A formula gives an error. Find the cause and fix it.
Answer with exactly two lines and nothing else:
FORMULA: =... (the corrected formula, English function names, commas between arguments)
EXPLICACION: one or two sentences in Spanish (Spain): why it failed and what you changed."""


def _valores(valores):
    lineas = []
    for v in (valores or [])[:20]:
        if isinstance(v, dict):
            lineas.append(f"{str(v.get('ref', ''))[:12]} = {str(v.get('valor', ''))[:60]}")
    return "\n".join(lineas)


def explicar(marea, formula_es, valores, al_evento=None):
    formula_es = str(formula_es or "").strip()[:500]
    if not formula_es.startswith("="):
        raise ErrorIa("En esta celda no hay ninguna fórmula que explicar.", 400)
    usuario = f"Fórmula: {formula_es}\n(En Excel en inglés: ={formulas.a_xlsx(formula_es)})"
    if valores:
        usuario += "\n\nValores de las celdas que usa:\n" + _valores(valores)
    return {"texto": marea.conversar(SISTEMA_EXPLICAR, usuario, max_tokens=260, temperatura=0.3, al_evento=al_evento)}


def arreglar(marea, formula_es, error, valores, tabla, al_evento=None):
    formula_es = str(formula_es or "").strip()[:500]
    if not formula_es.startswith("="):
        raise ErrorIa("En esta celda no hay ninguna fórmula que arreglar.", 400)
    usuario = describir_tabla(tabla) + f"\n\nFormula: ={formulas.a_xlsx(formula_es)}\nError: {str(error or '')[:40]}"
    if valores:
        usuario += "\nValues of the cells it uses:\n" + _valores(valores)
    texto = marea.conversar(SISTEMA_ARREGLAR, usuario, max_tokens=220, temperatura=0.1, al_evento=al_evento)
    en, explicacion = leer_formula(texto)
    if not en:
        raise ErrorIa("Marea no ha encontrado cómo arreglarla.", 422)
    return {"formula": formulas.de_xlsx(en.lstrip("=")), "formula_en": en, "explicacion": explicacion}


# =====================================================================
#  textos (stexto)
# =====================================================================
MODOS = {
    "claro": "Reescribe el texto con frases más claras y sencillas, sin perder nada de lo que dice.",
    "formal": "Reescribe el texto con un tono más formal y profesional.",
    "cercano": "Reescribe el texto con un tono más cercano y amable.",
    "corto": "Reescribe el texto más corto: quédate con lo importante.",
    "corregir": "Corrige solo las faltas de ortografía, gramática y puntuación. No cambies nada más.",
    "resumir": "Resume el texto en 2 a 4 frases.",
    "continuar": "Continúa el texto con uno o dos párrafos más, con el mismo estilo y tono. Devuelve solo lo nuevo.",
}


def reescribir(marea, texto, modo, al_evento=None):
    if modo not in MODOS:
        raise ErrorIa("No sé hacer eso con el texto.", 400)
    texto = str(texto or "").strip()
    if not texto:
        raise ErrorIa("Selecciona antes el texto." if modo != "continuar" else "Escribe algo antes para que Marea pueda seguir.", 400)
    if len(texto) > MAX_TEXTO:
        if modo == "continuar":
            texto = texto[-MAX_TEXTO:]
        else:
            raise ErrorIa(f"El texto es demasiado largo para Marea: selecciona menos de {MAX_TEXTO:,} caracteres.".replace(",", "."), 413)
    sistema = (MODOS[modo] + "\nEscribe en español de España (salvo que el texto esté en otro idioma: entonces, en ese idioma). "
               "Mantén los datos, los nombres y las cifras. Separa los párrafos con una línea en blanco. "
               "Devuelve solo el texto, sin comillas, sin títulos y sin comentarios tuyos.")
    largo = max(200, min(1200, len(texto) // 2 + 150)) if modo not in ("resumir", "continuar") else (220 if modo == "resumir" else 400)
    resultado = marea.conversar(sistema, texto, max_tokens=largo, temperatura=0.3 if modo != "corregir" else 0.0, al_evento=al_evento)
    resultado = re.sub(r'^\s*(?:Texto (?:reescrito|corregido)|Aquí tienes[^\n]*):\s*', "", resultado, flags=re.I).strip().strip('"«»')
    return {"texto": resultado}


# =====================================================================
#  hojas a partir de líneas: TITULO / COLUMNAS / FILA / TOTAL
# =====================================================================
SISTEMA_HOJA = """Eres un experto en hojas de cálculo. Diseña una hoja útil para lo que pide el usuario, en español de España.
Responde SOLO con este formato de líneas, sin Markdown ni comentarios:
TITULO: el título de la hoja
COLUMNAS: Columna 1 | Columna 2 | Columna 3
FILA: valor | valor | valor
FILA: valor | valor | valor
TOTAL: nombre de cada columna que hay que sumar, separados por |

Reglas: entre 3 y 7 columnas y entre 4 y 15 filas de ejemplo realistas. Números sin símbolos ni puntos de miles (1250,5),
fechas como 22/11/2026, deja vacía una celda si no tiene sentido. Pon TOTAL solo con columnas de números que se suman.

Ejemplo:
TITULO: Gastos de la mudanza
COLUMNAS: Concepto | Categoría | Importe (€) | Fecha | Pagado
FILA: Furgoneta de alquiler | Transporte | 120 | 05/12/2026 | Sí
FILA: Cajas y cinta | Material | 35,5 | 01/12/2026 | Sí
FILA: Pintura | Casa | 80 | 10/12/2026 | No
TOTAL: Importe (€)"""

SISTEMA_TABLA = """Sacas los datos de un texto y los ordenas en una tabla. Usa solo lo que dice el texto, no inventes nada.
Responde SOLO con este formato de líneas, sin Markdown ni comentarios:
TITULO: un título corto para la tabla
COLUMNAS: Columna 1 | Columna 2 | …
FILA: valor | valor | …
TOTAL: columnas de números que tenga sentido sumar, separadas por | (o nada)
Números sin símbolos ni puntos de miles (1250,5) y fechas como 22/11/2026."""

DINERO = re.compile(r"€|euro|importe|precio|coste|costo|gasto|ingreso|pago|total|presupuesto|saldo|sueldo|salario|factura|base|iva", re.I)
CABECERA = {"b": 1, "f": "#d3efdb", "bd": {"b": 1}}


def _num(texto):
    t = str(texto).strip().replace("€", "").replace("%", "").strip()
    if re.fullmatch(r"[-+]?\d{1,3}(\.\d{3})+(,\d+)?", t):
        t = t.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"[-+]?\d+,\d+", t):
        t = t.replace(",", ".")
    try:
        x = float(t)
    except ValueError:
        return None
    return int(x) if x.is_integer() and abs(x) < 2 ** 53 else x


def _fecha(texto):
    m = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", str(texto).strip())
    if not m:
        return None
    try:
        return (datetime(int(m.group(3)), int(m.group(2)), int(m.group(1))) - ORIGEN).days
    except ValueError:
        return None


def leer_tabla(texto):
    """Las líneas de Marea → (título, columnas, filas, columnas que se suman)."""
    titulo, columnas, filas, totales = "", [], [], []
    for linea in texto.splitlines():
        linea = linea.strip().strip("`*").strip()
        m = re.match(r"(TITULO|TÍTULO|COLUMNAS|FILA|TOTAL)\s*:\s*(.*)$", linea, re.I)
        if not m:
            continue
        clave, valor = m.group(1).upper(), m.group(2).strip()
        partes = [p.strip() for p in valor.split("|")]
        if clave.startswith("T") and clave != "TOTAL":
            titulo = valor[:120]
        elif clave == "COLUMNAS":
            columnas = [p[:60] for p in partes if p][:20]
        elif clave == "FILA" and columnas:
            filas.append(partes[:len(columnas)])
        elif clave == "TOTAL":
            totales = [p for p in partes if p]
    return titulo, columnas, filas[:300], totales


def construir_hoja(texto, titulo_defecto="Hoja de Marea"):
    """Construye el contenido de shoja (con estilos, formatos y totales) a partir de las líneas de Marea."""
    titulo, columnas, filas, totales = leer_tabla(texto)
    if not columnas or not filas:
        raise ErrorIa("Marea no ha devuelto una tabla que se pueda usar. Prueba a pedirlo de otra manera.", 422)
    titulo = titulo or titulo_defecto
    n = len(columnas)
    celdas = {"A1": {"v": titulo, "s": {"b": 1, "z": 14}}}
    for j, c in enumerate(columnas):
        celdas[pos_a_ref(j, 2)] = {"v": c, "s": dict(CABECERA)}
    tipos = []
    for j, c in enumerate(columnas):
        valores = [f[j] for f in filas if j < len(f) and f[j]]
        if valores and all(_fecha(v) is not None for v in valores):
            tipos.append("fecha")
        elif valores and all(_num(v) is not None for v in valores):
            tipos.append("moneda" if DINERO.search(c) else "numero")
        else:
            tipos.append("texto")
    for i, fila in enumerate(filas):
        for j in range(n):
            v = fila[j] if j < len(fila) else ""
            if v in ("", "-", "—"):
                continue
            ref = pos_a_ref(j, 3 + i)
            if tipos[j] == "fecha":
                celdas[ref] = {"v": _fecha(v), "s": {"n": {"t": "fecha"}}}
            elif tipos[j] in ("moneda", "numero"):
                celdas[ref] = {"v": _num(v), "s": {"n": {"t": "moneda", "d": 2, "s": "€"}} if tipos[j] == "moneda" else {}}
                if not celdas[ref]["s"]:
                    del celdas[ref]["s"]
            elif v.lower() in ("sí", "si", "no", "verdadero", "falso"):
                celdas[ref] = {"v": v.capitalize() if v.lower() in ("sí", "si", "no") else v.upper() == "VERDADERO"}
            else:
                celdas[ref] = {"v": "'" + v if v.startswith(("=", "'")) else v}
    ultima = 3 + len(filas) - 1
    sumas = [j for j, c in enumerate(columnas) if tipos[j] in ("moneda", "numero") and any(t.lower() == c.lower() for t in totales)]
    if sumas:
        fila_total = ultima + 2
        celdas[pos_a_ref(0, fila_total)] = {"v": "Total", "s": {"b": 1}}
        for j in sumas:
            letra = formulas.letras(j)
            s = {"b": 1, "bd": {"a": 1}}
            if tipos[j] == "moneda":
                s["n"] = {"t": "moneda", "d": 2, "s": "€"}
            celdas[pos_a_ref(j, fila_total)] = {"v": f"=SUMA({letra}4:{letra}{ultima + 1})", "s": s}
    anchos = {}
    for j, c in enumerate(columnas):
        largo = max([len(c)] + [len(f[j]) for f in filas if j < len(f)])
        anchos[str(j)] = max(90, min(320, largo * 8 + 24))
    return titulo, {"v": 1, "activa": 0, "hojas": [{"nombre": "Hoja 1", "celdas": celdas, "cols": anchos, "filas": {}, "unidas": []}]}


def crear_hoja(marea, peticion, al_evento=None):
    peticion = str(peticion or "").strip()[:MAX_PETICION]
    if not peticion:
        raise ErrorIa("Cuéntale a Marea qué hoja necesitas.", 400)
    texto = marea.conversar(SISTEMA_HOJA, peticion, max_tokens=700, temperatura=0.4, al_evento=al_evento)
    return construir_hoja(texto)


def tabla_de_texto(marea, texto, al_evento=None):
    texto = str(texto or "").strip()
    if not texto:
        raise ErrorIa("Selecciona antes el texto del que sacar la tabla.", 400)
    texto = texto[:MAX_TEXTO]
    respuesta = marea.conversar(SISTEMA_TABLA, texto, max_tokens=900, temperatura=0.1, al_evento=al_evento)
    return construir_hoja(respuesta, "Tabla sacada del texto")


# =====================================================================
#  documentos
# =====================================================================
SISTEMA_DOCUMENTO = """Escribes documentos en español de España, claros y bien organizados.
Escribe en Markdown el documento que pide el usuario: un título con # (una sola vez), apartados con ##, listas con - y
**negrita** cuando ayude. Para los datos que no conoces (nombres, fechas, cifras, direcciones) deja un hueco entre
corchetes, por ejemplo [tu nombre]. Devuelve solo el documento, sin comentarios antes ni después."""


def crear_documento(marea, peticion, al_evento=None):
    peticion = str(peticion or "").strip()[:MAX_PETICION]
    if not peticion:
        raise ErrorIa("Cuéntale a Marea qué documento necesitas.", 400)
    texto = marea.conversar(SISTEMA_DOCUMENTO, peticion, max_tokens=900, temperatura=0.5, al_evento=al_evento)
    texto = re.sub(r"^```(?:markdown)?\s*|\s*```$", "", texto.strip())
    m = re.search(r"(?m)^#\s+(.+)$", texto)
    titulo = (m.group(1).strip() if m else peticion)[:120]
    contenido = desde_texto(texto, markdown=True)
    contenido["pagina"] = {"tam": "A4", "orient": "v", "margen": "normal"}
    return titulo, contenido


# =====================================================================
#  de la hoja al informe
# =====================================================================
SISTEMA_INFORME = """Eres analista de datos y escribes en español de España, con frases sencillas y concretas.
Con los datos de una hoja de cálculo que te dan, escribe en Markdown un informe breve con tres apartados:
## Resumen (dos o tres frases sobre qué recogen los datos)
## Lo que destaca (de tres a cinco puntos con - , cada uno con una cifra concreta de los datos)
## Conclusiones (dos o tres frases)
Usa SOLO las cifras que aparecen en los datos y en las cuentas; no inventes nada ni calcules cifras nuevas.
Escribe los números como en España (1.250,50 €). No añadas título ni comentarios fuera de los tres apartados."""


def _texto_valor(celda, valor):
    n = ((celda or {}).get("s") or {}).get("n") or {}
    if isinstance(valor, bool):
        return "Sí" if valor else "No"
    if isinstance(valor, (int, float)):
        t = n.get("t")
        if t in ("fecha", "fechahora"):
            try:
                return (ORIGEN + timedelta(days=float(valor))).strftime("%d/%m/%Y")
            except (OverflowError, ValueError):
                pass
        return _cifra(valor, moneda=t == "moneda", pct=t == "porcentaje", d=n.get("d"))
    if isinstance(valor, dict):
        return valor.get("e", "")
    texto = "" if valor is None else str(valor)
    return texto[1:] if texto.startswith("'") else texto


def _cifra(x, moneda=False, pct=False, d=None):
    if pct:
        x *= 100
    dec = 2 if moneda else (d if isinstance(d, int) else (0 if float(x).is_integer() else 2))
    texto = f"{x:,.{dec}f}".replace(",", "\x00").replace(".", ",").replace("\x00", ".")
    return texto + (" €" if moneda else "%" if pct else "")


def datos_de_hoja(contenido, maximo=40):
    """La tabla de datos de la hoja activa: (nombre, cabeceras, filas de textos, columnas numéricas con sus cuentas)."""
    hojas = contenido.get("hojas") or []
    if not hojas:
        raise ErrorIa("La hoja está vacía.", 422)
    hoja = hojas[min(max(int(contenido.get("activa") or 0), 0), len(hojas) - 1)]
    rejilla = {}
    for ref, celda in (hoja.get("celdas") or {}).items():
        p = ref_a_pos(ref)
        if not p or not isinstance(celda, dict):
            continue
        v = celda.get("v")
        formula_ = isinstance(v, str) and v.startswith("=") and len(v) > 1
        if formula_:
            v = celda.get("r")
        if v is None or v == "":
            continue
        rejilla[(p[1], p[0])] = ({**celda, "_formula": formula_}, v)
    if not rejilla:
        raise ErrorIa("La hoja está vacía: no hay datos para el informe.", 422)
    # La cabecera: la primera fila con dos o más textos y, debajo de alguno de ellos, números
    filas_usadas = sorted({f for f, _ in rejilla})
    numero = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
    cab = None
    for f in filas_usadas[:30]:
        textos = {c for (ff, c), (_, v) in rejilla.items() if ff == f and isinstance(v, str)}
        con_numeros = {c for (ff, c), (_, v) in rejilla.items() if ff > f and c in textos and numero(v)}
        if len(textos) >= 2 and con_numeros:
            cab = f
            break
    cols = sorted({c for (f, c) in rejilla if f == cab}) if cab is not None else sorted({c for (_, c) in rejilla})
    c1, c2 = min(cols), max(cols)
    cols = list(range(c1, min(c2, c1 + 11) + 1))
    if cab is not None:
        cabeceras = [_texto_valor(*rejilla[(cab, c)]) if (cab, c) in rejilla else formulas.letras(c) for c in cols]
    else:
        cabeceras = [formulas.letras(c) for c in cols]
        cab = filas_usadas[0] - 1
    filas, crudas = [], []
    for f in [x for x in filas_usadas if x > cab][:500]:
        if not any((f, c) in rejilla for c in cols):
            continue
        filas.append([_texto_valor(*rejilla[(f, c)]) if (f, c) in rejilla else "" for c in cols])
        crudas.append([rejilla.get((f, c), (None, None)) for c in cols])
    # cuentas de cada columna numérica (las hace soffice, no la IA)
    cuentas = []
    etiquetas = next((j for j, c in enumerate(cols) if all(isinstance(r[j][1], str) for r in crudas if r[j][1] is not None) and any(r[j][1] for r in crudas)), None)
    # las filas de totales y las celdas con fórmula (subtotales, diferencias) no entran en las cuentas
    es_total = [any(isinstance(v, str) and re.match(r"\s*(sub)?total|\s*suma\b", v, re.I) for _, v in r) for r in crudas]
    for j, c in enumerate(cols):
        nums = [(i, r[j][1], r[j][0]) for i, r in enumerate(crudas)
                if isinstance(r[j][1], (int, float)) and not isinstance(r[j][1], bool) and not es_total[i] and not (r[j][0] or {}).get("_formula")]
        if len(nums) < 2:
            continue
        fmt = (((nums[0][2] or {}).get("s") or {}).get("n") or {}).get("t")
        if fmt in ("fecha", "fechahora", "hora"):
            continue
        valores = [x for _, x, _ in nums]
        imin, vmin, _ = min(nums, key=lambda t: t[1])
        imax, vmax, _ = max(nums, key=lambda t: t[1])
        quien = lambda i: (f" ({filas[i][etiquetas]})" if etiquetas is not None and filas[i][etiquetas] else "")
        es_dinero = fmt == "moneda"
        es_pct = fmt == "porcentaje"
        cuentas.append({
            "columna": cabeceras[j], "n": len(valores),
            # si la hoja ya tiene sus filas de total, no se suma por encima (mezclaría ingresos y gastos, por ejemplo)
            "total": _cifra(sum(valores), es_dinero, es_pct) if not es_pct and not any(es_total) else None,
            "media": _cifra(sum(valores) / len(valores), es_dinero, es_pct, 2),
            "minimo": _cifra(vmin, es_dinero, es_pct) + quien(imin),
            "maximo": _cifra(vmax, es_dinero, es_pct) + quien(imax),
        })
    nombre = hoja.get("nombre") or "Hoja 1"
    return nombre, cabeceras, filas, cuentas


def _escapar(t):
    return str(t).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def informe(marea, titulo_archivo, contenido, al_evento=None):
    nombre, cabeceras, filas, cuentas = datos_de_hoja(contenido)
    tabla_texto = "\t".join(cabeceras) + "\n" + "\n".join("\t".join(f) for f in filas[:40])
    if len(filas) > 40:
        tabla_texto += f"\n(… y {len(filas) - 40} filas más)"
    cuentas_texto = "\n".join(
        f"- {c['columna']}: {c['n']} valores" + (f", total {c['total']}" if c["total"] else "") + f", media {c['media']}, mínimo {c['minimo']}, máximo {c['maximo']}"
        for c in cuentas) or "(no hay columnas de números)"
    usuario = f"Hoja «{nombre}» del archivo «{titulo_archivo}».\n\nDatos:\n{tabla_texto}\n\nCuentas hechas por la hoja:\n{cuentas_texto}"
    redaccion = marea.conversar(SISTEMA_INFORME, usuario, max_tokens=650, temperatura=0.3, al_evento=al_evento)
    redaccion = re.sub(r"^```(?:markdown)?\s*|\s*```$", "", redaccion.strip())
    redaccion = re.sub(r"(?m)^#\s+.*$", "", redaccion)               # el título lo pone soffice
    cuerpo = desde_texto(redaccion, markdown=True)["html"]
    fecha = datetime.now().strftime("%d/%m/%Y")
    partes = [f'<p class="titulo">Informe: {_escapar(titulo_archivo)}</p>',
              f'<p class="subtitulo">A partir de la hoja «{_escapar(nombre)}» · {fecha}</p>', cuerpo]
    if cuentas:
        partes.append("<h2>Las cifras</h2><table><tbody><tr><th>Columna</th><th>Total</th><th>Media</th><th>Mínimo</th><th>Máximo</th></tr>"
                      + "".join(f"<tr><td>{_escapar(c['columna'])}</td><td>{_escapar(c['total'] or '—')}</td><td>{_escapar(c['media'])}</td>"
                                f"<td>{_escapar(c['minimo'])}</td><td>{_escapar(c['maximo'])}</td></tr>" for c in cuentas)
                      + "</tbody></table>")
    partes.append("<h2>Los datos</h2><table><tbody><tr>" + "".join(f"<th>{_escapar(c)}</th>" for c in cabeceras) + "</tr>"
                  + "".join("<tr>" + "".join(f"<td>{_escapar(v) or '<br>'}</td>" for v in f) + "</tr>" for f in filas[:60]) + "</tbody></table>")
    if len(filas) > 60:
        partes.append(f"<p><em>… y {len(filas) - 60} filas más en la hoja.</em></p>")
    partes.append('<p style="text-align: center"><span style="color: #8a8a99; font-size: 9pt">Redactado con Marea, la IA de soffice, a partir de los datos de la hoja. '
                  "Las tablas las calcula la hoja; revisa el texto antes de compartirlo.</span></p>")
    html = "".join(partes)
    return f"Informe: {titulo_archivo}"[:200], {"v": 1, "html": html, "pagina": {"tam": "A4", "orient": "v", "margen": "normal"}}


# =====================================================================
#  para las otras webs: formularios (sforms) y resúmenes de archivos (scloud)
# =====================================================================
SISTEMA_FORMULARIO = """Diseñas formularios y encuestas en español de España, claros y amables.
Responde SOLO con este formato de líneas, sin Markdown ni comentarios:
TITULO: el título del formulario
DESCRIPCION: una o dos frases para quien lo va a rellenar
PREGUNTA: el texto de la pregunta | tipo | opciones separadas por ; | obligatoria o opcional

Tipos: corta (respuesta corta), parrafo (texto largo), unica (una opción), varias (varias opciones),
desplegable, escala (del 1 al 5), valoracion (estrellas), fecha, hora. Las opciones solo en unica, varias y desplegable.
Entre 4 y 12 preguntas, en un orden lógico.

Ejemplo:
TITULO: Inscripción al taller de cerámica
DESCRIPCION: Apúntate al taller del sábado. Las plazas son limitadas.
PREGUNTA: Nombre y apellidos | corta | | obligatoria
PREGUNTA: Correo electrónico | corta | | obligatoria
PREGUNTA: ¿Has hecho cerámica antes? | unica | Nunca; Alguna vez; Sí, a menudo | obligatoria
PREGUNTA: ¿Qué turno prefieres? | desplegable | Mañana; Tarde | obligatoria
PREGUNTA: ¿Algo que debamos saber? | parrafo | | opcional"""

TIPOS_FORMULARIO = {"corta", "parrafo", "unica", "varias", "desplegable", "escala", "valoracion", "fecha", "hora"}


def leer_formulario(texto):
    titulo, descripcion, preguntas = "", "", []
    for linea in texto.splitlines():
        linea = linea.strip().strip("`*").strip()
        m = re.match(r"(TITULO|TÍTULO|DESCRIPCION|DESCRIPCIÓN|PREGUNTA)\s*:\s*(.*)$", linea, re.I)
        if not m:
            continue
        clave, valor = m.group(1).upper(), m.group(2).strip()
        if clave.startswith("T"):
            titulo = valor[:200]
        elif clave.startswith("D"):
            descripcion = valor[:1000]
        else:
            partes = [p.strip() for p in valor.split("|")] + ["", "", ""]
            import unicodedata
            tipo = re.sub(r"[^a-z]", "", unicodedata.normalize("NFD", partes[1].lower()).encode("ascii", "ignore").decode())
            tipo = tipo if tipo in TIPOS_FORMULARIO else "corta"
            opciones = [o.strip() for o in re.split(r";", partes[2]) if o.strip()][:20] if tipo in ("unica", "varias", "desplegable") else []
            if tipo in ("unica", "varias", "desplegable") and len(opciones) < 2:
                tipo, opciones = "corta", []
            if partes[0]:
                preguntas.append({"titulo": partes[0][:500], "tipo": tipo, "opciones": opciones,
                                  "obligatoria": partes[3].lower().startswith("oblig")})
    return titulo, descripcion, preguntas[:30]


def formulario(marea, peticion, al_evento=None):
    peticion = str(peticion or "").strip()[:MAX_PETICION]
    if not peticion:
        raise ErrorIa("Cuéntale a Marea qué formulario necesitas.", 400)
    texto = marea.conversar(SISTEMA_FORMULARIO, peticion, max_tokens=700, temperatura=0.4, al_evento=al_evento)
    titulo, descripcion, preguntas = leer_formulario(texto)
    if not preguntas:
        raise ErrorIa("Marea no ha devuelto preguntas que se puedan usar. Prueba a pedirlo de otra manera.", 422)
    return {"titulo": titulo or peticion[:120], "descripcion": descripcion, "preguntas": preguntas}


def texto_de_archivo(nombre, datos, maximo=MAX_TEXTO):
    """El texto de un archivo de scloud para resumirlo: Word, Excel, CSV, texto o Markdown."""
    from .ooxml import csvs, docx as docx_, xlsx as xlsx_
    from .ooxml.paquete import ErrorArchivo
    ext = nombre.rpartition(".")[2].lower()
    try:
        if ext == "docx":
            return docx_.a_texto(docx_.importar(datos))[:maximo], "documento"
        if ext in ("xlsx", "csv", "tsv"):
            contenido = xlsx_.importar(datos) if ext == "xlsx" else csvs.importar(datos)
            _, cabeceras, filas, cuentas = datos_de_hoja(contenido)
            texto = "\t".join(cabeceras) + "\n" + "\n".join("\t".join(f) for f in filas[:80])
            return texto[:maximo], "hoja"
        if ext in ("txt", "md", "markdown", "csv", "json", "html", "htm", "xml"):
            return datos.decode("utf-8", errors="replace")[:maximo], "texto"
    except ErrorArchivo as err:
        raise ErrorIa(str(err), 422) from None
    raise ErrorIa("Marea sabe resumir documentos de Word, hojas de Excel o CSV y archivos de texto.", 415)


def resumir_archivo(marea, nombre, datos, al_evento=None):
    texto, clase = texto_de_archivo(nombre, datos)
    if not texto.strip():
        raise ErrorIa("El archivo no tiene texto que resumir.", 422)
    if clase == "hoja":
        sistema = ("Explica en español de España, en tres a cinco frases sencillas, qué datos contiene esta tabla y "
                   "qué es lo más llamativo. Usa solo las cifras que aparecen. Sin Markdown.")
    else:
        sistema = ("Resume en español de España este documento en un párrafo corto y, debajo, de tres a cinco puntos "
                   "con lo más importante (cada uno empezando por - ). Sin títulos ni comentarios tuyos.")
    return {"texto": marea.conversar(sistema, f"Archivo: {nombre}\n\n{texto}", max_tokens=450, temperatura=0.3, al_evento=al_evento)}
