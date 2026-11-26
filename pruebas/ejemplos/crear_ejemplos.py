"""Crea los archivos de ejemplo hechos «con otro programa» que importa la prueba test_ejemplos_externos.

    python pruebas/ejemplos/crear_ejemplos.py

Solo hace falta para volver a generarlos: usa openpyxl y python-docx (pip install openpyxl python-docx).
soffice no las necesita para nada; aquí sirven para comprobar que abre archivos que no ha hecho él.
"""

import datetime
import io
import struct
import zlib
from pathlib import Path

import docx
import openpyxl
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Inches, Pt, RGBColor
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

AQUI = Path(__file__).resolve().parent

# ---------- ventas.xlsx ----------
wb = openpyxl.Workbook()
ws = wb.active
ws.title = "Ventas 2026"
ws["A1"] = "Informe de ventas"
ws["A1"].font = Font(bold=True, size=16, color="1F4E79")
ws.merge_cells("A1:E1")
for i, t in enumerate(["Producto", "Unidades", "Precio", "Total", "Fecha"], 1):
    c = ws.cell(row=3, column=i, value=t)
    c.font = Font(bold=True, color="FFFFFF")
    c.fill = PatternFill("solid", fgColor="4472C4")
    c.alignment = Alignment(horizontal="center")
for r, (p, u, pr) in enumerate([("Teclado", 12, 24.5), ("Ratón", 30, 9.99), ("Monitor", 4, 189), ("Cable USB-C", 55, 4.75)], 4):
    ws.cell(row=r, column=1, value=p)
    ws.cell(row=r, column=2, value=u)
    ws.cell(row=r, column=3, value=pr).number_format = '#,##0.00 "€"'
    ws.cell(row=r, column=4, value=f"=B{r}*C{r}").number_format = '#,##0.00 "€"'
    ws.cell(row=r, column=5, value=datetime.date(2026, 11, r)).number_format = "dd/mm/yyyy"
ws["A9"] = "Total"
ws["A9"].font = Font(bold=True)
ws["D9"] = "=SUM(D4:D7)"
ws["D9"].number_format = '#,##0.00 "€"'
ws["D9"].font = Font(bold=True)
ws["D9"].border = Border(top=Side(style="thin"))
ws["A10"], ws["D10"] = "Media", "=AVERAGE(D4:D7)"
ws["A11"], ws["D11"] = "Más caro", "=INDEX(A4:A7,MATCH(MAX(C4:C7),C4:C7,0))"
ws["A12"], ws["D12"] = "¿Alguno caro?", '=IF(COUNTIF(C4:C7,">100")>0,"Sí","No")'
ws["F4"] = 0.125
ws["F4"].number_format = "0.0%"
ws.column_dimensions["A"].width = 22
ws.row_dimensions[1].height = 30
ws2 = wb.create_sheet("Resumen")
ws2["A1"], ws2["B1"] = "Total desde otra hoja", "='Ventas 2026'!D9*1.21"
ws2["A2"] = "Texto con salto\nde línea"
ws2["A2"].alignment = Alignment(wrap_text=True)
wb.save(AQUI / "ventas.xlsx")

# ---------- memoria.docx ----------
def png(ancho, alto):
    crudo = b"".join(b"\x00" + bytes([40, 120, 200]) * ancho for _ in range(alto))
    def trozo(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + trozo(b"IHDR", struct.pack(">IIBBBBB", ancho, alto, 8, 2, 0, 0, 0)) + trozo(b"IDAT", zlib.compress(crudo)) + trozo(b"IEND", b"")

d = docx.Document()
d.add_heading("Memoria del proyecto", 0)
p = d.add_paragraph("Este documento lo ha hecho ")
p.add_run("otro programa").bold = True
p.add_run(" para probar la importación. Lleva ")
p.add_run("cursiva").italic = True
p.add_run(", ")
r = p.add_run("color")
r.font.color.rgb = RGBColor(0xC0, 0x30, 0x60)
r.font.size = Pt(14)
p.add_run(" y un tamaño distinto.")
d.add_heading("Objetivos", level=1)
for t in ("Leer los estilos", "Leer las listas", "Leer las tablas"):
    d.add_paragraph(t, style="List Bullet")
d.add_heading("Pasos", level=2)
for t in ("Primero", "Segundo"):
    d.add_paragraph(t, style="List Number")
d.add_paragraph("Una cita importante.", style="Quote")
d.add_paragraph("Texto centrado").alignment = WD_ALIGN_PARAGRAPH.CENTER
tabla = d.add_table(rows=3, cols=3)
tabla.style = "Table Grid"
for i in range(3):
    for j in range(3):
        tabla.cell(i, j).text = f"F{i + 1}C{j + 1}"
tabla.cell(0, 0).merge(tabla.cell(0, 1)).text = "Unida"
d.add_page_break()
d.add_heading("Con imagen", level=1)
d.add_picture(io.BytesIO(png(120, 60)), width=Inches(2))
d.save(AQUI / "memoria.docx")

# ---------- datos.csv (como lo guarda Excel en español) ----------
(AQUI / "datos.csv").write_text("Nombre;Edad;Alta\nAna;31;03/02/2024\nLuis;27;15/06/2025\nMarta;45;22/11/2026\n", encoding="utf-8")
print("Ejemplos creados en", AQUI)
