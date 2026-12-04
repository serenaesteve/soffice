"""Prueba de las tres webs juntas (soffice, sforms y scloud) con una sola cuenta, en Chromium.

    python pruebas/suite.py [--sforms ../sforms] [--scloud ../scloud]

Arranca las tres en puertos libres, cada una con sus datos temporales y conectadas entre sí con claves
nuevas, y Marea contra el Ollama de mentira. Recorre lo que hace una persona: crear la cuenta en soffice,
entrar en sforms y scloud sin escribir nada, crear un formulario con Marea, guardar una hoja en scloud,
abrirla desde scloud en shoja, resumirla con Marea, ver lo reciente en el inicio y salir de las tres a la vez.
"""

import argparse
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
from pruebas import ollama_falso  # noqa: E402

p = argparse.ArgumentParser()
p.add_argument("--sforms", default=str(RAIZ.parent / "sforms"))
p.add_argument("--scloud", default=str(RAIZ.parent / "scloud"))
p.add_argument("--capturas", default=str(RAIZ / "pruebas" / "capturas"))
a = p.parse_args()
CAPTURAS = Path(a.capturas)


def libre():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


P_OFFICE, P_FORMS, P_CLOUD, P_EQUIPOS = libre(), libre(), libre(), libre()
U_OFFICE, U_FORMS, U_CLOUD = (f"http://127.0.0.1:{x}" for x in (P_OFFICE, P_FORMS, P_CLOUD))
datos = {k: tempfile.mkdtemp(prefix=f"suite-{k}-") for k in ("soffice", "sforms", "scloud")}
claves = {"sforms": secrets.token_urlsafe(32), "scloud": secrets.token_urlsafe(32)}
enlaces = {"soffice": U_OFFICE, "sforms": U_FORMS, "scloud": U_CLOUD}
Path(datos["soffice"], "apps.json").write_text(json.dumps({"publica": U_OFFICE, "apps": {
    "sforms": {"secreto": claves["sforms"], "publica": U_FORMS, "interna": U_FORMS},
    "scloud": {"secreto": claves["scloud"], "publica": U_CLOUD, "interna": U_CLOUD}}}))
for app, url in (("sforms", U_FORMS), ("scloud", U_CLOUD)):
    Path(datos[app], "suite.json").write_text(json.dumps({"app": app, "secreto": claves[app], "soffice": U_OFFICE,
                                                          "soffice_interna": U_OFFICE, "propia": url, "enlaces": enlaces}))

ollama, url_ia = ollama_falso.arrancar()
entorno = {**os.environ, "SOFFICE_ITERACIONES": "1000", "SOFFICE_SILENCIO": "1", "SFORMS_ITERACIONES": "1000", "SFORMS_SILENCIO": "1"}
procesos = [
    subprocess.Popen([sys.executable, str(RAIZ / "servidor.py"), "--puerto", str(P_OFFICE), "--datos", datos["soffice"], "--sin-copias", "--ia-url", url_ia],
                     env=entorno, stdout=subprocess.DEVNULL),
    subprocess.Popen([sys.executable, str(Path(a.sforms) / "servidor.py"), "--puerto", str(P_FORMS), "--datos", datos["sforms"], "--sin-copias"],
                     env=entorno, stdout=subprocess.DEVNULL),
    subprocess.Popen([sys.executable, "-m", "scloud", "servir", "--datos", datos["scloud"], "--puerto-web", str(P_CLOUD),
                      "--host-equipos", "127.0.0.1", "--puerto-equipos", str(P_EQUIPOS), "--sin-tls"], cwd=a.scloud, env=entorno,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL),
]
for puerto in (P_OFFICE, P_FORMS, P_CLOUD):
    for _ in range(80):
        try:
            socket.create_connection(("127.0.0.1", puerto), timeout=0.2).close()
            break
        except OSError:
            time.sleep(0.1)

errores, pasos = [], 0


def ok(texto):
    global pasos
    pasos += 1
    print(f"  ✓ {texto}")


try:
    with sync_playwright() as pw:
        nav = pw.chromium.launch()
        ctx = nav.new_context(viewport={"width": 1440, "height": 900}, locale="es-ES")
        pg = ctx.new_page()
        if os.environ.get("SUITE_RASTRO"):
            pg.on("framenavigated", lambda f: print("    →", f.url) if f == pg.main_frame else None)
        pg.on("pageerror", lambda e: errores.append(f"pageerror: {e}"))
        pg.on("console", lambda m: errores.append(f"{m.text}") if m.type == "error" and "401" not in m.text else None)

        # ---------- una cuenta: la de soffice ----------
        pg.goto(U_OFFICE + "/#/registro")
        pg.fill('input[name="nombre"]', "Ana Prueba")
        pg.fill('input[name="correo"]', "ana@ejemplo.org")
        pg.fill('input[name="contrasena"]', "contrasena-larga")
        pg.click("button[type=submit]")
        expect(pg.locator(".saludo")).to_contain_text("Ana")
        expect(pg.locator(".suite__boton")).to_be_visible()
        ok("crear la cuenta en soffice (con el menú común)")

        pg.goto(U_FORMS + "/")
        expect(pg.locator(".empezar")).to_be_visible(timeout=10000)
        expect(pg.locator(".empezar")).to_contain_text("Ana")
        ok("sforms: entra sola con la cuenta de soffice, sin escribir nada")
        pg.locator(".barra .suite__boton").click()
        expect(pg.locator(".suite__app")).to_have_count(5)
        pg.wait_for_timeout(700)
        pg.screenshot(path=str(CAPTURAS / "19-suite-menu.png"))
        pg.keyboard.press("Escape")
        ok("sforms: el menú común lleva a las tres webs")
        pg.locator(".plantilla--marea").click()
        pg.locator("dialog textarea").fill("la inscripción a un taller de cerámica")
        pg.locator("dialog .boton--tinta").click()
        pg.wait_for_url("**/#/f/*", timeout=15000)
        expect(pg.locator("body")).to_contain_text("¿Qué turno prefieres?")
        ok("sforms: «Créalo con Marea» crea el formulario")

        pg.goto(U_CLOUD + "/")
        expect(pg.locator("#unir-nueva")).to_be_visible(timeout=10000)
        pg.wait_for_timeout(900)
        pg.screenshot(path=str(CAPTURAS / "20-suite-scloud-unir.png"))
        pg.locator("#unir-nueva").click()
        expect(pg.locator("#app")).to_be_visible(timeout=10000)
        expect(pg.locator(".membrete .suite__boton")).to_be_visible()
        ok("scloud: primera vez con soffice → «Empezar mi nube»")

        # ---------- de soffice a scloud y vuelta ----------
        pg.goto(U_OFFICE + "/nuevo/hoja")
        pg.wait_for_url("**/h/*")
        caja = pg.locator(".rejilla__cuerpo").bounding_box()
        pg.mouse.click(caja["x"] + 40, caja["y"] + 12)
        for fila in (("Producto", "Precio"), ("Pan", "1,2"), ("Café", "4,5")):
            pg.keyboard.type(fila[0]); pg.keyboard.press("Tab"); pg.keyboard.type(fila[1]); pg.keyboard.press("Enter")
        expect(pg.locator(".estado-guardado")).to_have_attribute("data-estado", "guardado", timeout=8000)
        pg.click(".barra-doc__menu")
        pg.locator(".menu__item", has_text="Guardar una copia en scloud").click()
        expect(pg.locator(".tostada", has_text="Guardado en scloud")).to_be_visible(timeout=10000)
        ok("soffice: «Guardar una copia en scloud»")

        pg.goto(U_CLOUD + "/")
        pg.locator(".fila", has_text="soffice").first.dblclick()
        fila = pg.locator(".fila", has_text="Hoja sin título.xlsx")
        expect(fila).to_be_visible(timeout=8000)
        fila.locator(".mas-acciones").click()
        with ctx.expect_page() as nueva:
            pg.locator("#menu-nodo button", has_text="Abrir en shoja").click()
        hoja = nueva.value
        hoja.wait_for_url("**/h/*", timeout=15000)
        expect(hoja.locator(".c", has_text="Café")).to_have_count(1)
        ok("scloud: «Abrir en shoja» abre el .xlsx en soffice")
        hoja.click(".barra-doc__menu")
        expect(hoja.locator(".menu__item", has_text="Guardar en scloud (encima del original)")).to_be_visible()
        hoja.keyboard.press("Escape")
        hoja.close()
        fila.locator(".mas-acciones").click()
        pg.locator("#menu-nodo button", has_text="Resumir con Marea").click()
        expect(pg.locator(".marea-texto")).to_contain_text("productos", timeout=15000)
        pg.screenshot(path=str(CAPTURAS / "21-suite-scloud-marea.png"))
        pg.locator("#dialogo [data-cerrar]").first.click()
        ok("scloud: «Resumir con Marea»")

        # ---------- inicio único ----------
        pg.goto(U_OFFICE + "/")
        expect(pg.locator(".otras-apps")).to_be_visible(timeout=10000)
        expect(pg.locator(".otra-app[data-app='sforms']")).to_contain_text("Taller de cerámica")
        expect(pg.locator(".otra-app[data-app='scloud']")).to_contain_text("Hoja sin título.xlsx")
        pg.screenshot(path=str(CAPTURAS / "22-suite-inicio.png"))
        ok("soffice: el inicio enseña lo reciente de sforms y scloud")

        # ---------- salir de las tres ----------
        pg.goto(U_FORMS + "/")
        expect(pg.locator(".empezar")).to_be_visible(timeout=10000)
        pg.locator(".barra .avatar").click()
        pg.locator(".menu__item", has_text="Salir").click()
        expect(pg.locator("a", has_text="Entrar con tu cuenta de soffice")).to_be_visible(timeout=10000)
        pg.goto(U_OFFICE + "/")
        expect(pg.locator(".acceso")).to_be_visible(timeout=8000)
        pg.goto(U_CLOUD + "/")
        expect(pg.locator("#acceso")).to_be_visible(timeout=10000)
        ok("salir en sforms sale también de soffice y de scloud")
        nav.close()
    if errores:
        print("Errores en la consola:\n  " + "\n  ".join(errores))
        sys.exit(1)
    print(f"{pasos} comprobaciones de las tres webs juntas: todo bien.")
finally:
    for pr in procesos:
        pr.terminate()
    for pr in procesos:
        try:
            pr.wait(5)
        except subprocess.TimeoutExpired:
            pr.kill()
    ollama.shutdown()
    for d in datos.values():
        shutil.rmtree(d, ignore_errors=True)
