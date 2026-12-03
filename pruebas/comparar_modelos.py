"""Compara modelos de Ollama para Marea con las mismas peticiones de fórmulas (sirve para elegir modelo).

    python3 pruebas/comparar_modelos.py qwen2.5:7b qwen2.5:3b

Usa las mismas instrucciones que Marea (api/ia.py) y una tabla de gastos de ejemplo. Para cada petición
enseña la fórmula que propone, traducida al español, si el motor la daría por buena (comprobación aquí
solo de forma: que la fórmula se pueda leer) y cuánto tarda. Al acabar, descarga el modelo de la memoria.
Ojo: un modelo grande puede dejar el servidor sin memoria (qwen2.5:14b la agotaba).
"""

import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from api import ia  # noqa: E402

TABLA = {"desde": 2, "hasta": 20, "celda": "F2", "columnas": [
    {"letra": "A", "titulo": "Concepto", "tipo": "texto", "ejemplos": ["Ocio", "Alquiler", "Compra"]},
    {"letra": "B", "titulo": "Previsto", "tipo": "moneda"},
    {"letra": "C", "titulo": "Real", "tipo": "moneda"},
    {"letra": "D", "titulo": "Fecha", "tipo": "fecha"}]}
PETICIONES = [
    ("media de lo real solo para Ocio", 'PROMEDIO.SI(A2:A20;"Ocio";C2:C20)'),
    ("cuántos gastos reales pasan de 100 euros", 'CONTAR.SI(C2:C20;">100")'),
    ("total real de Compra y Ocio juntos", "SUMAR.SI"),
    ("diferencia entre lo real y lo previsto en total", "C2:C20"),
    ("el concepto con el gasto real más alto", "INDICE(A2:A20;COINCIDIR(MAX(C2:C20)"),
    ("si el total real supera 2000 pon Cuidado y si no Bien", 'SI(SUMA(C2:C20)>2000;"Cuidado";"Bien")'),
    ("previsto de Alquiler", 'SUMAR.SI(A2:A20;"Alquiler";B2:B20)'),
]

for modelo in sys.argv[1:] or [ia.MODELO]:
    marea = ia.Marea(modelo=modelo)
    if not marea.disponible():
        print(f"{modelo}: no está en Ollama (ollama pull {modelo})")
        continue
    print(f"===== {modelo}")
    aciertos = 0
    for peticion, esperado in PETICIONES:
        t = time.time()
        try:
            r = ia.formula(marea, peticion, TABLA)
            bien = esperado.replace(" ", "") in r["formula"].replace(" ", "")
            aciertos += bien
            print(f"  {'✓' if bien else '·'} {time.time() - t:5.1f} s  {peticion}\n             {r['formula']}")
        except ia.ErrorIa as err:
            print(f"  ✕ {time.time() - t:5.1f} s  {peticion}: {err}")
    print(f"  {aciertos} de {len(PETICIONES)} como se esperaba (revisa a ojo las demás: puede haber otras fórmulas válidas)")
    import json
    import urllib.request
    urllib.request.urlopen(urllib.request.Request(f"{marea.url}/api/generate", data=json.dumps({"model": modelo, "keep_alive": 0}).encode()), timeout=30).read()
