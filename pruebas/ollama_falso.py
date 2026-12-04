"""Un Ollama de mentira para las pruebas: responde al instante con textos fijos según la tarea que se le
pide (se distingue por las instrucciones), en trozos, como el de verdad.

    python pruebas/ollama_falso.py 11999      # también se puede arrancar suelto
"""

import json
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODELO = "qwen2.5:7b"

RESPUESTAS = [
    ("FORMULA: =... (the corrected", "FORMULA: =IFERROR(B2/C2,0)\nEXPLICACION: Daba error al dividir entre cero; ahora pone 0 en ese caso."),
    ("FORMULA:", 'FORMULA: =AVERAGEIF(A2:A6,"Ocio",C2:C6)\nEXPLICACION: Calcula la media de lo real solo en las filas de Ocio.'),
    ("profesor de hojas de cálculo", "Suma los valores de la columna C desde la fila 2 hasta la 6."),
    ("Diseñas formularios", "TITULO: Taller de cerámica\nDESCRIPCION: Apúntate al taller del sábado.\nPREGUNTA: Nombre y apellidos | corta | | obligatoria\nPREGUNTA: ¿Qué turno prefieres? | única | Mañana; Tarde | obligatoria\nPREGUNTA: ¿Algo más? | parrafo | | opcional"),
    ("Resume en español de España este documento", "Un documento de prueba.\n- Primer punto importante"),
    ("Explica en español de España, en tres a cinco", "La tabla recoge productos y sus precios."),
    ("Sacas los datos de un texto", "TITULO: Notas del curso\nCOLUMNAS: Alumno | Nota\nFILA: Ana | 8,5\nFILA: Luis | 6\nFILA: Marta | 9\nTOTAL:"),
    ("Diseña una hoja", "TITULO: Gastos del viaje\nCOLUMNAS: Concepto | Importe (€) | Fecha\nFILA: Vuelo | 180 | 05/03/2027\nFILA: Hotel | 240,5 | 05/03/2027\nFILA: Museos | 36 | 06/03/2027\nTOTAL: Importe (€)"),
    ("analista de datos", "## Resumen\nLos datos recogen los gastos del mes.\n\n## Lo que destaca\n- El gasto más alto es el **alquiler**.\n\n## Conclusiones\nEl mes cuadra con lo previsto."),
    ("Escribes documentos", "# Carta de prueba\n\n## Saludo\nHola, [tu nombre].\n\n- Un punto\n- Otro punto"),
    ("Continúa el texto", "Y así siguió la historia, con calma."),
    ("Resume el texto", "En resumen: todo bien."),
    ("Corrige solo", "Texto corregido por la prueba."),
    ("Reescribe el texto", "Texto reescrito por la prueba.\n\nCon un segundo párrafo."),
]


class Manejador(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path == "/api/tags":
            datos = json.dumps({"models": [{"name": MODELO}]}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(datos)))
            self.end_headers()
            self.wfile.write(datos)
        else:
            self.send_error(404)

    def do_POST(self):
        cuerpo = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)))
        sistema = next((m["content"] for m in cuerpo.get("messages", []) if m["role"] == "system"), "")
        texto = next((r for clave, r in RESPUESTAS if clave in sistema), "No sé.")
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.end_headers()
        for i in range(0, len(texto), 7):
            linea = {"model": MODELO, "message": {"role": "assistant", "content": texto[i:i + 7]}, "done": False}
            self.wfile.write((json.dumps(linea) + "\n").encode())
            self.wfile.flush()
            time.sleep(0.005)
        self.wfile.write((json.dumps({"model": MODELO, "message": {"role": "assistant", "content": ""}, "done": True}) + "\n").encode())


def arrancar(puerto=0):
    srv = ThreadingHTTPServer(("127.0.0.1", puerto), Manejador)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"


if __name__ == "__main__":
    srv, url = arrancar(int(sys.argv[1]) if len(sys.argv) > 1 else 11999)
    print("Ollama falso en", url, flush=True)
    threading.Event().wait()
