"""Comprobación de la web publicada, después de cada despliegue.

    python pruebas/produccion.py [https://soffice.serenaesteve.com]

Crea una cuenta temporal, prueba la API (crear, guardar, exportar a .xlsx y .docx e importar), abre
los editores en Chromium (con Playwright) y al final borra la cuenta, con todos sus archivos.
Falla (código 1) si algo no responde como debe o si la consola tiene errores.
"""

import io
import secrets
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from pruebas.test_soffice import HOJA, TEXTO, Cliente  # noqa: E402

U = (sys.argv[1] if len(sys.argv) > 1 else "https://soffice.serenaesteve.com").rstrip("/")
CAPTURAS = Path(__file__).resolve().parent / "capturas"
correo = f"prueba-temporal-{secrets.token_hex(4)}@ejemplo.org"
clave = secrets.token_urlsafe(16)
c = Cliente(U)
fallos = []


def comprobar(texto, condicion):
    print(f"  {'✓' if condicion else '✕'} {texto}")
    if not condicion:
        fallos.append(texto)


estado, r = c.pedir("POST", "/api/registro", {"correo": correo, "nombre": "Prueba temporal", "contrasena": clave})
if estado != 200:
    print(f"No se puede crear la cuenta de prueba: {estado} {r}")
    sys.exit(1)
try:
    # ---------- API ----------
    estado, r = c.pedir("POST", "/api/archivos", {"tipo": "hoja", "titulo": "Prueba", "contenido": HOJA})
    hoja = r["id"]
    comprobar("crear una hoja", estado == 200)
    estado, r = c.pedir("PUT", f"/api/archivos/{hoja}", {"contenido": HOJA, "version": 1})
    comprobar("guardarla (versión 2)", estado == 200 and r.get("version") == 2)
    estado, xlsx = c.pedir("GET", f"/api/archivos/{hoja}/exportar?formato=xlsx")
    comprobar("descargarla en .xlsx", estado == 200 and "<f>SUM(B2:B3)</f>" in zipfile.ZipFile(io.BytesIO(xlsx)).read("xl/worksheets/sheet1.xml").decode())
    estado, r = c.pedir("POST", "/api/archivos", {"tipo": "texto", "titulo": "Doc", "contenido": TEXTO})
    texto = r["id"]
    estado, docx = c.pedir("GET", f"/api/archivos/{texto}/exportar?formato=docx")
    comprobar("crear un documento y descargarlo en .docx", estado == 200 and b"word/document.xml" in docx)
    comprobar("importar el .docx", c.importar("vuelta.docx", docx)[0] == 200)
    comprobar("importar el .xlsx", c.importar("vuelta.xlsx", xlsx)[0] == 200)

    # ---------- Marea (con el modelo de verdad: la primera vez puede tardar un minuto) ----------
    estado, r = c.pedir("GET", "/api/ia")
    if r.get("activa"):
        import json as _json
        import time as _time
        import urllib.request as _ur
        tabla = {"desde": 2, "hasta": 6, "columnas": [{"letra": "A", "titulo": "Concepto", "tipo": "texto"}, {"letra": "B", "titulo": "Importe", "tipo": "moneda"}], "celda": "D2"}
        pet = _ur.Request(U + "/api/ia/formula", data=_json.dumps({"peticion": "el total de los importes", "tabla": tabla}).encode(),
                          headers={"X-Soffice": "1", "Content-Type": "application/json", "Cookie": "; ".join(f"{k}={v}" for k, v in c.cookies.items())})
        t0, llegadas, fin = _time.time(), [], None
        with _ur.urlopen(pet, timeout=300) as resp:
            for linea in resp:
                ev = _json.loads(linea)
                llegadas.append(_time.time() - t0)
                if ev["tipo"] in ("fin", "error"):
                    fin = ev
        comprobar(f"Marea responde ({llegadas[-1]:.0f} s): {fin.get('formula') or fin.get('error')}", fin and fin["tipo"] == "fin" and fin["formula"].startswith("=SUMA("))
        comprobar("las respuestas de Marea llegan en directo (no todas al final)", len(llegadas) > 3 and llegadas[-1] - llegadas[1] > 0.3)
    else:
        comprobar("Marea activa", False)

    # ---------- navegador ----------
    from playwright.sync_api import expect, sync_playwright
    errores = []
    with sync_playwright() as p:
        nav = p.chromium.launch()
        ctx = nav.new_context(viewport={"width": 1440, "height": 900})
        ctx.add_cookies([{"name": k, "value": v, "url": U} for k, v in c.cookies.items()])
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errores.append(str(e)))
        pg.on("console", lambda m: errores.append(m.text) if m.type == "error" else None)
        pg.goto(U + "/")
        expect(pg.locator(".tarjeta")).to_have_count(4)
        pg.screenshot(path=str(CAPTURAS / "10-produccion-inicio.png"))
        pg.locator(".tarjeta", has_text="Prueba").first.click()
        expect(pg.locator(".c", has_text="735,40 €")).to_have_count(1)
        caja = pg.locator(".rejilla__cuerpo").bounding_box()
        pg.mouse.click(caja["x"] + 500, caja["y"] + 160)
        pg.keyboard.type("=B2*2")
        pg.keyboard.press("Enter")
        expect(pg.locator(".c", has_text="1.300,00 €")).to_have_count(1)
        expect(pg.locator(".estado-guardado")).to_have_attribute("data-estado", "guardado", timeout=8000)
        pg.screenshot(path=str(CAPTURAS / "11-produccion-shoja.png"))
        comprobar("shoja: calcula y se guarda solo", True)
        pg.goto(U + "/")
        pg.locator(".tarjeta", has_text="Doc").first.click()
        expect(pg.locator(".contenido h1")).to_have_text("Resumen")
        pg.locator(".contenido").click()
        pg.keyboard.press("Control+End")
        pg.keyboard.type(" Escrito en producción.")
        expect(pg.locator(".estado-guardado")).to_have_attribute("data-estado", "guardado", timeout=8000)
        pg.screenshot(path=str(CAPTURAS / "12-produccion-stexto.png"))
        comprobar("stexto: escribe y se guarda solo", True)
        nav.close()
    comprobar("sin errores en la consola", not errores)
    for e in errores:
        print("    ", e)
except Exception as err:  # noqa: BLE001 - se informa y se borra la cuenta igualmente
    fallos.append(repr(err))
    print(f"  ✕ {err!r}")
finally:
    estado, _ = c.pedir("DELETE", "/api/yo", {"contrasena": clave})
    print(f"  {'✓' if estado == 200 else '✕'} cuenta temporal borrada")
    if estado != 200:
        fallos.append("borrar la cuenta temporal")

if fallos:
    print(f"{len(fallos)} fallos en {U}")
    sys.exit(1)
print(f"{U}: todo bien.")
