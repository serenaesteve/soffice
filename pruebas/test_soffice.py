"""Pruebas del servidor de soffice y de la conversión a Excel y Word, contra un SBD local temporal.

    python3 -m unittest discover -s pruebas -t .
"""

import io
import json
import os
import shutil
import struct
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
import zipfile
import zlib
from pathlib import Path

os.environ.setdefault("SOFFICE_ITERACIONES", "1000")
os.environ.setdefault("SOFFICE_SILENCIO", "1")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import servidor  # noqa: E402
from api import ia  # noqa: E402
from api.ooxml import csvs, docx, formulas, xlsx  # noqa: E402
from pruebas import ollama_falso  # noqa: E402
from api.ooxml.paquete import ErrorArchivo  # noqa: E402


class Cliente:
    def __init__(self, base):
        self.base, self.cookies = base, {}

    def pedir(self, metodo, ruta, datos=None, cabecera=True, crudo=None, extra=None):
        cuerpo = json.dumps(datos).encode() if datos is not None else crudo
        req = urllib.request.Request(self.base + ruta, data=cuerpo, method=metodo)
        if cabecera:
            req.add_header("X-Soffice", "1")
        if datos is not None:
            req.add_header("Content-Type", "application/json")
        for k, v in (extra or {}).items():
            req.add_header(k, v)
        if self.cookies:
            req.add_header("Cookie", "; ".join(f"{k}={v}" for k, v in self.cookies.items()))
        try:
            r = urllib.request.urlopen(req)
            estado = r.status
        except urllib.error.HTTPError as err:
            r, estado = err, err.code
        for c in r.headers.get_all("Set-Cookie") or []:
            k, v = c.split(";")[0].split("=", 1)
            if v:
                self.cookies[k] = v
            else:
                self.cookies.pop(k, None)
        datos_r = r.read()
        self.cabeceras = r.headers
        try:
            return estado, json.loads(datos_r.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return estado, datos_r

    def importar(self, nombre, datos):
        return self.pedir("POST", "/api/importar", crudo=datos, extra={"X-Nombre": urllib.parse.quote(nombre), "Content-Type": "application/octet-stream"})


def png(ancho, alto):
    crudo = b"".join(b"\x00" + bytes([40, 120, 200]) * ancho for _ in range(alto))

    def trozo(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + trozo(b"IHDR", struct.pack(">IIBBBBB", ancho, alto, 8, 2, 0, 0, 0)) + trozo(b"IDAT", zlib.compress(crudo)) + trozo(b"IEND", b"")


HOJA = {"v": 1, "activa": 0, "hojas": [
    {"nombre": "Gastos", "cols": {"0": 150}, "filas": {"0": 32}, "unidas": ["A1:C1"], "celdas": {
        "A1": {"v": "Gastos de noviembre", "s": {"b": 1, "z": 14}},
        "A2": {"v": "Alquiler"}, "B2": {"v": 650, "s": {"n": {"t": "moneda", "d": 2, "s": "€"}}},
        "A3": {"v": "Luz"}, "B3": {"v": 85.4, "s": {"n": {"t": "moneda", "d": 2, "s": "€"}}},
        "A4": {"v": "Total", "s": {"b": 1, "f": "#d3efdb", "bd": {"a": 1}}}, "B4": {"v": "=SUMA(B2:B3)", "r": 735.4, "s": {"n": {"t": "moneda", "d": 2, "s": "€"}}},
        "C2": {"v": 46348, "s": {"n": {"t": "fecha"}}}, "C3": {"v": '=SI(B3>100;"alto";"bajo")', "r": "bajo"},
        "D2": {"v": "'=no es una fórmula"}, "D3": {"v": True}, "D4": {"v": 0.21, "s": {"n": {"t": "porcentaje", "d": 0}}},
    }},
    {"nombre": "Resumen", "celdas": {"A1": {"v": "=Gastos!B4*2", "r": 1470.8}, "A2": {"v": "=BUSCARV(\"Luz\";Gastos!A2:B3;2;FALSO)", "r": 85.4}}},
]}

TEXTO = {"v": 1, "pagina": {"tam": "A4", "orient": "v", "margen": "normal"}, "html": (
    '<p class="titulo">Informe</p><p class="subtitulo">Otoño</p><h1>Resumen</h1>'
    '<p style="text-align: justify">Texto con <strong>negrita</strong>, <em>cursiva</em>, <u>subrayado</u>, <s>tachado</s>, '
    '<span style="color: #c03060; font-size: 14pt">color</span> y <a href="https://ejemplo.org">enlace</a>.</p>'
    '<ul><li>Uno</li><li>Dos<ul><li>Dos y medio</li></ul></li></ul><ol><li>Primero</li><li>Segundo</li></ol>'
    '<ul class="tareas"><li data-hecho="">Hecha</li><li>Pendiente</li></ul><blockquote>Cita</blockquote>'
    '<table><tbody><tr><th>A</th><th colspan="2">B</th></tr><tr><td rowspan="2">x</td><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></tbody></table>'
    '<hr class="salto-pagina"><h2>Otra página</h2>'
    f'<p><img src="data:image/png;base64,{__import__("base64").b64encode(png(40, 20)).decode()}" style="width: 200px"></p>')}


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp(prefix="soffice-prueba-")
        cls.srv, cls.app, cls.bd = servidor.crear_servidor(cls.dir, puerto=0)
        cls.app.limite_registro = servidor.Limitador(1000, 3600)
        cls.hilo = threading.Thread(target=cls.srv.serve_forever, daemon=True)
        cls.hilo.start()
        cls.url = f"http://127.0.0.1:{cls.srv.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()
        cls.bd.cerrar()
        shutil.rmtree(cls.dir, ignore_errors=True)

    def cuenta(self, correo):
        c = Cliente(self.url)
        estado, r = c.pedir("POST", "/api/registro", {"correo": correo, "nombre": "Prueba", "contrasena": "contrasena-larga"})
        self.assertEqual(estado, 200, r)
        return c


class Cuentas(Base):
    def test_registro_entrar_salir(self):
        c = self.cuenta("ana@ejemplo.org")
        estado, r = c.pedir("GET", "/api/yo")
        self.assertEqual(r["usuario"]["correo"], "ana@ejemplo.org")
        self.assertEqual(r["usuario"]["usado"], 0)
        c.pedir("POST", "/api/salir")
        self.assertIsNone(c.pedir("GET", "/api/yo")[1]["usuario"])
        self.assertEqual(c.pedir("POST", "/api/entrar", {"correo": "ANA@ejemplo.org ", "contrasena": "mal"})[0], 401)
        self.assertEqual(c.pedir("POST", "/api/entrar", {"correo": "ANA@ejemplo.org ", "contrasena": "contrasena-larga"})[0], 200)
        self.assertEqual(c.pedir("POST", "/api/registro", {"correo": "ana@ejemplo.org", "nombre": "X", "contrasena": "contrasena-larga"})[0], 409)

    def test_sin_cabecera_no_cambia_nada(self):
        c = self.cuenta("bea@ejemplo.org")
        self.assertEqual(c.pedir("POST", "/api/archivos", {"tipo": "hoja"}, cabecera=False)[0], 403)

    def test_sin_cuenta(self):
        self.assertEqual(Cliente(self.url).pedir("GET", "/api/archivos")[0], 401)


class Archivos(Base):
    def test_crear_guardar_y_version(self):
        c = self.cuenta("carla@ejemplo.org")
        estado, r = c.pedir("POST", "/api/archivos", {"tipo": "hoja", "titulo": "  Mi   hoja ", "contenido": HOJA})
        self.assertEqual(estado, 200, r)
        aid = r["id"]
        estado, a = c.pedir("GET", f"/api/archivos/{aid}")
        self.assertEqual(a["titulo"], "Mi hoja")
        self.assertEqual(a["version"], 1)
        self.assertEqual(a["vista"]["filas"][1][1]["t"], "650,00 €")      # vista calculada en el servidor
        # guardar con la versión buena
        estado, r = c.pedir("PUT", f"/api/archivos/{aid}", {"contenido": HOJA, "vista": {"filas": []}, "version": 1})
        self.assertEqual((estado, r["version"]), (200, 2))
        # otra ventana con la versión vieja: conflicto
        estado, r = c.pedir("PUT", f"/api/archivos/{aid}", {"contenido": HOJA, "version": 1})
        self.assertEqual((estado, r["campo"], r["version"]), (409, "version", 2))
        estado, r = c.pedir("PUT", f"/api/archivos/{aid}", {"contenido": HOJA, "version": 1, "forzar": True})
        self.assertEqual(r["version"], 3)
        # el título y la estrella no cambian la versión
        estado, r = c.pedir("PUT", f"/api/archivos/{aid}", {"titulo": "Otra", "destacado": True})
        self.assertEqual(r["version"], 3)
        lista = c.pedir("GET", "/api/archivos")[1]
        self.assertEqual((lista[0]["titulo"], lista[0]["destacado"]), ("Otra", True))
        self.assertNotIn("contenido", lista[0])

    def test_contenido_mal(self):
        c = self.cuenta("dani@ejemplo.org")
        self.assertEqual(c.pedir("POST", "/api/archivos", {"tipo": "otro"})[0], 400)
        self.assertEqual(c.pedir("POST", "/api/archivos", {"tipo": "hoja", "contenido": {"hojas": []}})[0], 400)
        self.assertEqual(c.pedir("POST", "/api/archivos", {"tipo": "texto", "contenido": {"html": 5}})[0], 400)
        grande = {"v": 1, "html": "<p>" + "x" * (17 * 1024 * 1024) + "</p>"}
        self.assertEqual(c.pedir("POST", "/api/archivos", {"tipo": "texto", "contenido": grande})[0], 413)

    def test_papelera_y_copias(self):
        c = self.cuenta("eva@ejemplo.org")
        aid = c.pedir("POST", "/api/archivos", {"tipo": "texto", "titulo": "Carta", "contenido": TEXTO})[1]["id"]
        copia = c.pedir("POST", f"/api/archivos/{aid}/copia")[1]["id"]
        self.assertEqual(c.pedir("GET", f"/api/archivos/{copia}")[1]["titulo"], "Copia de Carta")
        self.assertEqual(c.pedir("DELETE", f"/api/archivos/{aid}")[0], 200)
        a = next(x for x in c.pedir("GET", "/api/archivos")[1] if x["id"] == aid)
        self.assertIsNotNone(a["papelera_en"])
        c.pedir("POST", f"/api/archivos/{aid}/restaurar")
        self.assertIsNone(next(x for x in c.pedir("GET", "/api/archivos")[1] if x["id"] == aid)["papelera_en"])
        c.pedir("DELETE", f"/api/archivos/{aid}")
        self.assertEqual(c.pedir("DELETE", "/api/papelera")[1]["borrados"], 1)
        self.assertEqual(c.pedir("GET", f"/api/archivos/{aid}")[0], 404)
        c.pedir("DELETE", f"/api/archivos/{copia}?definitivo=1")
        self.assertEqual(c.pedir("GET", "/api/archivos")[1], [])

    def test_cada_cuenta_ve_lo_suyo(self):
        a, b = self.cuenta("fran@ejemplo.org"), self.cuenta("gema@ejemplo.org")
        aid = a.pedir("POST", "/api/archivos", {"tipo": "hoja"})[1]["id"]
        self.assertEqual(b.pedir("GET", f"/api/archivos/{aid}")[0], 404)
        self.assertEqual(b.pedir("PUT", f"/api/archivos/{aid}", {"titulo": "mío"})[0], 404)
        self.assertEqual(b.pedir("DELETE", f"/api/archivos/{aid}")[0], 404)
        self.assertEqual(b.pedir("GET", f"/api/archivos/{aid}/exportar?formato=xlsx")[0], 404)
        self.assertEqual(b.pedir("GET", "/api/archivos")[1], [])

    def test_borrar_cuenta_borra_sus_archivos(self):
        c = self.cuenta("hugo@ejemplo.org")
        c.pedir("POST", "/api/archivos", {"tipo": "hoja"})
        self.assertEqual(c.pedir("DELETE", "/api/yo", {"contrasena": "mal"})[0], 401)
        self.assertEqual(c.pedir("DELETE", "/api/yo", {"contrasena": "contrasena-larga"})[0], 200)
        with self.bd.conexion() as con:
            self.assertEqual(con.valor("buscar archivos mostrar contar()"), 0)


class ImportarExportar(Base):
    def test_hoja_a_xlsx_y_vuelta(self):
        c = self.cuenta("ines@ejemplo.org")
        aid = c.pedir("POST", "/api/archivos", {"tipo": "hoja", "titulo": "Gastos: nov/2026", "contenido": HOJA})[1]["id"]
        estado, datos = c.pedir("GET", f"/api/archivos/{aid}/exportar?formato=xlsx")
        self.assertEqual(estado, 200)
        self.assertIn("spreadsheetml", c.cabeceras["Content-Type"])
        self.assertIn("Gastos nov2026.xlsx", urllib.parse.unquote(c.cabeceras["Content-Disposition"]))
        with zipfile.ZipFile(io.BytesIO(datos)) as z:
            hoja1 = z.read("xl/worksheets/sheet1.xml").decode()
            self.assertIn("<f>SUM(B2:B3)</f><v>735.4</v>", hoja1)
            self.assertIn("IF(B3&gt;100,&quot;alto&quot;,&quot;bajo&quot;)", hoja1)
            self.assertIn('<mergeCell ref="A1:C1"/>', hoja1)
            self.assertIn("Gastos!B4*2", z.read("xl/worksheets/sheet2.xml").decode())
            self.assertIn("VLOOKUP", z.read("xl/worksheets/sheet2.xml").decode())
        estado, r = c.importar("vuelta.xlsx", datos)
        self.assertEqual((estado, r["tipo"]), (200, "hoja"))
        vuelta = c.pedir("GET", f"/api/archivos/{r['id']}")[1]
        self.assertEqual(vuelta["titulo"], "vuelta")
        h = vuelta["contenido"]["hojas"][0]["celdas"]
        self.assertEqual(h["B4"]["v"], "=SUMA(B2:B3)")
        self.assertEqual(h["B4"]["r"], 735.4)
        self.assertEqual(h["B4"]["s"]["n"]["t"], "moneda")
        self.assertEqual(h["C3"]["v"], '=SI(B3>100;"alto";"bajo")')
        self.assertEqual(h["C2"]["s"]["n"]["t"], "fecha")
        self.assertEqual(h["D2"]["v"], "'=no es una fórmula")
        self.assertIs(h["D3"]["v"], True)
        self.assertEqual(h["A4"]["s"]["f"], "#d3efdb")
        self.assertEqual(h["A1"]["s"].get("b"), 1)
        self.assertEqual(vuelta["contenido"]["hojas"][0]["unidas"], ["A1:C1"])
        self.assertEqual(vuelta["contenido"]["hojas"][0]["cols"]["0"], 150)
        self.assertEqual(vuelta["contenido"]["hojas"][1]["celdas"]["A2"]["v"], '=BUSCARV("Luz";Gastos!A2:B3;2;FALSO)')

    def test_csv(self):
        c = self.cuenta("juan@ejemplo.org")
        estado, r = c.importar("datos.csv", "Nombre;Importe;Alta\nAna;1.234,5;03/02/2024\nLuis;=1+1;\n".encode("cp1252"))
        self.assertEqual(estado, 200, r)
        h = c.pedir("GET", f"/api/archivos/{r['id']}")[1]["contenido"]["hojas"][0]
        self.assertEqual(h["nombre"], "datos")
        self.assertEqual(h["celdas"]["B2"]["v"], 1234.5)
        self.assertEqual(h["celdas"]["C2"]["s"]["n"]["t"], "fecha")
        self.assertEqual(h["celdas"]["B3"]["v"], "'=1+1")
        estado, datos = c.pedir("GET", f"/api/archivos/{r['id']}/exportar?formato=csv")
        texto = datos.decode("utf-8-sig") if isinstance(datos, bytes) else str(datos)
        self.assertIn("Ana;1234,5;03/02/2024", texto)
        self.assertIn("Luis;'=1+1;", texto)              # neutralizado contra la inyección de fórmulas

    def test_texto_a_docx_y_vuelta(self):
        c = self.cuenta("lola@ejemplo.org")
        aid = c.pedir("POST", "/api/archivos", {"tipo": "texto", "titulo": "Informe", "contenido": TEXTO})[1]["id"]
        estado, datos = c.pedir("GET", f"/api/archivos/{aid}/exportar?formato=docx")
        self.assertEqual(estado, 200)
        with zipfile.ZipFile(io.BytesIO(datos)) as z:
            doc = z.read("word/document.xml").decode()
            self.assertIn('w:val="Title"', doc)
            self.assertIn('w:type="page"', doc)
            self.assertIn("<w:hyperlink", doc)
            self.assertIn("word/media/imagen1.png", z.namelist())
            self.assertIn("numbering.xml", "".join(z.namelist()))
        estado, r = c.importar("Informe.docx", datos)
        self.assertEqual(estado, 200, r)
        html = c.pedir("GET", f"/api/archivos/{r['id']}")[1]["contenido"]["html"]
        for trozo in ('<p class="titulo">Informe</p>', "<h1>Resumen</h1>", "<strong>negrita</strong>", "<em>cursiva</em>",
                      '<a href="https://ejemplo.org">enlace</a>', "<ul><li>Uno</li><li>Dos<ul><li>Dos y medio</li></ul></li></ul>",
                      "<ol><li>Primero</li><li>Segundo</li></ol>", "<blockquote>Cita</blockquote>", 'colspan="2"', 'rowspan="2"',
                      '<hr class="salto-pagina">', "<h2>Otra página</h2>", "data:image/png;base64,", "color: #c03060", "font-size: 14pt"):
            self.assertIn(trozo, html)
        estado, datos = c.pedir("GET", f"/api/archivos/{aid}/exportar?formato=txt")
        self.assertIn("• Uno", datos.decode() if isinstance(datos, bytes) else datos)

    def test_texto_y_markdown(self):
        c = self.cuenta("mar@ejemplo.org")
        r = c.importar("notas.md", "# Notas\n\nUn **dato** y [un enlace](https://ejemplo.org)\n\n- uno\n- dos\n".encode())[1]
        html = c.pedir("GET", f"/api/archivos/{r['id']}")[1]["contenido"]["html"]
        self.assertIn('<p class="titulo">Notas</p>', html)
        self.assertIn("<strong>dato</strong>", html)
        self.assertIn("<ul><li>uno</li><li>dos</li></ul>", html)
        r = c.importar("hola.txt", "<script>alert(1)</script>\nLínea 2".encode())[1]
        html = c.pedir("GET", f"/api/archivos/{r['id']}")[1]["contenido"]["html"]
        self.assertIn("&lt;script&gt;", html)

    def test_archivos_malos(self):
        c = self.cuenta("nico@ejemplo.org")
        self.assertEqual(c.importar("nada.xlsx", b"esto no es un zip")[0], 422)
        self.assertEqual(c.importar("viejo.xls", b"\xd0\xcf\x11\xe0")[0], 415)
        self.assertEqual(c.importar("foto.png", png(2, 2))[0], 415)
        self.assertEqual(c.importar("vacio.csv", b"")[0], 400)
        # XML con entidades (ataque «billion laughs»)
        trampa = io.BytesIO()
        with zipfile.ZipFile(trampa, "w") as z:
            z.writestr("[Content_Types].xml", "<Types/>")
            z.writestr("word/document.xml", '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]><x>&a;</x>')
        self.assertEqual(c.importar("trampa.docx", trampa.getvalue())[0], 422)
        # bomba zip: mucho una vez descomprimido
        bomba = io.BytesIO()
        with zipfile.ZipFile(bomba, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("xl/workbook.xml", b"\x00" * (200 * 1024 * 1024))
        self.assertLess(len(bomba.getvalue()), 1024 * 1024)
        self.assertEqual(c.importar("bomba.xlsx", bomba.getvalue())[0], 422)


class EjemplosExternos(Base):
    """Archivos hechos con otros programas (pruebas/ejemplos, creados con openpyxl y python-docx)."""

    EJEMPLOS = Path(__file__).resolve().parent / "ejemplos"

    def test_xlsx_de_otro_programa(self):
        c = self.cuenta("olga@ejemplo.org")
        estado, r = c.importar("ventas.xlsx", (self.EJEMPLOS / "ventas.xlsx").read_bytes())
        self.assertEqual(estado, 200, r)
        libro = c.pedir("GET", f"/api/archivos/{r['id']}")[1]["contenido"]
        self.assertEqual([h["nombre"] for h in libro["hojas"]], ["Ventas 2026", "Resumen"])
        h = libro["hojas"][0]
        self.assertEqual(h["unidas"], ["A1:E1"])
        self.assertEqual(h["celdas"]["D9"]["v"], "=SUMA(D4:D7)")
        self.assertEqual(h["celdas"]["D11"]["v"], "=INDICE(A4:A7;COINCIDIR(MAX(C4:C7);C4:C7;0))")
        self.assertEqual(h["celdas"]["D12"]["v"], '=SI(CONTAR.SI(C4:C7;">100")>0;"Sí";"No")')
        self.assertEqual(h["celdas"]["C4"]["s"]["n"]["t"], "moneda")
        self.assertEqual(h["celdas"]["E4"]["s"]["n"]["t"], "fecha")
        self.assertEqual(h["celdas"]["B3"]["s"]["f"], "#4472c4")
        self.assertEqual(libro["hojas"][1]["celdas"]["B1"]["v"], "='Ventas 2026'!D9*1,21")

    def test_docx_de_otro_programa(self):
        c = self.cuenta("pablo@ejemplo.org")
        estado, r = c.importar("memoria.docx", (self.EJEMPLOS / "memoria.docx").read_bytes())
        self.assertEqual(estado, 200, r)
        html = c.pedir("GET", f"/api/archivos/{r['id']}")[1]["contenido"]["html"]
        for trozo in ('<p class="titulo">Memoria del proyecto</p>', "<h1>Objetivos</h1>", "<ul><li>Leer los estilos</li>",
                      "<ol><li>Primero</li><li>Segundo</li></ol>", "<blockquote>Una cita importante.</blockquote>",
                      'colspan="2"', '<hr class="salto-pagina">', "data:image/png;base64,"):
            self.assertIn(trozo, html)

    def test_csv_de_excel(self):
        c = self.cuenta("quim@ejemplo.org")
        r = c.importar("datos.csv", (self.EJEMPLOS / "datos.csv").read_bytes())[1]
        h = c.pedir("GET", f"/api/archivos/{r['id']}")[1]["contenido"]["hojas"][0]["celdas"]
        self.assertEqual((h["B2"]["v"], h["C4"]["s"]["n"]["t"]), (31, "fecha"))


class Marea(Base):
    """La IA, contra un Ollama de mentira (pruebas/ollama_falso.py) que responde al instante."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.ollama, url = ollama_falso.arrancar()
        cls.app.marea = ia.Marea(url, ollama_falso.MODELO, usos_dia=12)

    @classmethod
    def tearDownClass(cls):
        cls.ollama.shutdown()
        super().tearDownClass()

    def pedir(self, c, accion, datos):
        estado, r = c.pedir("POST", f"/api/ia/{accion}", datos)
        if estado != 200:
            return estado, r, []
        eventos = [r] if isinstance(r, dict) else [json.loads(l) for l in r.decode().splitlines() if l.strip()]
        return estado, eventos[-1], eventos

    def test_formulas(self):
        c = self.cuenta("rita@ejemplo.org")
        self.assertTrue(c.pedir("GET", "/api/ia")[1]["activa"])
        tabla = {"desde": 2, "hasta": 6, "columnas": [{"letra": "A", "titulo": "Concepto", "tipo": "texto", "ejemplos": ["Ocio"]}, {"letra": "C", "titulo": "Real", "tipo": "moneda"}], "celda": "E2"}
        estado, fin, eventos = self.pedir(c, "formula", {"peticion": "media de lo real de Ocio", "tabla": tabla})
        self.assertEqual(fin["tipo"], "fin", fin)
        self.assertEqual(fin["formula"], '=PROMEDIO.SI(A2:A6;"Ocio";C2:C6)')       # en inglés de Marea → en español
        self.assertEqual(fin["formula_en"], '=AVERAGEIF(A2:A6,"Ocio",C2:C6)')
        self.assertIn("pensando", [e["tipo"] for e in eventos])
        self.assertGreater(sum(1 for e in eventos if e["tipo"] == "texto"), 3)      # llega en trozos
        fin = self.pedir(c, "arreglar", {"formula": "=B2/C2", "error": "#¡DIV/0!", "valores": [{"ref": "C2", "valor": "0"}]})[1]
        self.assertEqual(fin["formula"], "=SI.ERROR(B2/C2;0)")
        fin = self.pedir(c, "explicar", {"formula": "=SUMA(C2:C6)"})[1]
        self.assertIn("Suma", fin["texto"])
        fin = self.pedir(c, "explicar", {"formula": "no es fórmula"})[1]
        self.assertEqual(fin["tipo"], "error")
        fin = self.pedir(c, "formula", {"peticion": "  ", "tabla": tabla})[1]
        self.assertEqual(fin["tipo"], "error")

    def test_textos(self):
        c = self.cuenta("sara@ejemplo.org")
        for modo, esperado in (("formal", "Texto reescrito"), ("corregir", "corregido"), ("resumir", "En resumen"), ("continuar", "siguió")):
            fin = self.pedir(c, "reescribir", {"texto": "Hola, esto es una prueba.", "modo": modo})[1]
            self.assertIn(esperado, fin.get("texto", ""), (modo, fin))
        self.assertEqual(self.pedir(c, "reescribir", {"texto": "Hola", "modo": "inventado"})[1]["tipo"], "error")
        self.assertEqual(self.pedir(c, "reescribir", {"texto": "x" * 9000, "modo": "claro"})[1]["tipo"], "error")

    def test_crear_tabla_e_informe(self):
        c = self.cuenta("tere@ejemplo.org")
        fin = self.pedir(c, "crear", {"tipo": "hoja", "peticion": "gastos de un viaje"})[1]
        self.assertEqual((fin["tipo"], fin["archivo"], fin["titulo"]), ("fin", "hoja", "Gastos del viaje"))
        h = c.pedir("GET", f"/api/archivos/{fin['id']}")[1]["contenido"]["hojas"][0]["celdas"]
        self.assertEqual(h["A1"]["v"], "Gastos del viaje")
        self.assertEqual(h["B3"]["s"]["b"], 1)                                    # cabecera
        self.assertEqual((h["B5"]["v"], h["B5"]["s"]["n"]["t"]), (240.5, "moneda"))
        self.assertEqual(h["C4"]["s"]["n"]["t"], "fecha")
        self.assertEqual(h["B8"]["v"], "=SUMA(B4:B6)")                            # el total lo pone soffice
        fin = self.pedir(c, "crear", {"tipo": "texto", "peticion": "una carta"})[1]
        html = c.pedir("GET", f"/api/archivos/{fin['id']}")[1]["contenido"]["html"]
        self.assertIn('<p class="titulo">Carta de prueba</p>', html)
        self.assertIn("<h2>Saludo</h2>", html)
        self.assertIn("<ul><li>Un punto</li>", html)
        fin = self.pedir(c, "tabla", {"texto": "Ana sacó un 8,5, Luis un 6 y Marta un 9."})[1]
        notas = c.pedir("GET", f"/api/archivos/{fin['id']}")[1]["contenido"]["hojas"][0]["celdas"]
        self.assertEqual((notas["A4"]["v"], notas["B4"]["v"]), ("Ana", 8.5))
        tabla = {"v": 1, "hojas": [{"nombre": "Gastos", "celdas": {
            "A1": {"v": "Concepto"}, "B1": {"v": "Importe"}, "A2": {"v": "Alquiler"}, "B2": {"v": 650, "s": {"n": {"t": "moneda", "d": 2, "s": "€"}}},
            "A3": {"v": "Luz"}, "B3": {"v": 85.4, "s": {"n": {"t": "moneda", "d": 2, "s": "€"}}}, "A4": {"v": "Ocio"}, "B4": {"v": 120, "s": {"n": {"t": "moneda", "d": 2, "s": "€"}}}}}]}
        hoja = c.pedir("POST", "/api/archivos", {"tipo": "hoja", "titulo": "Gastos", "contenido": tabla})[1]["id"]
        fin = self.pedir(c, "informe", {"id": hoja})[1]
        self.assertEqual((fin["tipo"], fin["archivo"]), ("fin", "texto"), fin)
        html = c.pedir("GET", f"/api/archivos/{fin['id']}")[1]["contenido"]["html"]
        for trozo in ('<p class="titulo">Informe: Gastos</p>', "<h2>Resumen</h2>", "<strong>alquiler</strong>", "<h2>Las cifras</h2>", "<h2>Los datos</h2>",
                      "<td>Importe</td><td>855,40 €</td><td>285,13 €</td><td>85,40 € (Luz)</td><td>650,00 € (Alquiler)</td>", "<th>Concepto</th><th>Importe</th>", "Redactado con Marea"):
            self.assertIn(trozo, html)
        texto = c.pedir("POST", "/api/archivos", {"tipo": "texto"})[1]["id"]
        self.assertEqual(self.pedir(c, "informe", {"id": texto})[1]["tipo"], "error")

    def test_limites_y_permisos(self):
        c = self.cuenta("ursula@ejemplo.org")
        self.assertEqual(c.pedir("POST", "/api/ia/formula", {"peticion": "x"}, cabecera=False)[0], 403)
        self.assertEqual(Cliente(self.url).pedir("POST", "/api/ia/formula", {"peticion": "x"})[0], 401)
        self.assertEqual(c.pedir("POST", "/api/ia/inventada", {})[0], 404)
        for _ in range(12):
            self.pedir(c, "reescribir", {"texto": "Hola", "modo": "corregir"})
        self.assertEqual(c.pedir("GET", "/api/ia")[1]["quedan"], 0)
        estado, r = c.pedir("POST", "/api/ia/reescribir", {"texto": "Hola", "modo": "corregir"})
        self.assertEqual(estado, 429)
        self.assertIn("Mañana", r["error"])
        marea, self.app.marea = self.app.marea, None
        try:
            self.assertFalse(c.pedir("GET", "/api/ia")[1]["activa"])
            self.assertEqual(c.pedir("POST", "/api/ia/formula", {"peticion": "x"})[0], 503)
        finally:
            self.app.marea = marea

    def test_lectores(self):
        self.assertEqual(ia.leer_formula("```\nFORMULA: =SUM(A1:A3\nEXPLICACION: Suma.\n```"), ("=SUM(A1:A3)", "Suma."))
        self.assertEqual(ia.leer_formula("La fórmula es:\n=MAX(B2:B9)")[0], "=MAX(B2:B9)")
        with self.assertRaises(ia.ErrorIa):
            ia.construir_hoja("No sé hacer eso.")
        titulo, contenido = ia.construir_hoja("TITULO: T\nCOLUMNAS: Nombre | Precio\nFILA: =peligro | 1.250,5\nFILA: B | 3")
        celdas = contenido["hojas"][0]["celdas"]
        self.assertEqual(celdas["A4"]["v"], "'=peligro")        # un texto que empieza por = no se vuelve fórmula
        self.assertEqual(celdas["B4"]["v"], 1250.5)


class Formulas(unittest.TestCase):
    def test_traduccion(self):
        for es, en in [("=SUMA(A1:A3;1,5)", "SUM(A1:A3,1.5)"), ('=SI(Hoja2!B2>0;"a;b";FALSO)', 'IF(Hoja2!B2>0,"a;b",FALSE)'),
                       ("=BUSCARX(A1;'Mi hoja'!A:A;B:B)", "_xlfn.XLOOKUP(A1,'Mi hoja'!A:A,B:B)"), ("=CONTAR.SI.CONJUNTO(A:A;\">5\")", 'COUNTIFS(A:A,">5")'),
                       ("=LOG10(100)+AÑO(HOY())", "LOG10(100)+YEAR(TODAY())"), ("=#¡DIV/0!", "#DIV/0!")]:
            self.assertEqual(formulas.a_xlsx(es), en)
            self.assertEqual(formulas.de_xlsx(en), es)

    def test_compartidas(self):
        self.assertEqual(formulas.mover("SUM(A1:$B$2)+C3*Hoja2!D4", 2, 1), "SUM(B3:$B$2)+D5*Hoja2!E6")
        self.assertEqual(formulas.mover("A1", -1, 0), "#REF!")

    def test_formatos(self):
        self.assertEqual(xlsx.clasificar('#,##0.00 "€"'), {"t": "moneda", "d": 2, "m": 1, "s": "€"})
        self.assertEqual(xlsx.clasificar("0.0%"), {"t": "porcentaje", "d": 1})
        self.assertEqual(xlsx.clasificar("dd/mm/yyyy"), {"t": "fecha"})
        self.assertEqual(xlsx.clasificar("General"), None)
        self.assertEqual(xlsx.codigo_de({"t": "moneda", "d": 2, "s": "€"}), '#,##0.00\\ "€"')

    def test_nombres_de_hoja(self):
        self.assertEqual(xlsx.nombres_validos([{"nombre": "a/b"}, {"nombre": "AB"}, {"nombre": ""}]), ["ab", "AB (2)", "Hoja3"])


class Estaticos(Base):
    def pedir(self, ruta):
        try:
            r = urllib.request.urlopen(self.url + ruta)
            return r.status, r.read(), r.headers
        except urllib.error.HTTPError as err:
            return err.code, err.read(), err.headers

    def test_paginas(self):
        estado, cuerpo, cab = self.pedir("/h/12")
        self.assertEqual(estado, 200)
        self.assertIn(b"/js/hoja/app.js", cuerpo)
        self.assertIn("frame-ancestors 'none'", cab["Content-Security-Policy"])
        self.assertIn(b"/js/texto/app.js", self.pedir("/t/3")[1])
        self.assertEqual(self.pedir("/js/hoja/nombres.js")[0], 200)

    def test_no_sale_de_web(self):
        for ruta in ("/../servidor.py", "/%2e%2e/servidor.py", "/css/../../servidor.py", "/datos/soffice.base", "/api_/x"):
            self.assertEqual(self.pedir(ruta)[0], 404, ruta)


class CuentaComun(unittest.TestCase):
    """Una sola cuenta para soffice, sforms y scloud: soffice reparte códigos de un solo uso."""

    CLAVES = {"sforms": "clave-de-sforms-de-prueba", "scloud": "clave-de-scloud-de-prueba"}

    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp(prefix="soffice-suite-")
        suite = servidor.Suite(config={"publica": "https://soffice.ejemplo.org", "apps": {
            app: {"secreto": clave, "publica": f"https://{app}.ejemplo.org", "interna": "http://127.0.0.1:9"}
            for app, clave in cls.CLAVES.items()}})
        cls.srv, cls.app, cls.bd = servidor.crear_servidor(cls.dir, puerto=0, suite=suite)
        cls.app.limite_registro = servidor.Limitador(1000, 3600)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.url = f"http://127.0.0.1:{cls.srv.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()
        cls.bd.cerrar()
        shutil.rmtree(cls.dir, ignore_errors=True)

    def ir(self, ruta, cookies=None):
        """GET sin seguir la redirección: devuelve (estado, Location)."""
        import http.client
        con = http.client.HTTPConnection("127.0.0.1", self.srv.server_address[1], timeout=5)
        con.request("GET", ruta, headers={"Cookie": "; ".join(f"{k}={v}" for k, v in (cookies or {}).items())})
        r = con.getresponse()
        r.read()
        con.close()
        return r.status, r.getheader("Location") or ""

    def interna(self, ruta, datos, app="sforms", clave=None):
        c = Cliente(self.url)
        return c.pedir("POST", ruta, datos, cabecera=False,
                       extra={"X-Suite-App": app, "X-Suite-Secreto": clave if clave is not None else self.CLAVES[app]})

    def codigo(self, cookies, app="sforms"):
        estado, destino = self.ir(f"/sso/autorizar?app={app}&estado=abc", cookies)
        self.assertIn(estado, (302, 303))
        partes = urllib.parse.urlsplit(destino)
        self.assertEqual(f"{partes.scheme}://{partes.netloc}{partes.path}", f"https://{app}.ejemplo.org/sso/vuelta")
        q = urllib.parse.parse_qs(partes.query)
        self.assertEqual(q["estado"], ["abc"])
        return q["codigo"][0]

    def test_sin_sesion(self):
        _, destino = self.ir("/sso/autorizar?app=sforms&estado=xyz&silencioso=1")
        self.assertTrue(destino.startswith("https://sforms.ejemplo.org/sso/vuelta?"))
        self.assertIn("error=sin_sesion", destino)
        _, destino = self.ir("/sso/autorizar?app=scloud&estado=xyz")
        self.assertTrue(destino.startswith("/#/entrar?"))
        self.assertIn(urllib.parse.quote("/sso/autorizar?app=scloud&estado=xyz", safe=""), destino)
        _, destino = self.ir("/sso/autorizar?app=scloud&estado=xyz&registro=1")
        self.assertTrue(destino.startswith("/#/registro?"))
        # una web que no está conectada no recibe nada
        self.assertEqual(self.ir("/sso/autorizar?app=otra&estado=xyz")[1], "/")

    def test_codigo_de_un_solo_uso(self):
        c = Cliente(self.url)
        self.assertEqual(c.pedir("POST", "/api/registro", {"correo": "luz@ejemplo.org", "nombre": "Luz", "contrasena": "contrasena-larga"})[0], 200)
        codigo = self.codigo(c.cookies)
        # sin clave, o con la de otra web, no se canjea (y el código sigue valiendo para la suya)
        self.assertEqual(self.interna("/api/sso/canjear", {"codigo": codigo}, clave="mala")[0], 403)
        self.assertEqual(self.interna("/api/sso/canjear", {"codigo": codigo}, app="scloud")[0], 400)
        codigo = self.codigo(c.cookies)
        estado, quien = self.interna("/api/sso/canjear", {"codigo": codigo})
        self.assertEqual(estado, 200, quien)
        self.assertEqual((quien["correo"], quien["nombre"]), ("luz@ejemplo.org", "Luz"))
        self.assertEqual(len(quien["sso"]), 32)
        self.assertNotIn("contrasena", json.dumps(quien))
        self.assertEqual(self.interna("/api/sso/canjear", {"codigo": codigo})[0], 400)
        # el mismo sso siempre, también para la otra web
        self.assertEqual(self.interna("/api/sso/canjear", {"codigo": self.codigo(c.cookies, "scloud")}, app="scloud")[1]["sso"], quien["sso"])

    def test_llamadas_internas_con_clave(self):
        c = Cliente(self.url)
        c.pedir("POST", "/api/registro", {"correo": "sol@ejemplo.org", "nombre": "Sol", "contrasena": "contrasena-larga"})
        sso = self.interna("/api/sso/canjear", {"codigo": self.codigo(c.cookies, "scloud")}, app="scloud")[1]["sso"]
        csv = "Producto;Precio\nPan;1,2\n".encode()
        ruta = "/api/sso/importar?" + urllib.parse.urlencode({"sso": sso, "nombre": "precios.csv", "origen": 7, "ruta": "/docs/precios.csv"})
        estado, _ = Cliente(self.url).pedir("POST", ruta, cabecera=False, crudo=csv)
        self.assertEqual(estado, 403)
        estado, r = Cliente(self.url).pedir("POST", ruta, cabecera=False, crudo=csv,
                                            extra={"X-Suite-App": "scloud", "X-Suite-Secreto": self.CLAVES["scloud"]})
        self.assertEqual(estado, 200, r)
        self.assertTrue(r["url"].startswith("https://soffice.ejemplo.org/h/"))
        _, lista = c.pedir("GET", "/api/archivos")
        self.assertEqual(lista[0]["origen"]["app"], "scloud")
        # un sso que no existe
        ruta = "/api/sso/importar?" + urllib.parse.urlencode({"sso": "x" * 32, "nombre": "a.csv"})
        self.assertEqual(Cliente(self.url).pedir("POST", ruta, cabecera=False, crudo=csv,
                                                 extra={"X-Suite-App": "scloud", "X-Suite-Secreto": self.CLAVES["scloud"]})[0], 404)

    def test_salir_solo_a_nuestras_webs(self):
        self.assertEqual(self.ir("/sso/salir?volver=https://sforms.ejemplo.org/")[1], "https://sforms.ejemplo.org/")
        self.assertEqual(self.ir("/sso/salir?volver=https://sforms.ejemplo.org.malo.com/")[1], "/")
        self.assertEqual(self.ir("/sso/salir?volver=https://malo.com/")[1], "/")

    def test_menu_comun(self):
        _, r = Cliente(self.url).pedir("GET", "/api/suite")
        self.assertEqual(r, {"activa": True, "enlaces": {"soffice": "https://soffice.ejemplo.org",
                                                         "sforms": "https://sforms.ejemplo.org", "scloud": "https://scloud.ejemplo.org"}})


if __name__ == "__main__":
    unittest.main()
