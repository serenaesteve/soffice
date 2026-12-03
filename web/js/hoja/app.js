// shoja: la hoja de cálculo de soffice.
import { api, h, icono, avisar, abrirMenu, cerrarMenu, dialogo, confirmar, reducido } from "../util.js";
import { abrir, Guardado, barraDocumento, menuEn, selectorColor, verAtajos, CTRL } from "../comun.js";
import { Modelo } from "./modelo.js";
import { Rejilla, COLORES_REF } from "./rejilla.js";
import { nombreCelda, textoRango, leerRango, leerCelda, MAX_COLS, MAX_FILAS, letras, esFormula, clave, deClave, citarHoja, analizar, referencias, esErr, E, Rango } from "./motor.js";
import { estadoMarea, abrirPanel, cerrarPanel, preguntar, perla, botonAccion } from "../marea.js";
import { mostrar, textoParaEditar } from "./formato.js";

const raiz = document.getElementById("app");
const FUENTES = ["DM Sans", "Playfair Display", "DM Mono", "Arial", "Georgia", "Times New Roman", "Verdana", "Courier New"];
const TAMANOS = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48];
const FORMATOS = [
  ["general", "General", "1234,5"], ["numero", "Número", "1.234,50"], ["moneda", "Moneda", "1.234,50 €"],
  ["porcentaje", "Porcentaje", "12,34%"], ["fecha", "Fecha", "22/11/2026"], ["hora", "Hora", "14:30"],
  ["fechahora", "Fecha y hora", "22/11/2026 14:30"], ["cientifico", "Científica", "1,23E+03"], ["texto", "Texto", "abc"],
];
const NOMBRE_FORMATO = Object.fromEntries(FORMATOS.map(([k, n]) => [k, n]));

let modelo, rejilla, guardado, archivo;
const ui = {};

// =====================================================================
//  arranque
// =====================================================================

function iniciar({ yo, archivo: a }) {
  archivo = a;
  modelo = new Modelo(archivo.contenido);
  guardado = new Guardado({
    id: archivo.id, version: archivo.version,
    obtener: () => ({ contenido: modelo.libro.json(), vista: modelo.vista() }),
  });

  const barra = barraDocumento({
    tipo: "hoja", archivo, yo, guardado,
    menuArchivo: [{ texto: "Imprimir o guardar en PDF", icono: "imprimir", alPulsar: imprimir }],
  });
  const cinta = construirCinta();
  const formula = construirBarraFormula();
  const lienzo = h("main.lienzo-hoja", { "aria-label": "Hoja de cálculo" });
  const pie = construirPie();
  raiz.replaceChildren(barra, cinta, formula, lienzo, pie);

  rejilla = new Rejilla(lienzo, modelo, {
    alSeleccionar: () => { actualizarCinta(); actualizarFormula(); actualizarResumen(); },
    alEditar: (texto) => { if (texto === null) actualizarFormula(); else if (document.activeElement !== ui.fx) ui.fx.value = texto; ajustarFx(); },
    alMenu: (e, zona) => menuContextual(e, zona),
    alAtajo: (e) => atajo(e),
    alCopiar: (cortar) => avisar(cortar ? "Cortado: pega donde quieras moverlo." : "Copiado.", { ms: 1600 }),
    alColorear: () => {},
    alPreguntar: (pregunta) => abrirMarea({ pregunta }),
  });
  modelo.alCambiar = (tx) => {
    if (tx?.sel && (modelo.deshacerPila.at(-1) !== tx)) {
      // deshacer/rehacer: vuelve a donde estaba
      if (tx.sel.hoja !== rejilla.hojaIdx && modelo.hojas[tx.sel.hoja]) rejilla.cambiarHoja(tx.sel.hoja);
      rejilla.seleccionarRango(tx.sel.rango, tx.sel.sel);
    }
    if (rejilla.hojaIdx >= modelo.hojas.length) rejilla.cambiarHoja(modelo.hojas.length - 1);
    rejilla._geo = { cols: null, filas: null };
    rejilla.pintar();
    pintarPestanas();
    actualizarCinta(); actualizarFormula(); actualizarResumen();
    guardado.cambiado();
  };
  pintarPestanas();
  rejilla.pintar();
  rejilla.seleccionar(0, 0, { sinAnimar: true });
  // Lo importado o recién creado puede traer fórmulas sin su valor guardado: se calculan y se guardan
  // (así la miniatura del inicio y el .xlsx que se descargue llevan los resultados).
  const sinValor = (archivo.contenido.hojas || []).some((hj) => Object.values(hj.celdas || {}).some((c) => esFormula(c?.v) && c.r === undefined));
  if (sinValor || !archivo.vista) guardado.cambiado();
  rejilla.enfocar();
  addEventListener("ver-atajos", mostrarAtajos);
  estadoMarea().then((e) => { if (e?.activa) ui.marea.hidden = false; });
  addEventListener("cambio-tema", () => rejilla.pintar());
  // el hueco de la cabecera sigue a la altura real de cada barra
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && ["s", "p", "f", "h"].includes(e.key.toLowerCase()) && !rejilla.tieneFoco()) atajo(e);
  });
}

// =====================================================================
//  la cinta
// =====================================================================
function boton(ic, etiqueta, alPulsar, { atajo: tecla, id, conMenu } = {}) {
  const b = h("button.icono-boton.cinta__boton", { type: "button", "aria-label": etiqueta, title: tecla ? `${etiqueta} (${tecla})` : etiqueta, ...(conMenu ? { "aria-haspopup": "menu" } : {}) }, icono(ic));
  b.addEventListener("pointerdown", (e) => e.preventDefault());       // la celda no pierde el foco
  b.addEventListener("click", (e) => alPulsar(b, e));
  if (id) ui[id] = b;
  return b;
}
const sep = () => h("span.cinta__sep", { "aria-hidden": "true" });
const desplegable = (id, texto, alPulsar, ancho) => {
  const b = h("button.cinta__desplegable", { type: "button", "aria-haspopup": "menu", style: ancho ? { width: ancho } : null }, h("span", texto), icono("abajo"));
  b.addEventListener("pointerdown", (e) => e.preventDefault());
  b.addEventListener("click", () => alPulsar(b));
  ui[id] = b;
  return b;
};

function construirCinta() {
  const colorBarra = (id) => h("span.cinta__color", { "data-id": id });
  const bTexto = boton("colortexto", "Color del texto", (b) => selectorColor(b, { actual: celdaActiva()?.s?.c, sinColor: "Automático", alElegir: (c) => estilo((s) => ({ ...s, c })) }), { id: "color" });
  bTexto.append(colorBarra("c"));
  const bRelleno = boton("relleno", "Color de relleno", (b) => selectorColor(b, { actual: celdaActiva()?.s?.f, alElegir: (f) => estilo((s) => ({ ...s, f })) }), { id: "relleno" });
  bRelleno.append(colorBarra("f"));
  return h("div.cinta.cristal", { role: "toolbar", "aria-label": "Herramientas" },
    boton("deshacer", "Deshacer", () => deshacer(), { atajo: `${CTRL}+Z`, id: "deshacer" }),
    boton("rehacer", "Rehacer", () => rehacer(), { atajo: `${CTRL}+Y`, id: "rehacer" }),
    sep(),
    desplegable("formato", "General", menuFormato, "112px"),
    boton("moneda", "Formato de moneda", () => formatoNumero({ t: "moneda", d: 2, s: "€" })),
    boton("porcentaje", "Formato de porcentaje", () => formatoNumero({ t: "porcentaje", d: 0 })),
    boton("menosdecimales", "Menos decimales", () => decimales(-1)),
    boton("masdecimales", "Más decimales", () => decimales(1)),
    sep(),
    desplegable("fuente", "DM Sans", menuFuente, "126px"),
    desplegable("tamano", "10", menuTamano, "60px"),
    sep(),
    boton("negrita", "Negrita", () => alternar("b"), { atajo: `${CTRL}+B`, id: "b" }),
    boton("cursiva", "Cursiva", () => alternar("i"), { atajo: `${CTRL}+I`, id: "i" }),
    boton("subrayado", "Subrayado", () => alternar("u"), { atajo: `${CTRL}+U`, id: "u" }),
    boton("tachado", "Tachado", () => alternar("t"), { id: "t" }),
    bTexto, bRelleno,
    sep(),
    boton("izquierda", "Alinear a la izquierda", () => alinear("izq"), { id: "al-izq" }),
    boton("centro", "Centrar", () => alinear("centro"), { id: "al-centro" }),
    boton("derecha", "Alinear a la derecha", () => alinear("der"), { id: "al-der" }),
    boton("ajustar", "Ajustar texto", () => alternar("w"), { id: "w" }),
    boton("combinar", "Combinar celdas", () => combinar(), { id: "combinar" }),
    boton("bordes", "Bordes", (b) => menuBordes(b), { conMenu: true }),
    sep(),
    boton("filaarriba", "Insertar filas o columnas", (b) => menuInsertar(b), { conMenu: true }),
    boton("ordenar", "Ordenar de la A a la Z", () => ordenar(true)),
    boton("ordenarz", "Ordenar de la Z a la A", () => ordenar(false)),
    boton("funcion", "Insertar función", (b) => menuFunciones(b), { conMenu: true }),
    boton("lupa", "Buscar y reemplazar", () => buscar(), { atajo: `${CTRL}+F` }),
    boton("quitarformato", "Borrar formato", () => hacer("Borrar formato", (hj, r) => modelo.borrarFormato(hj, r))),
    botonMarea(),
  );
}

function celdaActiva() { return rejilla?.hoja.celda(rejilla.sel.c, rejilla.sel.f); }
function hacer(nombre, fn) {
  const r = rejilla.rango;
  rejilla.terminarEdicion(true);
  const res = modelo.hacer(nombre, () => fn(rejilla.hoja, r), rejilla.estadoSel());
  rejilla.enfocar();
  return res;
}
function estilo(cambio) { hacer("Formato", (hj, r) => modelo.estilo(hj, r, cambio)); }
function alternar(prop) {
  const activo = !!celdaActiva()?.s?.[prop];
  estilo((s) => ({ ...s, [prop]: activo ? undefined : 1 }));
}
function alinear(a) {
  const actual = celdaActiva()?.s?.a;
  estilo((s) => ({ ...s, a: actual === a ? undefined : a }));
}
function formatoNumero(n) { estilo((s) => ({ ...s, n: n?.t === "general" ? undefined : n })); }
function decimales(d) {
  const s = celdaActiva()?.s || {};
  const v = modelo.libro.valor(rejilla.hoja, rejilla.sel.c, rejilla.sel.f);
  let n = s.n ? { ...s.n } : null;
  if (!n || n.t === "general") {
    const texto = typeof v === "number" ? String(v) : "";
    n = { t: "numero", d: (texto.split(".")[1] || "").length, m: 0 };
  }
  if (!["numero", "moneda", "porcentaje", "cientifico"].includes(n.t)) return;
  delete n.x;
  n.d = Math.max(0, Math.min(10, (n.d ?? 2) + d));
  formatoNumero(n);
}

function menuFormato(b) {
  const actual = celdaActiva()?.s?.n?.t || "general";
  abrirMenu(b, FORMATOS.map(([t, nombre, ejemplo]) => ({
    texto: `${nombre} · ${ejemplo}`, marcado: actual === t,
    alPulsar: () => formatoNumero(t === "general" ? { t } : { t, ...(t === "numero" ? { d: 2, m: 1 } : t === "moneda" ? { d: 2, s: "€" } : t === "porcentaje" ? { d: 2 } : t === "cientifico" ? { d: 2 } : {}) }),
  })), { ancho: "250px" });
}
function menuFuente(b) {
  const actual = celdaActiva()?.s?.fn || "DM Sans";
  abrirMenu(b, FUENTES.map((f) => ({ texto: f, marcado: actual === f, icono: h("span.muestra-fuente", { style: { fontFamily: `'${f}'` } }, "Aa"), alPulsar: () => estilo((s) => ({ ...s, fn: f === "DM Sans" ? undefined : f })) })));
}
function menuTamano(b) {
  const actual = celdaActiva()?.s?.z || 10;
  abrirMenu(b, TAMANOS.map((z) => ({ texto: String(z), marcado: actual === z, alPulsar: () => estilo((s) => ({ ...s, z: z === 10 ? undefined : z })) })), { ancho: "90px" });
}
function menuBordes(b) {
  const op = [["todos", "Todos los bordes"], ["exterior", "Borde exterior"], ["interiores", "Bordes interiores"], ["abajo", "Borde inferior"], ["arriba", "Borde superior"], ["izq", "Borde izquierdo"], ["der", "Borde derecho"], ["ninguno", "Sin bordes"]];
  abrirMenu(b, op.map(([t, texto]) => ({ texto, icono: t === "ninguno" ? "x" : "bordes", alPulsar: () => hacer("Bordes", (hj, r) => modelo.bordes(hj, r, t)) })));
}
function menuInsertar(b) {
  abrirMenu(b, [
    { texto: "Fila encima", icono: "filaarriba", alPulsar: () => insertar("f", 0) },
    { texto: "Fila debajo", icono: "filaabajo", alPulsar: () => insertar("f", 1) },
    { texto: "Columna a la izquierda", icono: "colizq", alPulsar: () => insertar("c", 0) },
    { texto: "Columna a la derecha", icono: "colder", alPulsar: () => insertar("c", 1) },
    "linea",
    { texto: "Eliminar filas", icono: "papelera", alPulsar: () => eliminar("f") },
    { texto: "Eliminar columnas", icono: "papelera", alPulsar: () => eliminar("c") },
    "linea",
    { texto: "Hoja nueva", icono: "hoja", alPulsar: nuevaHoja },
  ]);
}
const FUNCIONES_MENU = [["SUMA", "Suma"], ["PROMEDIO", "Promedio"], ["CONTAR", "Contar números"], ["MAX", "Máximo"], ["MIN", "Mínimo"], ["SI", "Si…"], ["BUSCARV", "Buscar en una tabla"], ["CONTAR.SI", "Contar si…"], ["SUMAR.SI", "Sumar si…"], ["REDONDEAR", "Redondear"], ["CONCATENAR", "Juntar textos"], ["HOY", "Fecha de hoy"]];
function menuFunciones(b) {
  abrirMenu(b, [
    { texto: "Autosuma", icono: "funcion", alPulsar: autosuma },
    "linea",
    ...FUNCIONES_MENU.map(([f, texto]) => ({ texto: `${f} · ${texto}`, alPulsar: () => insertarFuncion(f) })),
  ], { ancho: "250px" });
}
function insertarFuncion(f) {
  rejilla.terminarEdicion(true);
  rejilla.empezarEdicion("editar", `=${f}(`);
  rejilla.actualizarAyuda();
}
// Σ: suma lo que hay encima (o a la izquierda); con un rango, pone los totales debajo
function autosuma() {
  const hj = rejilla.hoja, { c, f } = rejilla.sel, r = rejilla.rango;
  const num = (cc, ff) => typeof modelo.libro.valor(hj, cc, ff) === "number";
  if (r.c1 === r.c2 && r.f1 === r.f2) {
    let ff = f - 1;
    while (ff >= 0 && num(c, ff)) ff--;
    if (ff < f - 1) return rejilla.empezarEdicion("editar", `=SUMA(${nombreCelda(c, ff + 1)}:${nombreCelda(c, f - 1)})`);
    let cc = c - 1;
    while (cc >= 0 && num(cc, f)) cc--;
    if (cc < c - 1) return rejilla.empezarEdicion("editar", `=SUMA(${nombreCelda(cc + 1, f)}:${nombreCelda(c - 1, f)})`);
    return rejilla.empezarEdicion("editar", "=SUMA()");
  }
  const a = modelo.acotar(hj, r);
  hacer("Autosuma", () => { for (let cc = a.c1; cc <= a.c2; cc++) modelo.escribir(hj, cc, a.f2 + 1, `=SUMA(${nombreCelda(cc, a.f1)}:${nombreCelda(cc, a.f2)})`); });
}

function actualizarCinta() {
  if (!rejilla) return;
  const s = celdaActiva()?.s || {};
  for (const p of ["b", "i", "u", "t", "w"]) ui[p]?.setAttribute("aria-pressed", String(!!s[p]));
  for (const a of ["izq", "centro", "der"]) ui[`al-${a}`]?.setAttribute("aria-pressed", String(s.a === a));
  ui.combinar?.setAttribute("aria-pressed", String(!!rejilla.hoja.unidaEn(rejilla.sel.c, rejilla.sel.f)));
  ui.formato.firstChild.textContent = NOMBRE_FORMATO[s.n?.t || "general"] || "Personalizado";
  ui.fuente.firstChild.textContent = s.fn || "DM Sans";
  ui.tamano.firstChild.textContent = String(s.z || 10);
  document.querySelector('.cinta__color[data-id="c"]')?.style.setProperty("--color", s.c || "var(--tinta)");
  document.querySelector('.cinta__color[data-id="f"]')?.style.setProperty("--color", s.f || "transparent");
  ui.deshacer.disabled = !modelo.deshacerPila.length;
  ui.rehacer.disabled = !modelo.rehacerPila.length;
}

// =====================================================================
//  barra de fórmulas
// =====================================================================
function construirBarraFormula() {
  ui.nombre = h("input.formula__nombre", { "aria-label": "Celda o rango", spellcheck: "false", value: "A1" });
  ui.nombre.addEventListener("focus", () => ui.nombre.select());
  ui.nombre.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { actualizarFormula(); rejilla.enfocar(); }
    if (e.key !== "Enter") return;
    e.preventDefault();
    const t = ui.nombre.value.trim();
    let hoja = rejilla.hojaIdx, ref = t;
    if (t.includes("!")) { const [n, r] = [t.slice(0, t.lastIndexOf("!")).replace(/^'|'$/g, ""), t.slice(t.lastIndexOf("!") + 1)]; const i = modelo.hojas.findIndex((x) => x.nombre.toLowerCase() === n.toLowerCase()); if (i >= 0) hoja = i; ref = r; }
    const r = leerRango(ref);
    if (!r) { avisar("Escribe una celda como B4 o un rango como A1:C10."); return; }
    if (hoja !== rejilla.hojaIdx) cambiarHoja(hoja);
    rejilla.seleccionar(r.c1, r.f1);
    if (r.c2 !== r.c1 || r.f2 !== r.f1) rejilla.seleccionar(r.c2, r.f2, { extender: true });
    rejilla.enfocar();
  });
  ui.fx = h("textarea.formula__texto", { rows: 1, "aria-label": "Contenido de la celda", spellcheck: "false" });
  ui.fx.addEventListener("focus", () => { ui.formula.classList.add("activa"); ajustarFx(); });
  ui.fx.addEventListener("blur", () => { ui.formula.classList.remove("activa"); ajustarFx(); });
  ui.fx.addEventListener("input", () => { rejilla.desdeBarra(ui.fx.value); ajustarFx(); });
  ui.fx.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.altKey && !e.shiftKey) { e.preventDefault(); rejilla.terminarEdicion(true, { df: 1 }); rejilla.enfocar(); }
    else if (e.key === "Enter" && e.altKey) { e.preventDefault(); const p = ui.fx.selectionStart; ui.fx.value = ui.fx.value.slice(0, p) + "\n" + ui.fx.value.slice(ui.fx.selectionEnd); ui.fx.setSelectionRange(p + 1, p + 1); rejilla.desdeBarra(ui.fx.value); }
    else if (e.key === "Escape") { e.preventDefault(); rejilla.terminarEdicion(false); rejilla.enfocar(); }
    else if (e.key === "Tab") { e.preventDefault(); rejilla.terminarEdicion(true, { dc: e.shiftKey ? -1 : 1 }); rejilla.enfocar(); }
  });
  const fx = h("button.formula__fx", { type: "button", "aria-label": "Insertar función", title: "Insertar función" }, icono("funcion"));
  fx.addEventListener("pointerdown", (e) => e.preventDefault());
  fx.addEventListener("click", () => menuFunciones(fx));
  ui.formula = h("div.formula.cristal", ui.nombre, fx, ui.fx);
  return ui.formula;
}
function ajustarFx() {
  const fx = ui.fx;
  fx.style.height = "auto";
  const activa = document.activeElement === fx;
  fx.style.height = `${Math.min(activa ? 120 : 30, Math.max(30, fx.scrollHeight))}px`;
}
function actualizarFormula() {
  if (!rejilla) return;
  const r = rejilla.rango;
  const una = rejilla.hoja.unidaEn(rejilla.sel.c, rejilla.sel.f);
  const esUna = (r.c1 === r.c2 && r.f1 === r.f2) || (una && una.c1 === r.c1 && una.c2 === r.c2 && una.f1 === r.f1 && una.f2 === r.f2);
  if (document.activeElement !== ui.nombre) {
    ui.nombre.value = esUna ? nombreCelda(rejilla.sel.c, rejilla.sel.f)
      : r.f2 >= MAX_FILAS - 1 && r.c2 >= MAX_COLS - 1 ? "Todo"
      : r.f2 >= MAX_FILAS - 1 ? `${letras(r.c1)}:${letras(r.c2)}`
      : r.c2 >= MAX_COLS - 1 ? `${r.f1 + 1}:${r.f2 + 1}` : textoRango(r);
  }
  if (!rejilla.edicion && document.activeElement !== ui.fx) ui.fx.value = textoParaEditar(celdaActiva());
  ajustarFx();
}

// =====================================================================
//  pie: hojas, resumen y zoom
// =====================================================================
function construirPie() {
  ui.pestanas = h("div.pestanas", { role: "tablist", "aria-label": "Hojas" });
  ui.gotaPestana = h("span.pestanas__gota", { "aria-hidden": "true" });
  const mas = h("button.icono-boton.pie__mas", { type: "button", "aria-label": "Añadir una hoja", title: "Añadir una hoja" }, icono("mas"));
  mas.addEventListener("click", nuevaHoja);
  const lista = h("button.icono-boton", { type: "button", "aria-label": "Todas las hojas", title: "Todas las hojas", "aria-haspopup": "menu" }, icono("lista"));
  lista.addEventListener("click", () => abrirMenu(lista, modelo.hojas.map((hj, i) => ({ texto: hj.nombre, marcado: i === rejilla.hojaIdx, alPulsar: () => cambiarHoja(i) })), { rol: "listbox" }));
  ui.resumen = h("button.pie__resumen", { type: "button", title: "Copiar el resumen" });
  ui.resumen.addEventListener("click", () => { navigator.clipboard?.writeText(ui.resumen.textContent).then(() => avisar("Resumen copiado.", { ms: 1500 })).catch(() => {}); });
  ui.zoom = h("span.pie__zoom", "100%");
  const zoom = (d) => {
    const pasos = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2];
    const i = pasos.indexOf(rejilla.z);
    const z = pasos[Math.max(0, Math.min(pasos.length - 1, (i < 0 ? 3 : i) + d))];
    rejilla.ponerZoom(z);
    ui.zoom.textContent = `${Math.round(z * 100)}%`;
  };
  const menos = h("button.icono-boton", { type: "button", "aria-label": "Alejar" }, h("span.pie__signo", "−"));
  menos.addEventListener("click", () => zoom(-1));
  const masZ = h("button.icono-boton", { type: "button", "aria-label": "Acercar" }, h("span.pie__signo", "+"));
  masZ.addEventListener("click", () => zoom(1));
  return h("footer.pie.cristal",
    mas, lista,
    h("div.pestanas__caja", ui.pestanas, ui.gotaPestana),
    h("span.barra__hueco"),
    ui.resumen,
    h("div.pie__zooms", menos, ui.zoom, masZ));
}

function pintarPestanas() {
  if (!rejilla) return;
  ui.pestanas.replaceChildren(...modelo.hojas.map((hj, i) => {
    const p = h("button.pestana", { type: "button", role: "tab", "aria-selected": String(i === rejilla.hojaIdx), style: hj.color ? { "--color-hoja": hj.color } : null, "data-color": hj.color ? "1" : null }, hj.nombre);
    p.addEventListener("click", () => cambiarHoja(i));
    p.addEventListener("dblclick", () => renombrarHoja(i));
    p.addEventListener("contextmenu", (e) => { e.preventDefault(); menuHoja(e, i); });
    p.addEventListener("keydown", (e) => { if (e.key === "F2") renombrarHoja(i); });
    return p;
  }));
  requestAnimationFrame(moverGotaPestana);
}
function moverGotaPestana() {
  const activa = ui.pestanas.querySelector('[aria-selected="true"]');
  if (!activa) return;
  const g = ui.gotaPestana;
  const x = activa.offsetLeft - ui.pestanas.scrollLeft, w = activa.offsetWidth;
  g.style.width = `${w}px`;
  g.style.transform = `translateX(${x}px)`;
  activa.scrollIntoView({ block: "nearest", inline: "nearest" });
}
function cambiarHoja(i) {
  if (i === rejilla.hojaIdx) return;
  rejilla.recordarHoja();
  rejilla.cambiarHoja(i);
  pintarPestanas();
  rejilla.enfocar();
}
function nuevaHoja() {
  let i;
  rejilla.recordarHoja();
  modelo.hacer("Hoja nueva", () => { i = modelo.nuevaHoja(rejilla.hojaIdx); }, rejilla.estadoSel());
  rejilla.cambiarHoja(i);
  pintarPestanas();
  rejilla.enfocar();
}
function renombrarHoja(i) {
  const hj = modelo.hojas[i];
  const campo = h("input.entrada", { value: hj.nombre, maxlength: 31, "aria-label": "Nombre de la hoja" });
  const error = h("p.error-campo", { hidden: true, role: "alert" });
  const d = dialogo({
    titulo: "Nombre de la hoja",
    cuerpo: h("div", { style: { display: "grid", gap: "var(--e3)" } }, campo, error),
    botones: [{ texto: "Cancelar", clase: "boton--fantasma" }, {
      texto: "Cambiar", clase: "boton--primario", alPulsar: () => {
        const n = campo.value.trim();
        const fallo = modelo.validarNombre(n, hj);
        if (fallo) { error.hidden = false; error.textContent = fallo; campo.focus(); return false; }
        modelo.hacer("Renombrar hoja", () => modelo.renombrarHoja(hj, n), rejilla.estadoSel());
      },
    }],
    alCerrar: () => rejilla.enfocar(),
  });
  campo.addEventListener("keydown", (e) => { if (e.key === "Enter") d.el.querySelector(".boton--primario").click(); });
  setTimeout(() => campo.select(), 30);
}
function menuHoja(e, i) {
  const colores = [null, "#3b9c7a", "#3b78d8", "#a35cd0", "#d2486f", "#d1861b", "#c9a227"];
  menuEn(e.clientX, e.clientY, [
    { texto: "Cambiar el nombre", icono: "texto", alPulsar: () => renombrarHoja(i) },
    { texto: "Duplicar", icono: "copiar", alPulsar: () => { let j; modelo.hacer("Duplicar hoja", () => { j = modelo.duplicarHoja(i); }, rejilla.estadoSel()); cambiarHoja(j); } },
    { texto: "Mover a la izquierda", icono: "atras", alPulsar: () => { if (i > 0) { modelo.hacer("Mover hoja", () => modelo.moverHoja(i, i - 1), rejilla.estadoSel()); rejilla.hojaIdx = i - 1; pintarPestanas(); } } },
    { texto: "Mover a la derecha", icono: "adelante", alPulsar: () => { if (i < modelo.hojas.length - 1) { modelo.hacer("Mover hoja", () => modelo.moverHoja(i, i + 1), rejilla.estadoSel()); rejilla.hojaIdx = i + 1; pintarPestanas(); } } },
    h("div.menu__colores", colores.map((c) => h("button.paleta__color", { type: "button", style: { "--color": c || "transparent" }, "aria-label": c ? `Color ${c}` : "Sin color", "data-vacio": c ? null : "1", onclick: () => { cerrarMenu(); modelo.hacer("Color de hoja", () => modelo.ponerProp(modelo.hojas[i], "color", c), rejilla.estadoSel()); } }))),
    "linea",
    { texto: "Eliminar la hoja", icono: "papelera", peligro: true, alPulsar: () => borrarHoja(i) },
  ]);
}
async function borrarHoja(i) {
  if (modelo.hojas.length === 1) { avisar("Un libro necesita al menos una hoja."); return; }
  const hj = modelo.hojas[i];
  if (hj.celdas.size && !(await confirmar({ titulo: "¿Eliminar la hoja?", texto: `«${hj.nombre}» tiene datos. Si te equivocas, puedes deshacerlo con ${CTRL}+Z.`, si: "Eliminar" }))) return;
  modelo.hacer("Eliminar hoja", () => modelo.borrarHoja(i), rejilla.estadoSel());
  rejilla.cambiarHoja(Math.max(0, Math.min(i, modelo.hojas.length - 1)));
  pintarPestanas();
}

function actualizarResumen() {
  const r = rejilla.rango;
  if (r.c1 === r.c2 && r.f1 === r.f2) { ui.resumen.textContent = ""; ui.resumen.hidden = true; return; }
  const a = modelo.acotar(rejilla.hoja, r);
  let suma = 0, n = 0, cuenta = 0, min = Infinity, max = -Infinity;
  const hj = rejilla.hoja;
  const mirar = (c, f) => {
    const v = modelo.libro.valor(hj, c, f);
    if (v === null || v === "") return;
    cuenta++;
    if (typeof v === "number") { suma += v; n++; if (v < min) min = v; if (v > max) max = v; }
  };
  const area = (a.c2 - a.c1 + 1) * (a.f2 - a.f1 + 1);
  if (area > hj.celdas.size) { for (const k of hj.celdas.keys()) { const { c, f } = deClave(k); if (c >= a.c1 && c <= a.c2 && f >= a.f1 && f <= a.f2) mirar(c, f); } }
  else for (let f = a.f1; f <= a.f2; f++) for (let c = a.c1; c <= a.c2; c++) mirar(c, f);
  const nf = (x) => mostrar(x, celdaActiva()?.s?.n?.t && !["fecha", "hora", "fechahora", "texto"].includes(celdaActiva().s.n.t) ? celdaActiva().s.n : null).t;
  ui.resumen.hidden = !cuenta;
  ui.resumen.textContent = n ? `Suma: ${nf(suma)} · Promedio: ${nf(suma / n)} · Recuento: ${cuenta}` : `Recuento: ${cuenta}`;
}

// =====================================================================
//  menú contextual
// =====================================================================
function menuContextual(e, zona) {
  const r = rejilla.rango;
  const filas = r.f2 >= MAX_FILAS - 1 ? 0 : r.f2 - r.f1 + 1;
  const cols = r.c2 >= MAX_COLS - 1 ? 0 : r.c2 - r.c1 + 1;
  const portapapeles = rejilla.portapapeles;
  const comunes = [
    { texto: "Cortar", icono: "x", alPulsar: () => { rejilla.enfocar(); document.execCommand("cut") || avisar(`Usa ${CTRL}+X para cortar.`); } },
    { texto: "Copiar", icono: "copiar", alPulsar: () => { rejilla.enfocar(); document.execCommand("copy") || avisar(`Usa ${CTRL}+C para copiar.`); } },
    { texto: "Pegar", icono: "descargar", alPulsar: pegarDesdeMenu },
    ...(portapapeles ? [{ texto: "Pegar solo los valores", icono: "descargar", alPulsar: () => rejilla.pegarSoloValores() }] : []),
    "linea",
  ];
  const nf = Math.max(1, filas || 1), nc = Math.max(1, cols || 1);
  const items = zona === "cols" ? [
    ...comunes,
    { texto: nc > 1 ? `Insertar ${nc} columnas a la izquierda` : "Insertar columna a la izquierda", icono: "colizq", alPulsar: () => insertar("c", 0) },
    { texto: nc > 1 ? `Insertar ${nc} columnas a la derecha` : "Insertar columna a la derecha", icono: "colder", alPulsar: () => insertar("c", 1) },
    { texto: nc > 1 ? `Eliminar ${nc} columnas` : "Eliminar la columna", icono: "papelera", alPulsar: () => eliminar("c") },
    "linea",
    { texto: "Ancho de columna…", icono: "regla", alPulsar: () => pedirTamano("c") },
    { texto: "Ajustar al contenido", icono: "ajustar", alPulsar: () => rejilla.autoajustar("c", r.c1) },
    { texto: "Ordenar la hoja de la A a la Z", icono: "ordenar", alPulsar: () => ordenarHoja(true) },
    { texto: "Ordenar la hoja de la Z a la A", icono: "ordenarz", alPulsar: () => ordenarHoja(false) },
  ] : zona === "filas" ? [
    ...comunes,
    { texto: nf > 1 ? `Insertar ${nf} filas encima` : "Insertar fila encima", icono: "filaarriba", alPulsar: () => insertar("f", 0) },
    { texto: nf > 1 ? `Insertar ${nf} filas debajo` : "Insertar fila debajo", icono: "filaabajo", alPulsar: () => insertar("f", 1) },
    { texto: nf > 1 ? `Eliminar ${nf} filas` : "Eliminar la fila", icono: "papelera", alPulsar: () => eliminar("f") },
    "linea",
    { texto: "Alto de fila…", icono: "regla", alPulsar: () => pedirTamano("f") },
    { texto: "Ajustar al contenido", icono: "ajustar", alPulsar: () => rejilla.autoajustar("f", r.f1) },
  ] : [
    ...comunes,
    { texto: "Insertar fila encima", icono: "filaarriba", alPulsar: () => insertar("f", 0) },
    { texto: "Insertar columna a la izquierda", icono: "colizq", alPulsar: () => insertar("c", 0) },
    { texto: nf > 1 ? `Eliminar ${nf} filas` : "Eliminar la fila", icono: "papelera", alPulsar: () => eliminar("f") },
    { texto: nc > 1 ? `Eliminar ${nc} columnas` : "Eliminar la columna", icono: "papelera", alPulsar: () => eliminar("c") },
    "linea",
    { texto: "Borrar el contenido", icono: "x", alPulsar: () => hacer("Borrar", (hj, rr) => modelo.borrarContenido(hj, rr)) },
    { texto: "Borrar el formato", icono: "quitarformato", alPulsar: () => hacer("Borrar formato", (hj, rr) => modelo.borrarFormato(hj, rr)) },
    "linea",
    { texto: "Ordenar de la A a la Z", icono: "ordenar", alPulsar: () => ordenar(true) },
    { texto: "Ordenar de la Z a la A", icono: "ordenarz", alPulsar: () => ordenar(false) },
    { texto: rejilla.hoja.unidaEn(rejilla.sel.c, rejilla.sel.f) ? "Separar las celdas" : "Combinar las celdas", icono: "combinar", alPulsar: combinar },
  ];
  menuEn(e.clientX, e.clientY, items, { ancho: "250px", alCerrar: () => rejilla.enfocar() });
}
async function pegarDesdeMenu() {
  try {
    const texto = await navigator.clipboard.readText();
    const p = rejilla.portapapeles;
    const ev = { preventDefault() {}, clipboardData: { getData: () => texto } };
    rejilla.enfocar();
    if (p && texto === p.tsv) rejilla.alPegar(ev);
    else if (texto) rejilla.alPegar(ev);
  } catch {
    avisar(`Usa ${CTRL}+V para pegar: el navegador no deja leer el portapapeles desde el menú.`);
  }
}
function pedirTamano(eje) {
  const r = rejilla.rango;
  const hj = rejilla.hoja;
  const actual = eje === "c" ? hj.anchoCol(r.c1) : hj.altoFila(r.f1);
  const campo = h("input.entrada", { type: "number", min: eje === "c" ? 8 : 10, max: eje === "c" ? 1000 : 600, value: actual });
  dialogo({
    titulo: eje === "c" ? "Ancho de columna" : "Alto de fila",
    cuerpo: h("label.campo", h("span", "En píxeles"), campo),
    botones: [{ texto: "Cancelar", clase: "boton--fantasma" }, {
      texto: "Aplicar", clase: "boton--primario", alPulsar: () => {
        const px = Math.round(Number(campo.value));
        if (!(px >= 8 && px <= 1000)) return false;
        const mapa = new Map(eje === "c" ? hj.cols : hj.filas);
        const [a, b] = eje === "c" ? [r.c1, r.c2 >= MAX_COLS - 1 ? r.c1 : r.c2] : [r.f1, r.f2 >= MAX_FILAS - 1 ? r.f1 : r.f2];
        for (let i = a; i <= b; i++) mapa.set(i, px);
        modelo.hacer(eje === "c" ? "Ancho de columna" : "Alto de fila", () => modelo.ponerProp(hj, eje === "c" ? "cols" : "filas", mapa), rejilla.estadoSel());
      },
    }],
    alCerrar: () => rejilla.enfocar(),
  });
}

// =====================================================================
//  acciones
// =====================================================================
function insertar(eje, despues) {
  const r = rejilla.rango;
  const [a, b] = eje === "f" ? [r.f1, r.f2 >= MAX_FILAS - 1 ? r.f1 : r.f2] : [r.c1, r.c2 >= MAX_COLS - 1 ? r.c1 : r.c2];
  const n = b - a + 1;
  if (n > 1000) { avisar("Se pueden insertar hasta 1.000 de una vez."); return; }
  const desde = despues ? b + 1 : a;
  hacer(eje === "f" ? "Insertar filas" : "Insertar columnas", (hj) => modelo.desplazar(hj, eje, desde, n));
  if (eje === "f") rejilla.seleccionarEje("f", desde, desde + n - 1); else rejilla.seleccionarEje("c", desde, desde + n - 1);
}
function eliminar(eje) {
  const r = rejilla.rango;
  if ((eje === "f" && r.f2 >= MAX_FILAS - 1 && r.f1 === 0) || (eje === "c" && r.c2 >= MAX_COLS - 1 && r.c1 === 0)) { avisar("No se puede eliminar la hoja entera: borra el contenido."); return; }
  const [a, b] = eje === "f" ? [r.f1, Math.min(r.f2, rejilla.hoja.maxF + 1)] : [r.c1, Math.min(r.c2, rejilla.hoja.maxC + 1)];
  hacer(eje === "f" ? "Eliminar filas" : "Eliminar columnas", (hj) => modelo.desplazar(hj, eje, a, -(Math.max(b, a) - a + 1)));
  rejilla.seleccionar(eje === "c" ? a : rejilla.sel.c, eje === "f" ? a : rejilla.sel.f);
}
function combinar() {
  const hj = rejilla.hoja, r = rejilla.rango;
  if (hj.unidaEn(rejilla.sel.c, rejilla.sel.f) && (r.c1 === r.c2 && r.f1 === r.f2 || hj.unidaEn(rejilla.sel.c, rejilla.sel.f).c2 === r.c2)) {
    hacer("Separar celdas", (h2, rr) => modelo.separar(h2, rr));
    return;
  }
  if (r.c1 === r.c2 && r.f1 === r.f2) { avisar("Selecciona varias celdas para combinarlas."); return; }
  if (r.f2 >= MAX_FILAS - 1 || r.c2 >= MAX_COLS - 1) { avisar("No se pueden combinar filas o columnas enteras."); return; }
  let perdidos = 0;
  hacer("Combinar celdas", (h2, rr) => { perdidos = modelo.combinar(h2, rr); });
  rejilla.seleccionar(r.c1, r.f1);
  if (perdidos) avisar("Solo se queda el valor de arriba a la izquierda.", { accion: "Deshacer", alPulsar: deshacer });
}
// Ordena el bloque de datos de la celda activa (o la selección) por la columna activa
function bloqueDe(hj, c, f) {
  const lleno = (cc, ff) => hj.celda(cc, ff)?.v !== undefined;
  let r = { c1: c, f1: f, c2: c, f2: f };
  let cambio = true;
  while (cambio) {
    cambio = false;
    const prueba = (cc, ff) => cc >= 0 && ff >= 0 && lleno(cc, ff);
    for (let ff = r.f1; ff <= r.f2; ff++) { if (prueba(r.c1 - 1, ff)) { r.c1--; cambio = true; break; } }
    for (let ff = r.f1; ff <= r.f2; ff++) { if (prueba(r.c2 + 1, ff)) { r.c2++; cambio = true; break; } }
    for (let cc = r.c1; cc <= r.c2; cc++) { if (prueba(cc, r.f1 - 1)) { r.f1--; cambio = true; break; } }
    for (let cc = r.c1; cc <= r.c2; cc++) { if (prueba(cc, r.f2 + 1)) { r.f2++; cambio = true; break; } }
    if (r.f2 - r.f1 > 200000) break;
  }
  return r;
}
function ordenar(asc) {
  const hj = rejilla.hoja;
  let r = rejilla.rango;
  const una = r.c1 === r.c2 && r.f1 === r.f2;
  if (una) r = bloqueDe(hj, rejilla.sel.c, rejilla.sel.f);
  const encabezado = modelo.tieneEncabezado(hj, r);
  hacer("Ordenar", () => modelo.ordenar(hj, r, rejilla.sel.c, asc, encabezado));
  if (una) rejilla.seleccionarRango(r, rejilla.sel);
  avisar(encabezado ? "Ordenado (la primera fila se queda arriba como título)." : "Ordenado.", { accion: "Deshacer", alPulsar: deshacer, ms: 3000 });
}
function ordenarHoja(asc) {
  const hj = rejilla.hoja;
  const r = { c1: 0, f1: 0, c2: hj.maxC, f2: hj.maxF };
  const encabezado = modelo.tieneEncabezado(hj, r);
  hacer("Ordenar", () => modelo.ordenar(hj, r, rejilla.sel.c, asc, encabezado));
}
function deshacer() { rejilla.terminarEdicion(false); modelo.deshacer(); rejilla.enfocar(); }
function rehacer() { rejilla.terminarEdicion(false); modelo.rehacer(); rejilla.enfocar(); }

function atajo(e) {
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (ctrl && k === "z" && !e.shiftKey) { e.preventDefault(); deshacer(); }
  else if (ctrl && (k === "y" || (k === "z" && e.shiftKey))) { e.preventDefault(); rehacer(); }
  else if (ctrl && k === "b") { e.preventDefault(); alternar("b"); }
  else if (ctrl && k === "i") { e.preventDefault(); alternar("i"); }
  else if (ctrl && k === "u") { e.preventDefault(); alternar("u"); }
  else if (ctrl && k === "5") { e.preventDefault(); alternar("t"); }
  else if (ctrl && (k === "f" || k === "h")) { e.preventDefault(); buscar(k === "h"); }
  else if (ctrl && k === "p") { e.preventDefault(); imprimir(); }
  else if (ctrl && k === "s") { e.preventDefault(); guardado.guardarYa(); avisar("soffice guarda solo, pero ya está guardado.", { ms: 1800 }); }
  else if (ctrl && (k === ";" || k === ",") && !e.shiftKey) { e.preventDefault(); rejilla.empezarEdicion("entrar", new Date().toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "numeric" })); }
  else if (ctrl && e.shiftKey && k === "v") { e.preventDefault(); if (!rejilla.pegarSoloValores()) avisar(`Copia algo de esta hoja antes con ${CTRL}+C.`); }
  else if (e.altKey && (k === "=" || e.code === "Equal")) { e.preventDefault(); autosuma(); }
  else if (ctrl && k === "j") { e.preventDefault(); if (!ui.marea.hidden) abrirMarea(); }
  else if (ctrl && k === "+") { e.preventDefault(); insertar("f", 0); }
  else if (ctrl && k === "-") { e.preventDefault(); eliminar("f"); }
}

// =====================================================================
//  buscar y reemplazar
// =====================================================================
function buscar(conReemplazo = false) {
  if (ui.buscador) { ui.buscador.querySelector("input").focus(); ui.buscador.querySelector("input").select(); if (conReemplazo) ui.buscador.classList.add("con-reemplazo"); return; }
  const que = h("input.entrada.entrada--pequena", { placeholder: "Buscar", "aria-label": "Buscar", spellcheck: "false" });
  const por = h("input.entrada.entrada--pequena", { placeholder: "Reemplazar por", "aria-label": "Reemplazar por", spellcheck: "false" });
  const mayus = h("input", { type: "checkbox" });
  const entera = h("input", { type: "checkbox" });
  const contador = h("span.buscador__cuenta", "");
  let hallazgos = [], actual = -1;
  const calcular = () => {
    const texto = que.value;
    hallazgos = [];
    if (!texto) { contador.textContent = ""; return; }
    const hj = rejilla.hoja;
    const t = mayus.checked ? texto : texto.toLocaleLowerCase("es");
    for (const [k, celda] of hj.celdas) {
      if (celda.v === undefined) continue;
      const { c, f } = deClave(k);
      const mostrado = String(mostrar(modelo.libro.valor(hj, c, f), celda.s?.n).t);
      const crudo = esFormula(celda.v) ? celda.v : mostrado;
      const ver = (x) => (mayus.checked ? x : x.toLocaleLowerCase("es"));
      const ok = entera.checked ? ver(mostrado) === t || ver(crudo) === t : ver(mostrado).includes(t) || ver(crudo).includes(t);
      if (ok) hallazgos.push({ c, f });
    }
    hallazgos.sort((a, b) => a.f - b.f || a.c - b.c);
    contador.textContent = hallazgos.length ? `${actual >= 0 ? actual + 1 : 0} de ${hallazgos.length}` : "Nada";
  };
  const ir = (d) => {
    calcular();
    if (!hallazgos.length) return;
    const { c, f } = rejilla.sel;
    if (actual < 0 || !hallazgos[actual] || hallazgos[actual].c !== c || hallazgos[actual].f !== f) {
      actual = d > 0 ? hallazgos.findIndex((x) => x.f > f || (x.f === f && x.c > c)) : hallazgos.findLastIndex((x) => x.f < f || (x.f === f && x.c < c));
      if (actual < 0) actual = d > 0 ? 0 : hallazgos.length - 1;
    } else actual = (actual + d + hallazgos.length) % hallazgos.length;
    rejilla.seleccionar(hallazgos[actual].c, hallazgos[actual].f);
    contador.textContent = `${actual + 1} de ${hallazgos.length}`;
  };
  const reemplazarEn = (c, f) => {
    const hj = rejilla.hoja;
    const celda = hj.celda(c, f);
    if (!celda || typeof celda.v === "boolean") return false;
    const original = typeof celda.v === "number" ? textoParaEditar(celda) : String(celda.v);
    const re = new RegExp(que.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), mayus.checked ? "g" : "gi");
    const nuevo = entera.checked ? (re.test(original) && original.length === que.value.length ? por.value : original) : original.replace(re, por.value);
    if (nuevo === original) return false;
    modelo.escribir(hj, c, f, nuevo);
    return true;
  };
  const uno = () => {
    if (actual >= 0 && hallazgos[actual]) modelo.hacer("Reemplazar", () => reemplazarEn(hallazgos[actual].c, hallazgos[actual].f), rejilla.estadoSel());
    ir(1);
  };
  const todos = () => {
    calcular();
    let n = 0;
    modelo.hacer("Reemplazar todo", () => { for (const x of hallazgos) if (reemplazarEn(x.c, x.f)) n++; }, rejilla.estadoSel());
    avisar(n ? `${n.toLocaleString("es-ES")} ${n === 1 ? "cambio" : "cambios"}.` : "No había nada que cambiar.", n ? { accion: "Deshacer", alPulsar: deshacer } : {});
    calcular();
  };
  que.addEventListener("input", () => { actual = -1; calcular(); });
  que.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); ir(e.shiftKey ? -1 : 1); } if (e.key === "Escape") cerrar(); });
  por.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); uno(); } if (e.key === "Escape") cerrar(); });
  [mayus, entera].forEach((x) => x.addEventListener("change", () => { actual = -1; calcular(); }));
  const cerrar = () => { ui.buscador.remove(); ui.buscador = null; rejilla.enfocar(); };
  const bAnt = h("button.icono-boton", { type: "button", "aria-label": "Anterior", onclick: () => ir(-1) }, icono("arriba"));
  const bSig = h("button.icono-boton", { type: "button", "aria-label": "Siguiente", onclick: () => ir(1) }, icono("abajo"));
  const bCerrar = h("button.icono-boton", { type: "button", "aria-label": "Cerrar", onclick: cerrar }, icono("x"));
  const bMas = h("button.icono-boton", { type: "button", "aria-label": "Reemplazar", title: "Reemplazar", onclick: () => { ui.buscador.classList.toggle("con-reemplazo"); por.focus(); } }, icono("restaurar"));
  ui.buscador = h(`div.buscador.cristal${conReemplazo ? ".con-reemplazo" : ""}`, { role: "search" },
    h("div.buscador__fila", que, contador, bAnt, bSig, bMas, bCerrar),
    h("div.buscador__fila.buscador__reemplazo", por,
      h("button.boton.boton--suave.boton--pequeno", { type: "button", onclick: uno }, "Reemplazar"),
      h("button.boton.boton--suave.boton--pequeno", { type: "button", onclick: todos }, "Todo")),
    h("div.buscador__fila.buscador__opciones",
      h("label", mayus, " Mayúsculas y minúsculas"), h("label", entera, " Celda entera")));
  document.body.append(ui.buscador);
  que.value = "";
  que.focus();
}

// =====================================================================
//  imprimir
// =====================================================================
function imprimir() {
  rejilla.terminarEdicion(true);
  const hj = rejilla.hoja;
  const r = rejilla.rango;
  const usaSeleccion = !(r.c1 === r.c2 && r.f1 === r.f2) && r.f2 < MAX_FILAS - 1 && r.c2 < MAX_COLS - 1;
  const a = usaSeleccion ? r : { c1: 0, f1: 0, c2: hj.maxC, f2: hj.maxF };
  if (!hj.celdas.size) { avisar("La hoja está vacía: no hay nada que imprimir."); return; }
  const tapadas = new Set();
  for (const u of hj.unidas) for (let f = u.f1; f <= u.f2; f++) for (let c = u.c1; c <= u.c2; c++) if (c !== u.c1 || f !== u.f1) tapadas.add(clave(c, f));
  const tabla = h("table.impresion__tabla");
  const cols = h("colgroup");
  let ancho = 0;
  for (let c = a.c1; c <= a.c2; c++) { const w = hj.anchoCol(c); ancho += w; cols.append(h("col", { style: { width: `${w}px` } })); }
  tabla.append(cols);
  for (let f = a.f1; f <= a.f2; f++) {
    const tr = h("tr", { style: { height: `${hj.altoFila(f)}px` } });
    for (let c = a.c1; c <= a.c2; c++) {
      if (tapadas.has(clave(c, f))) continue;
      const celda = hj.celda(c, f);
      const s = celda?.s || {};
      const m = mostrar(modelo.libro.valor(hj, c, f), s.n);
      const u = hj.unidas.find((x) => x.c1 === c && x.f1 === f);
      const td = h("td", { colspan: u ? u.c2 - u.c1 + 1 : null, rowspan: u ? u.f2 - u.f1 + 1 : null }, m.t);
      const al = s.a || m.al;
      Object.assign(td.style, {
        textAlign: al === "der" ? "right" : al === "centro" ? "center" : "left", fontWeight: s.b ? "600" : "", fontStyle: s.i ? "italic" : "",
        textDecoration: `${s.u ? "underline" : ""} ${s.t ? "line-through" : ""}`.trim(), color: s.c || "", background: s.f || "",
        fontSize: s.z ? `${s.z}pt` : "", fontFamily: s.fn ? `'${s.fn}', 'DM Sans', sans-serif` : "", whiteSpace: s.w ? "pre-wrap" : "nowrap",
        verticalAlign: s.va === "arriba" ? "top" : s.va === "abajo" ? "bottom" : "middle",
        borderTop: s.bd?.a ? `1px solid ${typeof s.bd.a === "string" ? s.bd.a : "#444"}` : "", borderBottom: s.bd?.b ? `1px solid ${typeof s.bd.b === "string" ? s.bd.b : "#444"}` : "",
        borderLeft: s.bd?.i ? `1px solid ${typeof s.bd.i === "string" ? s.bd.i : "#444"}` : "", borderRight: s.bd?.d ? `1px solid ${typeof s.bd.d === "string" ? s.bd.d : "#444"}` : "",
      });
      tr.append(td);
    }
    tabla.append(tr);
  }
  const pagina = h("style", `@page { size: A4 ${ancho > 720 ? "landscape" : "portrait"}; margin: 14mm; }`);
  const caja = h("div.impresion", h("h1.impresion__titulo", `${archivo.titulo} · ${hj.nombre}`), tabla);
  document.body.append(pagina, caja);
  const quitar = () => { caja.remove(); pagina.remove(); rejilla.enfocar(); };
  addEventListener("afterprint", quitar, { once: true });
  setTimeout(() => print(), 50);
}

function mostrarAtajos() {
  verAtajos([
    ["Intro", "Guardar la celda y bajar"], ["Tab", "Guardar la celda y pasar a la derecha"], ["F2", "Editar la celda"], ["Esc", "Cancelar lo que escribías"],
    [`${CTRL} + Intro`, "Escribir lo mismo en toda la selección"], ["Alt + Intro", "Salto de línea dentro de la celda"],
    [`${CTRL} + flecha`, "Saltar al borde de los datos"], ["Mayús + flecha", "Ampliar la selección"], [`${CTRL} + A`, "Seleccionar todo"],
    [`${CTRL} + C / X / V`, "Copiar, cortar y pegar"], [`${CTRL} + Mayús + V`, "Pegar solo los valores"], [`${CTRL} + Z / Y`, "Deshacer y rehacer"],
    [`${CTRL} + B / I / U`, "Negrita, cursiva y subrayado"], ["Alt + =", "Autosuma"], [`${CTRL} + ,`, "La fecha de hoy"],
    [`${CTRL} + F`, "Buscar y reemplazar"], [`${CTRL} + P`, "Imprimir o guardar en PDF"], ["Supr", "Borrar el contenido"],
    ["? + pregunta + Intro", "Pedirle una fórmula a Marea desde la celda"], [`${CTRL} + J`, "Abrir Marea"],
  ]);
}

// =====================================================================
//  Marea, la IA
// =====================================================================
function botonMarea() {
  const b = h("button.cinta__marea", { type: "button", hidden: true, "aria-haspopup": "dialog", "aria-expanded": "false", title: `Marea, la IA de soffice (${CTRL}+J)` }, perla(), h("span", "Marea"));
  b.addEventListener("pointerdown", (e) => e.preventDefault());
  b.addEventListener("click", () => (b.getAttribute("aria-expanded") === "true" ? cerrarPanel() : abrirMarea()));
  ui.marea = b;
  return b;
}

// Lo que Marea necesita saber de la hoja: la tabla de datos que hay junto a la celda activa
function contextoTabla() {
  const hj = rejilla.hoja;
  const { c, f } = rejilla.sel;
  const r = rejilla.rango;
  const lleno = (cc, ff) => cc >= 0 && ff >= 0 && hj.celda(cc, ff)?.v !== undefined;
  let base = null;
  if (!(r.c1 === r.c2 && r.f1 === r.f2) && r.f2 < MAX_FILAS - 1 && r.c2 < MAX_COLS - 1) base = { ...r };
  else {
    // los datos de al lado (no la celda de destino, que puede tener ya una fórmula)
    const cerca = [[c - 1, f], [c, f - 1], [c - 1, f - 1], [c - 2, f], [c, f - 2], [c + 1, f], [c, f + 1], [c, f]].find(([cc, ff]) => lleno(cc, ff));
    if (cerca) base = bloqueDe(hj, cerca[0], cerca[1]);
  }
  if (!base) base = { c1: 0, f1: 0, c2: hj.maxC, f2: hj.maxF };
  // si la celda de destino está pegada al bloque (debajo o a la derecha), no forma parte de los datos
  if (base.f2 === f && base.f1 < f && !lleno(c, f)) base.f2 = f - 1;
  const esTexto = (cc, ff) => typeof modelo.libro.valor(hj, cc, ff) === "string";
  let conTitulos = false;
  const anchoBloque = Math.min(base.c2, base.c1 + 25) - base.c1 + 1;
  let textos = 0;
  for (let cc = base.c1; cc < base.c1 + anchoBloque; cc++) if (esTexto(cc, base.f1)) textos++;
  if (textos >= Math.max(1, Math.ceil(anchoBloque / 2)) && base.f2 > base.f1) conTitulos = true;
  const desde = base.f1 + (conTitulos ? 1 : 0);
  const columnas = [];
  for (let cc = base.c1; cc < base.c1 + anchoBloque; cc++) {
    let tipo = null;
    const ejemplos = [];
    for (let ff = desde; ff <= Math.min(base.f2, desde + 30); ff++) {
      const celda = hj.celda(cc, ff);
      const v = modelo.libro.valor(hj, cc, ff);
      if (v === null || v === "") continue;
      const t = typeof v === "number" ? (["moneda", "porcentaje", "fecha", "fechahora"].includes(celda?.s?.n?.t) ? celda.s.n.t.replace("fechahora", "fecha") : "numero") : typeof v === "boolean" ? "logico" : "texto";
      tipo ??= t;
      const m = mostrar(v, celda?.s?.n).t;
      if (ejemplos.length < 3 && !ejemplos.includes(m)) ejemplos.push(m);
    }
    columnas.push({ letra: letras(cc), titulo: conTitulos ? String(modelo.libro.valor(hj, cc, base.f1) ?? "") : "", tipo: tipo || "texto", ejemplos });
  }
  return { desde: desde + 1, hasta: base.f2 + 1, columnas, celda: nombreCelda(c, f), rango: textoRango({ ...base, c2: base.c1 + anchoBloque - 1 }) };
}

// La prueba del motor: ¿se entiende la fórmula y qué daría en la celda de destino?
function probarFormula(formula, c, f) {
  let ast;
  try { ast = analizar(formula); } catch (err) { return { fallo: `syntax error (${err.message})` }; }
  let v;
  try { v = modelo.libro.evaluar(ast, { hoja: rejilla.hoja, c, f }); } catch { v = E.VALOR; }
  if (v instanceof Rango) v = v.valor(0, 0);
  else if (Array.isArray(v)) v = v[0]?.[0] ?? null;
  if (v === E.NOMBRE) return { fallo: "it uses a function that does not exist (use only standard Excel functions)", valor: v };
  if (v === E.REF) return { fallo: "it points to cells or sheets that do not exist", valor: v };
  if (v === E.VALOR) return { fallo: "it mixes text and numbers (#VALUE!)", valor: v };
  const ref = referencias(formula)[0];
  const fmt = ref && ref.hoja === null ? rejilla.hoja.celda(ref.c1, ref.f1)?.s?.n : null;
  return { valor: v, texto: mostrar(v, ["moneda", "numero", "porcentaje", "fecha"].includes(fmt?.t) ? fmt : null).t };
}

function valoresDe(formula) {
  const hj = rejilla.hoja;
  const salida = [];
  for (const r of referencias(formula)) {
    if (r.hoja !== null && r.hoja.toLowerCase() !== hj.nombre.toLowerCase()) continue;
    if (!r.rango) { salida.push({ ref: r.texto, valor: mostrar(modelo.libro.valor(hj, r.c1, r.f1), hj.celda(r.c1, r.f1)?.s?.n).t }); continue; }
    const vals = [];
    for (let ff = r.f1; ff <= Math.min(r.f2, hj.maxF) && vals.length < 6; ff++) for (let cc = r.c1; cc <= Math.min(r.c2, hj.maxC) && vals.length < 6; cc++) {
      const v = modelo.libro.valor(hj, cc, ff);
      if (v !== null && v !== "") vals.push(mostrar(v, hj.celda(cc, ff)?.s?.n).t);
    }
    salida.push({ ref: r.texto, valor: vals.join(", ") + (vals.length >= 6 ? ", …" : "") });
  }
  return salida.slice(0, 12);
}

function abrirMarea({ pregunta = "" } = {}) {
  rejilla.terminarEdicion(true);
  const panel = abrirPanel({ titulo: "Marea", subtitulo: "Fórmulas, explicaciones e informes", alCerrar: () => { ui.marea.setAttribute("aria-expanded", "false"); rejilla.enfocar(); } });
  ui.marea.setAttribute("aria-expanded", "true");
  const ctx = contextoTabla();
  const { c, f } = rejilla.sel;
  const destino = nombreCelda(c, f);
  const campo = h("textarea", { placeholder: "¿Qué quieres calcular? Por ejemplo: la media de los gastos de ocio", "aria-label": "Qué quieres calcular", maxlength: 600, rows: 3 });
  campo.value = pregunta;
  const enviar = botonAccion("Pedir la fórmula", () => { if (campo.value.trim()) pedirFormula(panel, campo.value.trim(), ctx, c, f); }, { principal: true });
  campo.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); enviar.click(); } });
  // ideas a partir de las columnas de la tabla
  const numericas = ctx.columnas.filter((x) => ["numero", "moneda"].includes(x.tipo) && x.titulo);
  const etiqueta = ctx.columnas.find((x) => x.tipo === "texto" && x.titulo);
  const ideas = [];
  if (numericas[0]) ideas.push(`el total de ${numericas[0].titulo}`, `la media de ${numericas[0].titulo}`);
  if (numericas[0] && etiqueta) ideas.push(`${etiqueta.titulo} con ${numericas[0].titulo} más alto`);
  const chips = ideas.length ? h("div.marea__chips", ideas.map((t) => h("button.marea__chip", { type: "button", onclick: () => { campo.value = t; enviar.click(); } }, t))) : null;
  panel.cuerpo.append(h("div.marea__pregunta", campo, chips,
    h("div.marea__fila", enviar, h("span.marea__contexto", "Mira ", h("code", ctx.rango), " · irá en ", h("code", destino)))));
  // la fórmula de la celda activa
  const celda = celdaActiva();
  if (esFormula(celda?.v)) {
    const v = modelo.libro.valor(rejilla.hoja, c, f);
    panel.cuerpo.append(h("div.marea__separador"));
    panel.cuerpo.append(opcionMarea("info", `Explícame la fórmula de ${destino}`, celda.v, () => explicarFormula(panel, celda.v)));
    if (esErr(v)) panel.cuerpo.append(opcionMarea("aviso", `¿Por qué ${destino} da ${v.e}?`, "Marea busca el fallo y te propone el arreglo", () => arreglarFormula(panel, celda.v, v.e, ctx, c, f)));
  }
  panel.cuerpo.append(h("div.marea__separador"));
  panel.cuerpo.append(opcionMarea("documento", "Hacer un informe con esta hoja", "Un documento nuevo en stexto con lo que dicen los datos", () => hacerInforme(panel)));
  if (pregunta) enviar.click(); else setTimeout(() => campo.focus(), 60);
}
function opcionMarea(ic, titulo, detalle, alPulsar) {
  const b = h("button.marea__opcion", { type: "button" }, icono(ic), h("span", titulo, h("small", detalle)));
  b.addEventListener("click", alPulsar);
  return b;
}

async function pedirFormula(panel, peticion, ctx, c, f, anterior = null, fallo = null) {
  const res = await preguntar(panel, "formula", { peticion, tabla: ctx, anterior, fallo }, { etiqueta: anterior ? "Otra propuesta" : "Tu fórmula", oculto: true });
  if (!res) return;
  const { fin, texto, acciones, tarjeta } = res;
  const prueba = probarFormula(fin.formula, c, f);
  if (prueba.fallo && !anterior) {
    // la primera propuesta no funciona en el motor: se le pide otra a Marea, contándole por qué
    tarjeta.remove();
    return pedirFormula(panel, peticion, ctx, c, f, fin.formula_en, prueba.fallo);
  }
  mostrarFormula(texto, acciones, fin, prueba, c, f, () => pedirFormula(panel, peticion, ctx, c, f, fin.formula_en, "the user wants a different formula"));
}
function mostrarFormula(texto, acciones, fin, prueba, c, f, otra) {
  texto.replaceChildren(
    h("p.marea__formula", fin.formula),
    fin.explicacion ? h("p", fin.explicacion) : null,
    prueba.fallo ? h("p.marea__aviso", `Ojo: en esta hoja da ${prueba.valor?.e || "error"}. Revísala antes de usarla.`)
      : h("p.marea__resultado", `En ${nombreCelda(c, f)} daría: `, h("strong", prueba.texto || "(vacío)")));
  acciones.replaceChildren(
    botonAccion(`Ponerla en ${nombreCelda(c, f)}`, () => {
      modelo.hacer("Fórmula de Marea", () => modelo.escribir(rejilla.hoja, c, f, fin.formula), rejilla.estadoSel());
      rejilla.seleccionar(c, f);
      avisar("Fórmula puesta.", { accion: "Deshacer", alPulsar: deshacer, ms: 3000 });
    }, { principal: true, ic: "check" }),
    botonAccion("Copiar", () => navigator.clipboard?.writeText(fin.formula).then(() => avisar("Copiada.", { ms: 1400 })), { ic: "copiar" }),
    otra ? botonAccion("Otra", otra, { ic: "restaurar" }) : null);
}
async function explicarFormula(panel, formula) {
  await preguntar(panel, "explicar", { formula, valores: valoresDe(formula) }, { etiqueta: "Qué hace la fórmula" });
}
async function arreglarFormula(panel, formula, error, ctx, c, f) {
  const res = await preguntar(panel, "arreglar", { formula, error, valores: valoresDe(formula), tabla: ctx }, { etiqueta: "El arreglo", oculto: true });
  if (!res) return;
  mostrarFormula(res.texto, res.acciones, res.fin, probarFormula(res.fin.formula, c, f), c, f, null);
}
async function hacerInforme(panel) {
  await guardado.guardarYa();
  const res = await preguntar(panel, "informe", { id: archivo.id }, { etiqueta: "Informe" });
  if (!res) return;
  res.acciones.replaceChildren(
    botonAccion("Abrir el informe", () => window.open(`/t/${res.fin.id}`, "_blank", "noopener"), { principal: true, ic: "abrir" }));
  avisar("El informe está en tus archivos.", { ms: 3000 });
}

// ---- arranque (al final: así ya existe todo lo de arriba) ----
const abierto = await abrir("hoja");
if (abierto) iniciar(abierto);
