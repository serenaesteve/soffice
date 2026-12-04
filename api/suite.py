"""Una sola cuenta para soffice, sforms y scloud: soffice es la cuenta de las tres.

Cómo entra alguien en sforms o scloud con su cuenta de soffice:
  1. la web le manda a soffice: /sso/autorizar?app=sforms&estado=…  (si no ha entrado, soffice le pide entrar)
  2. soffice le devuelve a la web con un código de un solo uso que caduca en dos minutos
  3. la web canjea el código directamente con soffice, por dentro del servidor (/api/sso/canjear, con su clave)
     y recibe quién es: sso_id (al azar y fijo), correo y nombre
La contraseña nunca pasa por las otras webs. Las llamadas internas (en los dos sentidos) llevan la clave de
cada web y Apache no las deja pasar desde fuera.

La configuración está en datos/apps.json:
  { "publica": "https://soffice.serenaesteve.com",
    "apps": { "sforms": { "secreto": "…", "publica": "https://sforms.serenaesteve.com", "interna": "http://127.0.0.1:8106" },
              "scloud": { "secreto": "…", "publica": "https://scloud.serenaesteve.com", "interna": "http://127.0.0.1:8104" } } }
Sin ese archivo, soffice funciona sola, como antes.
"""

import hmac
import json
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

CADUCIDAD_CODIGO = 120
NOMBRES = {"sforms": "sforms · formularios", "scloud": "scloud · nube"}


class ErrorSuite(Exception):
    def __init__(self, mensaje, estado=502):
        super().__init__(mensaje)
        self.estado = estado


class Suite:
    def __init__(self, ruta=None, config=None):
        if config is None and ruta and Path(ruta).exists():
            config = json.loads(Path(ruta).read_text(encoding="utf-8"))
        config = config or {}
        self.publica = (config.get("publica") or "").rstrip("/")
        self.apps = {k: {**v, "publica": v["publica"].rstrip("/"), "interna": v["interna"].rstrip("/")}
                     for k, v in (config.get("apps") or {}).items() if v.get("secreto") and v.get("publica") and v.get("interna")}
        self._codigos = {}
        self._cerrojo = threading.Lock()

    @property
    def activa(self):
        return bool(self.apps)

    def enlaces(self):
        """Lo que necesita el menú común de cada web."""
        return {"soffice": self.publica or "/", **{k: v["publica"] for k, v in self.apps.items()}}

    # ---------- códigos de un solo uso ----------
    def nuevo_codigo(self, app, usuario):
        codigo = secrets.token_urlsafe(32)
        with self._cerrojo:
            ahora = time.time()
            for c in [c for c, (_, _, hasta) in self._codigos.items() if hasta < ahora]:
                del self._codigos[c]
            self._codigos[codigo] = (app, {"sso": usuario["sso_id"], "correo": usuario["correo"], "nombre": usuario["nombre"]}, ahora + CADUCIDAD_CODIGO)
        return codigo

    def canjear(self, app, codigo):
        with self._cerrojo:
            dato = self._codigos.pop(str(codigo or ""), None)
        if not dato or dato[0] != app or dato[2] < time.time():
            raise ErrorSuite("El código no vale o ha caducado. Vuelve a entrar.", 400)
        return dato[1]

    # ---------- quién llama por dentro ----------
    def app_de(self, cabeceras):
        """La web que hace una llamada interna, si trae su clave; None si no."""
        app = cabeceras.get("X-Suite-App") or ""
        secreto = cabeceras.get("X-Suite-Secreto") or ""
        conf = self.apps.get(app)
        if conf and secreto and hmac.compare_digest(conf["secreto"].encode(), secreto.encode()):
            return app
        return None

    def volver_valido(self, url):
        """Solo se vuelve a una de nuestras webs (nada de redirecciones abiertas)."""
        url = str(url or "")
        for conf in self.apps.values():
            if url == conf["publica"] or url.startswith(conf["publica"] + "/"):
                return url
        return None

    # ---------- llamar a las otras webs ----------
    def llamar(self, app, metodo, ruta, *, params=None, datos=None, crudo=None, tiempo=8, flujo=False):
        conf = self.apps.get(app)
        if not conf:
            raise ErrorSuite(f"{app} no está conectada con soffice.", 503)
        url = conf["interna"] + ruta + ("?" + urllib.parse.urlencode(params) if params else "")
        cuerpo = json.dumps(datos).encode() if datos is not None else crudo
        req = urllib.request.Request(url, data=cuerpo, method=metodo,
                                     headers={"X-Suite-App": "soffice", "X-Suite-Secreto": conf["secreto"],
                                              **({"Content-Type": "application/json"} if datos is not None else {}),
                                              **({"Content-Type": "application/octet-stream"} if crudo is not None else {})})
        try:
            r = urllib.request.urlopen(req, timeout=tiempo)
        except urllib.error.HTTPError as err:
            try:
                mensaje = json.loads(err.read().decode()).get("error")
            except (ValueError, UnicodeDecodeError):
                mensaje = None
            raise ErrorSuite(mensaje or f"{app} no ha podido hacerlo.", err.code) from None
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            raise ErrorSuite(f"{app} no responde ahora mismo.", 503) from None
        if flujo:
            return r
        with r:
            datos_r = r.read()
            if "json" in (r.headers.get("Content-Type") or ""):
                return json.loads(datos_r.decode("utf-8"))
            return datos_r, r.headers

    def avisar(self, ruta, datos):
        """Avisa a todas las webs (salir, baja) sin esperar: si una no contesta, no frena a las demás."""
        for app in self.apps:
            threading.Thread(target=self._avisar_una, args=(app, ruta, datos), daemon=True).start()

    def _avisar_una(self, app, ruta, datos):
        try:
            self.llamar(app, "POST", ruta, datos=datos, tiempo=5)
        except ErrorSuite:
            pass
