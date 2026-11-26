"""Lo común a .xlsx y .docx: abrir el ZIP con límites, leer XML sin entidades y escribir el paquete.

Los archivos que llegan son de quien los sube: se limita el número de piezas y lo que ocupan
descomprimidas (contra las «bombas zip») y se rechaza cualquier XML con DOCTYPE o entidades.
"""

import io
import re
import zipfile
import xml.etree.ElementTree as ET

MAX_PIEZAS = 3000
MAX_PIEZA = 60 * 1024 * 1024          # descomprimida
MAX_TOTAL = 150 * 1024 * 1024

NS = {
    "m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "pr": "http://schemas.openxmlformats.org/package/2006/relationships",
    "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
    "pic": "http://schemas.openxmlformats.org/drawingml/2006/picture",
    "v": "urn:schemas-microsoft-com:vml",
}


class ErrorArchivo(Exception):
    """El archivo no se puede leer: el mensaje es para la persona."""


class Paquete:
    def __init__(self, datos):
        try:
            self.zip = zipfile.ZipFile(io.BytesIO(datos))
        except (zipfile.BadZipFile, ValueError):
            raise ErrorArchivo("El archivo no es un documento de Office válido (no se puede abrir como ZIP).") from None
        piezas = self.zip.infolist()
        if len(piezas) > MAX_PIEZAS:
            raise ErrorArchivo("El archivo tiene demasiadas piezas por dentro.")
        if sum(p.file_size for p in piezas) > MAX_TOTAL or any(p.file_size > MAX_PIEZA for p in piezas):
            raise ErrorArchivo("El archivo ocupa demasiado al descomprimirlo.")
        self.nombres = {p.filename for p in piezas}
        self._piezas = {p.filename.lower(): p for p in piezas}

    def tiene(self, nombre):
        return nombre.lower() in self._piezas

    def bytes(self, nombre):
        pieza = self._piezas.get(nombre.lower())
        if pieza is None:
            return None
        with self.zip.open(pieza) as f:
            datos = f.read(MAX_PIEZA + 1)
        if len(datos) > MAX_PIEZA:
            raise ErrorArchivo("Una parte del archivo es demasiado grande.")
        return datos

    def xml(self, nombre):
        datos = self.bytes(nombre)
        if datos is None:
            return None
        return leer_xml(datos)

    def relaciones(self, nombre):
        """Las relaciones de una pieza: {id: (tipo, destino absoluto dentro del paquete, externo)}."""
        carpeta, _, base = nombre.rpartition("/")
        raiz = self.xml(f"{carpeta}/_rels/{base}.rels" if carpeta else f"_rels/{base}.rels")
        salida = {}
        if raiz is None:
            return salida
        for rel in raiz.findall("pr:Relationship", NS):
            destino = rel.get("Target", "")
            externo = rel.get("TargetMode") == "External"
            if not externo:
                destino = resolver(carpeta, destino)
            salida[rel.get("Id")] = (rel.get("Type", "").rsplit("/", 1)[-1], destino, externo)
        return salida


def resolver(carpeta, destino):
    if destino.startswith("/"):
        partes = destino[1:].split("/")
    else:
        partes = (carpeta.split("/") if carpeta else []) + destino.split("/")
    salida = []
    for p in partes:
        if p == "..":
            if salida:
                salida.pop()
        elif p and p != ".":
            salida.append(p)
    return "/".join(salida)


_PELIGRO = re.compile(rb"<!DOCTYPE|<!ENTITY", re.I)


def leer_xml(datos):
    if _PELIGRO.search(datos[:4096]) or _PELIGRO.search(datos):
        raise ErrorArchivo("El archivo trae XML con entidades, que no se aceptan por seguridad.")
    try:
        return ET.fromstring(datos)
    except ET.ParseError:
        raise ErrorArchivo("Una parte del archivo está dañada (XML mal formado).") from None


# ---------- escribir ----------
def escapar(texto):
    texto = str(texto)
    # Fuera los caracteres de control que XML 1.0 no admite
    texto = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f￾￿]", "", texto)
    return texto.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


CABECERA = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'


def escribir_zip(piezas):
    """piezas: {nombre: str | bytes} → bytes del ZIP. [Content_Types].xml va primero."""
    salida = io.BytesIO()
    with zipfile.ZipFile(salida, "w", zipfile.ZIP_DEFLATED) as z:
        orden = sorted(piezas, key=lambda n: (n != "[Content_Types].xml", n))
        for nombre in orden:
            datos = piezas[nombre]
            z.writestr(nombre, datos.encode("utf-8") if isinstance(datos, str) else datos)
    return salida.getvalue()


# ---------- colores ----------
# Paleta clásica de Excel para los colores «indexed».
PALETA = [
    "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
    "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
    "800000", "008000", "000080", "808000", "800080", "008080", "C0C0C0", "808080",
    "9999FF", "993366", "FFFFCC", "CCFFFF", "660066", "FF8080", "0066CC", "CCCCFF",
    "000080", "FF00FF", "FFFF00", "00FFFF", "800080", "800000", "008080", "0000FF",
    "00CCFF", "CCFFFF", "CCFFCC", "FFFF99", "99CCFF", "FF99CC", "CC99FF", "FFCC99",
    "3366FF", "33CCCC", "99CC00", "FFCC00", "FF9900", "FF6600", "666699", "969696",
    "003366", "339966", "003300", "333300", "993300", "993366", "333399", "333333",
]


def aplicar_tinte(hexa, tinte):
    """El «tint» de Office: aclara (>0) u oscurece (<0) en el espacio HLS."""
    import colorsys
    r, g, b = (int(hexa[i:i + 2], 16) / 255 for i in (0, 2, 4))
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    l = l * (1 + tinte) if tinte < 0 else l * (1 - tinte) + tinte
    r, g, b = colorsys.hls_to_rgb(h, max(0, min(1, l)), s)
    return "".join(f"{round(x * 255):02X}" for x in (r, g, b))
