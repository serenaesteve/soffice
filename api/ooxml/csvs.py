"""CSV ⇄ shoja. Al importar se adivina el separador y la codificación; al exportar se escribe como
lo abre Excel en español: «;» entre campos, coma decimal y UTF-8 con BOM."""

import csv
import io
import re
from datetime import date, datetime, timedelta

from .paquete import ErrorArchivo
from .xlsx import MAX_CELDAS, pos_a_ref

ORIGEN = datetime(1899, 12, 30)


def _decodificar(datos):
    for codificacion in ("utf-8-sig", "cp1252"):
        try:
            return datos.decode(codificacion)
        except UnicodeDecodeError:
            continue
    return datos.decode("latin-1")


def _valor(texto, decimal):
    t = texto.strip()
    if not t:
        return None, None
    miles = "." if decimal == "," else ","
    num = re.fullmatch(rf"[-+]?(?:\d{{1,3}}(?:\{miles}\d{{3}})+|\d+)(?:\{decimal}\d+)?", t)
    if num:
        x = float(t.replace(miles, "").replace(decimal, "."))
        return (int(x) if x.is_integer() and abs(x) < 2 ** 53 else x), None
    m = re.fullmatch(r"([-+]?\d+(?:[.,]\d+)?)\s?%", t)
    if m:
        return float(m.group(1).replace(",", ".")) / 100, {"t": "porcentaje", "d": 0 if "," not in m.group(1) and "." not in m.group(1) else 2}
    m = re.fullmatch(r"(\d{1,2})[/-](\d{1,2})[/-](\d{4})", t) or None
    if m:
        try:
            d = date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
            return (datetime(d.year, d.month, d.day) - ORIGEN).days, {"t": "fecha"}
        except ValueError:
            pass
    m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", t)
    if m:
        try:
            d = date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
            return (datetime(d.year, d.month, d.day) - ORIGEN).days, {"t": "fecha"}
        except ValueError:
            pass
    if t.startswith(("=", "'")):
        return "'" + texto, None
    return texto, None


def importar(datos, nombre="Hoja 1"):
    texto = _decodificar(datos)
    muestra = texto[:20000]
    try:
        dialecto = csv.Sniffer().sniff(muestra, delimiters=";,\t|")
        sep = dialecto.delimiter
    except csv.Error:
        sep = max(";,\t", key=lambda c: muestra.count(c))
    decimal = "," if sep in ";\t|" else "."
    lector = csv.reader(io.StringIO(texto), delimiter=sep)
    celdas, n = {}, 0
    for f, fila in enumerate(lector):
        for c, campo in enumerate(fila):
            valor, formato = _valor(campo, decimal)
            if valor is None:
                continue
            n += 1
            if n > MAX_CELDAS:
                raise ErrorArchivo("El CSV es demasiado grande para abrirlo en shoja.")
            celda = {"v": valor}
            if formato:
                celda["s"] = {"n": formato}
            celdas[pos_a_ref(c, f)] = celda
    if not celdas:
        raise ErrorArchivo("El archivo CSV está vacío.")
    # La primera fila, si es de textos y debajo hay números, va en negrita: suele ser la cabecera
    return {"v": 1, "activa": 0, "hojas": [{"nombre": nombre[:31] or "Hoja 1", "celdas": celdas, "cols": {}, "filas": {}, "unidas": []}]}


def _texto_celda(celda):
    v = celda.get("v")
    if isinstance(v, str) and v.startswith("=") and len(v) > 1:
        v = celda.get("r")
        if isinstance(v, dict):
            return v.get("e", "")
    if v is None:
        return ""
    if isinstance(v, bool):
        return "VERDADERO" if v else "FALSO"
    if isinstance(v, (int, float)):
        n = (celda.get("s") or {}).get("n") or {}
        if n.get("t") in ("fecha", "fechahora", "hora"):
            try:
                momento = ORIGEN + timedelta(days=float(v))
                if n["t"] == "fecha":
                    return momento.strftime("%d/%m/%Y")
                if n["t"] == "hora":
                    return momento.strftime("%H:%M")
                return momento.strftime("%d/%m/%Y %H:%M")
            except (OverflowError, ValueError):
                pass
        texto = repr(float(v)) if isinstance(v, float) and not float(v).is_integer() else str(int(v))
        return texto.replace(".", ",")
    texto = str(v)
    if texto.startswith("'"):
        texto = texto[1:]
    # Contra la inyección de fórmulas al abrir el CSV en otra hoja de cálculo
    if texto[:1] in ("=", "+", "-", "@", "\t", "\r"):
        texto = "'" + texto
    return texto


def exportar(contenido, indice=0):
    hojas = contenido.get("hojas") or []
    hoja = hojas[indice] if 0 <= indice < len(hojas) else (hojas[0] if hojas else {"celdas": {}})
    from .xlsx import ref_a_pos
    pos = {}
    for ref, celda in (hoja.get("celdas") or {}).items():
        p = ref_a_pos(ref)
        if p and isinstance(celda, dict):
            pos[(p[1], p[0])] = celda
    salida = io.StringIO()
    escritor = csv.writer(salida, delimiter=";", lineterminator="\r\n")
    if pos:
        filas = max(f for f, _ in pos) + 1
        cols = max(c for _, c in pos) + 1
        for f in range(filas):
            escritor.writerow([_texto_celda(pos[(f, c)]) if (f, c) in pos else "" for c in range(cols)])
    return ("﻿" + salida.getvalue()).encode("utf-8")
