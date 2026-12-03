// stexto: el procesador de textos de soffice.
import { api, h, icono, avisar, abrirMenu, cerrarMenu, dialogo, confirmar, reducido } from "../util.js";
import { abrir, Guardado, barraDocumento, menuEn, selectorColor, verAtajos, CTRL } from "../comun.js";
import { limpiarHTML, serializar, TAMANOS_PT } from "./limpiar.js";
import { estadoMarea, abrirPanel, cerrarPanel, preguntar, perla, botonAccion } from "../marea.js";

const raiz = document.getElementById("app");
const FUENTES = ["DM Sans", "Playfair Display", "DM Mono", "Georgia", "Arial", "Times New Roman", "Verdana", "Courier New"];
const ESTILOS = [
  ["p", "Normal", "texto normal"], ["titulo", "Título", ""], ["subtitulo", "Subtítulo", ""],
  ["h1", "Encabezado 1", ""], ["h2", "Encabezado 2", ""], ["h3", "Encabezado 3", ""],
  ["blockquote", "Cita", ""], ["pre", "Código", ""],
];
const NOMBRE_ESTILO = Object.fromEntries(ESTILOS.map(([k, n]) => [k, n]));
// medidas de página en px (96 por pulgada)
const PAPEL = { A4: [794, 1123], carta: [816, 1056] };
const MARGEN = { normal: 94, estrecho: 48, ancho: 136 };
const HUECO = 28;     // entre páginas

let archivo, guardado, pagina, editor, papel, mesa, escala, fondo;
const ui = {};
const historia = { pila: [], rehacer: [], grupo: null };
let zoom = 1;

// =====================================================================
//  arranque
// =====================================================================
function iniciar({ yo, archivo: a }) {
  archivo = a;
  pagina = { tam: "A4", orient: "v", margen: "normal", ...(archivo.contenido.pagina || {}) };
  guardado = new Guardado({
    id: archivo.id, version: archivo.version,
    obtener: () => ({ contenido: { v: 1, html: serializar(editor), pagina }, vista: vista() }),
  });
  const barra = barraDocumento({
    tipo: "texto", archivo, yo, guardado,
    menuArchivo: [
      { texto: "Configurar la página", icono: "pagina", alPulsar: configurarPagina },
      { texto: "Imprimir o guardar en PDF", icono: "imprimir", alPulsar: imprimir },
    ],
  });
  const cinta = construirCinta();
  editor = h("div.contenido", { contenteditable: "true", spellcheck: "true", lang: "es", role: "textbox", "aria-multiline": "true", "aria-label": "Documento" });
  editor.innerHTML = limpiarHTML(archivo.contenido.html);
  fondo = h("div.paginas", { "aria-hidden": "true" });
  papel = h("div.papel", fondo, editor);
  escala = h("div.escala", papel);
  mesa = h("main.mesa", { "aria-label": "Documento" }, h("div.escala-caja", escala));
  const pie = construirPie();
  raiz.replaceChildren(barra, cinta, mesa, pie);
  ui.flotante = h("div.flotante.cristal", { hidden: true, role: "toolbar" });
  document.body.append(ui.flotante);

  document.execCommand("defaultParagraphSeparator", false, "p");
  aplicarPagina();
  conectarEditor();
  historia.ultimo = editor.innerHTML;
  paginar();
  document.fonts?.ready.then(paginar);
  new ResizeObserver(() => paginar()).observe(editor);
  new ResizeObserver(() => paginar()).observe(mesa);
  editor.focus();
  colocarCursor(editor.firstChild, 0);
  addEventListener("ver-atajos", mostrarAtajos);
  document.addEventListener("selectionchange", () => {
    if (editor.contains(document.getSelection()?.anchorNode)) { actualizarCinta(); mostrarFlotante(); }
    pastillaMarea();
  });
  estadoMarea().then((e) => { ui.mareaActiva = !!e?.activa; if (ui.mareaActiva) ui.marea.hidden = false; });
  document.addEventListener("keydown", (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === "p") { e.preventDefault(); imprimir(); }
    if (ctrl && e.key.toLowerCase() === "s") { e.preventDefault(); guardado.guardarYa(); avisar("soffice guarda solo, pero ya está guardado.", { ms: 1800 }); }
    if (ctrl && (e.key.toLowerCase() === "f" || e.key.toLowerCase() === "h")) { e.preventDefault(); buscar(e.key.toLowerCase() === "h"); }
  });
}

// =====================================================================
//  página y paginación
// =====================================================================
function medidas() {
  let [w, hgt] = PAPEL[pagina.tam] || PAPEL.A4;
  if (pagina.orient === "h") [w, hgt] = [hgt, w];
  return { w, h: hgt, m: MARGEN[pagina.margen] || MARGEN.normal };
}
function aplicarPagina() {
  const { w, h: alto, m } = medidas();
  papel.style.setProperty("--ancho", `${w}px`);
  papel.style.setProperty("--alto-pagina", `${alto}px`);
  papel.style.setProperty("--margen", `${m}px`);
  paginar();
}

let paginando = 0;
function paginar() {
  if (paginando) return;
  paginando = requestAnimationFrame(() => {
    paginando = 0;
    const { h: alto, m } = medidas();
    const util = alto - 2 * m;
    const paso = alto + HUECO;
    // 1. quitar los empujes de antes y medir
    for (const el of editor.querySelectorAll("[data-empuje]")) { el.style.marginTop = ""; el.removeAttribute("data-empuje"); if (!el.getAttribute("style")) el.removeAttribute("style"); }
    const piezas = [];
    for (const b of editor.children) {
      if (b.tagName === "UL" || b.tagName === "OL") { for (const li of b.children) piezas.push(li); }
      else piezas.push(b);
    }
    const medidasPiezas = piezas.map((el) => ({ el, top: el.offsetTop, alto: el.offsetHeight, mb: parseFloat(getComputedStyle(el).marginBottom) || 0, mt: parseFloat(getComputedStyle(el).marginTop) || 0 }));
    // 2. simular: lo que cruza el final de una página baja a la siguiente
    let desplaza = 0, forzar = false;
    const empujes = [];
    medidasPiezas.forEach((p, i) => {
      const top = p.top + desplaza, fin = top + p.alto;
      const pag = Math.floor(top / paso);
      const finUtil = pag * paso + util;
      let empuje = 0;
      if (forzar) { empuje = (pag + 1) * paso - top; forzar = false; }
      else if (top > finUtil - 2) empuje = (pag + 1) * paso - top;             // empieza en el hueco entre páginas
      else if (fin > finUtil + 1 && p.alto <= util) empuje = (pag + 1) * paso - top;
      if (empuje > 0) {
        const prev = medidasPiezas[i - 1];
        const base = prev && prev.el.parentElement === p.el.parentElement ? Math.max(prev.mb, p.mt) : p.mt;
        empujes.push([p.el, base + empuje]);
        desplaza += empuje;
      }
      if (p.el.tagName === "HR" && p.el.classList.contains("salto-pagina")) forzar = true;
    });
    for (const [el, px] of empujes) { el.style.marginTop = `${px}px`; el.setAttribute("data-empuje", ""); }
    // 3. las hojas de fondo
    const total = editor.offsetHeight;
    const n = Math.max(1, Math.ceil((total + 1) / paso));
    if (fondo.childElementCount !== n) {
      fondo.replaceChildren(...Array.from({ length: n }, (_, i) => h("div.pagina", h("span.pagina__num", `${i + 1}`))));
    }
    papel.style.setProperty("--paginas", n);
    const { w } = medidas();
    // en pantallas estrechas la página se encoge para caber entera de ancho
    const cabe = Math.min(1, (mesa.clientWidth - 24) / w);
    const z = zoom * cabe;
    escala.style.transform = z === 1 ? "" : `scale(${z})`;
    escala.parentElement.style.width = `${w * z}px`;
    escala.parentElement.style.height = `${(n * paso - HUECO) * z}px`;
    if (ui.zoom) ui.zoom.textContent = `${Math.round(z * 100)}%`;
    ui.paginas = n;
    contarPalabras();
  });
}

// =====================================================================
//  historial propio (deshacer y rehacer)
// =====================================================================
function rutaDe(nodo, desplazamiento) {
  const ruta = [];
  let n = nodo;
  while (n && n !== editor) { const padre = n.parentNode; if (!padre) return null; ruta.unshift([...padre.childNodes].indexOf(n)); n = padre; }
  return n === editor ? { ruta, desplazamiento } : null;
}
function nodoDe(r) {
  if (!r) return null;
  let n = editor;
  for (const i of r.ruta) { n = n.childNodes[i]; if (!n) return null; }
  return n;
}
function seleccionGuardada() {
  const s = document.getSelection();
  if (!s?.rangeCount || !editor.contains(s.anchorNode)) return null;
  const r = s.getRangeAt(0);
  return { ini: rutaDe(r.startContainer, r.startOffset), fin: rutaDe(r.endContainer, r.endOffset) };
}
function restaurarSeleccion(sel) {
  const ini = nodoDe(sel?.ini), fin = nodoDe(sel?.fin);
  try {
    if (ini) {
      const r = document.createRange();
      r.setStart(ini, Math.min(sel.ini.desplazamiento, ini.nodeType === 3 ? ini.length : ini.childNodes.length));
      if (fin) r.setEnd(fin, Math.min(sel.fin.desplazamiento, fin.nodeType === 3 ? fin.length : fin.childNodes.length));
      const s = document.getSelection(); s.removeAllRanges(); s.addRange(r);
      return;
    }
  } catch { /* la ruta ya no existe */ }
  colocarCursor(editor.lastChild, 1e9);
}
// Antes de cambiar algo: se guarda cómo estaba (una vez por grupo de cambios seguidos)
function registrar(forzar = false) {
  if (historia.grupo && !forzar) { clearTimeout(historia.grupo); historia.grupo = setTimeout(() => (historia.grupo = null), 700); return; }
  historia.pila.push({ html: editor.innerHTML, sel: seleccionGuardada() });
  if (historia.pila.length > 200) historia.pila.shift();
  historia.rehacer = [];
  clearTimeout(historia.grupo);
  historia.grupo = forzar ? null : setTimeout(() => (historia.grupo = null), 700);
  actualizarHistoria();
}
function cambiado() {
  paginar();
  guardado.cambiado();
  actualizarCinta();
  if (ui.buscador) ui.buscador.recalcular?.();
}
function deshacer() {
  const paso = historia.pila.pop();
  if (!paso) return;
  historia.rehacer.push({ html: editor.innerHTML, sel: seleccionGuardada() });
  editor.innerHTML = paso.html;
  restaurarSeleccion(paso.sel);
  historia.grupo = null;
  cambiado(); actualizarHistoria();
}
function rehacer() {
  const paso = historia.rehacer.pop();
  if (!paso) return;
  historia.pila.push({ html: editor.innerHTML, sel: seleccionGuardada() });
  editor.innerHTML = paso.html;
  restaurarSeleccion(paso.sel);
  historia.grupo = null;
  cambiado(); actualizarHistoria();
}
function actualizarHistoria() {
  if (ui.deshacer) ui.deshacer.disabled = !historia.pila.length;
  if (ui.rehacer) ui.rehacer.disabled = !historia.rehacer.length;
}
// Un cambio hecho con un botón: se registra antes y se avisa después
function accion(fn, { foco = true } = {}) {
  if (foco) restaurarFoco();
  registrar(true);
  fn();
  cambiado();
}

// =====================================================================
//  el editor: escribir, pegar, teclas
// =====================================================================
function conectarEditor() {
  editor.addEventListener("beforeinput", (e) => {
    if (e.inputType === "historyUndo") { e.preventDefault(); deshacer(); return; }
    if (e.inputType === "historyRedo") { e.preventDefault(); rehacer(); return; }
    // cada párrafo nuevo cierra el grupo: deshacer nunca se lleva más de un párrafo
    registrar(e.inputType === "insertParagraph" || e.inputType === "insertFromPaste" || e.inputType === "insertFromDrop");
  });
  editor.addEventListener("input", (e) => {
    if (e.inputType === "insertText" && e.data === " ") atajosMarkdown();
    asegurarBloque();
    cambiado();
  });
  editor.addEventListener("keydown", alTeclear);
  editor.addEventListener("paste", alPegar);
  editor.addEventListener("drop", alSoltar);
  editor.addEventListener("click", (e) => {
    const img = e.target.closest("img");
    seleccionarImagen(img && editor.contains(img) ? img : null);
    const li = e.target.closest("ul.tareas > li");
    if (li && e.offsetX < 0) { accion(() => li.toggleAttribute("data-hecho"), { foco: false }); }
    const a = e.target.closest("a[href]");
    if (a && (e.ctrlKey || e.metaKey)) window.open(a.href, "_blank", "noopener");
  });
  editor.addEventListener("load", (e) => { if (e.target.tagName === "IMG") paginar(); }, true);
  editor.addEventListener("focus", () => (ui.ultimoRango = null));
  editor.addEventListener("blur", () => {
    const s = document.getSelection();
    if (s.rangeCount && editor.contains(s.anchorNode)) ui.ultimoRango = s.getRangeAt(0).cloneRange();
  });
}
function restaurarFoco() {
  if (document.activeElement === editor) return;
  editor.focus({ preventScroll: true });
  if (ui.ultimoRango) { const s = document.getSelection(); s.removeAllRanges(); s.addRange(ui.ultimoRango); }
}
function colocarCursor(nodo, desplazamiento) {
  if (!nodo) return;
  const r = document.createRange();
  if (nodo.nodeType === 3) r.setStart(nodo, Math.min(desplazamiento, nodo.length));
  else r.setStart(nodo, Math.min(desplazamiento, nodo.childNodes.length));
  r.collapse(true);
  const s = document.getSelection(); s.removeAllRanges(); s.addRange(r);
}
// Siempre hay al menos un párrafo
function asegurarBloque() {
  if (!editor.firstElementChild) { editor.innerHTML = "<p><br></p>"; colocarCursor(editor.firstChild, 0); }
  for (const n of [...editor.childNodes]) {
    if (n.nodeType === 3 && n.nodeValue.trim()) { const p = h("p"); n.replaceWith(p); p.append(n); colocarCursor(n, n.length); }
    else if (n.nodeType === 1 && n.tagName === "DIV") { const p = h("p"); p.append(...n.childNodes); n.replaceWith(p); }
  }
}

function alTeclear(e) {
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (ctrl && k === "z" && !e.shiftKey) { e.preventDefault(); return deshacer(); }
  if (ctrl && (k === "y" || (k === "z" && e.shiftKey))) { e.preventDefault(); return rehacer(); }
  if (ctrl && k === "b") { e.preventDefault(); return comando("bold"); }
  if (ctrl && k === "i") { e.preventDefault(); return comando("italic"); }
  if (ctrl && k === "u") { e.preventDefault(); return comando("underline"); }
  if (ctrl && k === "k") { e.preventDefault(); return enlace(); }
  if (ctrl && k === "j") { e.preventDefault(); if (ui.mareaActiva) abrirMarea(); return; }
  if (ctrl && e.shiftKey && k === "x") { e.preventDefault(); return comando("strikeThrough"); }
  if (ctrl && e.shiftKey && (k === "7" || k === "&")) { e.preventDefault(); return lista("ol"); }
  if (ctrl && e.shiftKey && (k === "8" || k === "*")) { e.preventDefault(); return lista("ul"); }
  if (ctrl && e.altKey && ["0", "1", "2", "3"].includes(k)) { e.preventDefault(); return estiloBloque(k === "0" ? "p" : `h${k}`); }
  if (ctrl && e.shiftKey && ["l", "e", "r", "j"].includes(k)) { e.preventDefault(); return alinear({ l: "left", e: "center", r: "right", j: "justify" }[k]); }
  if (ctrl && k === "enter") { e.preventDefault(); return saltoPagina(); }
  if (ctrl && k === "\\") { e.preventDefault(); return quitarFormato(); }
  if (e.key === "Tab") {
    const celda = bloqueActual()?.closest?.("td, th");
    e.preventDefault();
    if (celda) return moverEnTabla(celda, e.shiftKey ? -1 : 1);
    if (bloqueActual()?.closest?.("li")) return accion(() => document.execCommand(e.shiftKey ? "outdent" : "indent"));
    if (!e.shiftKey) { registrar(); document.execCommand("insertText", false, "\t"); }
    return;
  }
  if (e.key === "Enter" && !e.shiftKey) {
    // en una tarea hecha, la nueva empieza sin marcar
    setTimeout(() => { const li = bloqueActual()?.closest?.("ul.tareas > li"); if (li && !li.textContent.trim()) li.removeAttribute("data-hecho"); }, 0);
  }
  if (e.key === "Backspace") {
    // al principio de un título o cita vacíos: vuelve a ser párrafo normal
    const b = bloqueActual();
    const s = document.getSelection();
    if (b && /^(H1|H2|H3|BLOCKQUOTE|PRE)$/.test(b.tagName) && s.isCollapsed && !b.textContent && b.parentElement === editor) { e.preventDefault(); estiloBloque("p"); }
  }
}

// «- » lista, «1. » numerada, «# » encabezado, «> » cita, «[] » tareas
function atajosMarkdown() {
  const b = bloqueActual();
  if (!b || b.tagName !== "P" || b.parentElement !== editor) return;
  const t = b.textContent.replace(/ /g, " ");
  const reglas = [[/^[-*] $/, () => lista("ul")], [/^1[.)] $/, () => lista("ol")], [/^\[\s?\] $/, () => lista("tareas")],
    [/^# $/, () => estiloBloque("h1")], [/^## $/, () => estiloBloque("h2")], [/^### $/, () => estiloBloque("h3")], [/^> $/, () => estiloBloque("blockquote")], [/^```$/, () => estiloBloque("pre")]];
  for (const [re, fn] of reglas) {
    if (re.test(t)) {
      b.innerHTML = "<br>";
      colocarCursor(b, 0);
      fn();
      return;
    }
  }
}

async function alPegar(e) {
  const datos = e.clipboardData;
  if (!datos) return;
  const imagenes = [...datos.files].filter((f) => f.type.startsWith("image/"));
  if (imagenes.length) { e.preventDefault(); for (const f of imagenes) await insertarImagen(f); return; }
  const html = datos.getData("text/html");
  const texto = datos.getData("text/plain");
  e.preventDefault();
  registrar(true);
  if (html && !ui.pegarPlano) {
    let limpio = limpiarHTML(html.replace(/<!--[\s\S]*?-->/g, ""));
    // un solo párrafo pegado dentro de otro: va sin <p>, como texto seguido
    const m = /^<p>([\s\S]*)<\/p>$/.exec(limpio);
    if (m && !m[1].includes("<p")) limpio = m[1];
    document.execCommand("insertHTML", false, limpio);
  } else {
    const lineas = texto.replace(/\r\n?/g, "\n").split("\n");
    if (lineas.length === 1) document.execCommand("insertText", false, texto);
    else document.execCommand("insertHTML", false, lineas.map((l) => `<p>${l.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])) || "<br>"}</p>`).join(""));
  }
  ui.pegarPlano = false;
  asegurarBloque();
  cambiado();
}
async function alSoltar(e) {
  const imagenes = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith("image/"));
  if (!imagenes.length) return;
  e.preventDefault();
  const pos = document.caretRangeFromPoint?.(e.clientX, e.clientY);
  if (pos) { const s = document.getSelection(); s.removeAllRanges(); s.addRange(pos); }
  for (const f of imagenes) await insertarImagen(f);
}

// =====================================================================
//  bloques y formato
// =====================================================================
function bloqueActual() {
  const s = document.getSelection();
  if (!s?.rangeCount) return null;
  let n = s.anchorNode;
  if (!editor.contains(n)) return null;
  while (n && n !== editor) {
    if (n.nodeType === 1 && /^(P|H1|H2|H3|BLOCKQUOTE|PRE|LI|TD|TH)$/.test(n.tagName)) return n;
    n = n.parentNode;
  }
  return null;
}
// Los bloques que toca la selección (párrafos, títulos, elementos de lista)
function bloquesSeleccion() {
  const s = document.getSelection();
  if (!s?.rangeCount) return [];
  const r = s.getRangeAt(0);
  const todos = [...editor.querySelectorAll("p, h1, h2, h3, blockquote, pre, li")].filter((b) => !b.querySelector("p, h1, h2, h3, blockquote, pre"));
  const dentro = todos.filter((b) => r.intersectsNode(b));
  const actual = bloqueActual();
  return dentro.length ? dentro : actual ? [actual] : [];
}
function estiloDe(b) {
  if (!b) return "p";
  if (b.tagName === "P") return b.classList.contains("titulo") ? "titulo" : b.classList.contains("subtitulo") ? "subtitulo" : "p";
  if (/^(H1|H2|H3|BLOCKQUOTE|PRE)$/.test(b.tagName)) return b.tagName.toLowerCase();
  return "p";
}
function estiloBloque(estilo) {
  accion(() => {
    const sel = seleccionGuardada();
    for (const b of bloquesSeleccion()) {
      if (b.tagName === "LI" || b.tagName === "TD" || b.tagName === "TH") continue;
      const etq = estilo === "titulo" || estilo === "subtitulo" ? "p" : estilo;
      const nuevo = document.createElement(etq);
      if (estilo === "titulo" || estilo === "subtitulo") nuevo.className = estilo;
      const al = b.style.textAlign;
      if (al) nuevo.style.textAlign = al;
      if (etq === "pre") nuevo.textContent = b.innerText; else nuevo.append(...b.childNodes);
      if (!nuevo.childNodes.length) nuevo.append(document.createElement("br"));
      b.replaceWith(nuevo);
    }
    restaurarSeleccion(sel);
  });
}
function comando(cmd, valor = null, css = false) {
  accion(() => {
    document.execCommand("styleWithCSS", false, css);
    document.execCommand(cmd, false, valor);
    document.execCommand("styleWithCSS", false, false);
  });
}
function alinear(al) {
  accion(() => {
    const bloques = bloquesSeleccion();
    const ya = bloques.every((b) => (b.style.textAlign || "left") === al);
    for (const b of bloques) b.style.textAlign = ya || al === "left" ? "" : al;
    // las imágenes solas en un párrafo se alinean con él
  });
}
function sangria(d) {
  const b = bloqueActual();
  if (b?.closest("li")) return accion(() => document.execCommand(d > 0 ? "indent" : "outdent"));
  accion(() => {
    for (const x of bloquesSeleccion()) {
      if (x.tagName === "LI") continue;
      const actual = parseInt(x.style.marginLeft) || 0;
      const nuevo = Math.max(0, Math.min(400, actual + d * 40));
      x.style.marginLeft = nuevo ? `${nuevo}px` : "";
    }
  });
}
function interlineado(v) {
  accion(() => { for (const b of bloquesSeleccion()) b.style.lineHeight = v === 1.5 ? "" : String(v); });
}
function lista(tipo) {
  accion(() => {
    const b = bloqueActual();
    const ul = b?.closest("ul, ol");
    const etq = tipo === "ol" ? "ol" : "ul";
    if (ul && ((tipo === "tareas") === ul.classList.contains("tareas")) && ul.tagName.toLowerCase() === etq) {
      document.execCommand(etq === "ol" ? "insertOrderedList" : "insertUnorderedList");     // quitar la lista
    } else if (ul && ul.tagName.toLowerCase() === etq) {
      ul.classList.toggle("tareas", tipo === "tareas");
    } else {
      document.execCommand(etq === "ol" ? "insertOrderedList" : "insertUnorderedList");
      const nueva = bloqueActual()?.closest("ul, ol");
      if (nueva) { nueva.classList.toggle("tareas", tipo === "tareas"); nueva.removeAttribute("style"); }
    }
    // Chrome a veces mete la lista dentro de un <p>: se saca
    for (const p of editor.querySelectorAll("p > ul, p > ol")) { const padre = p.parentElement; padre.replaceWith(...padre.childNodes); }
  });
}
function tamanoTexto(pt) {
  accion(() => {
    document.execCommand("styleWithCSS", false, false);
    document.execCommand("fontSize", false, "7");
    for (const f of editor.querySelectorAll('font[size="7"]')) {
      const span = document.createElement("span");
      span.style.fontSize = `${pt}pt`;
      span.append(...f.childNodes);
      f.replaceWith(span);
      for (const dentro of span.querySelectorAll("span")) dentro.style.fontSize = "";
    }
  });
}
function fuenteTexto(f) {
  accion(() => {
    document.execCommand("styleWithCSS", false, true);
    document.execCommand("fontName", false, f);
    document.execCommand("styleWithCSS", false, false);
    for (const x of editor.querySelectorAll("font[face]")) { const span = document.createElement("span"); span.style.fontFamily = x.getAttribute("face"); span.append(...x.childNodes); x.replaceWith(span); }
  });
}
function quitarFormato() {
  accion(() => {
    document.execCommand("removeFormat");
    document.execCommand("unlink");
  });
}
function saltoPagina() {
  accion(() => {
    const b = bloqueActual();
    const arriba = b?.closest("li, td, th") ? b.closest("ul, ol, table") : b;
    const hr = h("hr.salto-pagina");
    const p = h("p", h("br"));
    if (arriba && arriba.parentElement === editor) arriba.after(hr, p);
    else editor.append(hr, p);
    colocarCursor(p, 0);
  });
}
function lineaHorizontal() {
  accion(() => {
    const b = bloqueActual();
    const arriba = b?.closest("li, td, th") ? b.closest("ul, ol, table") : b;
    const p = h("p", h("br"));
    const hr = h("hr");
    if (arriba && arriba.parentElement === editor) arriba.after(hr, p); else editor.append(hr, p);
    colocarCursor(p, 0);
  });
}

// ---- enlaces ----
function enlace() {
  restaurarFoco();
  const s = document.getSelection();
  const actual = s.anchorNode?.parentElement?.closest("a");
  const rango = s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
  const url = h("input.entrada", { value: actual?.getAttribute("href") || "", placeholder: "https://…", type: "url", inputmode: "url" });
  const texto = h("input.entrada", { value: actual ? actual.textContent : s.toString(), placeholder: "El texto que se ve" });
  const d = dialogo({
    titulo: actual ? "Cambiar el enlace" : "Añadir un enlace",
    cuerpo: h("div", { style: { display: "grid", gap: "var(--e3)" } }, h("label.campo", h("span", "Texto"), texto), h("label.campo", h("span", "Dirección"), url)),
    botones: [
      ...(actual ? [{ texto: "Quitar el enlace", clase: "boton--fantasma", alPulsar: () => { accion(() => { const sp = document.createTextNode(actual.textContent); actual.replaceWith(sp); }); } }] : []),
      { texto: "Cancelar", clase: "boton--fantasma" },
      {
        texto: "Guardar", clase: "boton--primario", alPulsar: () => {
          let href = url.value.trim();
          if (!href) return false;
          if (!/^(https?:|mailto:|#)/i.test(href)) href = /@/.test(href) && !/\//.test(href) ? `mailto:${href}` : `https://${href}`;
          editor.focus();
          if (rango) { const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(rango); }
          accion(() => {
            if (actual) { actual.href = href; actual.textContent = texto.value || href; return; }
            const a = h("a", { href }, texto.value.trim() || href);
            const r = document.getSelection().getRangeAt(0);
            r.deleteContents();
            r.insertNode(a);
            colocarCursor(a.parentNode, [...a.parentNode.childNodes].indexOf(a) + 1);
          }, { foco: false });
        },
      },
    ],
  });
  setTimeout(() => (texto.value ? url : texto).focus(), 30);
  url.addEventListener("keydown", (e) => { if (e.key === "Enter") d.el.querySelector(".boton--primario").click(); });
}

// ---- imágenes ----
function elegirImagen() {
  const entrada = h("input", { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp", multiple: true });
  entrada.addEventListener("change", async () => { restaurarFoco(); for (const f of entrada.files) await insertarImagen(f); });
  entrada.click();
}
async function reducirImagen(archivoImg) {
  if (archivoImg.size > 25 * 1024 * 1024) throw new Error("La imagen ocupa más de 25 MB.");
  const url = URL.createObjectURL(archivoImg);
  try {
    const img = await new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => mal(new Error("No se puede leer esa imagen.")); i.src = url; });
    const max = 1600;
    const factor = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    if (factor === 1 && archivoImg.size < 600 * 1024 && /png|jpeg|gif/.test(archivoImg.type)) {
      return { src: await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(archivoImg); }), ancho: img.naturalWidth };
    }
    const lienzo = document.createElement("canvas");
    lienzo.width = Math.round(img.naturalWidth * factor);
    lienzo.height = Math.round(img.naturalHeight * factor);
    lienzo.getContext("2d").drawImage(img, 0, 0, lienzo.width, lienzo.height);
    const png = archivoImg.type === "image/png" && lienzo.width * lienzo.height < 800 * 800;
    return { src: lienzo.toDataURL(png ? "image/png" : "image/jpeg", 0.86), ancho: lienzo.width };
  } finally { URL.revokeObjectURL(url); }
}
async function insertarImagen(f) {
  try {
    const { src, ancho } = await reducirImagen(f);
    const util = medidas().w - 2 * medidas().m;
    accion(() => {
      document.execCommand("insertHTML", false, `<img src="${src}" alt="" style="width: ${Math.min(ancho, util)}px">`);
    });
    paginar();
  } catch (err) { avisar(err.message || "No se ha podido añadir la imagen."); }
}
function seleccionarImagen(img) {
  editor.querySelectorAll("img.img-sel").forEach((x) => x !== img && x.classList.remove("img-sel"));
  ui.imagen = img;
  if (img) img.classList.add("img-sel");
  mostrarFlotante();
}

// ---- tablas ----
function selectorTabla(boton) {
  const rejilla = h("div.selector-tabla");
  const etiqueta = h("p.selector-tabla__texto", "Tabla de 1 × 1");
  for (let f = 1; f <= 8; f++) for (let c = 1; c <= 8; c++) {
    const b = h("button.selector-tabla__celda", { type: "button", "aria-label": `${f} filas por ${c} columnas`, "data-f": f, "data-c": c });
    b.addEventListener("pointerenter", () => {
      rejilla.querySelectorAll("button").forEach((x) => x.classList.toggle("activa", Number(x.dataset.f) <= f && Number(x.dataset.c) <= c));
      etiqueta.textContent = `Tabla de ${f} × ${c}`;
    });
    b.addEventListener("click", () => { cerrarMenu(); insertarTabla(f, c); });
    rejilla.append(b);
  }
  abrirMenu(boton, [h("div.selector-tabla__caja", rejilla, etiqueta)], { rol: "dialog" });
}
function insertarTabla(filas, cols) {
  accion(() => {
    const fila = (cab) => `<tr>${Array.from({ length: cols }, () => (cab ? "<th><br></th>" : "<td><br></td>")).join("")}</tr>`;
    const html = `<table><tbody>${fila(true)}${Array.from({ length: filas - 1 }, () => fila(false)).join("")}</tbody></table><p><br></p>`;
    document.execCommand("insertHTML", false, html);
    for (const p of editor.querySelectorAll("p > table")) { const padre = p.parentElement; padre.replaceWith(...padre.childNodes); }
    const t = [...editor.querySelectorAll("table")].find((x) => x.contains(document.getSelection().anchorNode)) || editor.querySelector("table:last-of-type");
    const primera = t?.querySelector("th, td");
    if (primera) colocarCursor(primera, 0);
  });
}
function moverEnTabla(celda, d) {
  const celdas = [...celda.closest("table").querySelectorAll("th, td")];
  const i = celdas.indexOf(celda) + d;
  if (i >= celdas.length) { tablaAccion("filaDebajo"); const nuevas = [...celda.closest("table").querySelectorAll("th, td")]; colocarCursor(nuevas[i], 0); return; }
  if (i < 0) return;
  const destino = celdas[i];
  const r = document.createRange(); r.selectNodeContents(destino);
  const s = document.getSelection(); s.removeAllRanges(); s.addRange(r);
}
function tablaAccion(que) {
  const celda = bloqueActual()?.closest("td, th") || document.getSelection().anchorNode?.parentElement?.closest("td, th");
  if (!celda) return;
  const fila = celda.parentElement, tabla = celda.closest("table");
  const col = [...fila.children].indexOf(celda);
  accion(() => {
    if (que === "filaEncima" || que === "filaDebajo") {
      const nueva = document.createElement("tr");
      for (let i = 0; i < fila.children.length; i++) nueva.append(h("td", h("br")));
      que === "filaEncima" ? fila.before(nueva) : fila.after(nueva);
    } else if (que === "colIzq" || que === "colDer") {
      for (const tr of tabla.querySelectorAll("tr")) {
        const ref = tr.children[Math.min(col, tr.children.length - 1)];
        const nueva = h(ref?.tagName === "TH" ? "th" : "td", h("br"));
        que === "colIzq" ? ref.before(nueva) : ref.after(nueva);
      }
    } else if (que === "borrarFila") {
      if (tabla.querySelectorAll("tr").length === 1) return tabla.remove();
      fila.remove();
    } else if (que === "borrarCol") {
      if (fila.children.length === 1) return tabla.remove();
      for (const tr of tabla.querySelectorAll("tr")) tr.children[Math.min(col, tr.children.length - 1)]?.remove();
    } else if (que === "borrarTabla") {
      const p = h("p", h("br"));
      tabla.replaceWith(p);
      colocarCursor(p, 0);
    } else if (que === "cabecera") {
      const primera = tabla.querySelector("tr");
      const esCab = primera.firstElementChild?.tagName === "TH";
      for (const c of [...primera.children]) { const n = document.createElement(esCab ? "td" : "th"); n.append(...c.childNodes); c.replaceWith(n); }
    }
  }, { foco: false });
  mostrarFlotante();
}

// ---- herramientas que flotan junto a una imagen o una tabla ----
function mostrarFlotante() {
  const f = ui.flotante;
  const img = ui.imagen && editor.contains(ui.imagen) ? ui.imagen : null;
  const celda = !img && bloqueActual()?.closest("td, th");
  if (!img && !celda) { f.hidden = true; return; }
  const b = (ic, txt, fn) => { const x = h("button.icono-boton", { type: "button", "aria-label": txt, title: txt }, icono(ic)); x.addEventListener("pointerdown", (e) => e.preventDefault()); x.addEventListener("click", fn); return x; };
  const t = (txt, fn) => { const x = h("button.flotante__texto", { type: "button" }, txt); x.addEventListener("pointerdown", (e) => e.preventDefault()); x.addEventListener("click", fn); return x; };
  if (img) {
    const util = medidas().w - 2 * medidas().m;
    const ancho = (p) => () => accion(() => { img.style.width = `${Math.round(util * p)}px`; }, { foco: false });
    const bloque = img.closest("p, li, td, th");
    const al = (a) => () => accion(() => { if (bloque) bloque.style.textAlign = a === "left" ? "" : a; }, { foco: false });
    f.replaceChildren(t("25 %", ancho(0.25)), t("50 %", ancho(0.5)), t("75 %", ancho(0.75)), t("100 %", ancho(1)), h("span.cinta__sep"),
      b("izquierda", "Imagen a la izquierda", al("left")), b("centro", "Imagen centrada", al("center")), b("derecha", "Imagen a la derecha", al("right")), h("span.cinta__sep"),
      b("papelera", "Quitar la imagen", () => { accion(() => img.remove(), { foco: false }); seleccionarImagen(null); }));
    colocarFlotante(img.getBoundingClientRect());
  } else {
    const tabla = celda.closest("table");
    f.replaceChildren(b("filaarriba", "Fila encima", () => tablaAccion("filaEncima")), b("filaabajo", "Fila debajo", () => tablaAccion("filaDebajo")),
      b("colizq", "Columna a la izquierda", () => tablaAccion("colIzq")), b("colder", "Columna a la derecha", () => tablaAccion("colDer")), h("span.cinta__sep"),
      t("Cabecera", () => tablaAccion("cabecera")), h("span.cinta__sep"),
      t("− Fila", () => tablaAccion("borrarFila")), t("− Columna", () => tablaAccion("borrarCol")), b("papelera", "Quitar la tabla", () => tablaAccion("borrarTabla")));
    colocarFlotante(tabla.getBoundingClientRect());
  }
}
function colocarFlotante(r) {
  const f = ui.flotante;
  f.hidden = false;
  const arriba = r.top - f.offsetHeight - 10;
  f.style.top = `${arriba > 120 ? arriba : Math.min(innerHeight - f.offsetHeight - 70, r.bottom + 10)}px`;
  f.style.left = `${Math.max(12, Math.min(innerWidth - f.offsetWidth - 12, r.left + r.width / 2 - f.offsetWidth / 2))}px`;
}
addEventListener("scroll", () => ui.flotante && !ui.flotante.hidden && mostrarFlotante(), true);

// =====================================================================
//  la cinta
// =====================================================================
function boton(ic, etiqueta, alPulsar, { atajo: tecla, id, conMenu } = {}) {
  const b = h("button.icono-boton.cinta__boton", { type: "button", "aria-label": etiqueta, title: tecla ? `${etiqueta} (${tecla})` : etiqueta, ...(conMenu ? { "aria-haspopup": "menu" } : {}) }, icono(ic));
  b.addEventListener("pointerdown", (e) => e.preventDefault());
  b.addEventListener("click", () => alPulsar(b));
  if (id) ui[id] = b;
  return b;
}
const sep = () => h("span.cinta__sep", { "aria-hidden": "true" });
function desplegable(id, texto, alPulsar, ancho) {
  const b = h("button.cinta__desplegable", { type: "button", "aria-haspopup": "menu", style: ancho ? { width: ancho } : null }, h("span", texto), icono("abajo"));
  b.addEventListener("pointerdown", (e) => e.preventDefault());
  b.addEventListener("click", () => alPulsar(b));
  ui[id] = b;
  return b;
}
function construirCinta() {
  const bColor = boton("colortexto", "Color del texto", (b) => selectorColor(b, { sinColor: "Automático", alElegir: (c) => (c ? comando("foreColor", c, true) : comando("foreColor", "#222222", true)) }));
  bColor.append(h("span.cinta__color", { "data-id": "c" }));
  const bResaltar = boton("resaltar", "Resaltar", (b) => selectorColor(b, { sinColor: "Sin resaltar", alElegir: (c) => comando("hiliteColor", c || "transparent", true) }));
  bResaltar.append(h("span.cinta__color", { "data-id": "r", style: { "--color": "#fbf0c2" } }));
  return h("div.cinta.cristal", { role: "toolbar", "aria-label": "Herramientas" },
    boton("deshacer", "Deshacer", deshacer, { atajo: `${CTRL}+Z`, id: "deshacer" }),
    boton("rehacer", "Rehacer", rehacer, { atajo: `${CTRL}+Y`, id: "rehacer" }),
    sep(),
    desplegable("estilo", "Normal", menuEstilos, "138px"),
    desplegable("fuente", "DM Sans", menuFuente, "130px"),
    desplegable("tamano", "11", menuTamano, "62px"),
    sep(),
    boton("negrita", "Negrita", () => comando("bold"), { atajo: `${CTRL}+B`, id: "bold" }),
    boton("cursiva", "Cursiva", () => comando("italic"), { atajo: `${CTRL}+I`, id: "italic" }),
    boton("subrayado", "Subrayado", () => comando("underline"), { atajo: `${CTRL}+U`, id: "underline" }),
    boton("tachado", "Tachado", () => comando("strikeThrough"), { id: "strikeThrough" }),
    bColor, bResaltar,
    sep(),
    boton("izquierda", "Alinear a la izquierda", () => alinear("left"), { atajo: `${CTRL}+Mayús+L`, id: "al-left" }),
    boton("centro", "Centrar", () => alinear("center"), { atajo: `${CTRL}+Mayús+E`, id: "al-center" }),
    boton("derecha", "Alinear a la derecha", () => alinear("right"), { atajo: `${CTRL}+Mayús+R`, id: "al-right" }),
    boton("justificar", "Justificar", () => alinear("justify"), { atajo: `${CTRL}+Mayús+J`, id: "al-justify" }),
    sep(),
    boton("vinetas", "Lista con viñetas", () => lista("ul"), { atajo: `${CTRL}+Mayús+8`, id: "ul" }),
    boton("numerada", "Lista numerada", () => lista("ol"), { atajo: `${CTRL}+Mayús+7`, id: "ol" }),
    boton("tareas", "Lista de tareas", () => lista("tareas"), { id: "tareas" }),
    boton("quitarsangria", "Menos sangría", () => sangria(-1)),
    boton("sangria", "Más sangría", () => sangria(1)),
    boton("interlineado", "Interlineado", (b) => abrirMenu(b, [1, 1.15, 1.5, 2, 2.5].map((v) => ({ texto: v === 1.5 ? "1,5 (normal)" : String(v).replace(".", ","), marcado: (parseFloat(bloqueActual()?.style.lineHeight) || 1.5) === v, alPulsar: () => interlineado(v) }))), { conMenu: true }),
    sep(),
    boton("enlace", "Enlace", enlace, { atajo: `${CTRL}+K` }),
    boton("imagen", "Imagen", elegirImagen),
    boton("tabla", "Tabla", selectorTabla, { conMenu: true }),
    boton("puntos", "Más", menuMas, { conMenu: true }),
    boton("lupa", "Buscar y reemplazar", () => buscar(), { atajo: `${CTRL}+F` }),
    botonMarea(),
  );
}
function menuEstilos(b) {
  const actual = estiloDe(bloqueActual());
  abrirMenu(b, ESTILOS.map(([k, nombre]) => ({ texto: nombre, marcado: actual === k, icono: h(`span.muestra-estilo.muestra-estilo--${k}`, "Aa"), alPulsar: () => estiloBloque(k) })), { ancho: "220px" });
}
function menuFuente(b) {
  const actual = fuenteActual();
  abrirMenu(b, FUENTES.map((f) => ({ texto: f, marcado: actual === f, icono: h("span.muestra-fuente", { style: { fontFamily: `'${f}'` } }, "Aa"), alPulsar: () => fuenteTexto(f) })));
}
function menuTamano(b) {
  const actual = tamanoActual();
  abrirMenu(b, TAMANOS_PT.map((z) => ({ texto: String(z), marcado: actual === z, alPulsar: () => tamanoTexto(z) })), { ancho: "90px" });
}
function menuMas(b) {
  abrirMenu(b, [
    { texto: "Salto de página", icono: "salto", alPulsar: saltoPagina },
    { texto: "Línea horizontal", icono: "linea", alPulsar: lineaHorizontal },
    { texto: "Superíndice", icono: "superindice", alPulsar: () => comando("superscript") },
    { texto: "Subíndice", icono: "subindice", alPulsar: () => comando("subscript") },
    { texto: "Quitar el formato", icono: "quitarformato", alPulsar: quitarFormato },
    "linea",
    { texto: "Pegar sin formato la próxima vez", icono: "texto", alPulsar: () => { ui.pegarPlano = true; restaurarFoco(); avisar(`Pega ahora con ${CTRL}+V.`, { ms: 2500 }); } },
    { texto: "Configurar la página", icono: "pagina", alPulsar: configurarPagina },
  ], { ancho: "260px" });
}
function fuenteActual() {
  const s = document.getSelection();
  const el = s?.anchorNode?.nodeType === 3 ? s.anchorNode.parentElement : s?.anchorNode;
  if (!el || !editor.contains(el)) return "DM Sans";
  const f = getComputedStyle(el).fontFamily.split(",")[0].replace(/["']/g, "").trim();
  return FUENTES.find((x) => x.toLowerCase() === f.toLowerCase()) || f;
}
function tamanoActual() {
  const s = document.getSelection();
  const el = s?.anchorNode?.nodeType === 3 ? s.anchorNode.parentElement : s?.anchorNode;
  if (!el || !editor.contains(el)) return 11;
  return Math.round(parseFloat(getComputedStyle(el).fontSize) * 0.75 * 2) / 2;
}
function actualizarCinta() {
  if (!ui.estilo) return;
  const b = bloqueActual();
  ui.estilo.firstChild.textContent = NOMBRE_ESTILO[estiloDe(b)] || "Normal";
  ui.fuente.firstChild.textContent = fuenteActual();
  ui.tamano.firstChild.textContent = String(tamanoActual()).replace(".", ",");
  for (const c of ["bold", "italic", "underline", "strikeThrough"]) {
    let v = false;
    try { v = document.queryCommandState(c); } catch { /* sin soporte */ }
    ui[c]?.setAttribute("aria-pressed", String(v));
  }
  const al = b?.style.textAlign || "left";
  for (const a of ["left", "center", "right", "justify"]) ui[`al-${a}`]?.setAttribute("aria-pressed", String(al === a));
  const lista = b?.closest?.("ul, ol");
  ui.ul?.setAttribute("aria-pressed", String(lista?.tagName === "UL" && !lista.classList.contains("tareas")));
  ui.ol?.setAttribute("aria-pressed", String(lista?.tagName === "OL"));
  ui.tareas?.setAttribute("aria-pressed", String(!!lista?.classList.contains("tareas")));
  const s = document.getSelection();
  const el = s?.anchorNode?.nodeType === 3 ? s.anchorNode.parentElement : s?.anchorNode;
  if (el && editor.contains(el)) document.querySelector('.cinta__color[data-id="c"]')?.style.setProperty("--color", getComputedStyle(el).color);
  actualizarHistoria();
}

// =====================================================================
//  pie: páginas, palabras, esquema y zoom
// =====================================================================
function construirPie() {
  ui.cuenta = h("span.pie__cuenta", "");
  const esquema = h("button.boton.boton--fantasma.boton--pequeno", { type: "button", "aria-pressed": "false" }, icono("lista"), "Esquema");
  esquema.addEventListener("click", () => alternarEsquema(esquema));
  ui.zoom = h("span.pie__zoom", "100%");
  const cambiarZoom = (d) => {
    const pasos = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 2];
    const i = pasos.indexOf(zoom);
    zoom = pasos[Math.max(0, Math.min(pasos.length - 1, (i < 0 ? 4 : i) + d))];
    paginar();
  };
  const menos = h("button.icono-boton", { type: "button", "aria-label": "Alejar" }, h("span.pie__signo", "−"));
  menos.addEventListener("click", () => cambiarZoom(-1));
  const mas = h("button.icono-boton", { type: "button", "aria-label": "Acercar" }, h("span.pie__signo", "+"));
  mas.addEventListener("click", () => cambiarZoom(1));
  return h("footer.pie.cristal", esquema, ui.cuenta, h("span.barra__hueco"), h("div.pie__zooms", menos, ui.zoom, mas));
}
let cuentaPendiente;
function contarPalabras() {
  clearTimeout(cuentaPendiente);
  cuentaPendiente = setTimeout(() => {
    const texto = editor.innerText;
    const palabras = (texto.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu) || []).length;
    const caracteres = texto.replace(/\n/g, "").length;
    const n = ui.paginas || 1;
    ui.cuenta.textContent = `${n} ${n === 1 ? "página" : "páginas"} · ${palabras.toLocaleString("es-ES")} ${palabras === 1 ? "palabra" : "palabras"} · ${caracteres.toLocaleString("es-ES")} caracteres`;
    if (ui.esquema) pintarEsquema();
  }, 250);
}
function alternarEsquema(b) {
  if (ui.esquema) { ui.esquema.remove(); ui.esquema = null; b.setAttribute("aria-pressed", "false"); return; }
  ui.esquema = h("nav.esquema.cristal", { "aria-label": "Esquema del documento" });
  document.body.append(ui.esquema);
  b.setAttribute("aria-pressed", "true");
  pintarEsquema();
}
function pintarEsquema() {
  const titulos = [...editor.querySelectorAll("p.titulo, h1, h2, h3")];
  ui.esquema.replaceChildren(
    h("p.rotulo", "Esquema"),
    titulos.length ? h("ol.esquema__lista", titulos.map((t) => {
      const nivel = t.tagName === "P" ? 0 : Number(t.tagName[1]);
      const b = h("button.esquema__item", { type: "button", style: { "--nivel": nivel } }, t.textContent.trim() || "(sin texto)");
      b.addEventListener("click", () => { t.scrollIntoView({ behavior: reducido() ? "auto" : "smooth", block: "start" }); colocarCursor(t, 0); editor.focus({ preventScroll: true }); });
      return h("li", b);
    })) : h("p.esquema__vacio", "Usa los estilos Título y Encabezado para que aparezcan aquí."));
}

// =====================================================================
//  configurar página, imprimir, buscar
// =====================================================================
function configurarPagina() {
  const grupo = (nombre, titulo, opciones, actual) => h("fieldset.opciones-pagina", h("legend", titulo),
    opciones.map(([v, texto, detalle]) => h("label.opcion-pagina", h("input", { type: "radio", name: nombre, value: v, checked: actual === v }), h("span", h("strong", texto), detalle ? h("small", detalle) : null))));
  const cuerpo = h("form.config-pagina",
    grupo("tam", "Tamaño", [["A4", "A4", "21 × 29,7 cm"], ["carta", "Carta", "21,6 × 27,9 cm"]], pagina.tam),
    grupo("orient", "Orientación", [["v", "Vertical"], ["h", "Horizontal"]], pagina.orient),
    grupo("margen", "Márgenes", [["normal", "Normales", "2,5 cm"], ["estrecho", "Estrechos", "1,27 cm"], ["ancho", "Anchos", "3,6 cm"]], pagina.margen));
  dialogo({
    titulo: "Configurar la página", cuerpo,
    botones: [{ texto: "Cancelar", clase: "boton--fantasma" }, {
      texto: "Aplicar", clase: "boton--primario", alPulsar: () => {
        const d = new FormData(cuerpo);
        registrar(true);
        pagina = { tam: d.get("tam"), orient: d.get("orient"), margen: d.get("margen") };
        aplicarPagina();
        guardado.cambiado();
      },
    }],
  });
}
function imprimir() {
  const { w, h: alto } = medidas();
  const cm = { normal: "2.5cm", estrecho: "1.27cm", ancho: "3.6cm" }[pagina.margen] || "2.5cm";
  const estilo = h("style.estilo-impresion", `@page { size: ${pagina.tam === "carta" ? "letter" : "A4"} ${pagina.orient === "h" ? "landscape" : "portrait"}; margin: ${cm}; @bottom-center { content: counter(page); font: 9pt "DM Sans", sans-serif; color: #888; } }`);
  document.head.append(estilo);
  document.body.classList.add("imprimiendo");
  addEventListener("afterprint", () => { estilo.remove(); document.body.classList.remove("imprimiendo"); }, { once: true });
  setTimeout(() => print(), 50);
  void w; void alto;
}

function buscar(conReemplazo = false) {
  if (ui.buscador) { ui.buscador.el.querySelector("input").focus(); ui.buscador.el.querySelector("input").select(); if (conReemplazo) ui.buscador.el.classList.add("con-reemplazo"); return; }
  const que = h("input.entrada.entrada--pequena", { placeholder: "Buscar en el documento", "aria-label": "Buscar", spellcheck: "false" });
  const por = h("input.entrada.entrada--pequena", { placeholder: "Reemplazar por", "aria-label": "Reemplazar por" });
  const mayus = h("input", { type: "checkbox" });
  const palabra = h("input", { type: "checkbox" });
  const contador = h("span.buscador__cuenta");
  const resaltes = typeof Highlight !== "undefined" && CSS.highlights;
  let rangos = [], actual = -1;
  const calcular = () => {
    rangos = [];
    const t = que.value;
    if (resaltes) { CSS.highlights.delete("busqueda"); CSS.highlights.delete("busqueda-actual"); }
    if (!t) { contador.textContent = ""; return; }
    const re = new RegExp((palabra.checked ? "(?<![\\p{L}\\p{N}])" : "") + t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + (palabra.checked ? "(?![\\p{L}\\p{N}])" : ""), mayus.checked ? "gu" : "giu");
    const andador = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = andador.nextNode())) {
      for (const m of n.nodeValue.matchAll(re)) {
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); rangos.push(r);
      }
    }
    if (resaltes && rangos.length) CSS.highlights.set("busqueda", new Highlight(...rangos));
    if (actual >= rangos.length) actual = -1;
    contador.textContent = rangos.length ? `${actual >= 0 ? actual + 1 : 0} de ${rangos.length}` : "Nada";
  };
  const ir = (d) => {
    calcular();
    if (!rangos.length) return;
    actual = (actual + d + rangos.length) % rangos.length;
    if (actual < 0) actual = 0;
    const r = rangos[actual];
    if (resaltes) CSS.highlights.set("busqueda-actual", new Highlight(r));
    r.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: reducido() ? "auto" : "smooth" });
    const s = document.getSelection(); s.removeAllRanges(); s.addRange(r);
    contador.textContent = `${actual + 1} de ${rangos.length}`;
  };
  const uno = () => {
    if (actual < 0 || !rangos[actual]) return ir(1);
    registrar(true);
    const r = rangos[actual];
    r.deleteContents();
    r.insertNode(document.createTextNode(por.value));
    editor.normalize();
    cambiado();
    actual--;
    ir(1);
  };
  const todos = () => {
    calcular();
    if (!rangos.length) return avisar("No había nada que cambiar.");
    registrar(true);
    const n = rangos.length;
    for (const r of [...rangos].reverse()) { r.deleteContents(); r.insertNode(document.createTextNode(por.value)); }
    editor.normalize();
    cambiado();
    calcular();
    avisar(`${n.toLocaleString("es-ES")} ${n === 1 ? "cambio" : "cambios"}.`, { accion: "Deshacer", alPulsar: deshacer });
  };
  const cerrar = () => { if (resaltes) { CSS.highlights.delete("busqueda"); CSS.highlights.delete("busqueda-actual"); } ui.buscador.el.remove(); ui.buscador = null; editor.focus(); };
  que.addEventListener("input", () => { actual = -1; calcular(); });
  que.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); ir(e.shiftKey ? -1 : 1); } if (e.key === "Escape") cerrar(); });
  por.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); uno(); } if (e.key === "Escape") cerrar(); });
  [mayus, palabra].forEach((x) => x.addEventListener("change", () => { actual = -1; calcular(); }));
  const el = h(`div.buscador.cristal${conReemplazo ? ".con-reemplazo" : ""}`, { role: "search" },
    h("div.buscador__fila", que, contador,
      h("button.icono-boton", { type: "button", "aria-label": "Anterior", onclick: () => ir(-1) }, icono("arriba")),
      h("button.icono-boton", { type: "button", "aria-label": "Siguiente", onclick: () => ir(1) }, icono("abajo")),
      h("button.icono-boton", { type: "button", "aria-label": "Reemplazar", title: "Reemplazar", onclick: () => { el.classList.toggle("con-reemplazo"); por.focus(); } }, icono("restaurar")),
      h("button.icono-boton", { type: "button", "aria-label": "Cerrar", onclick: cerrar }, icono("x"))),
    h("div.buscador__fila.buscador__reemplazo", por,
      h("button.boton.boton--suave.boton--pequeno", { type: "button", onclick: uno }, "Reemplazar"),
      h("button.boton.boton--suave.boton--pequeno", { type: "button", onclick: todos }, "Todo")),
    h("div.buscador__fila.buscador__opciones", h("label", mayus, " Mayúsculas y minúsculas"), h("label", palabra, " Palabra entera")));
  document.body.append(el);
  ui.buscador = { el, recalcular: () => { if (que.value) calcular(); } };
  const elegido = document.getSelection()?.toString();
  if (elegido && elegido.length < 80 && !elegido.includes("\n")) { que.value = elegido; calcular(); }
  que.focus();
  que.select();
}

// =====================================================================
//  miniatura para el inicio
// =====================================================================
function vista() {
  const bloques = [];
  let palabras = 0;
  for (const b of editor.querySelectorAll("p, h1, h2, h3, blockquote, pre, li")) {
    if (b.querySelector("p, li")) continue;
    const t = b.innerText.replace(/\s+/g, " ").trim();
    palabras += (t.match(/[\p{L}\p{N}]+/gu) || []).length;
    if (bloques.length < 14) {
      const k = b.tagName === "P" ? (b.classList.contains("titulo") ? "titulo" : b.classList.contains("subtitulo") ? "subtitulo" : "p") : b.tagName.toLowerCase();
      if (t || k === "p") bloques.push({ k, t: t.slice(0, 160) });
    }
  }
  return { bloques, palabras };
}

function mostrarAtajos() {
  verAtajos([
    [`${CTRL} + B / I / U`, "Negrita, cursiva y subrayado"], [`${CTRL} + Mayús + X`, "Tachado"], [`${CTRL} + K`, "Enlace"],
    [`${CTRL} + Alt + 1 / 2 / 3`, "Encabezado 1, 2 o 3"], [`${CTRL} + Alt + 0`, "Texto normal"],
    [`${CTRL} + Mayús + 7 / 8`, "Lista numerada o con viñetas"], ["Tab / Mayús + Tab", "Más o menos sangría en una lista"],
    [`${CTRL} + Mayús + L / E / R / J`, "Alinear: izquierda, centro, derecha, justificar"], [`${CTRL} + Intro`, "Salto de página"],
    [`${CTRL} + J`, "Abrir Marea, la IA"], [`${CTRL} + \\`, "Quitar el formato"], [`${CTRL} + Z / Y`, "Deshacer y rehacer"], [`${CTRL} + F`, "Buscar y reemplazar"], [`${CTRL} + P`, "Imprimir o guardar en PDF"],
    ["- espacio", "Empieza una lista"], ["1. espacio", "Empieza una lista numerada"], ["# espacio", "Encabezado (## y ### para los otros)"], ["> espacio", "Cita"], ["[] espacio", "Lista de tareas"],
  ]);
}

// =====================================================================
//  Marea, la IA
// =====================================================================
const MODOS = [["claro", "Más claro"], ["corregir", "Corregir"], ["corto", "Más corto"], ["formal", "Más formal"], ["cercano", "Más cercano"], ["resumir", "Resumir"]];
const escHtml = (t) => t.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

function botonMarea() {
  const b = h("button.cinta__marea", { type: "button", hidden: true, "aria-haspopup": "dialog", "aria-expanded": "false", title: `Marea, la IA de soffice (${CTRL}+J)` }, perla(), h("span", "Marea"));
  b.addEventListener("pointerdown", (e) => e.preventDefault());
  b.addEventListener("click", () => (b.getAttribute("aria-expanded") === "true" ? cerrarPanel() : abrirMarea()));
  ui.marea = b;
  return b;
}

// El texto de un rango, con una línea en blanco entre párrafos
function textoDeRango(rango) {
  const caja = document.createElement("div");
  caja.append(rango.cloneContents());
  const bloques = [...caja.querySelectorAll("p, h1, h2, h3, li, blockquote, pre, td, th")].filter((b) => !b.querySelector("p, li"));
  if (!bloques.length) return caja.textContent.trim();
  return bloques.map((b) => b.textContent.trim()).filter(Boolean).join("\n\n");
}
function rangoActual() {
  const s = document.getSelection();
  if (!s?.rangeCount || !editor.contains(s.anchorNode)) return ui.ultimoRango?.cloneRange() || null;
  return s.getRangeAt(0).cloneRange();
}

// La pastilla que aparece al seleccionar texto
function pastillaMarea() {
  ui.pastilla?.remove();
  ui.pastilla = null;
  if (!ui.mareaActiva || document.querySelector(".marea")) return;
  const s = document.getSelection();
  if (!s?.rangeCount || s.isCollapsed || !editor.contains(s.anchorNode)) return;
  const rango = s.getRangeAt(0);
  if (rango.toString().trim().length < 3) return;
  const caja = rango.getBoundingClientRect();
  if (!caja.width && !caja.height) return;
  const abrirCon = (modo) => () => { const r = rango.cloneRange(); ui.pastilla?.remove(); ui.pastilla = null; reescribirCon(modo, r); };
  const el = h("div.marea-seleccion.cristal", { role: "toolbar", "aria-label": "Marea" },
    h("button.marea-seleccion__abrir", { type: "button", onclick: () => { const r = rango.cloneRange(); ui.pastilla?.remove(); abrirMarea({ rango: r }); } }, perla(), "Marea"),
    ...MODOS.slice(0, 3).map(([m, texto]) => h("button.marea__chip", { type: "button", onclick: abrirCon(m) }, texto)));
  el.addEventListener("pointerdown", (e) => e.preventDefault());
  document.body.append(el);
  const arriba = caja.top - el.offsetHeight - 10;
  el.style.top = `${arriba > 120 ? arriba : caja.bottom + 10}px`;
  el.style.left = `${Math.max(12, Math.min(innerWidth - el.offsetWidth - 12, caja.left + caja.width / 2 - el.offsetWidth / 2))}px`;
  ui.pastilla = el;
}

function abrirMarea({ rango = null } = {}) {
  ui.pastilla?.remove();
  rango ??= rangoActual();
  const conSeleccion = rango && !rango.collapsed && rango.toString().trim().length > 2;
  const panel = abrirPanel({ titulo: "Marea", subtitulo: conSeleccion ? "Con el texto que has seleccionado" : "Para escribir mejor y más rápido", alCerrar: () => { ui.marea.setAttribute("aria-expanded", "false"); } });
  ui.marea.setAttribute("aria-expanded", "true");
  if (conSeleccion) {
    panel.cuerpo.append(h("p.rotulo", "Reescribir la selección"),
      h("div.marea__chips", MODOS.map(([m, texto]) => h("button.marea__chip", { type: "button", onclick: () => reescribirCon(m, rango, panel) }, texto))),
      h("div.marea__separador"),
      opcionMarea("hoja", "Sacar una tabla", "Marea ordena los datos del texto en una hoja nueva", () => sacarTabla(panel, rango)));
  } else {
    panel.cuerpo.append(
      opcionMarea("documento", "Seguir escribiendo", "Uno o dos párrafos más, con tu estilo", () => continuar(panel, rango)),
      opcionMarea("lista", "Resumir el documento", "Lo importante en pocas frases", () => resumirDocumento(panel)),
      h("p.marea__contexto", "Selecciona un trozo de texto para que Marea lo reescriba, lo corrija o saque una tabla de él."));
  }
}
function opcionMarea(ic, titulo, detalle, alPulsar) {
  const b = h("button.marea__opcion", { type: "button" }, icono(ic), h("span", titulo, h("small", detalle)));
  b.addEventListener("pointerdown", (e) => e.preventDefault());
  b.addEventListener("click", alPulsar);
  return b;
}

async function reescribirCon(modo, rango, panel = null) {
  panel ??= abrirPanel({ titulo: "Marea", subtitulo: "Con el texto que has seleccionado", alCerrar: () => ui.marea.setAttribute("aria-expanded", "false") });
  ui.marea.setAttribute("aria-expanded", "true");
  const nombre = MODOS.find(([m]) => m === modo)?.[1] || modo;
  const res = await preguntar(panel, "reescribir", { texto: textoDeRango(rango), modo }, { etiqueta: nombre });
  if (!res) return;
  const nuevo = res.fin.texto;
  res.texto.textContent = nuevo;
  res.acciones.replaceChildren(
    modo !== "resumir" ? botonAccion("Sustituir", () => { sustituir(rango, nuevo); res.acciones.replaceChildren(h("span.marea__contexto", "Hecho. Ctrl+Z lo deshace.")); }, { principal: true, ic: "check" }) : null,
    botonAccion(modo === "resumir" ? "Insertar debajo" : "Debajo", () => { insertarDespues(rango, nuevo); res.acciones.replaceChildren(h("span.marea__contexto", "Añadido debajo.")); }, { principal: modo === "resumir", ic: "filaabajo" }),
    botonAccion("Copiar", () => navigator.clipboard?.writeText(nuevo).then(() => avisar("Copiado.", { ms: 1400 })), { ic: "copiar" }),
    botonAccion("Otra vez", () => reescribirCon(modo, rango, panel), { ic: "restaurar" }));
}
function parrafosHtml(texto) {
  return texto.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${escHtml(p).replace(/\n/g, "<br>")}</p>`).join("");
}
// El triple clic selecciona hasta el principio del párrafo siguiente: se recorta para no juntar párrafos
function recortarRango(rango) {
  const r = rango.cloneRange();
  const bloque = (n) => { let x = n.nodeType === 3 ? n.parentNode : n; while (x && x !== editor && !/^(P|H1|H2|H3|LI|BLOCKQUOTE|PRE|TD|TH)$/.test(x.tagName)) x = x.parentNode; return x; };
  const fin = bloque(r.endContainer), ini = bloque(r.startContainer);
  if (fin && ini && fin !== ini && fin !== editor) {
    const antes = document.createRange();
    antes.setStart(fin, 0);
    antes.setEnd(r.endContainer, r.endOffset);
    if (!antes.toString().length) {
      let previo = fin.previousElementSibling;
      while (previo && !previo.textContent && previo.previousElementSibling) previo = previo.previousElementSibling;
      if (previo) r.setEnd(previo, previo.childNodes.length);
    }
  }
  return r;
}
function sustituir(rango, texto) {
  rango = recortarRango(rango);
  editor.focus({ preventScroll: true });
  const s = document.getSelection(); s.removeAllRanges(); s.addRange(rango);
  accion(() => {
    const parrafos = texto.split(/\n\s*\n/).filter((p) => p.trim());
    if (parrafos.length <= 1) document.execCommand("insertText", false, texto.replace(/\s*\n\s*/g, " ").trim());
    else document.execCommand("insertHTML", false, parrafosHtml(texto));
    for (const p of editor.querySelectorAll("p > p")) p.replaceWith(...p.childNodes);
  }, { foco: false });
}
// El bloque de arriba del todo (párrafo, lista o tabla) donde acaba un rango
function bloqueDeArriba(nodo) {
  let n = nodo?.nodeType === 3 ? nodo.parentNode : nodo;
  while (n && n.parentNode !== editor) n = n.parentNode;
  return n && n !== editor ? n : editor.lastElementChild;
}
function insertarDespues(rango, texto) {
  const tras = rango ? bloqueDeArriba(rango.endContainer) : editor.lastElementChild;
  accion(() => {
    const caja = document.createElement("template");
    caja.innerHTML = parrafosHtml(texto);
    const nuevos = [...caja.content.childNodes];
    tras.after(...nuevos);
    const ultimo = nuevos.at(-1);
    if (ultimo) colocarCursor(ultimo, ultimo.childNodes.length);
  }, { foco: false });
  editor.focus({ preventScroll: true });
}
async function continuar(panel, rango) {
  const r = document.createRange();
  r.setStart(editor, 0);
  if (rango) r.setEnd(rango.endContainer, rango.endOffset); else r.setEnd(editor, editor.childNodes.length);
  const antes = textoDeRango(r);
  const res = await preguntar(panel, "reescribir", { texto: antes, modo: "continuar" }, { etiqueta: "Seguir escribiendo" });
  if (!res) return;
  const nuevo = res.fin.texto;
  res.texto.textContent = nuevo;
  res.acciones.replaceChildren(
    botonAccion("Añadirlo", () => { insertarDespues(rango, nuevo); res.acciones.replaceChildren(h("span.marea__contexto", "Añadido. Ctrl+Z lo deshace.")); }, { principal: true, ic: "check" }),
    botonAccion("Otra versión", () => continuar(panel, rango), { ic: "restaurar" }));
}
async function resumirDocumento(panel) {
  const r = document.createRange();
  r.selectNodeContents(editor);
  const res = await preguntar(panel, "reescribir", { texto: textoDeRango(r), modo: "resumir" }, { etiqueta: "Resumen del documento" });
  if (!res) return;
  const nuevo = res.fin.texto;
  res.texto.textContent = nuevo;
  res.acciones.replaceChildren(
    botonAccion("Ponerlo al principio", () => {
      // detrás del título y el subtítulo, si los hay
      let tras = null;
      for (const b of editor.children) { if (b.matches("p.titulo, p.subtitulo")) tras = b; else break; }
      accion(() => {
        const caja = document.createElement("template");
        caja.innerHTML = `<h2>Resumen</h2>${parrafosHtml(nuevo)}`;
        if (tras) tras.after(caja.content); else editor.prepend(caja.content);
      }, { foco: false });
      res.acciones.replaceChildren(h("span.marea__contexto", "Puesto al principio. Ctrl+Z lo deshace."));
    }, { principal: true, ic: "check" }),
    botonAccion("Copiar", () => navigator.clipboard?.writeText(nuevo).then(() => avisar("Copiado.", { ms: 1400 })), { ic: "copiar" }));
}
async function sacarTabla(panel, rango) {
  const res = await preguntar(panel, "tabla", { texto: textoDeRango(rango) }, { etiqueta: "Tabla nueva", oculto: true });
  if (!res) return;
  res.texto.textContent = `He creado la hoja «${res.fin.titulo}» con los datos del texto.`;
  res.acciones.replaceChildren(botonAccion("Abrir la hoja", () => window.open(`/h/${res.fin.id}`, "_blank", "noopener"), { principal: true, ic: "abrir" }));
}

// ---- arranque (al final: así ya existe todo lo de arriba) ----
const abierto = await abrir("texto");
if (abierto) iniciar(abierto);
