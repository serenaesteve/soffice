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

## Marea · la IA de soffice

Marea no quiere ser un asistente de chat pegado al lado: está dentro de lo que ya haces y todo lo que propone se puede ver antes de aplicarlo y deshacer. Funciona **en el propio servidor**, con un modelo de lenguaje abierto ([Ollama](https://ollama.com) con qwen2.5 7b, sin tarjeta gráfica): no depende de ninguna empresa y lo que le pides no sale de ahí.

- **shoja · fórmulas hablando:** escribes «la media de los gastos de ocio» (en el panel de Marea, o `?la media de los gastos de ocio` directamente en una celda) y propone la fórmula en español, con su explicación y lo que daría en esa celda. También explica la fórmula de una celda y, si da error, busca la causa y propone el arreglo.
- **De la hoja al informe:** desde una hoja, Marea redacta un documento de stexto con lo que dicen los datos: resumen, lo que destaca y conclusiones, más las tablas.
- **stexto · escribir mejor:** al seleccionar texto aparece Marea para dejarlo más claro, más formal, más cercano, más corto, corregir las faltas o resumirlo. También sigue escribiendo a partir de lo que llevas, resume el documento entero o saca una tabla (una hoja nueva) de un texto con datos.
- **Créalo con Marea:** en el inicio, una frase («los gastos de un viaje de cuatro días a Roma», «una carta para pedir una beca») y Marea crea la hoja o el documento.

Un modelo pequeño se equivoca más que uno grande, así que Marea está hecha para que eso se note poco:

- **Fórmulas:** las escribe en inglés (es lo que mejor conoce) y las traduce soffice con su propio traductor. El motor de shoja las prueba antes de enseñarlas y, si no funcionan, se las devuelve a Marea con el motivo para que escriba otra.
- **Informes:** las tablas y las cifras (totales, medias, máximos y mínimos) las calcula soffice. Marea solo redacta, con esas cifras, y el informe dice que lo ha escrito la IA.
- **Hojas nuevas:** Marea responde en un formato de líneas muy sencillo y la hoja (estilos, euros, fechas, totales con fórmulas) la construye soffice.
- **Respuestas:** llegan en directo, palabra a palabra, y las peticiones esperan su turno en una cola. Hay un límite de usos por cuenta y día.

## Lo común

- **Inicio:**
  - plantillas con miniatura (presupuesto, lista de tareas, factura, carta, informe y acta);
  - cada archivo con una miniatura sacada de su contenido;
  - búsqueda y filtros (hojas, documentos, destacados);
  - papelera durante 30 días.
- **Importar y exportar:** arrastra o elige un `.xlsx`, `.csv`, `.docx`, `.txt` o `.md` para abrirlo. Desde el menú Archivo se descarga en `.xlsx`, `.csv`, `.docx` o `.txt`.
- **Guardado:** se guarda solo. Si el mismo archivo se edita en dos ventanas, la segunda se entera en vez de pisar a la primera.
- **Aspecto y cuentas:** modo claro y oscuro (la hoja sigue siendo papel blanco), escritorio y móvil, cuentas con correo y espacio por cuenta.

## Una cuenta para soffice, sforms y scloud

soffice es también la cuenta de [sforms](https://sforms.serenaesteve.com) (formularios) y [scloud](https://scloud.serenaesteve.com) (nube). Cada web sigue en su dirección y con su código, pero se entra una vez y vale para las tres:

- **Entrar una vez:** si ya has entrado en soffice, sforms y scloud te reconocen solas al abrirlas. Salir en cualquiera sale de las tres.
- **Cuentas de antes:** quien ya tenía cuenta en sforms o scloud la une a la de soffice escribiendo su contraseña antigua una vez (soffice no comprueba los correos, así que el correo solo no basta). En scloud también se puede empezar una nube nueva.
- **Menú común:** el botón de los puntos lleva a las tres webs y crea una hoja o un documento nuevos desde cualquiera.
- **Inicio único:** el inicio de soffice enseña también los últimos formularios y los últimos archivos de la nube.
- **soffice y scloud:** abrir desde scloud, guardar en scloud (encima del original o como copia) y, desde scloud, «Abrir en shoja / stexto».
- **Marea en las tres:** «Créalo con Marea» en sforms diseña un formulario a partir de una frase, y «Resumir con Marea» en scloud explica un documento o una hoja.
- **Borrar la cuenta:** se borra también lo que se creó con ella en sforms y scloud; las cuentas de antes, con su propia contraseña, solo se separan.

Cómo funciona: la web manda a la persona a soffice (`/sso/autorizar`), soffice la devuelve con un código de un solo uso que caduca en dos minutos, y la web lo canjea por dentro del servidor con su clave (`/api/sso/canjear`). La contraseña nunca pasa por las otras webs, y a ellas solo les llegan el nombre, el correo y un identificador al azar. Todo lo de `/api/sso/` va por dentro, con la clave de cada web, y Apache no lo deja pasar desde fuera. Sin los archivos de configuración (`datos/apps.json` aquí y `datos/suite.json` en las otras), cada web funciona sola, como antes.

## En local

```bash
python3 servidor.py --demo          # http://127.0.0.1:8107 · demo@soffice.local / soffice-demo
```

Para Marea hace falta [Ollama](https://ollama.com) con el modelo: `ollama pull qwen2.5:7b`. Se puede cambiar con `--ia-modelo` (y `--ia-url`, `--ia-usos`); con `--sin-ia`, soffice funciona igual pero sin Marea.

Sin dependencias: Python 3.10+ y SBD, copiado en `sbd/`. Los datos van a `./datos`, en la base `soffice`. Si existe `datos/sbd.json`, usa un servidor de SBD en vez de la base local.

## Pruebas

```bash
python3 -m unittest discover -s pruebas -t .     # servidor, Excel, Word, Marea y la cuenta común (32)
node pruebas/motor.test.mjs                      # motor de cálculo y modelo de shoja (22 grupos)
python pruebas/navegador.py                      # de punta a punta en Chromium, con Playwright (20)
python pruebas/suite.py                          # soffice, sforms y scloud juntas con una cuenta (10); busca las otras en ../sforms y ../scloud
python pruebas/produccion.py                     # la web publicada (también Marea), con una cuenta temporal que borra al acabar
python3 pruebas/comparar_modelos.py qwen2.5:7b   # compara modelos de Ollama para Marea con las mismas fórmulas
```

- **`pruebas/ejemplos`:** un .xlsx, un .docx y un .csv hechos con otros programas, para comprobar que soffice los abre bien. Se vuelven a generar con `crear_ejemplos.py`, que necesita openpyxl y python-docx; soffice no las usa.
- **`pruebas/capturas`:** las capturas que dejan la prueba del navegador y la de producción.

## Publicar

```bash
sudo bash despliegue/integrar-sbd.sh   # solo la primera vez: copia de SBD, base «soffice», usuario soffice_app y clave
sudo bash despliegue/desplegar.sh      # cada vez que cambie el código; no toca los datos
sudo bash despliegue/unir-suite.sh     # solo la primera vez: las claves de la cuenta común (después, publicar también sforms y scloud)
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
- **`api/ia.py`:** Marea: la cola, el límite por cuenta, las instrucciones de cada tarea y lo que convierte sus respuestas en fórmulas, hojas y documentos. `web/js/marea.js` lee las respuestas en directo y pinta el panel. Las pruebas usan un Ollama de mentira (`pruebas/ollama_falso.py`) que responde al instante.
- **`api/suite.py`:** la cuenta común del lado de soffice: códigos de un solo uso, quién llama por dentro y las llamadas a sforms y scloud. **`api/suite_cliente.py`** es el lado de sforms y scloud (lo copian tal cual), y **`web/suite/`**, el menú común, igual en las tres.
- **`web/js/texto/`:** stexto, con su paginación y un historial propio de deshacer. `limpiar.js` deja el HTML solo con lo que el editor sabe pintar y guardar.
- **Seguridad:**
  - contraseñas con PBKDF2 y sesión en cookie HttpOnly;
  - todo lo que cambia algo lleva la cabecera `X-Soffice` (contra CSRF);
  - frenos por IP al entrar, registrarse e importar;
  - cada cuenta solo ve lo suyo;
  - en los archivos que se suben se limita lo que ocupan descomprimidos (contra las bombas zip) y se rechaza el XML con entidades;
  - el CSV neutraliza las fórmulas (`=`, `+`, `-`, `@`);
  - la política de contenido (CSP) no deja ejecutar nada que no sea de la propia web.
