#!/bin/bash
# Une soffice, sforms y scloud con una sola cuenta (la de soffice): crea una clave por web y los archivos
# de configuración de cada una. Se puede lanzar las veces que haga falta: si ya existen, conserva las claves.
#   sudo bash despliegue/unir-suite.sh
# Después, publicar las tres para que lo lean al arrancar (soffice primero):
#   sudo bash despliegue/desplegar.sh && sudo bash ../sforms/despliegue/desplegar.sh && sudo bash ../scloud/despliegue/desplegar.sh
# Para separarlas otra vez: borrar los tres archivos y reiniciar los tres servicios.
set -euo pipefail

for s in soffice sforms scloud; do
  [ -d "/srv/$s/datos" ] || { echo "✕ $s no está publicada (falta /srv/$s/datos)" >&2; exit 1; }
done

python3 - <<'PY'
import json, os, pwd, secrets
from pathlib import Path

PUBLICA = {"soffice": "https://soffice.serenaesteve.com", "sforms": "https://sforms.serenaesteve.com",
           "scloud": "https://scloud.serenaesteve.com"}
INTERNA = {"soffice": "http://127.0.0.1:8107", "sforms": "http://127.0.0.1:8106", "scloud": "http://127.0.0.1:8104"}

def escribir(ruta, datos, usuario):
    ruta = Path(ruta)
    tmp = ruta.with_suffix(".tmp")
    tmp.write_text(json.dumps(datos, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    u = pwd.getpwnam(usuario)
    os.chown(tmp, u.pw_uid, u.pw_gid)
    os.chmod(tmp, 0o600)
    tmp.replace(ruta)
    print(f"✓ {ruta} ({usuario}, 600)")

ruta_apps = Path("/srv/soffice/datos/apps.json")
antes = json.loads(ruta_apps.read_text()) if ruta_apps.exists() else {}
claves = {app: (antes.get("apps", {}).get(app, {}).get("secreto") or secrets.token_urlsafe(32)) for app in ("sforms", "scloud")}

escribir(ruta_apps, {"publica": PUBLICA["soffice"], "apps": {
    app: {"secreto": claves[app], "publica": PUBLICA[app], "interna": INTERNA[app]} for app in claves}}, "soffice")
for app in claves:
    escribir(f"/srv/{app}/datos/suite.json", {"app": app, "secreto": claves[app], "soffice": PUBLICA["soffice"],
                                              "soffice_interna": INTERNA["soffice"], "propia": PUBLICA[app], "enlaces": PUBLICA}, app)
PY
echo "Listo. Ahora hay que volver a publicar las tres (ver arriba) para que lo lean."
