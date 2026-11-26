"""Lo que el servidor comprueba de cada archivo y la «vista» (miniatura) de los importados.

El editor de cada tipo manda su propia vista al guardar; aquí solo se hace para lo que llega
importado, que todavía no ha pasado por el editor."""

import json
import re
from datetime import datetime, timedelta

TIPOS = ("hoja", "texto")
MAX_CONTENIDO = 16 * 1024 * 1024        # el archivo entero, en JSON (las imágenes van dentro)
MAX_VISTA = 8 * 1024
MAX_HOJAS = 200
ORIGEN = datetime(1899, 12, 30)


class ErrorContenido(Exception):
    def __init__(self, mensaje, estado=400):
        super().__init__(mensaje)
        self.estado = estado


def limpiar(tipo, contenido):
    """Comprueba la forma del contenido y lo devuelve como texto JSON."""
    if not isinstance(contenido, dict):
        raise ErrorContenido("El contenido del archivo no es válido.")
    if tipo == "hoja":
        hojas = contenido.get("hojas")
        if not isinstance(hojas, list) or not hojas or len(hojas) > MAX_HOJAS:
            raise ErrorContenido(f"Un libro lleva de 1 a {MAX_HOJAS} hojas.")
        for h in hojas:
            if not isinstance(h, dict) or not isinstance(h.get("celdas", {}), dict) or not isinstance(h.get("nombre", ""), str):
                raise ErrorContenido("Una de las hojas no es válida.")
    else:
        if not isinstance(contenido.get("html", ""), str):
            raise ErrorContenido("El documento no es válido.")
    texto = json.dumps(contenido, ensure_ascii=False, separators=(",", ":"))
    if len(texto.encode("utf-8")) > MAX_CONTENIDO:
        raise ErrorContenido(f"El archivo ocupa más de {MAX_CONTENIDO // (1024 * 1024)} MB. Quita alguna imagen o parte los datos en varios archivos.", 413)
    return texto


def limpiar_vista(vista):
    if vista is None:
        return None
    texto = json.dumps(vista, ensure_ascii=False, separators=(",", ":"))
    return texto if len(texto.encode("utf-8")) <= MAX_VISTA else None


# ---------- vistas de lo importado ----------
def _numero(x, n):
    t = (n or {}).get("t")
    try:
        if t in ("fecha", "fechahora"):
            return (ORIGEN + timedelta(days=float(x))).strftime("%d/%m/%Y")
        if t == "hora":
            return (ORIGEN + timedelta(days=float(x))).strftime("%H:%M")
    except (OverflowError, ValueError):
        pass
    if t == "porcentaje":
        return f"{x * 100:.{int(n.get('d') or 0)}f} %".replace(".", ",")
    d = int((n or {}).get("d") or 0) if t in ("numero", "moneda") else (0 if float(x).is_integer() else 2)
    texto = f"{x:,.{d}f}".replace(",", "\x00").replace(".", ",").replace("\x00", ".")
    if t == "moneda":
        texto += f" {(n or {}).get('s') or '€'}"
    return texto


def vista_hoja(contenido, filas=8, cols=6):
    from .ooxml.xlsx import ref_a_pos
    hoja = (contenido.get("hojas") or [{}])[contenido.get("activa") or 0] if contenido.get("hojas") else {}
    rejilla = [[None] * cols for _ in range(filas)]
    for ref, celda in (hoja.get("celdas") or {}).items():
        p = ref_a_pos(ref)
        if not p or p[0] >= cols or p[1] >= filas:
            continue
        v = celda.get("v")
        if isinstance(v, str) and v.startswith("="):
            v = celda.get("r")
            if isinstance(v, dict):
                v = v.get("e")
        s = celda.get("s") or {}
        if isinstance(v, bool):
            texto = "VERDADERO" if v else "FALSO"
        elif isinstance(v, (int, float)):
            texto = _numero(v, s.get("n"))
        elif v is None:
            texto = ""
        else:
            texto = str(v)[1:] if str(v).startswith("'") else str(v)
        rejilla[p[1]][p[0]] = {"t": texto[:40], **({"b": 1} if s.get("b") else {}), **({"f": s["f"]} if s.get("f") else {}),
                               **({"n": 1} if isinstance(v, (int, float)) and not isinstance(v, bool) else {})}
    return {"filas": rejilla, "hojas": len(contenido.get("hojas") or [])}


_BLOQUE = re.compile(r"<(p|h1|h2|h3|li|blockquote|pre)(\s[^>]*)?>(.*?)</\1>", re.S | re.I)


def vista_texto(contenido, maximo=14):
    import html
    bloques, palabras = [], 0
    fuente = contenido.get("html") or ""
    for m in _BLOQUE.finditer(fuente):
        etq, atr, dentro = m.group(1).lower(), m.group(2) or "", m.group(3)
        texto = html.unescape(re.sub(r"<[^>]+>", "", dentro)).strip()
        palabras += len(texto.split())
        if len(bloques) < maximo and (texto or etq == "p"):
            k = etq
            if 'class="titulo"' in atr:
                k = "titulo"
            elif 'class="subtitulo"' in atr:
                k = "subtitulo"
            bloques.append({"k": k, "t": texto[:160]})
    return {"bloques": bloques, "palabras": palabras}


def vista(tipo, contenido):
    return vista_hoja(contenido) if tipo == "hoja" else vista_texto(contenido)
