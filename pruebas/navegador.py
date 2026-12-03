"""Prueba de punta a punta en un navegador de verdad (Chromium con Playwright).

    python pruebas/navegador.py [carpeta-capturas]     # por defecto, pruebas/capturas

Arranca soffice en un puerto libre con una base temporal y recorre lo que haría una persona: crear cuenta,
hacer una hoja con fórmulas, escribir un documento, importar, descargar y usar la papelera.
Falla (código 1) a la primera comprobación que no se cumpla o si la consola tiene errores.
"""

import io
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

from playwright.sync_api import sync_playwright, expect

RAIZ = Path(__file__).resolve().parent.parent
CAPTURAS = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent / "capturas"
CAPTURAS.mkdir(parents=True, exist_ok=True)


def puerto_libre():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


PUERTO = puerto_libre()
U = f"http://127.0.0.1:{PUERTO}"
datos = tempfile.mkdtemp(prefix="soffice-navegador-")
sys.path.insert(0, str(RAIZ))
from pruebas import ollama_falso  # noqa: E402

ollama, URL_IA = ollama_falso.arrancar()          # Marea contra un Ollama de mentira: respuestas fijas al instante
proc = subprocess.Popen([sys.executable, str(RAIZ / "servidor.py"), "--puerto", str(PUERTO), "--datos", datos, "--sin-copias", "--ia-url", URL_IA],
                        env={**os.environ, "SOFFICE_ITERACIONES": "1000", "SOFFICE_SILENCIO": "1"}, stdout=subprocess.DEVNULL)
for _ in range(50):
    try:
        socket.create_connection(("127.0.0.1", PUERTO), timeout=0.2).close()
        break
    except OSError:
        time.sleep(0.1)

errores = []
pasos = 0


def ok(texto):
    global pasos
    pasos += 1
    print(f"  ✓ {texto}")


def captura(pg, nombre):
    pg.screenshot(path=str(CAPTURAS / f"{nombre}.png"))


def celda(pg, ref):
    """Pulsa una celda de la rejilla por su nombre (A1, C4…)."""
    col = ord(ref[0]) - 65
    fila = int(ref[1:]) - 1
    caja = pg.locator(".rejilla__cuerpo").bounding_box()
    x = pg.evaluate(f"document.querySelector('.hc[data-c=\"{col}\"]').getBoundingClientRect().left + 20")
    y = caja["y"] + fila * 24 + 12
    pg.mouse.click(x, y)


def esperar_guardado(pg):
    expect(pg.locator(".estado-guardado")).to_have_attribute("data-estado", "guardado", timeout=8000)


try:
    with sync_playwright() as p:
        nav = p.chromium.launch()
        ctx = nav.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, locale="es-ES")
        pg = ctx.new_page()
        pg.on("console", lambda m: errores.append(f"{m.type}: {m.text}") if m.type == "error" else None)
        pg.on("pageerror", lambda e: errores.append(f"pageerror: {e}"))

        # ---------- cuenta ----------
        pg.goto(U + "/#/registro")
        captura(pg, "01-registro")
        pg.fill('input[name="nombre"]', "Prueba Navegador")
        pg.fill('input[name="correo"]', "navegador@ejemplo.org")
        pg.fill('input[name="contrasena"]', "contrasena-larga")
        pg.click("button[type=submit]")
        expect(pg.locator(".saludo")).to_contain_text("Prueba")
        expect(pg.locator(".nuevo")).to_have_count(9)
        ok("crear cuenta y ver el inicio con 8 plantillas y «Créalo con Marea»")

        # ---------- shoja ----------
        pg.locator(".nuevo", has_text="Hoja en blanco").click()
        pg.wait_for_url("**/h/*")
        expect(pg.locator(".rejilla__cuerpo")).to_be_visible()
        celda(pg, "A1")

        def fila(*valores):
            for i, v in enumerate(valores):
                pg.keyboard.type(v)
                pg.keyboard.press("Tab" if i < len(valores) - 1 else "Enter")
        fila("Producto", "Precio", "Unidades")
        fila("Pan", "1,20", "3")
        fila("Leche", "0,95", "6")
        fila("Café", "4,50", "1")
        expect(pg.locator(".formula__nombre")).to_have_value("A5")
        celda(pg, "D2")
        pg.keyboard.type("=B2*C2\n")
        expect(pg.locator(".c", has_text="3,6")).to_have_count(1)
        ok("escribir datos y una fórmula con coma decimal (=B2*C2 → 3,6)")
        # rellenar hacia abajo con el asa
        celda(pg, "D2")
        asa = pg.locator(".rejilla__asa").bounding_box()
        pg.mouse.move(asa["x"] + 5, asa["y"] + 5)
        pg.mouse.down()
        pg.mouse.move(asa["x"] + 5, asa["y"] + 53, steps=5)
        pg.mouse.up()
        expect(pg.locator(".c", has_text="5,7")).to_have_count(1)
        expect(pg.locator(".c", has_text="4,5")).to_have_count(2)
        ok("rellenar la fórmula hacia abajo con el asa")
        celda(pg, "D5")
        pg.keyboard.type("=SUMA(D2:D4)\n")
        expect(pg.locator(".c", has_text="13,8")).to_have_count(1)
        celda(pg, "A1")
        pg.keyboard.press("Shift+ArrowRight")
        pg.keyboard.press("Shift+ArrowRight")
        pg.keyboard.press("Shift+ArrowRight")
        pg.keyboard.press("Control+b")
        expect(pg.locator(".c.b")).to_have_count(4)
        pg.keyboard.press("Control+z")
        expect(pg.locator(".c.b")).to_have_count(0)
        pg.keyboard.press("Control+y")
        expect(pg.locator(".c.b")).to_have_count(4)
        ok("negrita con Ctrl+B, deshacer y rehacer")
        expect(pg.locator(".pie__resumen")).to_contain_text("Recuento: 3")
        celda(pg, "E2")
        pg.keyboard.type("=PROM")
        expect(pg.locator(".rejilla__ayuda .sugerencia").first).to_contain_text("PROMEDIO")
        captura(pg, "02-shoja-autocompletar")
        pg.keyboard.press("Tab")
        pg.keyboard.type("B2:B4)\n")
        expect(pg.locator(".c", has_text="2,216666667")).to_have_count(1)
        ok("autocompletar funciones (=PROM + Tab)")
        # otra hoja que mira a la primera
        pg.click(".pie__mas")
        expect(pg.locator(".pestana")).to_have_count(2)
        celda(pg, "A1")
        pg.keyboard.type("='Hoja 1'!D5*2\n")
        expect(pg.locator(".c", has_text="27,6")).to_have_count(1)
        ok("hoja nueva con una fórmula que mira a la otra hoja")
        pg.locator(".pestana").first.click()
        esperar_guardado(pg)
        pg.reload()
        expect(pg.locator(".c", has_text="13,8")).to_have_count(1)
        expect(pg.locator(".pestana")).to_have_count(2)
        ok("se guarda solo: al recargar sigue todo")
        captura(pg, "03-shoja")
        # descargar en Excel
        pg.click(".barra-doc__menu")
        with pg.expect_download() as descarga:
            pg.locator(".menu__item", has_text="Excel (.xlsx)").click()
        ruta = descarga.value.path()
        with zipfile.ZipFile(ruta) as z:
            hoja1 = z.read("xl/worksheets/sheet1.xml").decode()
        assert "<f>SUM(D2:D4)</f><v>13.8</v>" in hoja1, hoja1[:400]
        ok("descargar en .xlsx con las fórmulas en inglés y sus valores")
        pg.goto(U + "/")
        expect(pg.locator(".tarjeta")).to_have_count(1)
        expect(pg.locator(".tarjeta .mini__celda", has_text="Producto")).to_have_count(1)
        ok("la miniatura del inicio enseña el contenido de la hoja")

        # ---------- stexto ----------
        pg.locator(".nuevo", has_text="Documento en blanco").click()
        pg.wait_for_url("**/t/*")
        ed = pg.locator(".contenido")
        ed.click()
        pg.keyboard.type("# Mi documento")
        pg.keyboard.press("Enter")
        pg.keyboard.type("Un párrafo con ")
        pg.keyboard.press("Control+b")
        pg.keyboard.type("negrita")
        pg.keyboard.press("Control+b")
        pg.keyboard.type(".")
        pg.keyboard.press("Enter")
        pg.keyboard.type("- primero")
        pg.keyboard.press("Enter")
        pg.keyboard.type("segundo")
        expect(ed.locator("h1")).to_have_text("Mi documento")
        expect(ed.locator("strong, b")).to_have_text("negrita")
        expect(ed.locator("ul li")).to_have_count(2)
        ok("escribir con atajos: «# » encabezado, Ctrl+B y «- » lista")
        pg.keyboard.press("Enter")
        pg.keyboard.press("Enter")
        for i in range(30):
            pg.keyboard.type(f"Línea {i + 1} de relleno para llegar a la segunda página del documento.")
            pg.keyboard.press("Enter")
        expect(pg.locator(".pagina")).to_have_count(2)
        expect(pg.locator(".pie__cuenta")).to_contain_text("2 páginas")
        ok("pasa a una segunda página sin partir párrafos")
        pg.keyboard.press("Control+z")
        esperar_guardado(pg)
        pg.reload()
        expect(pg.locator(".contenido h1")).to_have_text("Mi documento")
        ok("el documento se guarda y se recupera")
        captura(pg, "04-stexto")
        pg.click(".barra-doc__menu")
        with pg.expect_download() as descarga:
            pg.locator(".menu__item", has_text="Word (.docx)").click()
        with zipfile.ZipFile(descarga.value.path()) as z:
            assert 'w:val="Heading1"' in z.read("word/document.xml").decode()
        ok("descargar en .docx")

        # ---------- Marea, la IA ----------
        pg.goto(U + "/")
        expect(pg.locator(".nuevo--marea")).to_be_visible()
        pg.locator(".nuevo--marea").click()
        pg.locator(".crear-marea__tipos button", has_text="Hoja de cálculo").click()
        pg.locator(".crear-marea textarea").fill("los gastos de un viaje")
        pg.locator("dialog .boton--primario").click()
        pg.wait_for_url("**/h/*")
        expect(pg.locator(".c", has_text="Gastos del viaje")).to_have_count(1)
        expect(pg.locator(".c", has_text="456,50 €")).to_have_count(1)
        ok("Marea: crear una hoja a partir de una frase (con su total)")
        celda(pg, "E4")
        pg.keyboard.type("?la media de ocio")
        pg.keyboard.press("Enter")
        expect(pg.locator(".marea__formula")).to_have_text('=PROMEDIO.SI(A2:A6;"Ocio";C2:C6)')
        expect(pg.locator(".marea__resultado, .marea__aviso").first).to_be_visible()
        captura(pg, "13-marea-shoja")
        pg.locator(".marea__acciones .boton--primario").click()
        expect(pg.locator(".formula__texto")).to_have_value('=PROMEDIO.SI(A2:A6;"Ocio";C2:C6)')
        ok("Marea: «?pregunta» en una celda → fórmula en español comprobada y puesta")
        pg.goto(U + "/")
        pg.locator(".tarjeta", has_text="Mi documento").click()
        parrafo = pg.locator(".contenido p", has_text="Un párrafo con")
        parrafo.click(click_count=3)
        expect(pg.locator(".marea-seleccion")).to_be_visible()
        pg.locator(".marea-seleccion .marea__chip", has_text="Más claro").click()
        expect(pg.locator(".marea__acciones .boton--primario", has_text="Sustituir")).to_be_visible()
        captura(pg, "14-marea-stexto")
        pg.locator(".marea__acciones .boton--primario", has_text="Sustituir").click()
        expect(pg.locator(".contenido p", has_text="Texto reescrito por la prueba.")).to_have_count(1)
        expect(pg.locator(".contenido p", has_text="Con un segundo párrafo.")).to_have_count(1)
        pg.locator(".marea__cerrar").click()
        pg.locator(".contenido").click()
        pg.keyboard.press("Control+z")
        expect(pg.locator(".contenido p", has_text="Un párrafo con")).to_have_count(1)
        ok("Marea: reescribir una selección en stexto, sustituir y deshacer")

        # ---------- importar ----------
        pg.goto(U + "/")
        buf = io.BytesIO()
        with zipfile.ZipFile(ruta) as z, zipfile.ZipFile(buf, "w") as copia:
            for n in z.namelist():
                copia.writestr(n, z.read(n))
        with pg.expect_file_chooser() as fc:
            pg.locator(".cabecera-inicio .boton").click()
        fc.value.set_files(files=[{"name": "importado.xlsx", "mimeType": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "buffer": buf.getvalue()}])
        pg.wait_for_url("**/h/*")
        expect(pg.locator(".c", has_text="13,8")).to_have_count(1)
        ok("abrir un .xlsx desde el ordenador")

        # ---------- papelera ----------
        pg.goto(U + "/")
        expect(pg.locator(".tarjeta")).to_have_count(4)
        pg.locator(".tarjeta__caja").first.hover()
        pg.locator(".tarjeta__menu").first.click()
        pg.locator(".menu__item", has_text="Mover a la papelera").click()
        expect(pg.locator(".tarjeta")).to_have_count(3)
        pg.locator(".filtro", has_text="Papelera").click()
        expect(pg.locator(".tarjeta")).to_have_count(1)
        pg.locator(".tarjeta__menu").first.click()
        pg.locator(".menu__item", has_text="Restaurar").click()
        pg.locator(".filtro", has_text="Todo").click()
        expect(pg.locator(".tarjeta")).to_have_count(4)
        ok("papelera: mover y restaurar")
        captura(pg, "05-inicio")

        # ---------- oscuro y móvil ----------
        pg.evaluate("localStorage.setItem('soffice-tema', 'oscuro')")
        pg.reload()
        expect(pg.locator(".tarjeta")).to_have_count(4)
        captura(pg, "06-inicio-oscuro")
        pg.locator(".tarjeta", has_text="Hoja sin título").click()
        expect(pg.locator(".c", has_text="13,8")).to_have_count(1)
        captura(pg, "07-shoja-oscuro")
        pg.evaluate("localStorage.removeItem('soffice-tema')")
        ok("tema oscuro")
        movil = ctx.new_page()
        movil.set_viewport_size({"width": 390, "height": 844})
        movil.on("pageerror", lambda e: errores.append(f"pageerror (móvil): {e}"))
        movil.goto(U + "/")
        expect(movil.locator(".tarjeta")).to_have_count(4)
        captura(movil, "08-inicio-movil")
        movil.locator(".tarjeta", has_text="Mi documento").click()
        expect(movil.locator(".contenido h1")).to_be_visible()
        captura(movil, "09-stexto-movil")
        ok("móvil: inicio y documento")
        nav.close()
    if errores:
        print("Errores en la consola:\n  " + "\n  ".join(errores))
        sys.exit(1)
    print(f"{pasos} comprobaciones en el navegador: todo bien.")
finally:
    proc.terminate()
    proc.wait(5)
    shutil.rmtree(datos, ignore_errors=True)
