# soffice · hojas de cálculo y documentos

Un paquete de ofimática para la web, hecho desde cero. De momento trae dos programas:

- **shoja**, la hoja de cálculo (como Excel).
- **stexto**, el procesador de textos (como Word).

Los dos abren y guardan archivos de Microsoft Office (.xlsx y .docx) sin ninguna librería externa. Los archivos se guardan en tu cuenta, en una base de datos [SBD](https://sbd.serenaesteve.com).

Publicado en **https://soffice.serenaesteve.com**.

## shoja · hoja de cálculo

- **Fórmulas como en Excel en español:** `=SUMA(A1:A3;1,5)`, coma decimal y `;` entre argumentos. Si escribes los nombres en inglés (`=SUM`) también funcionan. Hay unas 140 funciones:
  - matemáticas: `SUMA`, `REDONDEAR`, `SUMAPRODUCTO`…
  - condicionales: `SUMAR.SI.CONJUNTO`, `CONTAR.SI`…
  - lógicas: `SI`, `SI.ERROR`, `SI.CONJUNTO`…
  - búsqueda: `BUSCARV`, `BUSCARX`, `INDICE`, `COINCIDIR`…
  - texto: `TEXTO("dd/mm/aaaa")`, `UNIRCADENAS`…
  - fechas: `HOY`, `FECHA.MES`, `SIFECHA`, `DIAS.LAB`…
  - estadística y finanzas: `PAGO`, `VNA`…

  Lo que no se puede calcular da los errores de Excel (`#¡DIV/0!`, `#N/D`, `#¡REF!`…). Las referencias circulares se detectan.
- **Escribir:** entiende lo que escribes en español (`1.234,5`, `15%`, `12,50 €`, `22/11/2026`, `14:30`). Al escribir una fórmula:
  - autocompleta las funciones y explica sus argumentos;
  - colorea las referencias;
  - puedes señalar celdas con el ratón o con las flechas.
- **Varias hojas:** con nombre y color, y fórmulas que miran de una a otra (`='Datos 2026'!B4`).
- **Formato:** número, moneda, porcentaje, fecha, hora y científico, con más o menos decimales. También fuente y tamaño, negrita, cursiva, subrayado, tachado, colores de texto y de relleno, alineación, ajustar texto, bordes y celdas combinadas.
- **Filas y columnas:** insertar y eliminar (las fórmulas se ajustan solas en todas las hojas), cambiar el tamaño arrastrando y ajustarlo al contenido con doble clic.
- **Trabajar rápido:**
  - controlador de relleno, que continúa series (1, 2, 3…, lunes, martes…, enero…, «Tema 1», «Tema 2»…, fechas) y desplaza las fórmulas;
  - copiar, cortar y pegar, también desde otras hojas de cálculo y webs, y pegar solo los valores;
  - ordenar (detecta la fila de títulos), buscar y reemplazar, y autosuma;
  - resumen de la selección (suma, promedio y recuento);
  - zoom, deshacer y rehacer, e imprimir o guardar en PDF.
- **Atajos de teclado como los de Excel:** Intro, Tab, F2, Ctrl+flechas, Ctrl+Intro, Alt+Intro, Ctrl+;, Alt+=…

## stexto · procesador de textos

- **Páginas de verdad:** A4 o carta, vertical u horizontal, con tres márgenes. Un párrafo que no cabe baja entero a la página siguiente. Hay saltos de página y números de página.
- **Estilos:** Título, Subtítulo, Encabezado 1, 2 y 3, Cita y Código. También fuentes y tamaños, negrita, cursiva, subrayado, tachado, superíndice, subíndice, color y resaltado.
- **Párrafos:** alineación (también justificado), sangría e interlineado.
- **Listas:** con viñetas, numeradas (también anidadas) y listas de tareas que se marcan con un clic.
- **Tablas:** con su barra para añadir o quitar filas y columnas y marcar la fila de cabecera.
- **Imágenes:** se pegan, se arrastran o se eligen; se reducen solas y se les cambia el tamaño y la alineación.
- **Más:** enlaces, líneas horizontales, buscar y reemplazar (resalta todo lo encontrado), esquema con los encabezados para saltar por el documento y recuento de palabras y páginas.
- **Atajos como los de Markdown al escribir:**
  - `# ` y `## ` para los encabezados;
  - `- ` y `1. ` para las listas;
  - `> ` para una cita;
  - `[] ` para una lista de tareas.
- **Al pegar** desde Word, Google Docs o una web se queda el formato útil y se limpia el resto.

## Lo común

- **Inicio:**
  - plantillas con miniatura (presupuesto, lista de tareas, factura, carta, informe y acta);
  - cada archivo con una miniatura sacada de su contenido;
  - búsqueda y filtros (hojas, documentos, destacados);
  - papelera durante 30 días.
- **Importar y exportar:** arrastra o elige un `.xlsx`, `.csv`, `.docx`, `.txt` o `.md` para abrirlo. Desde el menú Archivo se descarga en `.xlsx`, `.csv`, `.docx` o `.txt`.
- **Guardado:** se guarda solo. Si el mismo archivo se edita en dos ventanas, la segunda se entera en vez de pisar a la primera.
- **Aspecto y cuentas:** modo claro y oscuro (la hoja sigue siendo papel blanco), escritorio y móvil, cuentas con correo y espacio por cuenta.

## En local

```bash
python3 servidor.py --demo          # http://127.0.0.1:8107 · demo@soffice.local / soffice-demo
```

Sin dependencias: Python 3.10+ y SBD, copiado en `sbd/`. Los datos van a `./datos`, en la base `soffice`. Si existe `datos/sbd.json`, usa un servidor de SBD en vez de la base local.

## Pruebas

```bash
python3 -m unittest discover -s pruebas -t .     # servidor, Excel y Word (22)
node pruebas/motor.test.mjs                      # motor de cálculo y modelo de shoja (22 grupos)
python pruebas/navegador.py                      # de punta a punta en Chromium, con Playwright (17)
python pruebas/produccion.py                     # la web publicada, con una cuenta temporal que borra al acabar
```

- **`pruebas/ejemplos`:** un .xlsx, un .docx y un .csv hechos con otros programas, para comprobar que soffice los abre bien. Se vuelven a generar con `crear_ejemplos.py`, que necesita openpyxl y python-docx; soffice no las usa.
- **`pruebas/capturas`:** las capturas que dejan la prueba del navegador y la de producción.

## Publicar

```bash
sudo bash despliegue/integrar-sbd.sh   # solo la primera vez: copia de SBD, base «soffice», usuario soffice_app y clave
sudo bash despliegue/desplegar.sh      # cada vez que cambie el código; no toca los datos
```

El servicio `soffice.service` escucha en 127.0.0.1:8107 detrás de Apache, que pone el HTTPS con Let's Encrypt.

## Cómo está hecho

- **`servidor.py`:** HTTP, cuentas, archivos, papelera, importar y exportar.
- **`api/migraciones/*.sbd`:** el esquema, en el lenguaje de SBD. Cada archivo guarda su contenido entero como JSON junto a una «vista» pequeña para la miniatura y un número de versión.
- **`api/ooxml/`:** lectura y escritura de Office con la biblioteca estándar (`zipfile` y `xml.etree`):
  - `xlsx.py`: valores, fórmulas (también las compartidas), estilos, formatos de número, colores del tema, combinadas, anchos y altos;
  - `docx.py`: estilos, listas, tablas con celdas combinadas, imágenes, enlaces, saltos y tamaño de página;
  - `formulas.py`: traduce las fórmulas entre español e inglés con la misma tabla de nombres que usa el motor (`web/js/hoja/nombres.js`);
  - `csvs.py`: el CSV.
- **`web/js/hoja/`:** shoja.
  - `motor.js`: lee y calcula las fórmulas.
  - `formato.js`: cómo se ve cada valor y cómo se entiende lo que se escribe.
  - `modelo.js`: los cambios con su historial.
  - `rejilla.js`: la rejilla. Solo pinta lo que se ve, así que aguanta hojas grandes.
- **`web/js/texto/`:** stexto, con su paginación y un historial propio de deshacer. `limpiar.js` deja el HTML solo con lo que el editor sabe pintar y guardar.
- **Seguridad:**
  - contraseñas con PBKDF2 y sesión en cookie HttpOnly;
  - todo lo que cambia algo lleva la cabecera `X-Soffice` (contra CSRF);
  - frenos por IP al entrar, registrarse e importar;
  - cada cuenta solo ve lo suyo;
  - en los archivos que se suben se limita lo que ocupan descomprimidos (contra las bombas zip) y se rechaza el XML con entidades;
  - el CSV neutraliza las fórmulas (`=`, `+`, `-`, `@`);
  - la política de contenido (CSP) no deja ejecutar nada que no sea de la propia web.
