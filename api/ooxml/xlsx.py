"""Hojas de cálculo de Excel (.xlsx) ⇄ el formato de shoja.

El contenido de una hoja de soffice (JSON):
  { "v": 1, "activa": 0,
    "hojas": [ { "nombre": "Hoja 1", "color": "#aabbcc" | null,
                 "celdas": { "A1": { "v": 12 | "texto" | true | "=SUMA(A2:A9)", "s": {estilo}, "r": resultado } },
                 "cols": { "0": 140 }, "filas": { "3": 40 },        # tamaños en px (índices desde 0)
                 "ancho": 100, "alto": 24,                          # tamaños por defecto, en px
                 "unidas": [ "A1:C1" ] } ] }
  estilo: b i u t (tachado) w (ajustar texto) = 1 · c (texto) f (relleno) = "#rrggbb" · z = puntos · fn = fuente
          a = izq|centro|der|just · va = arriba|medio|abajo · bd = {a, b, i, d: 1 | "#rrggbb"}
          n = { t: general|numero|moneda|porcentaje|fecha|hora|fechahora|texto|cientifico, d: decimales, m: miles, s: "€", x: código de Excel }
  Un texto que empieza por «=» o «'» lleva delante un «'» (como en Excel).
"""

import math
import re
from datetime import datetime, timezone

from . import formulas
from .paquete import NS, PALETA, CABECERA, ErrorArchivo, Paquete, aplicar_tinte, escapar, escribir_zip

MAX_CELDAS = 400_000
MAX_FILAS = 1_048_576
MAX_COLS = 16_384
ANCHO = 100      # px por defecto en shoja
ALTO = 24
REF = re.compile(r"([A-Z]{1,3})(\d{1,7})")


def ref_a_pos(ref):
    m = REF.fullmatch(ref.upper())
    if not m:
        return None
    return formulas.columna(m.group(1)), int(m.group(2)) - 1


def pos_a_ref(col, fila):
    return f"{formulas.letras(col)}{fila + 1}"


# =====================================================================
#  formatos de número
# =====================================================================
INTEGRADOS = {
    0: "General", 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%", 11: "0.00E+00",
    12: "# ?/?", 13: "# ??/??", 14: "dd/mm/yyyy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM",
    19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "dd/mm/yyyy h:mm", 37: "#,##0 ;(#,##0)", 38: "#,##0 ;[Red](#,##0)",
    39: "#,##0.00;(#,##0.00)", 40: "#,##0.00;[Red](#,##0.00)", 45: "mm:ss", 46: "[h]:mm:ss", 47: "mmss.0", 48: "##0.0E+0", 49: "@",
    5: "#,##0 €;-#,##0 €", 6: "#,##0 €;[Red]-#,##0 €", 7: "#,##0.00 €;-#,##0.00 €", 8: "#,##0.00 €;[Red]-#,##0.00 €",
}


def clasificar(codigo):
    """Un código de formato de Excel → el formato de shoja (o None si es «General»)."""
    if not codigo or codigo.lower() == "general":
        return None
    limpio = re.sub(r'"[^"]*"|\\.|\[(?!\$)[^\]]*\]', "", codigo.split(";")[0])
    seccion = codigo.split(";")[0]
    decimales = 0
    m = re.search(r"\.(0+)", limpio)
    if m:
        decimales = len(m.group(1))
    if limpio.strip() == "@":
        return {"t": "texto"}
    if re.search(r"[dmyhs]", limpio.lower().replace("e+", "")) and not re.search(r"[0#]", limpio):
        bajo = limpio.lower()
        fecha = bool(re.search(r"[dy]", bajo)) or ("m" in bajo and "h" not in bajo and "s" not in bajo)
        hora = bool(re.search(r"[hs]", bajo))
        t = "fechahora" if fecha and hora else ("hora" if hora else "fecha")
        formato = {"t": t}
        if codigo not in (codigo_de(formato), "dd/mm/yyyy", "d/m/yyyy", "dd/mm/yy", "h:mm", "hh:mm", "m/d/yyyy", "mm-dd-yy"):
            formato["x"] = codigo
        return formato
    if "%" in limpio:
        return {"t": "porcentaje", "d": decimales}
    if re.search(r"E[+-]", limpio, re.I):
        return {"t": "cientifico", "d": decimales}
    simbolo = None
    m = re.search(r"\[\$([^\]-]+)", seccion) or re.search(r'"([€$£¥])"', seccion) or re.search(r"([€$£¥])", seccion)
    if m:
        simbolo = m.group(1)
    formato = {"t": "moneda" if simbolo else "numero", "d": decimales, "m": 1 if "," in limpio else 0}
    if simbolo:
        formato["s"] = simbolo
    igual = lambda x: re.sub(r'[\\\s]', "", x or "")          # «\ "€"» y « "€"» son lo mismo
    if igual(codigo) not in (igual(codigo_de(formato)), igual(INTEGRADOS.get(4)), igual(INTEGRADOS.get(3))):
        formato["x"] = codigo
    return formato


def codigo_de(n):
    """El formato de shoja → código de Excel."""
    if not n:
        return "General"
    if n.get("x"):
        return n["x"]
    t = n.get("t")
    d = int(n.get("d") or 0)
    dec = ("." + "0" * d) if d else ""
    if t == "numero":
        return ("#,##0" if n.get("m", 1) else "0") + dec
    if t == "moneda":
        s = n.get("s") or "€"
        return f'#,##0{dec}\\ "{s}"' if s == "€" else f'"{s}"#,##0{dec}'
    if t == "porcentaje":
        return f"0{dec}%"
    if t == "cientifico":
        return f"0{dec or '.00'}E+00"
    if t == "fecha":
        return "dd/mm/yyyy"
    if t == "hora":
        return "hh:mm"
    if t == "fechahora":
        return "dd/mm/yyyy hh:mm"
    if t == "texto":
        return "@"
    return "General"


# =====================================================================
#  importar
# =====================================================================
def _texto_de(elemento):
    """El texto de un <si> o <is>: puede venir en trozos con formato (<r><t>)."""
    if elemento is None:
        return ""
    return "".join(t.text or "" for t in elemento.iter(f"{{{NS['m']}}}t")
                   if not _dentro_de_rph(elemento, t))


def _dentro_de_rph(raiz, t):
    # Las «guías fonéticas» (<rPh>) no son parte del texto.
    for rph in raiz.iter(f"{{{NS['m']}}}rPh"):
        if t in rph.iter():
            return True
    return False


class _Colores:
    def __init__(self, paquete, carpeta):
        self.tema = []
        raiz = paquete.xml(f"{carpeta}/theme/theme1.xml")
        if raiz is not None:
            esquema = raiz.find(".//a:clrScheme", NS)
            if esquema is not None:
                for hijo in esquema:
                    srgb = hijo.find("a:srgbClr", NS)
                    sistema = hijo.find("a:sysClr", NS)
                    self.tema.append(srgb.get("val") if srgb is not None else (sistema.get("lastClr") if sistema is not None else "000000"))
        if len(self.tema) >= 4:      # en las celdas el orden es lt1, dk1, lt2, dk2
            self.tema[0], self.tema[1], self.tema[2], self.tema[3] = self.tema[1], self.tema[0], self.tema[3], self.tema[2]

    def de(self, el):
        if el is None or el.get("auto") == "1":
            return None
        hexa = None
        if el.get("rgb"):
            hexa = el.get("rgb")[-6:]
        elif el.get("theme") is not None:
            i = int(el.get("theme"))
            hexa = self.tema[i] if i < len(self.tema) else None
        elif el.get("indexed") is not None:
            i = int(el.get("indexed"))
            hexa = PALETA[i] if i < len(PALETA) else None
        if not hexa or not re.fullmatch(r"[0-9A-Fa-f]{6}", hexa):
            return None
        tinte = float(el.get("tint") or 0)
        if tinte:
            hexa = aplicar_tinte(hexa, tinte)
        return "#" + hexa.lower()


def _estilos(paquete, carpeta):
    """Devuelve (estilo por índice de xf, formato de cada xf es fecha, tamaño y fuente por defecto)."""
    raiz = paquete.xml(f"{carpeta}/styles.xml")
    if raiz is None:
        return [], {}
    colores = _Colores(paquete, carpeta)
    m = NS["m"]
    codigos = dict(INTEGRADOS)
    for nf in raiz.findall("m:numFmts/m:numFmt", NS):
        try:
            codigos[int(nf.get("numFmtId"))] = nf.get("formatCode") or ""
        except ValueError:
            pass

    fuentes = []
    for f in raiz.findall("m:fonts/m:font", NS):
        d = {}
        for clave, etiqueta in (("b", "b"), ("i", "i"), ("t", "strike")):
            e = f.find(f"m:{etiqueta}", NS)
            if e is not None and e.get("val", "1") not in ("0", "false"):
                d[clave] = 1
        u = f.find("m:u", NS)
        if u is not None and u.get("val", "single") != "none":
            d["u"] = 1
        sz = f.find("m:sz", NS)
        if sz is not None:
            try:
                d["z"] = float(sz.get("val"))
            except (TypeError, ValueError):
                pass
        nombre = f.find("m:name", NS)
        if nombre is not None:
            d["fn"] = nombre.get("val")
        color = colores.de(f.find("m:color", NS))
        if color and color != "#000000":
            d["c"] = color
        fuentes.append(d)
    base = dict(fuentes[0]) if fuentes else {}
    for d in fuentes:
        if d.get("z") == base.get("z"):
            d.pop("z", None)
        elif "z" in d:
            d["z"] = round(d["z"], 1)
            if d["z"] == int(d["z"]):
                d["z"] = int(d["z"])
        if d.get("fn") == base.get("fn"):
            d.pop("fn", None)

    rellenos = []
    for f in raiz.findall("m:fills/m:fill", NS):
        p = f.find("m:patternFill", NS)
        color = None
        if p is not None and p.get("patternType") not in (None, "none", "gray125"):
            color = colores.de(p.find("m:fgColor", NS)) or colores.de(p.find("m:bgColor", NS))
        rellenos.append(color)

    bordes = []
    for b in raiz.findall("m:borders/m:border", NS):
        d = {}
        for clave, lado in (("a", "top"), ("b", "bottom"), ("i", "left"), ("d", "right")):
            e = b.find(f"m:{lado}", NS)
            if e is not None and e.get("style") not in (None, "none"):
                color = colores.de(e.find("m:color", NS))
                d[clave] = color if color and color != "#000000" else 1
        bordes.append(d)

    estilos = []
    for xf in raiz.findall("m:cellXfs/m:xf", NS):
        s = {}

        def entero(nombre):
            try:
                return int(xf.get(nombre) or 0)
            except ValueError:
                return 0

        fi, ri, bi, ni = entero("fontId"), entero("fillId"), entero("borderId"), entero("numFmtId")
        if fi < len(fuentes):
            s.update(fuentes[fi])
        if ri < len(rellenos) and rellenos[ri]:
            s["f"] = rellenos[ri]
        if bi < len(bordes) and bordes[bi]:
            s["bd"] = dict(bordes[bi])
        formato = clasificar(codigos.get(ni, "General"))
        if formato:
            s["n"] = formato
        al = xf.find("m:alignment", NS)
        if al is not None:
            h = {"left": "izq", "center": "centro", "centerContinuous": "centro", "right": "der", "justify": "just"}.get(al.get("horizontal"))
            if h:
                s["a"] = h
            v = {"top": "arriba", "bottom": "abajo"}.get(al.get("vertical"))
            if v:
                s["va"] = v
            if al.get("wrapText") in ("1", "true"):
                s["w"] = 1
        estilos.append(s)
    return estilos


def _numero(texto):
    try:
        x = float(texto)
    except (TypeError, ValueError):
        return None
    if math.isnan(x) or math.isinf(x):
        return None
    return int(x) if x.is_integer() and abs(x) < 2 ** 53 else x


def importar(datos):
    """bytes de un .xlsx → contenido de shoja."""
    p = Paquete(datos)
    rels_raiz = p.relaciones("")
    libro_ruta = next((d for t, d, e in rels_raiz.values() if t == "officeDocument"), "xl/workbook.xml")
    libro = p.xml(libro_ruta)
    if libro is None:
        raise ErrorArchivo("No es una hoja de cálculo de Excel: le falta el libro (workbook.xml).")
    carpeta = libro_ruta.rpartition("/")[0]
    rels = p.relaciones(libro_ruta)
    pr = libro.find("m:workbookPr", NS)
    fecha1904 = pr is not None and pr.get("date1904") in ("1", "true")

    compartidos = []
    ruta_ss = next((d for t, d, e in rels.values() if t == "sharedStrings"), f"{carpeta}/sharedStrings.xml")
    ss = p.xml(ruta_ss)
    if ss is not None:
        compartidos = [_texto_de(si) for si in ss.findall("m:si", NS)]
    ruta_estilos = next((d for t, d, e in rels.values() if t == "styles"), f"{carpeta}/styles.xml")
    estilos = _estilos(p, ruta_estilos.rpartition("/")[0]) if p.tiene(ruta_estilos) else []

    activa = 0
    vista = libro.find("m:bookViews/m:workbookView", NS)
    if vista is not None:
        try:
            activa = int(vista.get("activeTab") or 0)
        except ValueError:
            activa = 0

    hojas, total = [], 0
    for h in libro.findall("m:sheets/m:sheet", NS):
        rid = h.get(f"{{{NS['r']}}}id")
        destino = rels.get(rid)
        if not destino or destino[0] != "worksheet":
            continue          # hojas de gráfico o de macros: no se traen
        hoja, n = _leer_hoja(p, destino[1], h.get("name") or f"Hoja {len(hojas) + 1}", compartidos, estilos, fecha1904, MAX_CELDAS - total)
        total += n
        hojas.append(hoja)
    if not hojas:
        raise ErrorArchivo("El libro no tiene ninguna hoja de cálculo que se pueda abrir.")
    return {"v": 1, "activa": min(max(activa, 0), len(hojas) - 1), "hojas": hojas}


def _leer_hoja(p, ruta, nombre, compartidos, estilos, fecha1904, quedan):
    raiz = p.xml(ruta)
    hoja = {"nombre": nombre[:31], "celdas": {}, "cols": {}, "filas": {}, "unidas": []}
    if raiz is None:
        return hoja, 0
    color = raiz.find("m:sheetPr/m:tabColor", NS)
    if color is not None and color.get("rgb"):
        hoja["color"] = "#" + color.get("rgb")[-6:].lower()
    formato = raiz.find("m:sheetFormatPr", NS)
    if formato is not None:
        if formato.get("defaultColWidth"):
            hoja["ancho"] = _px_ancho(float(formato.get("defaultColWidth")))
        elif formato.get("baseColWidth"):
            hoja["ancho"] = _px_ancho(float(formato.get("baseColWidth")) + 0.71)
        else:
            hoja["ancho"] = 64
        if formato.get("defaultRowHeight"):
            hoja["alto"] = max(14, round(float(formato.get("defaultRowHeight")) * 4 / 3))
    else:
        hoja["ancho"] = 64
        hoja["alto"] = 20

    for col in raiz.findall("m:cols/m:col", NS):
        try:
            a, b = int(col.get("min")), int(col.get("max"))
            ancho = float(col.get("width") or 0)
        except (TypeError, ValueError):
            continue
        px = 0 if col.get("hidden") in ("1", "true") else _px_ancho(ancho)
        if px == hoja.get("ancho") or b - a > 2000:
            continue
        for i in range(max(a, 1), min(b, MAX_COLS) + 1):
            hoja["cols"][str(i - 1)] = max(px, 4) if px else 4

    compartidas = {}         # si → (fórmula, columna, fila) de la celda que la define
    n = 0
    for fila in raiz.iterfind("m:sheetData/m:row", NS):
        try:
            nf = int(fila.get("r")) - 1
        except (TypeError, ValueError):
            nf = None
        if nf is not None and fila.get("customHeight") in ("1", "true") and fila.get("ht"):
            hoja["filas"][str(nf)] = max(4, round(float(fila.get("ht")) * 4 / 3))
        elif nf is not None and fila.get("hidden") in ("1", "true"):
            hoja["filas"][str(nf)] = 4
        siguiente_col = 0
        for c in fila.iterfind("m:c", NS):
            pos = ref_a_pos(c.get("r") or "") if c.get("r") else (siguiente_col, nf)
            if not pos or pos[1] is None:
                continue
            col, nfila = pos
            siguiente_col = col + 1
            celda = _leer_celda(c, col, nfila, compartidos, estilos, compartidas, fecha1904)
            if celda:
                if n >= quedan:
                    raise ErrorArchivo(f"La hoja de cálculo es demasiado grande: shoja abre hasta {MAX_CELDAS:,} celdas con datos.".replace(",", "."))
                hoja["celdas"][pos_a_ref(col, nfila)] = celda
                n += 1
    for u in raiz.findall("m:mergeCells/m:mergeCell", NS):
        ref = (u.get("ref") or "").upper()
        if re.fullmatch(r"[A-Z]{1,3}\d+:[A-Z]{1,3}\d+", ref):
            hoja["unidas"].append(ref)
    return hoja, n


def _px_ancho(caracteres):
    return max(4, int(round(caracteres * 7 + 5)))


def _leer_celda(c, col, fila, compartidos, estilos, compartidas, fecha1904):
    tipo = c.get("t", "n")
    try:
        si = int(c.get("s") or 0)
    except ValueError:
        si = 0
    estilo = estilos[si] if si < len(estilos) else {}
    v_el = c.find("m:v", NS)
    crudo = v_el.text if v_el is not None else None
    f_el = c.find("m:f", NS)

    valor = None
    if tipo == "s":
        try:
            valor = compartidos[int(crudo)]
        except (TypeError, ValueError, IndexError):
            valor = ""
    elif tipo == "inlineStr":
        valor = _texto_de(c.find("m:is", NS))
    elif tipo == "b":
        valor = crudo in ("1", "true")
    elif tipo == "e":
        valor = {"e": formulas.tablas()["err_en_es"].get((crudo or "").upper(), "#¡VALOR!")}
    elif tipo == "str":
        valor = crudo or ""
    elif crudo is not None:
        valor = _numero(crudo)
        if valor is not None and fecha1904 and estilo.get("n", {}).get("t", "").startswith(("fecha", "hora")):
            valor += 1462

    formula = None
    if f_el is not None:
        texto = f_el.text or ""
        if f_el.get("t") == "shared" and f_el.get("si") is not None:
            if texto:
                compartidas[f_el.get("si")] = (texto, col, fila)
            elif f_el.get("si") in compartidas:
                base, c0, f0 = compartidas[f_el.get("si")]
                texto = formulas.mover(base, fila - f0, col - c0)
        if texto:
            formula = formulas.de_xlsx(texto)

    celda = {}
    if formula:
        celda["v"] = formula
        if valor is not None and valor != "":
            celda["r"] = valor
    elif isinstance(valor, dict):
        celda["v"] = valor["e"]
    elif valor is not None and valor != "":
        if isinstance(valor, str) and (valor.startswith(("=", "'")) or (estilo.get("n", {}).get("t") == "texto" and _numero(valor) is not None)):
            valor = "'" + valor
        celda["v"] = valor
    if estilo:
        celda["s"] = estilo
    return celda or None


# =====================================================================
#  exportar
# =====================================================================
class _Estilos:
    def __init__(self):
        self.fuentes = ['<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>']
        self.rellenos = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']
        self.bordes = ["<border><left/><right/><top/><bottom/><diagonal/></border>"]
        self.formatos = {}        # código → id
        self.xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>']
        self._indices = {}

    @staticmethod
    def _color(hexa):
        hexa = str(hexa or "").lstrip("#")
        return f'<color rgb="FF{hexa.upper()}"/>' if re.fullmatch(r"[0-9A-Fa-f]{6}", hexa) else ""

    def _lista(self, lista, xml):
        try:
            return lista.index(xml)
        except ValueError:
            lista.append(xml)
            return len(lista) - 1

    def indice(self, s):
        if not s:
            return 0
        clave = repr(sorted((k, repr(v)) for k, v in s.items()))
        if clave in self._indices:
            return self._indices[clave]
        fuente = 0
        if any(s.get(k) for k in ("b", "i", "u", "t", "c", "z", "fn")):
            partes = ["<b/>" if s.get("b") else "", "<i/>" if s.get("i") else "", "<strike/>" if s.get("t") else "",
                      '<u/>' if s.get("u") else "", f'<sz val="{_num(s.get("z") or 11)}"/>', self._color(s.get("c")),
                      f'<name val="{escapar(s.get("fn") or "Calibri")}"/>']
            fuente = self._lista(self.fuentes, "<font>" + "".join(partes) + "</font>")
        relleno = 0
        if s.get("f") and self._color(s["f"]):
            relleno = self._lista(self.rellenos, f'<fill><patternFill patternType="solid"><fgColor rgb="FF{s["f"].lstrip("#").upper()}"/>'
                                                 f'<bgColor indexed="64"/></patternFill></fill>')
        borde = 0
        bd = s.get("bd") or {}
        if any(bd.get(k) for k in "abid"):
            def lado(etq, v):
                if not v:
                    return f"<{etq}/>"
                return f'<{etq} style="thin">{self._color(v) if isinstance(v, str) else "<color auto=\"1\"/>"}</{etq}>'
            borde = self._lista(self.bordes, "<border>" + lado("left", bd.get("i")) + lado("right", bd.get("d")) + lado("top", bd.get("a"))
                                + lado("bottom", bd.get("b")) + "<diagonal/></border>")
        formato = 0
        codigo = codigo_de(s.get("n"))
        if codigo != "General":
            integrado = {v: k for k, v in INTEGRADOS.items()}.get(codigo)
            if integrado is not None and integrado in (1, 2, 3, 4, 9, 10, 11, 49):
                formato = integrado
            else:
                formato = self.formatos.setdefault(codigo, 164 + len(self.formatos))
        alineacion = ""
        h = {"izq": "left", "centro": "center", "der": "right", "just": "justify"}.get(s.get("a"))
        v = {"arriba": "top", "medio": "center", "abajo": "bottom"}.get(s.get("va") or "medio")
        atributos = (f' horizontal="{h}"' if h else "") + f' vertical="{v}"' + (' wrapText="1"' if s.get("w") else "")
        alineacion = f"<alignment{atributos}/>"
        xf = (f'<xf numFmtId="{formato}" fontId="{fuente}" fillId="{relleno}" borderId="{borde}" xfId="0"'
              f'{" applyNumberFormat=\"1\"" if formato else ""}{" applyFont=\"1\"" if fuente else ""}{" applyFill=\"1\"" if relleno else ""}'
              f'{" applyBorder=\"1\"" if borde else ""} applyAlignment="1">{alineacion}</xf>')
        indice = self._lista(self.xfs, xf)
        self._indices[clave] = indice
        return indice

    def xml(self):
        formatos = "".join(f'<numFmt numFmtId="{i}" formatCode="{escapar(c)}"/>' for c, i in self.formatos.items())
        return (CABECERA + f'<styleSheet xmlns="{NS["m"]}">'
                + (f'<numFmts count="{len(self.formatos)}">{formatos}</numFmts>' if self.formatos else "")
                + f'<fonts count="{len(self.fuentes)}">{"".join(self.fuentes)}</fonts>'
                + f'<fills count="{len(self.rellenos)}">{"".join(self.rellenos)}</fills>'
                + f'<borders count="{len(self.bordes)}">{"".join(self.bordes)}</borders>'
                + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
                + f'<cellXfs count="{len(self.xfs)}">{"".join(self.xfs)}</cellXfs>'
                + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
                + "</styleSheet>")


def _num(x):
    if isinstance(x, bool):
        return "1" if x else "0"
    if isinstance(x, int):
        return str(x)
    if isinstance(x, float):
        if math.isnan(x) or math.isinf(x):
            return "0"
        return repr(x) if not x.is_integer() else str(int(x))
    return str(x)


def nombres_validos(hojas):
    """Nombres de hoja que Excel acepta: hasta 31 caracteres, sin []:*?/\\ y sin repetir."""
    usados, salida = set(), []
    for i, h in enumerate(hojas):
        nombre = re.sub(r"[\[\]:*?/\\]", "", str(h.get("nombre") or "")).strip("'").strip()[:31] or f"Hoja{i + 1}"
        base, k = nombre, 2
        while nombre.lower() in usados:
            sufijo = f" ({k})"
            nombre = base[:31 - len(sufijo)] + sufijo
            k += 1
        usados.add(nombre.lower())
        salida.append(nombre)
    return salida


def exportar(contenido, titulo="Hoja"):
    hojas = contenido.get("hojas") or [{"nombre": "Hoja 1", "celdas": {}}]
    nombres = nombres_validos(hojas)
    estilos = _Estilos()
    compartidos, indice_compartido = [], {}
    piezas = {}

    def compartido(texto):
        if texto not in indice_compartido:
            indice_compartido[texto] = len(compartidos)
            compartidos.append(texto)
        return indice_compartido[texto]

    activa = contenido.get("activa") or 0
    for n, hoja in enumerate(hojas, 1):
        filas = {}
        for ref, celda in (hoja.get("celdas") or {}).items():
            pos = ref_a_pos(ref)
            if pos and isinstance(celda, dict):
                filas.setdefault(pos[1], []).append((pos[0], ref.upper(), celda))
        ancho = hoja.get("ancho") or ANCHO
        alto = hoja.get("alto") or ALTO
        x = [CABECERA, f'<worksheet xmlns="{NS["m"]}" xmlns:r="{NS["r"]}">']
        if hoja.get("color") and re.fullmatch(r"#[0-9a-fA-F]{6}", hoja["color"]):
            x.append(f'<sheetPr><tabColor rgb="FF{hoja["color"][1:].upper()}"/></sheetPr>')
        x.append(f'<sheetViews><sheetView workbookViewId="0"{" tabSelected=\"1\"" if n - 1 == activa else ""}/></sheetViews>')
        x.append(f'<sheetFormatPr defaultColWidth="{round((ancho - 5) / 7, 2)}" defaultRowHeight="{round(alto * 0.75, 2)}" customHeight="1"/>')
        cols = sorted((int(k), v) for k, v in (hoja.get("cols") or {}).items() if str(k).isdigit())
        if cols:
            x.append("<cols>" + "".join(
                f'<col min="{i + 1}" max="{i + 1}" width="{round(max(px - 5, 0) / 7, 2)}" customWidth="1"{" hidden=\"1\"" if px <= 4 else ""}/>'
                for i, px in cols if i < MAX_COLS) + "</cols>")
        altos = {int(k): v for k, v in (hoja.get("filas") or {}).items() if str(k).isdigit()}
        x.append("<sheetData>")
        for nf in sorted(set(filas) | set(altos)):
            if nf >= MAX_FILAS:
                continue
            ht = f' ht="{round(altos[nf] * 0.75, 2)}" customHeight="1"' if nf in altos else ""
            x.append(f'<row r="{nf + 1}"{ht}>')
            for col, ref, celda in sorted(filas.get(nf, [])):
                s = estilos.indice(celda.get("s"))
                atr_s = f' s="{s}"' if s else ""
                v = celda.get("v")
                if isinstance(v, str) and v.startswith("=") and len(v) > 1:
                    r = celda.get("r")
                    f = f"<f>{escapar(formulas.a_xlsx(v))}</f>"
                    if isinstance(r, bool):
                        x.append(f'<c r="{ref}"{atr_s} t="b">{f}<v>{_num(r)}</v></c>')
                    elif isinstance(r, (int, float)):
                        x.append(f'<c r="{ref}"{atr_s}>{f}<v>{_num(r)}</v></c>')
                    elif isinstance(r, dict) and r.get("e"):
                        err = formulas.tablas()["err_es_en"].get(r["e"], "#VALUE!")
                        x.append(f'<c r="{ref}"{atr_s} t="e">{f}<v>{escapar(err)}</v></c>')
                    elif isinstance(r, str):
                        x.append(f'<c r="{ref}"{atr_s} t="str">{f}<v>{escapar(r)}</v></c>')
                    else:
                        x.append(f'<c r="{ref}"{atr_s}>{f}</c>')
                elif isinstance(v, bool):
                    x.append(f'<c r="{ref}"{atr_s} t="b"><v>{_num(v)}</v></c>')
                elif isinstance(v, (int, float)):
                    x.append(f'<c r="{ref}"{atr_s}><v>{_num(v)}</v></c>')
                elif isinstance(v, str) and v:
                    if v in formulas.tablas()["err_es_en"]:
                        x.append(f'<c r="{ref}"{atr_s} t="e"><v>{escapar(formulas.tablas()["err_es_en"][v])}</v></c>')
                    else:
                        texto = v[1:] if v.startswith("'") else v
                        x.append(f'<c r="{ref}"{atr_s} t="s"><v>{compartido(texto)}</v></c>')
                elif s:
                    x.append(f'<c r="{ref}"{atr_s}/>')
            x.append("</row>")
        x.append("</sheetData>")
        unidas = [u for u in (hoja.get("unidas") or []) if re.fullmatch(r"[A-Z]{1,3}\d+:[A-Z]{1,3}\d+", str(u))]
        if unidas:
            x.append(f'<mergeCells count="{len(unidas)}">' + "".join(f'<mergeCell ref="{u}"/>' for u in unidas) + "</mergeCells>")
        x.append('<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>')
        piezas[f"xl/worksheets/sheet{n}.xml"] = "".join(x)

    hojas_xml = "".join(f'<sheet name="{escapar(nombre)}" sheetId="{i}" r:id="rId{i}"/>' for i, nombre in enumerate(nombres, 1))
    piezas["xl/workbook.xml"] = (CABECERA + f'<workbook xmlns="{NS["m"]}" xmlns:r="{NS["r"]}"><workbookPr/>'
                                 f'<bookViews><workbookView activeTab="{min(activa, len(hojas) - 1)}"/></bookViews>'
                                 f'<sheets>{hojas_xml}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>')
    n = len(hojas)
    piezas["xl/_rels/workbook.xml.rels"] = (
        CABECERA + f'<Relationships xmlns="{NS["pr"]}">'
        + "".join(f'<Relationship Id="rId{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{i}.xml"/>' for i in range(1, n + 1))
        + f'<Relationship Id="rId{n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
        + f'<Relationship Id="rId{n + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>'
        + "</Relationships>")
    piezas["xl/styles.xml"] = estilos.xml()
    piezas["xl/sharedStrings.xml"] = (CABECERA + f'<sst xmlns="{NS["m"]}" count="{len(compartidos)}" uniqueCount="{len(compartidos)}">'
                                      + "".join(f'<si><t xml:space="preserve">{escapar(t)}</t></si>' for t in compartidos) + "</sst>")
    ahora = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    piezas["docProps/core.xml"] = (CABECERA + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
                                   'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
                                   'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
                                   f'<dc:title>{escapar(titulo)}</dc:title>'
                                   f'<dcterms:created xsi:type="dcterms:W3CDTF">{ahora}</dcterms:created>'
                                   f'<dcterms:modified xsi:type="dcterms:W3CDTF">{ahora}</dcterms:modified></cp:coreProperties>')
    piezas["docProps/app.xml"] = (CABECERA + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
                                  '<Application>soffice · shoja</Application></Properties>')
    piezas["_rels/.rels"] = (CABECERA + f'<Relationships xmlns="{NS["pr"]}">'
                             '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
                             '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
                             '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>'
                             "</Relationships>")
    piezas["[Content_Types].xml"] = (
        CABECERA + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        + "".join(f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' for i in range(1, n + 1))
        + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
        '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
        "</Types>")
    return escribir_zip(piezas)
