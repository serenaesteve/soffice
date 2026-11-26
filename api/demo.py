"""Cuenta y archivos de ejemplo (todo inventado) para probar soffice en local: python3 servidor.py --demo"""

import json
from pathlib import Path

CORREO = "demo@soffice.local"
CONTRASENA = "soffice-demo"
PLANTILLAS = Path(__file__).resolve().parents[1] / "web" / "js" / "plantillas.json"


def sembrar(app):
    with app.bd.conexion() as con:
        if con.valor("buscar usuarios mostrar contar()"):
            return None
    app.registrar({"correo": CORREO, "nombre": "Lucía Demo", "contrasena": CONTRASENA})
    yo = None
    with app.bd.conexion() as con:
        yo = con.una("buscar usuarios donde correo = ? mostrar id, correo, nombre", [CORREO])
    plantillas = {p["id"]: p for p in json.loads(PLANTILLAS.read_text(encoding="utf-8"))}
    for clave in ("acta", "factura", "informe", "tareas", "carta", "presupuesto"):
        p = plantillas[clave]
        app.crear(yo, {"tipo": p["tipo"], "titulo": p["nombre"], "contenido": p["contenido"]})
    return CORREO, CONTRASENA
