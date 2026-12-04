#!/usr/bin/env python3
"""soffice: hojas de cálculo (shoja) y documentos (stexto) en la web, con tus archivos en SBD.

    python3 servidor.py                          # http://127.0.0.1:8107, datos en ./datos
    python3 servidor.py --demo                   # con una cuenta y archivos de ejemplo (inventados)
    python3 servidor.py --datos /srv/soffice/datos --publico

Sin dependencias: Python 3.10+ y SBD (copiado en ./sbd). Si existe datos/sbd.json, usa un servidor
de SBD en vez de la base local. Abre y guarda .xlsx, .docx, .csv y .txt sin librerías externas.
"""

import argparse
import json
import mimetypes
import os
import re
import signal
import sys
import threading
import time
import unicodedata
from collections import defaultdict, deque
from datetime import datetime, timedelta
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlencode, urlsplit
from zoneinfo import ZoneInfo

RAIZ = Path(__file__).resolve().parent
WEB = RAIZ / "web"
sys.path.insert(0, str(RAIZ))

from api import archivos as ar, ia, seguridad  # noqa: E402
from api.suite import ErrorSuite, Suite  # noqa: E402
from api.bd import abrir as abrir_bd  # noqa: E402
from api.ooxml import csvs, docx, xlsx  # noqa: E402
from api.ooxml.paquete import ErrorArchivo  # noqa: E402
from sbd import SBDError  # noqa: E402

COOKIE = "soffice_sesion"
ZONA = ZoneInfo("Europe/Madrid")
DURACION_SESION = timedelta(days=30)
MAX_CUERPO = 24 * 1024 * 1024
MAX_ARCHIVOS = 2000                    # por cuenta
CUPO = 200 * 1024 * 1024               # espacio por cuenta
DIAS_PAPELERA = 30
ITERACIONES = int(os.environ.get("SOFFICE_ITERACIONES", "0")) or None
ESTATICOS = ("index.html", "hoja.html", "texto.html", "css", "js", "fuentes", "suite", "favicon.svg", "privacidad.html", "404.html")
CORREO = re.compile(r"^[^@\s]{1,64}@[^@\s.]+(\.[^@\s.]+)+$")
TIPO_MIME = {
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "csv": "text/csv; charset=utf-8",
    "txt": "text/plain; charset=utf-8",
}

mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("image/svg+xml", ".svg")


def ahora():
    return datetime.now(ZONA).strftime("%Y-%m-%d %H:%M:%S")


def normalizar_correo(texto):
    return unicodedata.normalize("NFC", str(texto or "")).strip().lower()


class Limitador:
    """Ventana deslizante por IP: frena a quien prueba contraseñas en bucle."""

    def __init__(self, maximo, segundos):
        self.maximo, self.segundos = maximo, segundos
        self._golpes = defaultdict(deque)
        self._cerrojo = threading.Lock()

    def permitir(self, clave, anotar=True):
        limite = time.monotonic() - self.segundos
        with self._cerrojo:
            cola = self._golpes[clave]
            while cola and cola[0] < limite:
                cola.popleft()
            if len(cola) >= self.maximo:
                return False
            if anotar:
                cola.append(time.monotonic())
            return True

    def anotar(self, clave):
        with self._cerrojo:
            self._golpes[clave].append(time.monotonic())


class ErrorApi(Exception):
    def __init__(self, estado, mensaje, campo=None, extra=None):
        super().__init__(mensaje)
        self.estado, self.mensaje, self.campo, self.extra = estado, mensaje, campo, extra or {}


def entero_o(valor):
    try:
        return int(valor)
    except (TypeError, ValueError):
        raise ErrorApi(400, "Falta el archivo.") from None


def nombre_de_archivo(titulo, extension):
    limpio = re.sub(r"[\x00-\x1f/\\:*?\"<>|]+", "", titulo).strip().strip(".")[:80] or "archivo"
    return limpio, f"{limpio}.{extension}"


class Aplicacion:
    def __init__(self, bd, publico=False, marea=None, suite=None):
        self.bd = bd
        self.suite = suite or Suite()             # sforms y scloud con la misma cuenta
        self.publico = publico
        self.marea = marea                       # la IA (None: desactivada)
        self.registro = True
        self.limite_ia = Limitador(40, 600)
        self.limite_acceso = Limitador(10, 600)
        self.limite_registro = Limitador(5, 3600)
        self.limite_importar = Limitador(60, 600)

    # ================= cuentas =================

    def usuario_de(self, token):
        if not token:
            return None
        with self.bd.conexion() as con:
            return con.una(
                """buscar sesiones como s unir usuarios como u en u.id = s.usuario_id
                   donde s.token_hash = ? y s.expira_en > ?
                   mostrar u.id como id, u.correo como correo, u.nombre como nombre, u.sso_id como sso_id""",
                [seguridad.huella_token(token), ahora()])

    def _abrir_sesion(self, con, uid):
        token = seguridad.nuevo_token()
        limite = (datetime.now(ZONA) + DURACION_SESION).strftime("%Y-%m-%d %H:%M:%S")
        con.ejecutar("borrar de sesiones donde expira_en < ?", [ahora()])
        con.ejecutar("insertar en sesiones { token_hash: ?, usuario_id: ?, expira_en: ? }", [seguridad.huella_token(token), uid, limite])
        con.ejecutar("actualizar usuarios poner ultimo_acceso = ? donde id = ?", [ahora(), uid])
        return token

    def registrar(self, datos):
        if not self.registro:
            raise ErrorApi(403, "Ahora mismo no se pueden crear cuentas nuevas.")
        correo = normalizar_correo(datos.get("correo"))
        nombre = str(datos.get("nombre") or "").strip()
        contrasena = str(datos.get("contrasena") or "")
        if not nombre:
            raise ErrorApi(400, "Dinos cómo te llamas.", "nombre")
        if len(nombre) > 80:
            raise ErrorApi(400, "El nombre es demasiado largo (80 caracteres como mucho).", "nombre")
        if len(correo) > 120 or not CORREO.match(correo):
            raise ErrorApi(400, "Ese correo no parece válido: falta la @ o el dominio.", "correo")
        if len(contrasena) < 8:
            raise ErrorApi(400, "La contraseña necesita 8 caracteres como mínimo.", "contrasena")
        resumen = seguridad.cifrar_contrasena(contrasena, ITERACIONES)
        with self.bd.conexion("registro") as con:
            with con.transaccion():
                if con.una("buscar usuarios donde correo = ? mostrar id", [correo]):
                    raise ErrorApi(409, "Ya hay una cuenta con ese correo. Entra con tu contraseña.", "correo")
                uid = con.ejecutar("insertar en usuarios { correo: ?, nombre: ?, hash_contrasena: ?, creado_en: ?, sso_id: ? } devolver id",
                                   [correo, nombre, resumen, ahora(), seguridad.nuevo_token()[:32]]).scalar()
                return self._abrir_sesion(con, uid)

    def entrar(self, datos):
        correo = normalizar_correo(datos.get("correo"))
        contrasena = str(datos.get("contrasena") or "")
        with self.bd.conexion("acceso") as con:
            fila = con.una("buscar usuarios donde correo = ? mostrar id, hash_contrasena", [correo])
            ok = seguridad.comprobar_contrasena(contrasena, fila["hash_contrasena"] if fila else seguridad.hash_senuelo())
            if not fila or not ok:
                raise ErrorApi(401, "El correo o la contraseña no coinciden.")
            with con.transaccion():
                return self._abrir_sesion(con, fila["id"])

    def salir(self, token):
        """Sale de soffice y de las otras webs de la cuenta (que cierran sus sesiones de esta persona)."""
        if token:
            yo = self.usuario_de(token)
            with self.bd.conexion() as con:
                con.ejecutar("borrar de sesiones donde token_hash = ?", [seguridad.huella_token(token)])
            if yo and yo.get("sso_id"):
                self.suite.avisar("/api/sso/salir", {"sso": yo["sso_id"]})

    def cuenta(self, yo):
        with self.bd.conexion() as con:
            usado = con.valor("buscar archivos donde usuario_id = ? mostrar sumar(bytes)", [yo["id"]]) or 0
        return {**yo, "usado": usado, "cupo": CUPO}

    def cambiar_cuenta(self, yo, datos):
        with self.bd.conexion("cuenta") as con:
            if "nombre" in datos:
                nombre = str(datos.get("nombre") or "").strip()
                if not nombre or len(nombre) > 80:
                    raise ErrorApi(400, "El nombre lleva de 1 a 80 caracteres.", "nombre")
                con.ejecutar("actualizar usuarios poner nombre = ? donde id = ?", [nombre, yo["id"]])
            if datos.get("nueva"):
                resumen = con.valor("buscar usuarios donde id = ? mostrar hash_contrasena", [yo["id"]])
                if not seguridad.comprobar_contrasena(str(datos.get("actual") or ""), resumen):
                    raise ErrorApi(401, "La contraseña actual no es correcta.", "actual")
                if len(str(datos["nueva"])) < 8:
                    raise ErrorApi(400, "La contraseña nueva necesita 8 caracteres como mínimo.", "nueva")
                con.ejecutar("actualizar usuarios poner hash_contrasena = ? donde id = ?",
                             [seguridad.cifrar_contrasena(str(datos["nueva"]), ITERACIONES), yo["id"]])
        return {"ok": True}

    def borrar_cuenta(self, yo, datos):
        with self.bd.conexion("baja") as con:
            resumen = con.valor("buscar usuarios donde id = ? mostrar hash_contrasena", [yo["id"]])
            if not seguridad.comprobar_contrasena(str(datos.get("contrasena") or ""), resumen):
                raise ErrorApi(401, "La contraseña no es correcta: no se ha borrado nada.", "contrasena")
            con.ejecutar("borrar de usuarios donde id = ?", [yo["id"]])     # en cascada: archivos y sesiones
        if yo.get("sso_id"):
            self.suite.avisar("/api/sso/baja", {"sso": yo["sso_id"]})    # las otras webs deshacen la unión
        return {"borrada": True}

    # ================= archivos =================

    COLUMNAS_LISTA = "id, tipo, titulo, vista, bytes, version, destacado, creado_en, cambiado_en, papelera_en, origen"

    @staticmethod
    def _fila(f):
        if f.get("origen"):
            try:
                f["origen"] = json.loads(f["origen"])
            except ValueError:
                f["origen"] = None
        if f.get("vista"):
            try:
                f["vista"] = json.loads(f["vista"])
            except ValueError:
                f["vista"] = None
        return f

    def mis_archivos(self, yo):
        with self.bd.conexion() as con:
            filas = con.consultar(f"buscar archivos donde usuario_id = ? ordenar cambiado_en desc mostrar {self.COLUMNAS_LISTA}", [yo["id"]])
        return [self._fila(f) for f in filas]

    def _mio(self, con, yo, aid, columnas="*"):
        f = con.una(f"buscar archivos donde id = ? y usuario_id = ? mostrar {columnas}" if columnas != "*" else
                    "buscar archivos donde id = ? y usuario_id = ?", [aid, yo["id"]])
        if not f:
            raise ErrorApi(404, "Ese archivo no existe o no es tuyo.")
        return f

    def archivo(self, yo, aid):
        with self.bd.conexion() as con:
            f = self._mio(con, yo, aid)
        f["contenido"] = json.loads(f["contenido"])
        return self._fila(f)

    @staticmethod
    def _titulo(datos, tipo):
        titulo = re.sub(r"\s+", " ", str(datos.get("titulo") or "")).strip()[:200]
        return titulo or ("Hoja sin título" if tipo == "hoja" else "Documento sin título")

    def _comprobar_espacio(self, con, yo, nuevos, aid=None):
        n = con.valor("buscar archivos donde usuario_id = ? mostrar contar()", [yo["id"]])
        if aid is None and n >= MAX_ARCHIVOS:
            raise ErrorApi(409, f"Tienes {MAX_ARCHIVOS} archivos: vacía la papelera o borra alguno antes de crear otro.")
        if aid is None:
            usado = con.valor("buscar archivos donde usuario_id = ? mostrar sumar(bytes)", [yo["id"]]) or 0
        else:
            usado = con.valor("buscar archivos donde usuario_id = ? y id <> ? mostrar sumar(bytes)", [yo["id"], aid]) or 0
        if usado + nuevos > CUPO:
            raise ErrorApi(413, f"No queda espacio en tu cuenta ({CUPO // (1024 * 1024)} MB). Vacía la papelera o borra archivos con imágenes grandes.")

    def crear(self, yo, datos):
        tipo = datos.get("tipo")
        if tipo not in ar.TIPOS:
            raise ErrorApi(400, "Ese tipo de archivo no existe.")
        try:
            texto = ar.limpiar(tipo, datos.get("contenido") or ({"v": 1, "hojas": [{"nombre": "Hoja 1", "celdas": {}}]} if tipo == "hoja" else {"v": 1, "html": "<p><br></p>"}))
        except ar.ErrorContenido as err:
            raise ErrorApi(err.estado, str(err)) from None
        vista = ar.limpiar_vista(datos.get("vista"))
        if vista is None and datos.get("contenido"):
            vista = ar.limpiar_vista(ar.vista(tipo, json.loads(texto)))
        tamano = len(texto.encode("utf-8"))
        with self.bd.conexion("archivos") as con:
            self._comprobar_espacio(con, yo, tamano)
            momento = ahora()
            origen = json.dumps(datos["origen"], ensure_ascii=False) if isinstance(datos.get("origen"), dict) else None
            aid = con.ejecutar("""insertar en archivos { usuario_id: ?, tipo: ?, titulo: ?, contenido: ?, vista: ?, bytes: ?, creado_en: ?, cambiado_en: ?, origen: ? }
                                  devolver id""", [yo["id"], tipo, self._titulo(datos, tipo), texto, vista, tamano, momento, momento, origen]).scalar()
        return {"id": aid, "tipo": tipo, "version": 1}

    def guardar(self, yo, aid, datos):
        """Autoguardado: solo cambia lo que llega. El contenido va con la versión que tenía el editor."""
        cambios, valores = [], []
        with self.bd.conexion("archivos") as con:
            f = self._mio(con, yo, aid, "id, tipo, version, papelera_en")
            if "titulo" in datos:
                cambios.append("titulo = ?")
                valores.append(self._titulo(datos, f["tipo"]))
            if "destacado" in datos:
                cambios.append("destacado = ?")
                valores.append(bool(datos["destacado"]))
            nueva = f["version"]
            if "contenido" in datos:
                if not datos.get("forzar") and datos.get("version") != f["version"]:
                    raise ErrorApi(409, "Este archivo ha cambiado en otra ventana o en otro dispositivo.", "version", {"version": f["version"]})
                try:
                    texto = ar.limpiar(f["tipo"], datos["contenido"])
                except ar.ErrorContenido as err:
                    raise ErrorApi(err.estado, str(err)) from None
                tamano = len(texto.encode("utf-8"))
                self._comprobar_espacio(con, yo, tamano, aid)
                nueva = f["version"] + 1
                cambios += ["contenido = ?", "bytes = ?", "version = ?"]
                valores += [texto, tamano, nueva]
            if "vista" in datos:
                cambios.append("vista = ?")
                valores.append(ar.limpiar_vista(datos.get("vista")))
            momento = ahora()
            if cambios:
                toca_fecha = "contenido" in datos or "titulo" in datos
                con.ejecutar(f"actualizar archivos poner {', '.join(cambios)}{', cambiado_en = ?' if toca_fecha else ''} donde id = ?",
                             valores + ([momento] if toca_fecha else []) + [aid])
        return {"ok": True, "version": nueva, "cambiado_en": momento}

    def duplicar(self, yo, aid):
        with self.bd.conexion() as con:
            f = self._mio(con, yo, aid)
        return self.crear(yo, {"tipo": f["tipo"], "titulo": f"Copia de {f['titulo']}"[:200], "contenido": json.loads(f["contenido"]),
                               "vista": json.loads(f["vista"]) if f.get("vista") else None})

    def a_papelera(self, yo, aid):
        with self.bd.conexion("archivos") as con:
            self._mio(con, yo, aid, "id")
            con.ejecutar("actualizar archivos poner papelera_en = ? donde id = ?", [ahora(), aid])
        return {"ok": True}

    def restaurar(self, yo, aid):
        with self.bd.conexion("archivos") as con:
            self._mio(con, yo, aid, "id")
            con.ejecutar("actualizar archivos poner papelera_en = nulo donde id = ?", [aid])
        return {"ok": True}

    def borrar(self, yo, aid):
        with self.bd.conexion("archivos") as con:
            self._mio(con, yo, aid, "id")
            con.ejecutar("borrar de archivos donde id = ?", [aid])
        return {"ok": True}

    def vaciar_papelera(self, yo):
        with self.bd.conexion("archivos") as con:
            n = con.valor("buscar archivos donde usuario_id = ? y papelera_en no es nulo mostrar contar()", [yo["id"]])
            con.ejecutar("borrar de archivos donde usuario_id = ? y papelera_en no es nulo", [yo["id"]])
        return {"borrados": n}

    def purgar_papelera(self):
        limite = (datetime.now(ZONA) - timedelta(days=DIAS_PAPELERA)).strftime("%Y-%m-%d %H:%M:%S")
        with self.bd.conexion("papelera") as con:
            con.ejecutar("borrar de archivos donde papelera_en no es nulo y papelera_en < ?", [limite])

    # ================= importar y exportar =================

    def importar(self, yo, nombre, datos, origen=None):
        nombre = unicodedata.normalize("NFC", nombre or "archivo").strip()
        base, _, extension = nombre.rpartition(".")
        extension = extension.lower()
        titulo = (base or nombre)[:200]
        if not datos:
            raise ErrorApi(400, "El archivo está vacío.")
        try:
            if extension == "xlsx" or (extension in ("xlsm",) and datos[:2] == b"PK"):
                tipo, contenido = "hoja", xlsx.importar(datos)
            elif extension in ("csv", "tsv"):
                tipo, contenido = "hoja", csvs.importar(datos, titulo[:31])
            elif extension == "docx":
                tipo, contenido = "texto", docx.importar(datos)
            elif extension in ("txt", "md", "markdown"):
                texto = datos.decode("utf-8-sig", errors="replace")
                tipo, contenido = "texto", docx.desde_texto(texto, markdown=extension != "txt")
            elif extension in ("xls", "doc", "odt", "ods"):
                raise ErrorApi(415, f"Los archivos .{extension} son de un formato antiguo o de otro programa. Guárdalo antes como "
                                    f"{'.xlsx' if extension in ('xls', 'ods') else '.docx'} y vuelve a subirlo.")
            else:
                raise ErrorApi(415, "Ese tipo de archivo no se puede abrir. Sube un .xlsx, .csv, .docx, .txt o .md.")
        except ErrorArchivo as err:
            raise ErrorApi(422, str(err)) from None
        return self.crear(yo, {"tipo": tipo, "titulo": titulo, "contenido": contenido, "origen": origen})

    def exportar(self, yo, aid, formato, hoja=0):
        f = self.archivo(yo, aid)
        titulo = f["titulo"]
        if f["tipo"] == "hoja" and formato == "xlsx":
            return xlsx.exportar(f["contenido"], titulo), titulo
        if f["tipo"] == "hoja" and formato == "csv":
            return csvs.exportar(f["contenido"], hoja), titulo
        if f["tipo"] == "texto" and formato == "docx":
            return docx.exportar(f["contenido"], titulo), titulo
        if f["tipo"] == "texto" and formato == "txt":
            return docx.a_texto(f["contenido"]).encode("utf-8"), titulo
        raise ErrorApi(400, "Ese formato no está disponible para este archivo.")


    # ================= la cuenta común (sforms y scloud) =================

    def usuario_por_sso(self, sso):
        with self.bd.conexion() as con:
            u = con.una("buscar usuarios donde sso_id = ? mostrar id, correo, nombre, sso_id", [str(sso or "")]) if sso else None
        if not u:
            raise ErrorApi(404, "Esa cuenta de soffice no existe.")
        return u

    def asegurar_sso(self):
        """Las cuentas de antes de la cuenta común reciben su sso_id (al azar)."""
        with self.bd.conexion("suite") as con:
            for fila in con.consultar("buscar usuarios donde sso_id es nulo mostrar id"):
                con.ejecutar("actualizar usuarios poner sso_id = ? donde id = ?", [seguridad.nuevo_token()[:32], fila["id"]])

    def recientes_suite(self, yo):
        """Lo último de sforms y scloud, para el inicio. Si una web no contesta, se sigue sin ella."""
        salida = {}
        hilos = []

        def una(app):
            try:
                salida[app] = self.suite.llamar(app, "GET", "/api/sso/recientes", params={"sso": yo["sso_id"]}, tiempo=4)
            except ErrorSuite:
                salida[app] = None
        for app in self.suite.apps:
            h = threading.Thread(target=una, args=(app,))
            h.start()
            hilos.append(h)
        for h in hilos:
            h.join(6)
        return {"enlaces": self.suite.enlaces(), **salida}

    def scloud_archivos(self, yo, buscar=""):
        return self.suite.llamar("scloud", "GET", "/api/sso/archivos", params={"sso": yo["sso_id"], "buscar": buscar[:100]}, tiempo=8)

    def scloud_abrir(self, yo, nodo):
        datos, cab = self.suite.llamar("scloud", "GET", f"/api/sso/archivo/{int(nodo)}", params={"sso": yo["sso_id"]}, tiempo=60)
        nombre = unquote(cab.get("X-Nombre") or "archivo")
        ruta = unquote(cab.get("X-Ruta") or nombre)
        return self.importar(yo, nombre, datos, origen={"app": "scloud", "id": int(nodo), "ruta": ruta})

    def scloud_guardar(self, yo, aid):
        """Guarda el archivo en scloud: encima del que se abrió desde allí o, si es nuevo, en la carpeta «soffice»."""
        f = self.archivo(yo, aid)
        formato = "xlsx" if f["tipo"] == "hoja" else "docx"
        datos, titulo = self.exportar(yo, aid, formato)
        origen = f.get("origen") if isinstance(f.get("origen"), dict) and f["origen"].get("app") == "scloud" else None
        _, nombre = nombre_de_archivo(titulo, formato)
        params = {"sso": yo["sso_id"], "nombre": nombre}
        if origen:
            params["nodo"] = origen["id"]
        r = self.suite.llamar("scloud", "POST", "/api/sso/guardar", params=params, crudo=datos, tiempo=60)
        if not origen or origen.get("id") != r.get("id"):
            with self.bd.conexion("archivos") as con:
                con.ejecutar("actualizar archivos poner origen = ? donde id = ?",
                             [json.dumps({"app": "scloud", "id": r["id"], "ruta": r.get("ruta")}, ensure_ascii=False), aid])
        return r

    # ================= Marea, la IA =================

    def ia(self, yo, accion, datos, al_evento):
        """Hace lo que pide la persona con Marea y devuelve el resultado final (lo que no es texto en directo)."""
        m = self.marea
        if accion == "formula":
            return ia.formula(m, datos.get("peticion"), datos.get("tabla"), datos.get("anterior"), datos.get("fallo"), al_evento)
        if accion == "explicar":
            return ia.explicar(m, datos.get("formula"), datos.get("valores"), al_evento)
        if accion == "arreglar":
            return ia.arreglar(m, datos.get("formula"), datos.get("error"), datos.get("valores"), datos.get("tabla"), al_evento)
        if accion == "reescribir":
            return ia.reescribir(m, datos.get("texto"), datos.get("modo"), al_evento)
        if accion == "crear":
            tipo = datos.get("tipo")
            if tipo == "hoja":
                titulo, contenido = ia.crear_hoja(m, datos.get("peticion"), al_evento)
            elif tipo == "texto":
                titulo, contenido = ia.crear_documento(m, datos.get("peticion"), al_evento)
            else:
                raise ErrorApi(400, "Ese tipo de archivo no existe.")
            return {**self.crear(yo, {"tipo": tipo, "titulo": titulo, "contenido": contenido}), "titulo": titulo}
        if accion == "tabla":
            titulo, contenido = ia.tabla_de_texto(m, datos.get("texto"), al_evento)
            return {**self.crear(yo, {"tipo": "hoja", "titulo": titulo, "contenido": contenido}), "titulo": titulo}
        if accion == "informe":
            try:
                aid = int(datos.get("id"))
            except (TypeError, ValueError):
                raise ErrorApi(400, "Falta la hoja del informe.") from None
            f = self.archivo(yo, aid)
            if f["tipo"] != "hoja":
                raise ErrorApi(400, "Los informes se hacen a partir de una hoja de cálculo.")
            titulo, contenido = ia.informe(m, f["titulo"], f["contenido"], al_evento)
            return {**self.crear(yo, {"tipo": "texto", "titulo": titulo, "contenido": contenido}), "titulo": titulo}
        raise ErrorApi(404, "Marea no sabe hacer eso.")


ACCIONES_IA = ("formula", "explicar", "arreglar", "reescribir", "crear", "tabla", "informe")


class Manejador(BaseHTTPRequestHandler):
    server_version = "soffice/1"
    app: Aplicacion = None
    protocol_version = "HTTP/1.1"

    def log_message(self, formato, *args):
        if os.environ.get("SOFFICE_SILENCIO"):
            return
        sys.stderr.write(f"{self.log_date_time_string()} {self.ip()} {formato % args}\n")

    def ip(self):
        if self.app.publico:
            reenviada = self.headers.get("X-Forwarded-For", "")
            if reenviada:
                return reenviada.split(",")[-1].strip()
        return self.client_address[0]

    def galleta(self, nombre):
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
        except Exception:  # noqa: BLE001 - una cookie rota de otra web no debe tumbar la petición
            return None
        return cookie[nombre].value if nombre in cookie else None

    def cabeceras_seguridad(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; "
                         "connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")

    def responder(self, estado, datos, tipo, cookies=(), cache="no-store", extra=None):
        self.send_response(estado)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(datos)))
        self.send_header("Cache-Control", cache)
        self.cabeceras_seguridad()
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        for c in cookies:
            self.send_header("Set-Cookie", c)
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(datos)
            except (BrokenPipeError, ConnectionResetError):
                self.close_connection = True

    def flujo(self, trabajo):
        """Respuesta en directo: una línea JSON por evento (cola, pensando, texto, fin o error)."""
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.send_header("Cache-Control", "no-store, no-transform")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Connection", "close")
        self.cabeceras_seguridad()
        self.end_headers()
        self.close_connection = True

        def enviar(evento):
            try:
                self.wfile.write((json.dumps(evento, ensure_ascii=False, default=str) + "\n").encode("utf-8"))
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                pass
        try:
            resultado = dict(trabajo(enviar) or {})
            if "tipo" in resultado:                      # el tipo del archivo creado no pisa el del evento
                resultado["archivo"] = resultado.pop("tipo")
            enviar({**resultado, "tipo": "fin"})
        except ia.ErrorIa as err:
            enviar({"tipo": "error", "error": str(err)})
        except ErrorApi as err:
            enviar({"tipo": "error", "error": err.mensaje})
        except SBDError as err:
            self.log_message("SBD: %s", err)
            enviar({"tipo": "error", "error": "La base de datos no ha podido guardar el archivo."})
        except Exception as err:  # noqa: BLE001 - lo que falle dentro no puede dejar la respuesta a medias
            self.log_message("Marea: %r", err)
            enviar({"tipo": "error", "error": "Marea ha tenido un problema. Vuelve a intentarlo."})

    def json(self, estado, cuerpo, cookies=()):
        self.responder(estado, json.dumps(cuerpo, ensure_ascii=False, default=str).encode("utf-8"),
                       "application/json; charset=utf-8", cookies)

    def _segura(self):
        return "; Secure" if self.app.publico else ""

    def cookie_sesion(self, token):
        if token is None:
            return f"{COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax{self._segura()}"
        return f"{COOKIE}={token}; Path=/; Max-Age={int(DURACION_SESION.total_seconds())}; HttpOnly; SameSite=Lax{self._segura()}"

    def leer_crudo(self):
        try:
            largo = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            largo = 0
        self._crudo = b""
        self._demasiado = largo > MAX_CUERPO
        if self._demasiado:
            self.close_connection = True
            return
        if largo > 0:
            self._crudo = self.rfile.read(largo)

    def cuerpo(self):
        if getattr(self, "_demasiado", False):
            raise ErrorApi(413, f"Lo que has mandado ocupa más de {MAX_CUERPO // (1024 * 1024)} MB.")
        if not getattr(self, "_crudo", b""):
            return {}
        try:
            datos = json.loads(self._crudo.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise ErrorApi(400, "La petición no trae un JSON válido.") from None
        if not isinstance(datos, dict):
            raise ErrorApi(400, "La petición no trae un JSON válido.")
        return datos

    def redirigir(self, destino, cookies=()):
        self.send_response(302)
        self.send_header("Location", destino)
        self.send_header("Content-Length", "0")
        self.send_header("Cache-Control", "no-store")
        self.cabeceras_seguridad()
        for c in cookies:
            self.send_header("Set-Cookie", c)
        self.end_headers()

    def sso(self, ruta, consulta):
        """Las páginas por las que pasa quien entra (o sale) de sforms y scloud con su cuenta de soffice."""
        app = self.app
        q = {k: v[0] for k, v in consulta.items()}
        conf = app.suite.apps.get(q.get("app", ""))
        if ruta == "/sso/autorizar":
            if not conf:
                return self.redirigir("/")
            estado = q.get("estado", "")[:200]
            yo = app.usuario_de(self.galleta(COOKIE))
            if not yo:
                if q.get("silencioso"):
                    return self.redirigir(f"{conf['publica']}/sso/vuelta?" + urlencode({"error": "sin_sesion", "estado": estado}))
                pantalla = "registro" if q.get("registro") else "entrar"
                return self.redirigir(f"/#/{pantalla}?" + urlencode({"volver": "/sso/autorizar?" + urlencode({"app": q["app"], "estado": estado}), "app": q["app"]}))
            codigo = app.suite.nuevo_codigo(q["app"], yo)
            return self.redirigir(f"{conf['publica']}/sso/vuelta?" + urlencode({"codigo": codigo, "estado": estado}))
        if ruta == "/sso/salir":
            app.salir(self.galleta(COOKIE))
            return self.redirigir(app.suite.volver_valido(q.get("volver")) or "/", [self.cookie_sesion(None)])
        return self.estatico("/404.html")

    def do_GET(self):
        partes_url = urlsplit(self.path)
        ruta = partes_url.path
        if ruta in ("/sso/autorizar", "/sso/salir"):
            return self.sso(ruta, parse_qs(partes_url.query))
        if ruta.startswith("/api/"):
            return self.api("GET")
        m = re.fullmatch(r"/nuevo/(hoja|texto)/?", ruta)
        if m:
            # el menú común: «Hoja» y «Documento» crean uno nuevo y lo abren
            yo = self.app.usuario_de(self.galleta(COOKIE))
            if not yo:
                return self.redirigir("/#/entrar?" + urlencode({"volver": ruta}))
            r = self.app.crear(yo, {"tipo": m.group(1)})
            return self.redirigir(f"/{'h' if m.group(1) == 'hoja' else 't'}/{r['id']}")
        if re.fullmatch(r"/h/\d{1,12}/?", ruta):
            return self.estatico("/hoja.html")
        if re.fullmatch(r"/t/\d{1,12}/?", ruta):
            return self.estatico("/texto.html")
        return self.estatico(ruta)

    do_HEAD = do_GET

    def do_POST(self):
        return self.api("POST")

    def do_PUT(self):
        return self.api("PUT")

    def do_DELETE(self):
        return self.api("DELETE")

    def api(self, metodo):
        self.leer_crudo()
        try:
            self._api(metodo)
        except ErrorApi as err:
            self.json(err.estado, {"error": err.mensaje, **({"campo": err.campo} if err.campo else {}), **err.extra})
        except SBDError as err:
            self.log_message("SBD: %s", err)
            if getattr(err, "tipo", None) == "conexion":
                return self.json(503, {"error": "No hay conexión con la base de datos. Vuelve a intentarlo en un momento."})
            self.json(500, {"error": "La base de datos no ha podido hacer el cambio. No se ha guardado nada."})

    def _api(self, metodo):
        partes = urlsplit(self.path)
        ruta, consulta = partes.path, parse_qs(partes.query)
        app = self.app
        # Lo que cambia algo lleva una cabecera propia: un formulario HTML de otra web no puede ponerla.
        # (las llamadas por dentro de /api/sso/ no la llevan: van con la clave de la cuenta común y se comprueban abajo)
        por_dentro = ruta.startswith("/api/sso/") and ruta != "/api/sso/unir"
        if metodo != "GET" and not por_dentro and self.headers.get("X-Soffice") != "1":
            raise ErrorApi(403, "Petición rechazada.")

        if ruta == "/api/estado" and metodo == "GET":
            return self.json(200, {"ok": True, "registro": app.registro})

        # ---- cuentas ----
        if ruta == "/api/registro" and metodo == "POST":
            if not app.limite_registro.permitir(self.ip(), anotar=False):
                raise ErrorApi(429, "Se han creado varias cuentas desde aquí. Prueba dentro de un rato.")
            token = app.registrar(self.cuerpo())
            app.limite_registro.anotar(self.ip())
            return self.json(200, {"ok": True}, [self.cookie_sesion(token)])
        if ruta == "/api/entrar" and metodo == "POST":
            if not app.limite_acceso.permitir(self.ip()):
                raise ErrorApi(429, "Demasiados intentos. Espera unos minutos.")
            token = app.entrar(self.cuerpo())
            return self.json(200, {"ok": True}, [self.cookie_sesion(token)])
        if ruta == "/api/salir" and metodo == "POST":
            app.salir(self.galleta(COOKIE))
            return self.json(200, {"ok": True}, [self.cookie_sesion(None)])

        # ---- llamadas por dentro de sforms y scloud (con su clave; Apache no las deja pasar desde fuera) ----
        if ruta.startswith("/api/sso/"):
            otra = app.suite.app_de(self.headers)
            if not otra:
                raise ErrorApi(403, "Petición rechazada.")
            q = {k: v[0] for k, v in consulta.items()}
            if ruta == "/api/sso/canjear" and metodo == "POST":
                try:
                    return self.json(200, app.suite.canjear(otra, self.cuerpo().get("codigo")))
                except ErrorSuite as err:
                    raise ErrorApi(err.estado, str(err)) from None
            if ruta == "/api/sso/importar" and metodo == "POST":
                usuario = app.usuario_por_sso(q.get("sso"))
                origen = {"app": otra, "id": int(q["origen"]), "ruta": q.get("ruta", "")} if (q.get("origen") or "").isdigit() else None
                r = app.importar(usuario, unquote(q.get("nombre") or ""), self._crudo, origen)
                return self.json(200, {**r, "url": f"{app.suite.publica}/{'h' if r['tipo'] == 'hoja' else 't'}/{r['id']}"})
            m = re.fullmatch(r"/api/sso/ia/([a-z_]+)", ruta)
            if m and metodo == "POST":
                if not app.marea:
                    raise ErrorApi(503, "Marea, la IA de soffice, no está activada en este servidor.")
                usuario = app.usuario_por_sso(q.get("sso"))
                try:
                    app.marea.gastar(usuario["id"])
                except ia.ErrorIa as err:
                    raise ErrorApi(err.estado, str(err)) from None
                accion = m.group(1)
                if accion == "formulario":
                    peticion = self.cuerpo().get("peticion")
                    return self.flujo(lambda al_evento: ia.formulario(app.marea, peticion, al_evento))
                if accion == "resumir_archivo":
                    nombre, crudo = unquote(q.get("nombre") or "archivo"), self._crudo
                    return self.flujo(lambda al_evento: ia.resumir_archivo(app.marea, nombre, crudo, al_evento))
                raise ErrorApi(404, "Marea no sabe hacer eso.")
            raise ErrorApi(404, "Esa dirección no existe.")

        yo = app.usuario_de(self.galleta(COOKIE))
        if ruta == "/api/suite" and metodo == "GET":
            return self.json(200, {"activa": app.suite.activa, "enlaces": app.suite.enlaces() if app.suite.activa else {}})
        if ruta == "/api/yo" and metodo == "GET":
            return self.json(200, {"usuario": app.cuenta(yo) if yo else None, "registro": app.registro})
        if not yo:
            raise ErrorApi(401, "Tienes que entrar en tu cuenta.")
        if ruta == "/api/yo" and metodo == "PUT":
            return self.json(200, app.cambiar_cuenta(yo, self.cuerpo()))
        if ruta == "/api/yo" and metodo == "DELETE":
            res = app.borrar_cuenta(yo, self.cuerpo())
            return self.json(200, res, [self.cookie_sesion(None)])

        if ruta == "/api/ia" and metodo == "GET":
            return self.json(200, app.marea.estado(yo["id"]) if app.marea else {"activa": False})
        m = re.fullmatch(r"/api/ia/([a-z]+)", ruta)
        if m and metodo == "POST":
            accion = m.group(1)
            if accion not in ACCIONES_IA:
                raise ErrorApi(404, "Marea no sabe hacer eso.")
            if not app.marea:
                raise ErrorApi(503, "Marea, la IA de soffice, no está activada en este servidor.")
            if not app.limite_ia.permitir(self.ip()):
                raise ErrorApi(429, "Demasiadas peticiones a Marea seguidas. Espera unos minutos.")
            datos = self.cuerpo()
            try:
                app.marea.gastar(yo["id"])
            except ia.ErrorIa as err:
                raise ErrorApi(err.estado, str(err)) from None
            return self.flujo(lambda al_evento: app.ia(yo, accion, datos, al_evento))

        if ruta == "/api/archivos":
            if metodo == "GET":
                return self.json(200, app.mis_archivos(yo))
            if metodo == "POST":
                return self.json(200, app.crear(yo, self.cuerpo()))
        if ruta == "/api/suite/recientes" and metodo == "GET":
            return self.json(200, app.recientes_suite(yo) if app.suite.activa else {})
        if ruta == "/api/suite/scloud/archivos" and metodo == "GET":
            try:
                return self.json(200, app.scloud_archivos(yo, (consulta.get("buscar") or [""])[0]))
            except ErrorSuite as err:
                raise ErrorApi(err.estado, str(err)) from None
        if ruta == "/api/suite/scloud/abrir" and metodo == "POST":
            try:
                return self.json(200, app.scloud_abrir(yo, entero_o(self.cuerpo().get("id"))))
            except ErrorSuite as err:
                raise ErrorApi(err.estado, str(err)) from None
        if ruta == "/api/papelera" and metodo == "DELETE":
            return self.json(200, app.vaciar_papelera(yo))
        if ruta == "/api/importar" and metodo == "POST":
            if getattr(self, "_demasiado", False):
                raise ErrorApi(413, f"El archivo ocupa más de {MAX_CUERPO // (1024 * 1024)} MB.")
            if not app.limite_importar.permitir(self.ip()):
                raise ErrorApi(429, "Has subido muchos archivos seguidos. Espera unos minutos.")
            return self.json(200, app.importar(yo, unquote(self.headers.get("X-Nombre") or ""), self._crudo))

        m = re.fullmatch(r"/api/archivos/(\d{1,12})/scloud", ruta)
        if m and metodo == "POST":
            try:
                return self.json(200, app.scloud_guardar(yo, int(m.group(1))))
            except ErrorSuite as err:
                raise ErrorApi(err.estado, str(err)) from None
        m = re.fullmatch(r"/api/archivos/(\d{1,12})(/copia|/restaurar|/exportar)?", ruta)
        if m:
            aid, sub = int(m.group(1)), m.group(2)
            if sub is None:
                if metodo == "GET":
                    return self.json(200, app.archivo(yo, aid))
                if metodo == "PUT":
                    return self.json(200, app.guardar(yo, aid, self.cuerpo()))
                if metodo == "DELETE":
                    if consulta.get("definitivo") == ["1"]:
                        return self.json(200, app.borrar(yo, aid))
                    return self.json(200, app.a_papelera(yo, aid))
            elif sub == "/copia" and metodo == "POST":
                return self.json(200, app.duplicar(yo, aid))
            elif sub == "/restaurar" and metodo == "POST":
                return self.json(200, app.restaurar(yo, aid))
            elif sub == "/exportar" and metodo == "GET":
                formato = (consulta.get("formato") or [""])[0]
                try:
                    hoja = int((consulta.get("hoja") or ["0"])[0])
                except ValueError:
                    hoja = 0
                datos, titulo = app.exportar(yo, aid, formato, hoja)
                limpio, nombre = nombre_de_archivo(titulo, formato)
                return self.responder(200, datos, TIPO_MIME[formato], extra={
                    "Content-Disposition": f"attachment; filename=\"{quote(limpio)}.{formato}\"; filename*=UTF-8''{quote(nombre)}"})
        raise ErrorApi(404, "Esa dirección de la API no existe.")

    def estatico(self, ruta):
        if ruta in ("/", ""):
            ruta = "/index.html"
        partes = [p for p in ruta.split("/") if p]
        destino = None
        if partes and not any(p in ("..", ".") or "\\" in p for p in partes):
            destino = (WEB / Path(*partes)).resolve()
        valido = destino is not None and WEB in destino.parents and destino.is_file() and destino.relative_to(WEB).parts[0] in ESTATICOS
        if not valido:
            pagina = WEB / "404.html"
            return self.responder(404, pagina.read_bytes() if pagina.exists() else b"No encontrado", "text/html; charset=utf-8")
        tipo = mimetypes.guess_type(destino.name)[0] or "application/octet-stream"
        if tipo.startswith("text/") or tipo == "image/svg+xml":
            tipo += "; charset=utf-8"
        cache = "public, max-age=604800" if partes[0] == "fuentes" else "no-cache"
        self.responder(200, destino.read_bytes(), tipo, cache=cache)


def crear_servidor(dir_datos, host="127.0.0.1", puerto=8107, publico=False, marea=None, suite=None):
    Path(dir_datos).mkdir(parents=True, exist_ok=True)
    bd = abrir_bd(dir_datos)
    bd.preparar()
    app = Aplicacion(bd, publico, marea, suite if suite is not None else Suite(Path(dir_datos) / "apps.json"))
    app.asegurar_sso()
    manejador = type("ManejadorSoffice", (Manejador,), {"app": app})
    servidor = ThreadingHTTPServer((host, puerto), manejador)
    servidor.daemon_threads = True
    return servidor, app, bd


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--puerto", type=int, default=8107)
    parser.add_argument("--datos", default=str(RAIZ / "datos"), help="carpeta donde SBD guarda la base «soffice»")
    parser.add_argument("--publico", action="store_true", help="detrás de un proxy con HTTPS: cookies Secure y X-Forwarded-For")
    parser.add_argument("--demo", action="store_true", help="si no hay cuentas, crea una de ejemplo con archivos inventados")
    parser.add_argument("--sin-registro", action="store_true", help="no deja crear cuentas nuevas desde la web")
    parser.add_argument("--sin-copias", action="store_true", help="no hace la copia diaria de la base en datos/.copias")
    parser.add_argument("--sin-ia", action="store_true", help="sin Marea, la IA")
    parser.add_argument("--ia-url", default=os.environ.get("SOFFICE_IA_URL", ia.URL), help="dónde está Ollama")
    parser.add_argument("--ia-modelo", default=os.environ.get("SOFFICE_IA_MODELO", ia.MODELO), help="el modelo de Ollama que usa Marea")
    parser.add_argument("--ia-usos", type=int, default=ia.USOS_DIA, help="peticiones a Marea por cuenta y día")
    args = parser.parse_args()

    marea = None if args.sin_ia else ia.Marea(args.ia_url, args.ia_modelo, args.ia_usos)
    servidor, app, bd = crear_servidor(args.datos, args.host, args.puerto, args.publico, marea)
    app.registro = not args.sin_registro
    if args.demo:
        from api import demo
        cuenta = demo.sembrar(app)
        if cuenta:
            print(f"Cuenta de ejemplo: {cuenta[0]} · contraseña: {cuenta[1]}", flush=True)

    parar = threading.Event()

    def mantenimiento():
        while not parar.is_set():
            try:
                app.purgar_papelera()
                if not args.sin_copias and not bd.remota:
                    bd.copia_diaria(14)
            except Exception as err:  # noqa: BLE001
                print(f"Mantenimiento: {err}", file=sys.stderr, flush=True)
            parar.wait(6 * 3600)

    threading.Thread(target=mantenimiento, daemon=True).start()

    def al_parar(*_):
        parar.set()
        threading.Thread(target=servidor.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, al_parar)
    signal.signal(signal.SIGINT, al_parar)
    print(f"soffice en http://{args.host}:{args.puerto} · {bd.descripcion}"
          f" · Marea: {'desactivada' if not marea else f'{marea.modelo} en {marea.url}' + ('' if marea.disponible() else ' (todavía no responde)')}"
          f" · cuenta común: {', '.join(app.suite.apps) or 'sin otras webs'}", flush=True)
    try:
        servidor.serve_forever()
    finally:
        bd.cerrar()


if __name__ == "__main__":
    main()
