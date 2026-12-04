"""El lado de sforms y scloud de la cuenta común: entrar con la cuenta de soffice y hablar con soffice por dentro.

Este archivo es igual en las tres webs (soffice lo guarda como api/suite_cliente.py; sforms y scloud lo copian).
Solo usa la biblioteca estándar. La configuración está en datos/suite.json:
  { "app": "sforms", "secreto": "…",
    "soffice": "https://soffice.serenaesteve.com", "soffice_interna": "http://127.0.0.1:8107",
    "propia": "https://sforms.serenaesteve.com",
    "enlaces": { "soffice": "…", "sforms": "…", "scloud": "…" } }
Sin ese archivo, la web funciona sola, con sus cuentas de siempre.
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


class ErrorSoffice(Exception):
    def __init__(self, mensaje, estado=502):
        super().__init__(mensaje)
        self.estado = estado


class Soffice:
    def __init__(self, ruta=None, config=None):
        if config is None and ruta and Path(ruta).exists():
            config = json.loads(Path(ruta).read_text(encoding="utf-8"))
        c = config or {}
        self.app = c.get("app") or ""
        self.secreto = c.get("secreto") or ""
        self.publica = (c.get("soffice") or "").rstrip("/")
        self.interna = (c.get("soffice_interna") or "").rstrip("/")
        self.propia = (c.get("propia") or "").rstrip("/")
        self.enlaces = c.get("enlaces") or {}
        self._pendientes = {}             # token → (identidad, caduca): cuentas por unir que esperan la contraseña antigua
        self._cerrojo = threading.Lock()

    @property
    def activa(self):
        return bool(self.app and self.secreto and self.publica and self.interna)

    # ---------- entrar ----------
    def url_autorizar(self, estado, silencioso=False, registro=False):
        q = {"app": self.app, "estado": estado}
        if silencioso:
            q["silencioso"] = "1"
        if registro:
            q["registro"] = "1"
        return f"{self.publica}/sso/autorizar?" + urllib.parse.urlencode(q)

    def url_salir(self):
        return f"{self.publica}/sso/salir?" + urllib.parse.urlencode({"app": self.app, "volver": self.propia + "/"})

    def canjear(self, codigo):
        """El código que trae la persona → quién es: {sso, correo, nombre}."""
        return self.json("POST", "/api/sso/canjear", datos={"codigo": codigo})

    # ---------- cuentas a medio unir ----------
    def apartar(self, identidad, minutos=10):
        token = secrets.token_urlsafe(24)
        with self._cerrojo:
            ahora = time.time()
            for t in [t for t, (_, hasta) in self._pendientes.items() if hasta < ahora]:
                del self._pendientes[t]
            self._pendientes[token] = (identidad, ahora + minutos * 60)
        return token

    def pendiente(self, token, quitar=False):
        with self._cerrojo:
            dato = self._pendientes.pop(token, None) if quitar else self._pendientes.get(token)
        if not dato or dato[1] < time.time():
            return None
        return dato[0]

    # ---------- llamadas por dentro ----------
    def secreto_ok(self, app, secreto):
        return bool(self.activa and app == "soffice" and secreto and hmac.compare_digest(self.secreto.encode(), str(secreto).encode()))

    def peticion(self, metodo, ruta, *, params=None, datos=None, crudo=None, tiempo=30):
        """Llama a soffice por dentro; devuelve la respuesta abierta (para leerla en directo) o lanza ErrorSoffice."""
        if not self.activa:
            raise ErrorSoffice("Esta web no está conectada con soffice.", 503)
        url = self.interna + ruta + ("?" + urllib.parse.urlencode(params) if params else "")
        cuerpo = json.dumps(datos).encode() if datos is not None else crudo
        cab = {"X-Suite-App": self.app, "X-Suite-Secreto": self.secreto}
        if datos is not None:
            cab["Content-Type"] = "application/json"
        elif crudo is not None:
            cab["Content-Type"] = "application/octet-stream"
        try:
            return urllib.request.urlopen(urllib.request.Request(url, data=cuerpo, method=metodo, headers=cab), timeout=tiempo)
        except urllib.error.HTTPError as err:
            try:
                mensaje = json.loads(err.read().decode()).get("error")
            except (ValueError, UnicodeDecodeError):
                mensaje = None
            raise ErrorSoffice(mensaje or "soffice no ha podido hacerlo.", err.code) from None
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            raise ErrorSoffice("soffice no responde ahora mismo.", 503) from None

    def json(self, metodo, ruta, **kw):
        with self.peticion(metodo, ruta, **kw) as r:
            return json.loads(r.read().decode("utf-8"))
