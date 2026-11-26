"""Documentos de Word (.docx) ⇄ el formato de stexto.

El contenido de un texto de soffice (JSON):
  { "v": 1, "html": "<h1>…</h1><p>…</p>",
    "pagina": { "tam": "A4" | "carta", "orient": "v" | "h", "margen": "normal" | "estrecho" | "ancho" } }

El HTML solo usa lo que el editor sabe pintar (y lo que el navegador limpia al abrirlo):
  bloques  p (también p.titulo y p.subtitulo), h1-h3, blockquote, pre, ul/ol/li (ul.tareas li[data-hecho]),
           table/tr/td/th (colspan, rowspan), hr (hr.salto-pagina = salto de página)
  dentro   strong em u s sup sub code a[href] br img[src=data:…] span[style]
  estilos  text-align, margin-left (sangría), line-height en bloques; color, background-color,
           font-size (pt) y font-family en span; width en img.
"""

import base64
import html
import re
import struct
from html.parser import HTMLParser

from .paquete import NS, CABECERA, ErrorArchivo, Paquete, escapar, escribir_zip

W = NS["w"]
MAX_IMAGEN = 8 * 1024 * 1024
PAGINAS = {"A4": (11906, 16838), "carta": (12240, 15840)}
MARGENES = {"normal": 1417, "estrecho": 720, "ancho": 2041}       # twips: 2,5 cm · 1,27 cm · 3,6 cm
RESALTADOS = {
    "yellow": "#ffff00", "green": "#00ff00", "cyan": "#00ffff", "magenta": "#ff00ff", "blue": "#0000ff", "red": "#ff0000",
    "darkBlue": "#000080", "darkCyan": "#008080", "darkGreen": "#008000", "darkMagenta": "#800080", "darkRed": "#800000",
    "darkYellow": "#808000", "darkGray": "#808080", "lightGray": "#c0c0c0", "black": "#000000", "white": "#ffffff",
}
FUENTES_SEGURAS = re.compile(r"^[\w \-]{1,60}$")


def w(nombre):
    return f"{{{W}}}{nombre}"


def _verdad(el):
    return el is not None and el.get(w("val"), "true") not in ("0", "false", "none")


def _esc(texto):
    return html.escape(texto, quote=False)


def _atr(texto):
    return html.escape(texto, quote=True)


# =====================================================================
#  importar
# =====================================================================
class _Lector:
    def __init__(self, datos):
        self.p = Paquete(datos)
        rels = self.p.relaciones("")
        self.ruta = next((d for t, d, e in rels.values() if t == "officeDocument"), "word/document.xml")
        self.doc = self.p.xml(self.ruta)
        if self.doc is None:
            raise ErrorArchivo("No es un documento de Word: le falta el cuerpo (document.xml).")
        self.rels = self.p.relaciones(self.ruta)
        carpeta = self.ruta.rpartition("/")[0]
        self.estilos = self._estilos(next((d for t, d, e in self.rels.values() if t == "styles"), f"{carpeta}/styles.xml"))
        self.numeracion = self._numeracion(next((d for t, d, e in self.rels.values() if t == "numbering"), f"{carpeta}/numbering.xml"))
        self.bytes_imagenes = 0

    # ---- estilos y numeración ----
    def _estilos(self, ruta):
        raiz = self.p.xml(ruta) if self.p.tiene(ruta) else None
        nombres, base, listas = {}, {}, {}
        if raiz is not None:
            for s in raiz.findall("w:style", NS):
                sid = s.get(w("styleId"))
                nombre = s.find("w:name", NS)
                nombres[sid] = (nombre.get(w("val")) if nombre is not None else sid or "").lower()
                b = s.find("w:basedOn", NS)
                if b is not None:
                    base[sid] = b.get(w("val"))
                # «List Bullet», «List Number»…: la numeración va en el propio estilo
                np_ = s.find("w:pPr/w:numPr", NS)
                if np_ is not None:
                    ni, nl = np_.find("w:numId", NS), np_.find("w:ilvl", NS)
                    if ni is not None and ni.get(w("val")) not in (None, "0"):
                        listas[sid] = (ni.get(w("val")), int(nl.get(w("val")) if nl is not None else 0))
        # la numeración de un estilo también vale para los que se basan en él
        self.listas_estilo = {}
        for sid in nombres:
            actual, vistos = sid, 0
            while actual and vistos < 8:
                if actual in listas:
                    self.listas_estilo[sid] = listas[actual]
                    break
                actual, vistos = base.get(actual), vistos + 1
        salida = {}
        for sid in nombres:
            actual, vistos = sid, 0
            while actual and vistos < 8:
                tipo = _tipo_estilo(nombres.get(actual, ""), actual)
                if tipo:
                    salida[sid] = tipo
                    break
                actual, vistos = base.get(actual), vistos + 1
        return salida

    def _numeracion(self, ruta):
        raiz = self.p.xml(ruta) if self.p.tiene(ruta) else None
        if raiz is None:
            return {}
        abstractos = {}
        for a in raiz.findall("w:abstractNum", NS):
            niveles = {}
            for lvl in a.findall("w:lvl", NS):
                fmt = lvl.find("w:numFmt", NS)
                niveles[lvl.get(w("ilvl"))] = fmt.get(w("val")) if fmt is not None else "decimal"
            abstractos[a.get(w("abstractNumId"))] = niveles
        salida = {}
        for n in raiz.findall("w:num", NS):
            a = n.find("w:abstractNumId", NS)
            if a is not None:
                salida[n.get(w("numId"))] = abstractos.get(a.get(w("val")), {})
        return salida

    # ---- página ----
    def pagina(self):
        pagina = {"tam": "A4", "orient": "v", "margen": "normal"}
        sect = self.doc.find(".//w:body/w:sectPr", NS)
        if sect is None:
            return pagina
        pg = sect.find("w:pgSz", NS)
        if pg is not None:
            try:
                ancho, alto = int(pg.get(w("w")) or 0), int(pg.get(w("h")) or 0)
            except ValueError:
                ancho = alto = 0
            if pg.get(w("orient")) == "landscape" or ancho > alto:
                pagina["orient"] = "h"
                ancho, alto = alto, ancho
            if abs(ancho - 12240) < 200:
                pagina["tam"] = "carta"
        mg = sect.find("w:pgMar", NS)
        if mg is not None:
            try:
                izq = int(mg.get(w("left")) or 1417)
            except ValueError:
                izq = 1417
            pagina["margen"] = "estrecho" if izq < 1000 else ("ancho" if izq > 1800 else "normal")
        return pagina

    # ---- cuerpo ----
    def html(self):
        cuerpo = self.doc.find("w:body", NS)
        partes = []
        self._bloques(cuerpo, partes)
        self._cerrar_listas(partes, -1)
        return re.sub(r"</pre><pre>", "\n", "".join(partes)) or "<p><br></p>"

    def _bloques(self, contenedor, partes):
        self.listas = getattr(self, "listas", [])      # pila de (numId, etiqueta)
        for el in contenedor:
            if el.tag == w("p"):
                self._parrafo(el, partes)
            elif el.tag == w("tbl"):
                self._cerrar_listas(partes, -1)
                partes.append(self._tabla(el))
            elif el.tag == w("sdt"):
                contenido = el.find("w:sdtContent", NS)
                if contenido is not None:
                    self._bloques(contenido, partes)
            elif el.tag in (w("ins"), w("customXml"), w("smartTag")):
                self._bloques(el, partes)

    def _cerrar_listas(self, partes, nivel):
        while len(self.listas) > nivel + 1:
            _, etq = self.listas.pop()
            partes.append(f"</li></{etq}>")

    def _parrafo(self, p, partes):
        ppr = p.find("w:pPr", NS)
        tipo, estilo, num = "p", [], None
        if ppr is not None:
            ps = ppr.find("w:pStyle", NS)
            if ps is not None:
                tipo = self.estilos.get(ps.get(w("val")), "p")
                num = self.listas_estilo.get(ps.get(w("val")))
            jc = ppr.find("w:jc", NS)
            if jc is not None:
                alin = {"center": "center", "right": "right", "end": "right", "both": "justify", "distribute": "justify"}.get(jc.get(w("val")))
                if alin:
                    estilo.append(f"text-align: {alin}")
            ind = ppr.find("w:ind", NS)
            np_ = ppr.find("w:numPr", NS)
            if ind is not None and np_ is None:
                try:
                    izq = int(ind.get(w("left")) or ind.get(w("start")) or 0)
                except ValueError:
                    izq = 0
                if izq >= 360:
                    estilo.append(f"margin-left: {min(10, round(izq / 720)) * 40}px")
            sp = ppr.find("w:spacing", NS)
            if sp is not None and sp.get(w("line")) and sp.get(w("lineRule"), "auto") == "auto":
                try:
                    interlineado = int(sp.get(w("line"))) / 240
                    if abs(interlineado - 1) > 0.05 and 0.8 <= interlineado <= 3:
                        estilo.append(f"line-height: {round(interlineado * 1.15, 2)}")
                except ValueError:
                    pass
            if np_ is not None:
                ni, nl = np_.find("w:numId", NS), np_.find("w:ilvl", NS)
                if ni is not None and ni.get(w("val")) == "0":
                    num = None              # numId 0: el párrafo quita la lista que le daba su estilo
                elif ni is not None:
                    num = (ni.get(w("val")), int(nl.get(w("val")) if nl is not None else 0))
                elif nl is not None and num:
                    num = (num[0], int(nl.get(w("val"))))

        contenido, salto = self._runs(p)
        atr = f' style="{_atr("; ".join(estilo))}"' if estilo else ""

        if num and tipo == "p":
            num_id, nivel = num
            nivel = min(nivel, 8)
            fmt = self.numeracion.get(num_id, {}).get(str(nivel), "decimal")
            etq = "ul" if fmt in ("bullet", "none") else "ol"
            # Mismo nivel → nuevo <li>; más hondo → lista dentro; menos → se cierran
            if len(self.listas) > nivel and self.listas[nivel][1] != etq:
                self._cerrar_listas(partes, nivel - 1)
            if len(self.listas) > nivel + 1:
                self._cerrar_listas(partes, nivel)
            if len(self.listas) == nivel + 1:
                partes.append("</li>")
            while len(self.listas) < nivel + 1:
                partes.append(f"<{etq}>")
                self.listas.append((num_id, etq))
            partes.append(f"<li{atr}>{contenido or '<br>'}")
        else:
            self._cerrar_listas(partes, -1)
            if tipo in ("titulo", "subtitulo"):
                partes.append(f'<p class="{tipo}"{atr}>{contenido or "<br>"}</p>')
            elif contenido or not salto:
                partes.append(f"<{tipo}{atr}>{contenido or '<br>'}</{tipo}>")
        if salto:
            self._cerrar_listas(partes, -1)
            partes.append('<hr class="salto-pagina">')

    def _runs(self, contenedor, enlace=None):
        """El HTML de lo que hay dentro de un párrafo y si trae un salto de página."""
        partes, salto = [], False
        for el in contenedor:
            if el.tag == w("r"):
                texto, s = self._run(el)
                salto = salto or s
                partes.append(texto)
            elif el.tag == w("hyperlink"):
                rid = el.get(f"{{{NS['r']}}}id")
                destino = self.rels.get(rid)
                href = destino[1] if destino and destino[2] else None
                dentro, s = self._runs(el)
                salto = salto or s
                if href and re.match(r"^(https?:|mailto:)", href, re.I):
                    partes.append(f'<a href="{_atr(href)}">{dentro}</a>')
                else:
                    partes.append(dentro)
            elif el.tag in (w("ins"), w("smartTag"), w("fldSimple"), w("customXml"), w("bdo"), w("dir")):
                dentro, s = self._runs(el)
                salto = salto or s
                partes.append(dentro)
            elif el.tag == w("sdt"):
                c = el.find("w:sdtContent", NS)
                if c is not None:
                    dentro, s = self._runs(c)
                    salto = salto or s
                    partes.append(dentro)
        return "".join(partes), salto

    def _run(self, r):
        rpr = r.find("w:rPr", NS)
        abre, cierra, estilo = [], [], []
        if rpr is not None:
            for etq, html_ in (("b", "strong"), ("i", "em"), ("strike", "s"), ("dstrike", "s")):
                if _verdad(rpr.find(f"w:{etq}", NS)):
                    abre.append(f"<{html_}>")
                    cierra.insert(0, f"</{html_}>")
            u = rpr.find("w:u", NS)
            if u is not None and u.get(w("val"), "single") != "none":
                abre.append("<u>")
                cierra.insert(0, "</u>")
            va = rpr.find("w:vertAlign", NS)
            if va is not None and va.get(w("val")) in ("superscript", "subscript"):
                etq = "sup" if va.get(w("val")) == "superscript" else "sub"
                abre.append(f"<{etq}>")
                cierra.insert(0, f"</{etq}>")
            color = rpr.find("w:color", NS)
            if color is not None and re.fullmatch(r"[0-9A-Fa-f]{6}", color.get(w("val"), "")) and color.get(w("val")) != "000000":
                estilo.append(f"color: #{color.get(w('val')).lower()}")
            fondo = None
            hl = rpr.find("w:highlight", NS)
            if hl is not None:
                fondo = RESALTADOS.get(hl.get(w("val")))
            shd = rpr.find("w:shd", NS)
            if not fondo and shd is not None and re.fullmatch(r"[0-9A-Fa-f]{6}", shd.get(w("fill"), "")) and shd.get(w("fill")).upper() != "FFFFFF":
                fondo = "#" + shd.get(w("fill")).lower()
            if fondo:
                estilo.append(f"background-color: {fondo}")
            sz = rpr.find("w:sz", NS)
            if sz is not None:
                try:
                    pt = int(sz.get(w("val"))) / 2
                    if pt != 11 and 4 <= pt <= 200:
                        estilo.append(f"font-size: {pt:g}pt")
                except (TypeError, ValueError):
                    pass
            rf = rpr.find("w:rFonts", NS)
            if rf is not None:
                fuente = rf.get(w("ascii")) or rf.get(w("hAnsi"))
                if fuente and FUENTES_SEGURAS.match(fuente) and fuente.lower() not in ("calibri", "aptos", "times new roman", "cambria"):
                    estilo.append(f"font-family: {fuente}")
        if estilo:
            abre.insert(0, f'<span style="{_atr("; ".join(estilo))}">')
            cierra.append("</span>")
        dentro, salto = [], False
        for el in r:
            if el.tag == w("t"):
                dentro.append(_esc(el.text or ""))
            elif el.tag == w("tab"):
                dentro.append("\t")
            elif el.tag in (w("br"), w("cr")):
                if el.get(w("type")) == "page":
                    salto = True
                else:
                    dentro.append("<br>")
            elif el.tag in (w("drawing"), w("pict"), w("object")):
                dentro.append(self._imagen(el))
            elif el.tag == w("noBreakHyphen"):
                dentro.append("‑")
            elif el.tag == w("sym"):
                try:
                    dentro.append(chr(int(el.get(w("char")) or "0", 16)))
                except ValueError:
                    pass
        texto = "".join(dentro)
        return ("".join(abre) + texto + "".join(cierra) if texto else ""), salto

    def _imagen(self, el):
        blip = el.find(".//a:blip", NS)
        rid = blip.get(f"{{{NS['r']}}}embed") if blip is not None else None
        if rid is None:
            img = el.find(".//v:imagedata", NS)
            rid = img.get(f"{{{NS['r']}}}id") if img is not None else None
        destino = self.rels.get(rid) if rid else None
        if not destino or destino[2]:
            return ""
        datos = self.p.bytes(destino[1])
        tipo = tipo_imagen(datos or b"")
        if not datos or not tipo or len(datos) > MAX_IMAGEN:
            return ""
        self.bytes_imagenes += len(datos)
        ancho = ""
        ext = el.find(".//wp:extent", NS)
        if ext is not None:
            try:
                px = round(int(ext.get("cx")) / 9525)
                if px > 0:
                    ancho = f' style="width: {min(px, 1200)}px"'
            except (TypeError, ValueError):
                pass
        return f'<img src="data:image/{tipo};base64,{base64.b64encode(datos).decode()}"{ancho} alt="">'

    def _tabla(self, tbl):
        filas = []
        pendientes = {}        # columna de la rejilla → celda que se extiende hacia abajo (vMerge)
        for tr in tbl.findall("w:tr", NS):
            fila, col = [], 0
            for tc in tr.findall("w:tc", NS):
                tcpr = tc.find("w:tcPr", NS)
                span, vmerge = 1, None
                if tcpr is not None:
                    gs = tcpr.find("w:gridSpan", NS)
                    if gs is not None:
                        try:
                            span = max(1, min(64, int(gs.get(w("val")))))
                        except (TypeError, ValueError):
                            pass
                    vm = tcpr.find("w:vMerge", NS)
                    if vm is not None:
                        vmerge = vm.get(w("val"), "continue")
                if vmerge == "continue" and col in pendientes:
                    pendientes[col]["rowspan"] += 1
                    col += span
                    continue
                partes = []
                guardadas = getattr(self, "listas", [])
                self.listas = []
                self._bloques(tc, partes)
                self._cerrar_listas(partes, -1)
                self.listas = guardadas
                interior = "".join(partes)
                # Una celda con un solo párrafo normal va sin <p>
                m = re.fullmatch(r"<p>(.*)</p>", interior, re.S)
                if m and "<p" not in m.group(1):
                    interior = m.group(1)
                celda = {"html": interior or "<br>", "colspan": span, "rowspan": 1}
                if vmerge == "restart":
                    pendientes[col] = celda
                else:
                    pendientes.pop(col, None)
                fila.append(celda)
                col += span
            filas.append(fila)
        salida = ["<table><tbody>"]
        for fila in filas:
            salida.append("<tr>")
            for c in fila:
                atr = (f' colspan="{c["colspan"]}"' if c["colspan"] > 1 else "") + (f' rowspan="{c["rowspan"]}"' if c["rowspan"] > 1 else "")
                salida.append(f"<td{atr}>{c['html']}</td>")
            salida.append("</tr>")
        salida.append("</tbody></table>")
        return "".join(salida)


def _tipo_estilo(nombre, sid):
    n = (nombre or "").lower().strip()
    s = (sid or "").lower()
    if n == "title" or s in ("title", "ttulo", "titulo"):
        return "titulo"
    if n == "subtitle" or s in ("subtitle", "subttulo", "subtitulo"):
        return "subtitulo"
    m = re.fullmatch(r"heading (\d)", n) or re.fullmatch(r"(?:heading|ttulo|titulo)(\d)", s)
    if m:
        return f"h{min(int(m.group(1)), 3)}"
    if n in ("quote", "intense quote") or s in ("quote", "cita", "intensequote", "citadestacada"):
        return "blockquote"
    if n in ("html preformatted", "code", "source code") or s in ("htmlpreformatted", "code"):
        return "pre"
    return None


def tipo_imagen(datos):
    if datos.startswith(b"\x89PNG"):
        return "png"
    if datos.startswith(b"\xff\xd8"):
        return "jpeg"
    if datos.startswith((b"GIF87a", b"GIF89a")):
        return "gif"
    if datos[:4] == b"RIFF" and datos[8:12] == b"WEBP":
        return "webp"
    return None


def importar(datos):
    lector = _Lector(datos)
    return {"v": 1, "html": lector.html(), "pagina": lector.pagina()}


# =====================================================================
#  texto sin formato y Markdown sencillo → stexto
# =====================================================================
def desde_texto(texto, markdown=False):
    lineas = texto.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    if not markdown:
        return {"v": 1, "html": "".join(f"<p>{_esc(l) or '<br>'}</p>" for l in lineas) or "<p><br></p>", "pagina": {}}
    partes, lista = [], None

    def en_linea(t):
        t = _esc(t)
        t = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", t)
        t = re.sub(r"(?<!\*)\*(?!\s)(.+?)(?<!\s)\*(?!\*)", r"<em>\1</em>", t)
        t = re.sub(r"`([^`]+)`", r"<code>\1</code>", t)
        t = re.sub(r"\[([^\]]+)\]\((https?://[^\s)]+)\)", lambda m: f'<a href="{m.group(2)}">{m.group(1)}</a>', t)
        return t

    for l in lineas:
        m_lista = re.match(r"^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$", l)
        if m_lista:
            etq = "ul" if m_lista.group(1) else "ol"
            if lista != etq:
                if lista:
                    partes.append(f"</{lista}>")
                partes.append(f"<{etq}>")
                lista = etq
            partes.append(f"<li>{en_linea(m_lista.group(3))}</li>")
            continue
        if lista:
            partes.append(f"</{lista}>")
            lista = None
        m = re.match(r"^(#{1,6})\s+(.*)$", l)
        if m:
            n = len(m.group(1))
            partes.append(f'<p class="titulo">{en_linea(m.group(2))}</p>' if n == 1 and not partes else f"<h{min(n, 3)}>{en_linea(m.group(2))}</h{min(n, 3)}>")
        elif l.startswith(">"):
            partes.append(f"<blockquote>{en_linea(l.lstrip('> '))}</blockquote>")
        elif re.fullmatch(r"\s*(-{3,}|\*{3,})\s*", l):
            partes.append("<hr>")
        elif l.strip():
            partes.append(f"<p>{en_linea(l)}</p>")
    if lista:
        partes.append(f"</{lista}>")
    return {"v": 1, "html": "".join(partes) or "<p><br></p>", "pagina": {}}


# =====================================================================
#  exportar
# =====================================================================
class _Nodo:
    __slots__ = ("etq", "atr", "hijos", "padre")

    def __init__(self, etq, atr=None, padre=None):
        self.etq, self.atr, self.hijos, self.padre = etq, dict(atr or {}), [], padre

    def estilo(self):
        salida = {}
        for parte in (self.atr.get("style") or "").split(";"):
            if ":" in parte:
                k, v = parte.split(":", 1)
                salida[k.strip().lower()] = v.strip()
        return salida

    def clases(self):
        return set((self.atr.get("class") or "").split())


VACIAS = {"br", "img", "hr", "col", "input", "meta", "link", "wbr"}


class _Arbol(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.raiz = _Nodo("raiz")
        self.actual = self.raiz

    def handle_starttag(self, tag, attrs):
        nodo = _Nodo(tag, {k: v or "" for k, v in attrs}, self.actual)
        self.actual.hijos.append(nodo)
        if tag not in VACIAS:
            self.actual = nodo

    def handle_startendtag(self, tag, attrs):
        self.actual.hijos.append(_Nodo(tag, {k: v or "" for k, v in attrs}, self.actual))

    def handle_endtag(self, tag):
        n = self.actual
        while n is not self.raiz and n.etq != tag:
            n = n.padre
        if n is not self.raiz:
            self.actual = n.padre

    def handle_data(self, data):
        self.actual.hijos.append(data)


def _color_hex(texto):
    texto = (texto or "").strip().lower()
    m = re.fullmatch(r"#([0-9a-f]{6})", texto)
    if m:
        return m.group(1).upper()
    m = re.fullmatch(r"#([0-9a-f])([0-9a-f])([0-9a-f])", texto)
    if m:
        return "".join(c * 2 for c in m.groups()).upper()
    m = re.fullmatch(r"rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)", texto)
    if m:
        if m.group(4) is not None and float(m.group(4)) == 0:
            return None
        return "".join(f"{min(255, int(x)):02X}" for x in m.groups()[:3])
    return None


def _pt(texto):
    m = re.fullmatch(r"([\d.]+)\s*(pt|px)?", (texto or "").strip())
    if not m:
        return None
    x = float(m.group(1))
    return x * 0.75 if m.group(2) == "px" else x


def medidas_imagen(datos):
    try:
        if datos.startswith(b"\x89PNG"):
            return struct.unpack(">II", datos[16:24])
        if datos.startswith((b"GIF87a", b"GIF89a")):
            return struct.unpack("<HH", datos[6:10])
        if datos.startswith(b"\xff\xd8"):
            i = 2
            while i < len(datos) - 9:
                if datos[i] != 0xFF:
                    i += 1
                    continue
                marca = datos[i + 1]
                if marca in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    alto, ancho = struct.unpack(">HH", datos[i + 5:i + 9])
                    return ancho, alto
                i += 2 + struct.unpack(">H", datos[i + 2:i + 4])[0]
        if datos[:4] == b"RIFF" and datos[8:12] == b"WEBP":
            if datos[12:16] == b"VP8X":
                return 1 + int.from_bytes(datos[24:27], "little"), 1 + int.from_bytes(datos[27:30], "little")
            if datos[12:16] == b"VP8 ":
                a, b = struct.unpack("<HH", datos[26:30])
                return a & 0x3FFF, b & 0x3FFF
    except (struct.error, IndexError):
        pass
    return 400, 300


class _Escritor:
    def __init__(self, pagina):
        self.pagina = pagina or {}
        self.rels = []           # (id, tipo, destino, externo)
        self.medios = {}         # nombre → bytes
        self.nums = []           # (numId, abstracto)
        self.dibujos = 0
        ancho, alto = PAGINAS.get(self.pagina.get("tam"), PAGINAS["A4"])
        if self.pagina.get("orient") == "h":
            ancho, alto = alto, ancho
        self.margen = MARGENES.get(self.pagina.get("margen"), MARGENES["normal"])
        self.ancho_util = ancho - 2 * self.margen
        self.ancho, self.alto = ancho, alto

    def rel(self, tipo, destino, externo=False):
        rid = f"rId{len(self.rels) + 10}"
        self.rels.append((rid, tipo, destino, externo))
        return rid

    # ---- texto ----
    def runs(self, nodo, fmt, salida):
        """Recorre lo que va dentro de un párrafo y escribe los <w:r>."""
        for h in nodo.hijos:
            if isinstance(h, str):
                if h:
                    salida.append(self.run_texto(h, fmt))
                continue
            etq = h.etq
            f = dict(fmt)
            if etq in ("strong", "b") or (etq in ("th",)):
                f["b"] = True
            elif etq in ("em", "i"):
                f["i"] = True
            elif etq == "u":
                f["u"] = True
            elif etq in ("s", "strike", "del"):
                f["s"] = True
            elif etq == "sup":
                f["va"] = "superscript"
            elif etq == "sub":
                f["va"] = "subscript"
            elif etq == "code":
                f["fuente"] = "DM Mono"
            elif etq == "br":
                salida.append("<w:r><w:br/></w:r>")
                continue
            elif etq == "img":
                salida.append(self.imagen(h))
                continue
            elif etq == "a":
                href = h.atr.get("href", "")
                if re.match(r"^(https?:|mailto:)", href, re.I):
                    rid = self.rel("hyperlink", href, externo=True)
                    dentro = []
                    f["enlace"] = True
                    self.runs(h, f, dentro)
                    salida.append(f'<w:hyperlink r:id="{rid}">{"".join(dentro)}</w:hyperlink>')
                    continue
            elif etq in ("ul", "ol", "table", "hr"):
                continue
            est = h.estilo()
            color = _color_hex(est.get("color"))
            if color:
                f["color"] = color
            fondo = _color_hex(est.get("background-color"))
            if fondo:
                f["fondo"] = fondo
            pt = _pt(est.get("font-size"))
            if pt:
                f["pt"] = pt
            fuente = (est.get("font-family") or "").split(",")[0].strip().strip("'\"")
            if fuente and FUENTES_SEGURAS.match(fuente):
                f["fuente"] = fuente
            if "bold" in est.get("font-weight", "") or est.get("font-weight", "").isdigit() and int(est["font-weight"]) >= 600:
                f["b"] = True
            if est.get("font-style") == "italic":
                f["i"] = True
            deco = est.get("text-decoration", "") + " " + est.get("text-decoration-line", "")
            if "underline" in deco:
                f["u"] = True
            if "line-through" in deco:
                f["s"] = True
            self.runs(h, f, salida)

    def rpr(self, f):
        p = []
        if f.get("enlace"):
            p.append('<w:rStyle w:val="Hyperlink"/>')
        if f.get("fuente"):
            n = escapar(f["fuente"])
            p.append(f'<w:rFonts w:ascii="{n}" w:hAnsi="{n}" w:cs="{n}"/>')
        if f.get("b"):
            p.append("<w:b/>")
        if f.get("i"):
            p.append("<w:i/>")
        if f.get("s"):
            p.append("<w:strike/>")
        if f.get("color"):
            p.append(f'<w:color w:val="{f["color"]}"/>')
        if f.get("pt"):
            p.append(f'<w:sz w:val="{max(2, round(f["pt"] * 2))}"/>')
        if f.get("fondo"):
            p.append(f'<w:shd w:val="clear" w:color="auto" w:fill="{f["fondo"]}"/>')
        if f.get("u"):
            p.append('<w:u w:val="single"/>')
        if f.get("va"):
            p.append(f'<w:vertAlign w:val="{f["va"]}"/>')
        return f"<w:rPr>{''.join(p)}</w:rPr>" if p else ""

    def run_texto(self, texto, f):
        partes = []
        for i, trozo in enumerate(texto.split("\t")):
            if i:
                partes.append("<w:tab/>")
            if trozo:
                partes.append(f'<w:t xml:space="preserve">{escapar(trozo)}</w:t>')
        return f"<w:r>{self.rpr(f)}{''.join(partes)}</w:r>" if partes else ""

    def imagen(self, nodo):
        m = re.fullmatch(r"data:image/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=\s]+)", nodo.atr.get("src", ""), re.S)
        if not m:
            return ""
        try:
            datos = base64.b64decode(m.group(2))
        except ValueError:
            return ""
        tipo = tipo_imagen(datos)
        if not tipo or tipo == "webp":
            # Word no abre WebP: se deja fuera antes que romper el documento
            return ""
        self.dibujos += 1
        nombre = f"imagen{self.dibujos}.{'jpeg' if tipo == 'jpeg' else tipo}"
        self.medios[nombre] = datos
        rid = self.rel("image", f"media/{nombre}")
        ancho_n, alto_n = medidas_imagen(datos)
        ancho = _pt(nodo.estilo().get("width") or "") or None
        px = (ancho / 0.75) if ancho else ancho_n
        maximo = self.ancho_util / 15            # twips → px
        px = min(px, maximo)
        alto_px = px * alto_n / max(ancho_n, 1)
        cx, cy = int(px * 9525), int(alto_px * 9525)
        n = self.dibujos
        return ('<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">'
                f'<wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="{n}" name="Imagen {n}"/>'
                '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
                '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
                '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
                f'<pic:nvPicPr><pic:cNvPr id="{n}" name="{nombre}"/><pic:cNvPicPr/></pic:nvPicPr>'
                f'<pic:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
                f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
                "</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>")

    # ---- bloques ----
    def ppr(self, nodo, estilo_w=None, num=None, extra=""):
        p = []
        if estilo_w:
            p.append(f'<w:pStyle w:val="{estilo_w}"/>')
        if num:
            p.append(f'<w:numPr><w:ilvl w:val="{num[1]}"/><w:numId w:val="{num[0]}"/></w:numPr>')
        p.append(extra)
        est = nodo.estilo() if nodo is not None else {}
        izq = re.fullmatch(r"(\d+)px", est.get("margin-left", "").strip())
        if izq and not num:
            p.append(f'<w:ind w:left="{int(izq.group(1)) * 18}"/>')
        alto = est.get("line-height", "")
        try:
            if alto and float(alto) > 0:
                p.append(f'<w:spacing w:line="{round(float(alto) / 1.15 * 240)}" w:lineRule="auto"/>')
        except ValueError:
            pass
        jc = {"center": "center", "right": "right", "justify": "both"}.get(est.get("text-align", ""))
        if jc:
            p.append(f'<w:jc w:val="{jc}"/>')
        contenido = "".join(p)
        return f"<w:pPr>{contenido}</w:pPr>" if contenido else ""

    def bloques(self, nodo, salida, nivel_lista=None):
        """Recorre los hijos de un contenedor de bloques. El texto suelto se junta en párrafos."""
        suelto = _Nodo("p")
        for h in nodo.hijos + [None]:
            es_bloque = h is not None and not isinstance(h, str) and h.etq in (
                "p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "ul", "ol", "table", "hr", "div", "li", "figure")
            if h is None or es_bloque:
                if any((isinstance(x, str) and x.strip()) or (not isinstance(x, str)) for x in suelto.hijos):
                    self.parrafo(suelto, salida)
                suelto = _Nodo("p")
                if h is not None:
                    self.bloque(h, salida)
            else:
                suelto.hijos.append(h)

    def bloque(self, n, salida):
        etq, clases = n.etq, n.clases()
        if etq == "p":
            estilo = "Title" if "titulo" in clases else ("Subtitle" if "subtitulo" in clases else None)
            self.parrafo(n, salida, estilo)
        elif etq in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self.parrafo(n, salida, f"Heading{min(int(etq[1]), 3)}")
        elif etq == "blockquote":
            if any(not isinstance(x, str) and x.etq in ("p", "ul", "ol") for x in n.hijos):
                for x in n.hijos:
                    if not isinstance(x, str) and x.etq == "p":
                        self.parrafo(x, salida, "Quote")
                    elif not isinstance(x, str):
                        self.bloque(x, salida)
            else:
                self.parrafo(n, salida, "Quote")
        elif etq == "pre":
            texto = "".join(_texto_plano(n))
            for linea in texto.split("\n"):
                salida.append(f'<w:p><w:pPr><w:pStyle w:val="Code"/></w:pPr>{self.run_texto(linea, {})}</w:p>')
        elif etq in ("ul", "ol"):
            self.lista(n, salida, 0, None)
        elif etq == "table":
            self.tabla(n, salida)
        elif etq == "hr":
            if "salto-pagina" in clases:
                salida.append('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
            else:
                salida.append('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFBFBF"/></w:pBdr></w:pPr></w:p>')
        else:     # div, figure, li suelto…
            self.bloques(n, salida)

    def parrafo(self, n, salida, estilo=None, num=None):
        runs = []
        self.runs(n, {}, runs)
        salida.append(f"<w:p>{self.ppr(n, estilo, num)}{''.join(runs)}</w:p>")

    def lista(self, n, salida, nivel, num_id):
        tareas = "tareas" in n.clases()
        if num_id is None or nivel == 0:
            abstracto = 0 if n.etq == "ul" else 1
            num_id = len(self.nums) + 1
            self.nums.append((num_id, abstracto))
        for li in n.hijos:
            if isinstance(li, str) or li.etq != "li":
                continue
            dentro = _Nodo("li", li.atr)
            for x in li.hijos:
                if not isinstance(x, str) and x.etq in ("ul", "ol"):
                    if dentro.hijos:
                        self._li(dentro, salida, nivel, num_id, tareas, li)
                        dentro = _Nodo("li", li.atr)
                    sub_abs = 0 if x.etq == "ul" else 1
                    sub_id = len(self.nums) + 1
                    self.nums.append((sub_id, sub_abs))
                    self.lista_anidada(x, salida, nivel + 1, sub_id)
                elif not isinstance(x, str) and x.etq == "p":
                    dentro.hijos.extend(x.hijos)
                else:
                    dentro.hijos.append(x)
            if dentro.hijos or not li.hijos:
                self._li(dentro, salida, nivel, num_id, tareas, li)

    def lista_anidada(self, n, salida, nivel, num_id):
        for li in n.hijos:
            if isinstance(li, str) or li.etq != "li":
                continue
            dentro = _Nodo("li", li.atr)
            for x in li.hijos:
                if not isinstance(x, str) and x.etq in ("ul", "ol"):
                    if dentro.hijos:
                        self._li(dentro, salida, nivel, num_id, False, li)
                        dentro = _Nodo("li", li.atr)
                    sub_id = len(self.nums) + 1
                    self.nums.append((sub_id, 0 if x.etq == "ul" else 1))
                    self.lista_anidada(x, salida, min(nivel + 1, 8), sub_id)
                else:
                    dentro.hijos.append(x)
            if dentro.hijos:
                self._li(dentro, salida, nivel, num_id, False, li)

    def _li(self, dentro, salida, nivel, num_id, tareas, li):
        if tareas:
            marca = "☑ " if "data-hecho" in li.atr else "☐ "
            dentro.hijos.insert(0, marca)
            self.parrafo(dentro, salida, "ListParagraph")
            return
        self.parrafo(dentro, salida, "ListParagraph", (num_id, min(nivel, 8)))

    def tabla(self, n, salida):
        filas = [tr for tr in _todos(n, "tr")]
        if not filas:
            return
        # Rejilla: quién ocupa cada hueco (para colspan y rowspan)
        ocupado = {}
        celdas = []                  # (fila, col, nodo, colspan, rowspan)
        for fi, tr in enumerate(filas):
            col = 0
            for td in [x for x in tr.hijos if not isinstance(x, str) and x.etq in ("td", "th")]:
                while (fi, col) in ocupado:
                    col += 1
                cs = _entero(td.atr.get("colspan"), 1, 64)
                rs = _entero(td.atr.get("rowspan"), 1, 500)
                celdas.append((fi, col, td, cs, rs))
                for a in range(fi, fi + rs):
                    for b in range(col, col + cs):
                        ocupado[(a, b)] = (fi, col)
                col += cs
        ncols = max((c for _, c in ocupado), default=0) + 1
        ancho = self.ancho_util // max(ncols, 1)
        salida.append('<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>'
                      + "".join(f'<w:{l} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>' for l in ("top", "left", "bottom", "right", "insideH", "insideV"))
                      + '</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>'
                      + "<w:tblGrid>" + "".join(f'<w:gridCol w:w="{ancho}"/>' for _ in range(ncols)) + "</w:tblGrid>")
        por_pos = {(f, c): (td, cs, rs) for f, c, td, cs, rs in celdas}
        for fi in range(len(filas)):
            salida.append("<w:tr>")
            col = 0
            while col < ncols:
                dueno = ocupado.get((fi, col))
                if dueno is None:
                    salida.append(f'<w:tc><w:tcPr><w:tcW w:w="{ancho}" w:type="dxa"/></w:tcPr><w:p/></w:tc>')
                    col += 1
                    continue
                td, cs, rs = por_pos[dueno]
                span = f'<w:gridSpan w:val="{cs}"/>' if cs > 1 else ""
                if dueno == (fi, col):
                    vm = '<w:vMerge w:val="restart"/>' if rs > 1 else ""
                    interior = []
                    if td.etq == "th":
                        envoltura = _Nodo("strong", padre=td)
                        envoltura.hijos = td.hijos
                        td = _Nodo("td")
                        td.hijos = [envoltura]
                    self.bloques(td, interior)
                    salida.append(f'<w:tc><w:tcPr><w:tcW w:w="{ancho * cs}" w:type="dxa"/>{span}{vm}</w:tcPr>{"".join(interior) or "<w:p/>"}</w:tc>')
                else:
                    salida.append(f'<w:tc><w:tcPr><w:tcW w:w="{ancho * cs}" w:type="dxa"/>{span}<w:vMerge/></w:tcPr><w:p/></w:tc>')
                col += cs
            salida.append("</w:tr>")
        salida.append("</w:tbl><w:p/>")


def _todos(n, etq):
    for h in n.hijos:
        if isinstance(h, str):
            continue
        if h.etq == etq:
            yield h
        elif h.etq in ("thead", "tbody", "tfoot"):
            yield from _todos(h, etq)


def _entero(texto, defecto, maximo):
    try:
        return max(1, min(maximo, int(texto)))
    except (TypeError, ValueError):
        return defecto


def _texto_plano(n):
    for h in n.hijos:
        if isinstance(h, str):
            yield h
        elif h.etq == "br":
            yield "\n"
        else:
            yield from _texto_plano(h)


def _estilos_xml():
    def estilo(sid, nombre, ppr="", rpr="", siguiente="Normal", base="Normal"):
        return (f'<w:style w:type="paragraph" w:styleId="{sid}"><w:name w:val="{nombre}"/><w:basedOn w:val="{base}"/>'
                f'<w:next w:val="{siguiente}"/><w:qFormat/><w:pPr>{ppr}</w:pPr><w:rPr>{rpr}</w:rPr></w:style>')
    titulo = '<w:rFonts w:ascii="Playfair Display" w:hAnsi="Playfair Display"/>'
    return (CABECERA + f'<w:styles xmlns:w="{W}">'
            '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="DM Sans" w:hAnsi="DM Sans" w:eastAsia="DM Sans" w:cs="DM Sans"/>'
            '<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="es-ES"/></w:rPr></w:rPrDefault>'
            '<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
            '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
            + estilo("Title", "Title", '<w:spacing w:after="120"/>', titulo + '<w:i/><w:sz w:val="56"/>')
            + estilo("Subtitle", "Subtitle", '<w:spacing w:after="240"/>', '<w:color w:val="666666"/><w:sz w:val="30"/>')
            + estilo("Heading1", "heading 1", '<w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/>', titulo + '<w:b/><w:sz w:val="40"/>')
            + estilo("Heading2", "heading 2", '<w:keepNext/><w:spacing w:before="280" w:after="100"/><w:outlineLvl w:val="1"/>', '<w:b/><w:sz w:val="30"/>')
            + estilo("Heading3", "heading 3", '<w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="2"/>', '<w:b/><w:sz w:val="26"/>')
            + estilo("Quote", "Quote", '<w:ind w:left="567"/><w:pBdr><w:left w:val="single" w:sz="18" w:space="12" w:color="9DB7D9"/></w:pBdr>', '<w:i/><w:color w:val="555555"/>')
            + estilo("Code", "Code", '<w:spacing w:after="0"/><w:shd w:val="clear" w:color="auto" w:fill="F2F4F7"/>', '<w:rFonts w:ascii="DM Mono" w:hAnsi="DM Mono"/><w:sz w:val="20"/>')
            + estilo("ListParagraph", "List Paragraph", '<w:spacing w:after="60"/><w:contextualSpacing/>')
            + '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1F5FAD"/><w:u w:val="single"/></w:rPr></w:style>'
            "</w:styles>")


def _numeracion_xml(nums):
    vinetas = ["•", "◦", "▪"] * 3
    formatos = ["decimal", "lowerLetter", "lowerRoman"] * 3
    def niveles(abstracto):
        x = []
        for i in range(9):
            sangria = 720 * (i + 1)
            if abstracto == 0:
                x.append(f'<w:lvl w:ilvl="{i}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="{vinetas[i]}"/>'
                         f'<w:lvlJc w:val="left"/><w:pPr><w:ind w:left="{sangria}" w:hanging="360"/></w:pPr></w:lvl>')
            else:
                x.append(f'<w:lvl w:ilvl="{i}"><w:start w:val="1"/><w:numFmt w:val="{formatos[i]}"/><w:lvlText w:val="%{i + 1}."/>'
                         f'<w:lvlJc w:val="left"/><w:pPr><w:ind w:left="{sangria}" w:hanging="360"/></w:pPr></w:lvl>')
        return "".join(x)
    abstractos = "".join(f'<w:abstractNum w:abstractNumId="{a}"><w:multiLevelType w:val="hybridMultilevel"/>{niveles(a)}</w:abstractNum>' for a in (0, 1))
    instancias = "".join(
        f'<w:num w:numId="{n}"><w:abstractNumId w:val="{a}"/>'
        + ("".join(f'<w:lvlOverride w:ilvl="{i}"><w:startOverride w:val="1"/></w:lvlOverride>' for i in range(9)) if a == 1 else "")
        + "</w:num>" for n, a in nums)
    return CABECERA + f'<w:numbering xmlns:w="{W}">{abstractos}{instancias}</w:numbering>'


def exportar(contenido, titulo="Documento"):
    arbol = _Arbol()
    arbol.feed(str(contenido.get("html") or ""))
    arbol.close()
    e = _Escritor(contenido.get("pagina"))
    cuerpo = []
    e.bloques(arbol.raiz, cuerpo)
    pie = e.rel("footer", "footer1.xml")
    orient = ' w:orient="landscape"' if e.pagina.get("orient") == "h" else ""
    sect = (f'<w:sectPr><w:footerReference w:type="default" r:id="{pie}"/><w:pgSz w:w="{e.ancho}" w:h="{e.alto}"{orient}/>'
            f'<w:pgMar w:top="{e.margen}" w:right="{e.margen}" w:bottom="{e.margen}" w:left="{e.margen}" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr>')
    documento = (CABECERA + f'<w:document xmlns:w="{W}" xmlns:r="{NS["r"]}" xmlns:wp="{NS["wp"]}" xmlns:a="{NS["a"]}" xmlns:pic="{NS["pic"]}">'
                 f'<w:body>{"".join(cuerpo) or "<w:p/>"}{sect}</w:body></w:document>')
    numeracion = _numeracion_xml(e.nums) if e.nums else None
    rels = ['<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>']
    if numeracion:
        rels.append('<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>')
    for rid, tipo, destino, externo in e.rels:
        modo = ' TargetMode="External"' if externo else ""
        rels.append(f'<Relationship Id="{rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{tipo}" Target="{escapar(destino)}"{modo}/>')
    piezas = {
        "word/document.xml": documento,
        "word/styles.xml": _estilos_xml(),
        "word/_rels/document.xml.rels": CABECERA + f'<Relationships xmlns="{NS["pr"]}">{"".join(rels)}</Relationships>',
        "word/footer1.xml": (CABECERA + f'<w:ftr xmlns:w="{W}"><w:p><w:pPr><w:jc w:val="center"/></w:pPr>'
                             '<w:r><w:rPr><w:color w:val="888888"/><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>'
                             '<w:r><w:rPr><w:color w:val="888888"/><w:sz w:val="18"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>'
                             '<w:r><w:rPr><w:color w:val="888888"/><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r>'
                             '<w:r><w:rPr><w:color w:val="888888"/><w:sz w:val="18"/></w:rPr><w:t>1</w:t></w:r>'
                             '<w:r><w:rPr><w:color w:val="888888"/><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>'),
        "docProps/core.xml": (CABECERA + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
                              'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + escapar(titulo) + "</dc:title></cp:coreProperties>"),
        "docProps/app.xml": (CABECERA + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
                             "<Application>soffice · stexto</Application></Properties>"),
        "_rels/.rels": (CABECERA + f'<Relationships xmlns="{NS["pr"]}">'
                        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
                        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
                        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>'
                        "</Relationships>"),
    }
    if numeracion:
        piezas["word/numbering.xml"] = numeracion
    tipos = {"png": "image/png", "jpeg": "image/jpeg", "gif": "image/gif"}
    for nombre, datos in e.medios.items():
        piezas[f"word/media/{nombre}"] = datos
    piezas["[Content_Types].xml"] = (
        CABECERA + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        + "".join(f'<Default Extension="{ext}" ContentType="{ct}"/>' for ext, ct in tipos.items())
        + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
        + ('<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' if numeracion else "")
        + '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
        '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
        "</Types>")
    return escribir_zip(piezas)


def a_texto(contenido):
    """El documento como texto sin formato (para .txt)."""
    arbol = _Arbol()
    arbol.feed(str(contenido.get("html") or ""))
    arbol.close()
    lineas = []

    def recorrer(n, prefijo=""):
        actual = []
        for h in n.hijos:
            if isinstance(h, str):
                actual.append(h)
            elif h.etq == "br":
                actual.append("\n")
            elif h.etq in ("p", "h1", "h2", "h3", "blockquote", "pre", "div", "tr", "hr", "table", "tbody", "thead"):
                if "".join(actual).strip():
                    lineas.append(prefijo + "".join(actual))
                actual = []
                recorrer(h, prefijo)
            elif h.etq in ("ul", "ol"):
                if "".join(actual).strip():
                    lineas.append(prefijo + "".join(actual))
                actual = []
                for i, li in enumerate(x for x in h.hijos if not isinstance(x, str) and x.etq == "li"):
                    marca = f"{i + 1}. " if h.etq == "ol" else "• "
                    sub = []
                    for x in li.hijos:
                        if isinstance(x, str):
                            sub.append(x)
                        elif x.etq not in ("ul", "ol"):
                            sub.extend(_texto_plano(x))
                    lineas.append(prefijo + marca + "".join(sub).strip())
                    for x in li.hijos:
                        if not isinstance(x, str) and x.etq in ("ul", "ol"):
                            recorrer(_envolver(x), prefijo + "    ")
            elif h.etq in ("td", "th"):
                actual.append("".join(_texto_plano(h)) + "\t")
            else:
                actual.extend(_texto_plano(h))
        if "".join(actual).strip():
            lineas.append(prefijo + "".join(actual).rstrip("\t"))

    recorrer(arbol.raiz)
    return "\n".join(lineas) + "\n"


def _envolver(nodo):
    caja = _Nodo("div")
    caja.hijos = [nodo]
    return caja
