"""Traducción de fórmulas entre el formato de soffice (como Excel en español) y el de los .xlsx.

  soffice:  =SUMA(A1:A3;1,5)       funciones en español, «;» entre argumentos y «,» decimal
  .xlsx:     SUM(A1:A3,1.5)        funciones en inglés, «,» entre argumentos y «.» decimal

Los nombres salen de web/js/hoja/nombres.js, que es la misma tabla que usa el motor de cálculo.
"""

import json
import re
from functools import lru_cache
from pathlib import Path

NOMBRES_JS = Path(__file__).resolve().parents[2] / "web" / "js" / "hoja" / "nombres.js"


@lru_cache(maxsize=1)
def tablas():
    texto = NOMBRES_JS.read_text(encoding="utf-8")

    def objeto(nombre):
        m = re.search(rf"export const {nombre} = (.*?);\n", texto, re.S)
        return json.loads(m.group(1))

    es_en = objeto("NOMBRES")
    errores = objeto("ERRORES")
    return {
        "es_en": es_en,
        "en_es": {v: k for k, v in es_en.items()},
        "xlfn": set(objeto("XLFN")),
        "err_es_en": errores,
        "err_en_es": {v: k for k, v in errores.items() if k != "#¡CIRC!"},
    }


# ---------- tokens ----------
# Una referencia: con hoja delante o sin ella, celda, rango de celdas, columnas enteras o filas enteras.
_HOJA = r"(?:'(?:[^']|'')+'|[A-Za-zÀ-ÿ_][\wÀ-ÿ.]*)!"
_CELDA = r"\$?[A-Za-z]{1,3}\$?\d{1,7}"
_REF = re.compile(
    rf"(?P<hoja>{_HOJA})?(?P<ref>{_CELDA}(?::{_CELDA})?|\$?[A-Za-z]{{1,3}}:\$?[A-Za-z]{{1,3}}|\$?\d{{1,7}}:\$?\d{{1,7}})(?![\w(.!])")
_NOMBRE = re.compile(r"[A-Za-zÀ-ÿ_][\wÀ-ÿ.]*")
_ERROR = re.compile(r"#(?:¡?NULO!|¡?DIV/0!|¡?VALOR!|¡?REF!|¿?NOMBRE\?|¡?NUM!|N/[AD]|NULL!|VALUE!|NAME\?|¡?CIRC!)", re.I)


def tokens(formula, decimal):
    """Trocea una fórmula (sin el «=»). decimal es «,» (español) o «.» (inglés).
    Devuelve [(tipo, texto)] con tipo en num, str, ref, fn, nombre, err, sep, op, esp, otro."""
    salida = []
    i, n = 0, len(formula)
    num = re.compile(r"\d+(?:" + re.escape(decimal) + r"\d*)?(?:[eE][+-]?\d+)?|" + re.escape(decimal) + r"\d+(?:[eE][+-]?\d+)?")
    while i < n:
        c = formula[i]
        if c == '"':
            j = i + 1
            while j < n:
                if formula[j] == '"':
                    if j + 1 < n and formula[j + 1] == '"':
                        j += 2
                        continue
                    break
                j += 1
            salida.append(("str", formula[i:j + 1]))
            i = j + 1
            continue
        if c.isspace():
            j = i
            while j < n and formula[j].isspace():
                j += 1
            salida.append(("esp", formula[i:j]))
            i = j
            continue
        if c == "#":
            m = _ERROR.match(formula, i)
            if m:
                salida.append(("err", m.group(0)))
                i = m.end()
                continue
        m = _REF.match(formula, i)
        if m:
            salida.append(("ref", m.group(0)))
            i = m.end()
            continue
        if c.isdigit() or (c == decimal and i + 1 < n and formula[i + 1].isdigit()):
            m = num.match(formula, i)
            salida.append(("num", m.group(0)))
            i = m.end()
            continue
        if c == "'":
            # una hoja entre comillas sin referencia detrás: se deja tal cual
            j = formula.find("'", i + 1)
            j = n if j < 0 else j + 1
            salida.append(("otro", formula[i:j]))
            i = j
            continue
        m = _NOMBRE.match(formula, i)
        if m:
            fin = m.end()
            k = fin
            while k < n and formula[k] == " ":
                k += 1
            tipo = "fn" if k < n and formula[k] == "(" else "nombre"
            salida.append((tipo, m.group(0)))
            i = fin
            continue
        if c in ",;":
            salida.append(("sep", c))
            i += 1
            continue
        if formula.startswith(("<>", "<=", ">="), i):
            salida.append(("op", formula[i:i + 2]))
            i += 2
            continue
        salida.append(("op" if c in "+-*/^&=<>%():" else "otro", c))
        i += 1
    return salida


# ---------- traducción ----------
def a_xlsx(formula):
    """«=SUMA(A1;1,5)» → «SUM(A1,1.5)» (sin el «=», como va en <f>)."""
    t = tablas()
    cuerpo = formula[1:] if formula.startswith("=") else formula
    salida = []
    for tipo, texto in tokens(cuerpo, ","):
        if tipo == "fn":
            mayus = texto.upper()
            en = t["es_en"].get(mayus) or (mayus if mayus in t["en_es"] else texto)
            if en in t["xlfn"]:
                en = "_xlfn." + en
            salida.append(en)
        elif tipo == "nombre" and texto.upper() in ("VERDADERO", "FALSO"):
            salida.append("TRUE" if texto.upper() == "VERDADERO" else "FALSE")
        elif tipo == "num":
            salida.append(texto.replace(",", "."))
        elif tipo == "sep":
            salida.append(",")
        elif tipo == "err":
            salida.append(t["err_es_en"].get(normalizar_error(texto), texto))
        elif tipo == "ref":
            corte = texto.rindex("!") + 1 if "!" in texto else 0
            salida.append(texto[:corte] + texto[corte:].upper())
        else:
            salida.append(texto)
    return "".join(salida)


def de_xlsx(formula):
    """«SUM(A1,1.5)» → «=SUMA(A1;1,5)»."""
    t = tablas()
    salida = []
    for tipo, texto in tokens(formula, "."):
        if tipo == "fn":
            nombre = re.sub(r"^(?:_xlfn\.|_xlws\.)+", "", texto, flags=re.I).upper()
            salida.append(t["en_es"].get(nombre, nombre))
        elif tipo == "nombre" and texto.upper() in ("TRUE", "FALSE"):
            salida.append("VERDADERO" if texto.upper() == "TRUE" else "FALSO")
        elif tipo == "num":
            salida.append(texto.replace(".", ","))
        elif tipo == "sep" and texto == ",":
            salida.append(";")
        elif tipo == "err":
            salida.append(t["err_en_es"].get(texto.upper(), texto))
        else:
            salida.append(texto)
    return "=" + "".join(salida)


def normalizar_error(texto):
    for es in tablas()["err_es_en"]:
        if es.upper() == texto.upper():
            return es
    return texto


# ---------- desplazar referencias (fórmulas compartidas de Excel) ----------
def letras(col):
    """0 → A, 25 → Z, 26 → AA."""
    s = ""
    col += 1
    while col:
        col, r = divmod(col - 1, 26)
        s = chr(65 + r) + s
    return s


def columna(letras_):
    n = 0
    for ch in letras_.upper():
        n = n * 26 + ord(ch) - 64
    return n - 1


_PARTE = re.compile(r"(\$?)([A-Za-z]{1,3})?(\$?)(\d{1,7})?")


def _mover_parte(parte, dfila, dcol):
    m = _PARTE.fullmatch(parte)
    if not m:
        return parte
    abs_c, col, abs_f, fila = m.groups()
    salida = ""
    if col is not None:
        c = columna(col) + (0 if abs_c else dcol)
        if c < 0:
            return None
        salida += abs_c + letras(c)
    elif abs_c:
        salida += abs_c
    if fila is not None:
        f = int(fila) + (0 if abs_f else dfila)
        if f < 1:
            return None
        salida += abs_f + str(f)
    elif abs_f:
        salida += abs_f
    return salida


def mover(formula, dfila, dcol, decimal="."):
    """Desplaza las referencias relativas (sin $) dfila filas y dcol columnas. Lo que se sale de la hoja pasa a #REF!."""
    salida = []
    for tipo, texto in tokens(formula, decimal):
        if tipo != "ref":
            salida.append(texto)
            continue
        hoja = ""
        ref = texto
        if "!" in texto:
            corte = texto.rindex("!") + 1
            hoja, ref = texto[:corte], texto[corte:]
        partes = [_mover_parte(p, dfila, dcol) for p in ref.split(":")]
        salida.append("#REF!" if any(p is None for p in partes) else hoja + ":".join(partes))
    return "".join(salida)
