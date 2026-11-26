// Limpia el HTML de un documento (al abrirlo, al pegar y al guardar): solo queda lo que stexto sabe
// pintar y guardar en .docx. Todo lo demás (scripts, eventos, clases de otras webs…) se va.

const BLOQUES = new Set(["P", "H1", "H2", "H3", "BLOCKQUOTE", "PRE", "UL", "OL", "TABLE", "HR"]);
const EN_LINEA = new Set(["STRONG", "B", "EM", "I", "U", "S", "STRIKE", "DEL", "SUP", "SUB", "CODE", "A", "BR", "IMG", "SPAN"]);
const QUITAR_ENTERO = new Set(["SCRIPT", "STYLE", "TEMPLATE", "IFRAME", "OBJECT", "EMBED", "NOSCRIPT", "TITLE", "META", "LINK", "HEAD", "SVG", "MATH", "VIDEO", "AUDIO", "CANVAS", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "FORM"]);
const CLASES = { P: ["titulo", "subtitulo"], HR: ["salto-pagina"], UL: ["tareas"] };
const COLOR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*[\d.]+\s*)?\)|[a-z]{3,20})$/i;
const FUENTE = /^[\w \-'",]{1,80}$/;
export const TAMANOS_PT = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72];

function tamanoPt(v) {
  const m = /^([\d.]+)\s*(pt|px|em|rem|%)?$/.exec(v.trim());
  if (!m) {
    const nombres = { "xx-small": 7, "x-small": 7.5, small: 10, medium: 12, large: 13.5, "x-large": 18, "xx-large": 24 };
    return nombres[v.trim()] ?? null;
  }
  let x = Number(m[1]);
  if (m[2] === "px") x *= 0.75;
  else if (m[2] === "em" || m[2] === "rem") x *= 11;
  else if (m[2] === "%") x = (x / 100) * 11;
  if (!(x >= 4 && x <= 200)) return null;
  return Math.round(x * 2) / 2;
}

// Estilos que se conservan, según dónde
function estiloLimpio(el, bloque) {
  const s = el.style;
  const out = [];
  if (bloque) {
    const al = s.textAlign;
    if (["center", "right", "justify"].includes(al)) out.push(`text-align: ${al}`);
    const ml = parseFloat(s.marginLeft || s.paddingLeft || "");
    if (ml >= 20 && !/^(UL|OL|TABLE)$/.test(el.tagName)) out.push(`margin-left: ${Math.min(400, Math.round(ml / 40) * 40 || 40)}px`);
    const lh = parseFloat(s.lineHeight);
    if (s.lineHeight && !/px|pt|%/.test(s.lineHeight) && lh >= 0.8 && lh <= 3) out.push(`line-height: ${Math.round(lh * 100) / 100}`);
  } else {
    if (s.color && COLOR.test(s.color.trim()) && !/^(inherit|initial|currentcolor|windowtext|black)$/i.test(s.color.trim())) out.push(`color: ${s.color.trim()}`);
    const fondo = s.backgroundColor;
    if (fondo && COLOR.test(fondo.trim()) && !/^(transparent|inherit|initial|white|rgba\(0,\s*0,\s*0,\s*0\))$/i.test(fondo.trim()) && !/^rgb\(255,\s*255,\s*255\)$/.test(fondo.trim())) out.push(`background-color: ${fondo.trim()}`);
    if (s.fontSize) { const pt = tamanoPt(s.fontSize); if (pt && pt !== 11) out.push(`font-size: ${pt}pt`); }
    if (s.fontFamily) {
      const f = s.fontFamily.split(",")[0].replace(/["']/g, "").trim();
      if (f && FUENTE.test(f) && !/^(inherit|initial|-apple-system|system-ui|sans-serif|serif|calibri|aptos|arial)$/i.test(f)) out.push(`font-family: ${f}`);
    }
  }
  return out.join("; ");
}

function tieneEstiloFuerte(el) {
  const w = el.style.fontWeight;
  return w === "bold" || w === "bolder" || Number(w) >= 600;
}

// Recorre los hijos de «origen» y los añade, limpios, a «destino»
function limpiarHijos(origen, destino, doc, dentroDe) {
  for (const n of [...origen.childNodes]) {
    if (n.nodeType === 3) { destino.append(doc.createTextNode(n.nodeValue.replace(/ /g, " "))); continue; }
    if (n.nodeType !== 1) continue;
    const tag = n.tagName.toUpperCase();
    if (QUITAR_ENTERO.has(tag)) continue;
    let nuevo = null;
    if (tag === "FONT") {
      nuevo = doc.createElement("span");
      const est = [];
      const color = n.getAttribute("color");
      if (color && COLOR.test(color)) est.push(`color: ${color}`);
      const cara = n.getAttribute("face");
      if (cara && FUENTE.test(cara)) est.push(`font-family: ${cara.split(",")[0].replace(/["']/g, "").trim()}`);
      const extra = estiloLimpio(n, false);
      if (extra) est.push(extra);
      if (est.length) nuevo.setAttribute("style", est.join("; "));
    } else if (tag === "B" || tag === "STRONG") {
      const w = n.style.fontWeight;
      if (w === "normal" || (Number(w) && Number(w) < 600)) { limpiarHijos(n, destino, doc, dentroDe); continue; }       // <b style="font-weight:normal"> de Google Docs
      nuevo = doc.createElement("strong");
    } else if (tag === "I" || tag === "EM") nuevo = doc.createElement("em");
    else if (tag === "STRIKE" || tag === "DEL" || tag === "S") nuevo = doc.createElement("s");
    else if (EN_LINEA.has(tag)) nuevo = doc.createElement(tag.toLowerCase());
    else if (BLOQUES.has(tag) || ["LI", "TR", "TD", "TH", "THEAD", "TBODY", "TFOOT"].includes(tag)) nuevo = doc.createElement(tag.toLowerCase());
    else if (/^H[4-6]$/.test(tag)) nuevo = doc.createElement("h3");
    else {
      // div, section, figure, article, li suelto…: se queda lo de dentro
      limpiarHijos(n, destino, doc, dentroDe);
      if (/^(DIV|SECTION|ARTICLE|HEADER|FOOTER|MAIN|ASIDE|FIGURE|FIGCAPTION|ADDRESS|DD|DT|DL|CENTER)$/.test(tag) && destino.lastChild?.nodeName !== "BR") destino.append(doc.createElement("br"));
      continue;
    }
    // atributos permitidos
    const t = nuevo.tagName;
    if (t === "A") {
      const href = (n.getAttribute("href") || "").trim();
      if (/^(https?:|mailto:|#)/i.test(href)) nuevo.setAttribute("href", href);
      else { limpiarHijos(n, destino, doc, dentroDe); continue; }
    }
    if (t === "IMG") {
      const src = n.getAttribute("src") || "";
      if (!/^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(src)) continue;
      nuevo.setAttribute("src", src);
      nuevo.setAttribute("alt", (n.getAttribute("alt") || "").slice(0, 200));
      const w = parseFloat(n.style.width || n.getAttribute("width") || "");
      if (w > 0) nuevo.style.width = `${Math.min(1200, Math.round(w))}px`;
    }
    if (t === "TD" || t === "TH") {
      for (const a of ["colspan", "rowspan"]) { const v = Number(n.getAttribute(a)); if (v > 1 && v <= 100) nuevo.setAttribute(a, String(v)); }
    }
    if (t === "LI" && n.hasAttribute("data-hecho")) nuevo.setAttribute("data-hecho", "");
    for (const c of CLASES[n.tagName.toUpperCase()] || []) if (n.classList.contains(c)) nuevo.classList.add(c);
    if (BLOQUES.has(t) || t === "LI") {
      const est = estiloLimpio(n, true);
      if (est) nuevo.setAttribute("style", est);
    } else if (t === "SPAN" || t === "A") {
      const est = estiloLimpio(n, false);
      if (est) nuevo.setAttribute("style", est);
      // un span con negrita o cursiva por estilo (Google Docs, Word) se convierte en etiqueta
      if (tieneEstiloFuerte(n) || n.style.fontStyle === "italic" || /underline|line-through/.test(n.style.textDecoration) || /super|sub/.test(n.style.verticalAlign)) {
        let interior = nuevo, fuera = nuevo;
        const envolver = (etq) => { const e = doc.createElement(etq); e.append(fuera); fuera = e; };
        if (tieneEstiloFuerte(n)) envolver("strong");
        if (n.style.fontStyle === "italic") envolver("em");
        if (/underline/.test(n.style.textDecoration)) envolver("u");
        if (/line-through/.test(n.style.textDecoration)) envolver("s");
        if (n.style.verticalAlign === "super") envolver("sup");
        if (n.style.verticalAlign === "sub") envolver("sub");
        limpiarHijos(n, interior, doc, dentroDe);
        destino.append(fuera);
        continue;
      }
    }
    if (t !== "IMG" && t !== "BR" && t !== "HR") limpiarHijos(n, nuevo, doc, t);
    if (t === "SPAN" && !nuevo.getAttribute("style")) { destino.append(...nuevo.childNodes); continue; }
    destino.append(nuevo);
  }
}

// Lo suelto (texto, negritas…) que queda al nivel de los bloques va dentro de un <p>
function agruparEnParrafos(cont, doc) {
  const hijos = [...cont.childNodes];
  let p = null;
  for (const n of hijos) {
    const esBloque = n.nodeType === 1 && BLOQUES.has(n.tagName);
    if (esBloque) { p = null; continue; }
    if (n.nodeType === 1 && n.tagName === "BR") {
      if (p) { p = null; n.remove(); continue; }
      const vacio = doc.createElement("p"); vacio.append(doc.createElement("br"));
      n.replaceWith(vacio); continue;
    }
    if (n.nodeType === 3 && !n.nodeValue.trim() && !p) { n.remove(); continue; }
    if (n.nodeType === 1 && ["LI", "TR", "TD", "TH", "TBODY", "THEAD"].includes(n.tagName)) {
      // piezas de lista o tabla sueltas: se convierten en párrafos
      const q = doc.createElement("p");
      q.append(...n.childNodes);
      n.replaceWith(q); p = null; continue;
    }
    if (!p) { p = doc.createElement("p"); cont.insertBefore(p, n); }
    p.append(n);
  }
}

function arreglar(cont, doc) {
  // listas: dentro solo <li> (lo demás se mete en un <li>)
  for (const lista of cont.querySelectorAll("ul, ol")) {
    for (const n of [...lista.childNodes]) {
      if (n.nodeType === 1 && (n.tagName === "LI" || n.tagName === "UL" || n.tagName === "OL")) continue;
      if (n.nodeType === 3 && !n.nodeValue.trim()) { n.remove(); continue; }
      const li = doc.createElement("li"); n.replaceWith(li); li.append(n);
    }
    // una lista dentro de otra sin <li>: se cuelga del <li> anterior
    for (const sub of [...lista.children].filter((x) => x.tagName === "UL" || x.tagName === "OL")) {
      const prev = sub.previousElementSibling;
      if (prev?.tagName === "LI") prev.append(sub); else { const li = doc.createElement("li"); sub.replaceWith(li); li.append(sub); }
    }
    if (!lista.children.length) lista.remove();
  }
  // tablas: filas con celdas
  for (const t of cont.querySelectorAll("table")) {
    if (!t.querySelector("tbody, thead")) { const tb = doc.createElement("tbody"); tb.append(...t.childNodes); t.append(tb); }
    for (const sec of t.querySelectorAll("tbody, thead, tfoot")) for (const n of [...sec.childNodes]) if (!(n.nodeType === 1 && n.tagName === "TR")) n.remove();
    for (const tr of t.querySelectorAll("tr")) {
      for (const n of [...tr.childNodes]) if (!(n.nodeType === 1 && (n.tagName === "TD" || n.tagName === "TH"))) n.remove();
      if (!tr.children.length) tr.remove();
    }
    for (const celda of t.querySelectorAll("td, th")) if (!celda.childNodes.length) celda.append(doc.createElement("br"));
    if (!t.querySelector("td, th")) t.remove();
  }
  // bloques vacíos: un <br> para que se pueda escribir dentro
  for (const b of cont.querySelectorAll("p, h1, h2, h3, blockquote, pre, li")) {
    if (!b.textContent && !b.querySelector("img, br, ul, ol")) b.append(doc.createElement("br"));
  }
  // bloques dentro de bloques de texto (p dentro de p…): se aplanan
  for (const b of cont.querySelectorAll("p p, h1 p, h2 p, h3 p, p h1, p h2, p h3, blockquote blockquote")) {
    b.replaceWith(...b.childNodes, doc.createElement("br"));
  }
}

export function limpiarHTML(html) {
  const doc = document.implementation.createHTMLDocument("");
  const fuente = doc.createElement("div");
  fuente.innerHTML = String(html || "");
  const salida = doc.createElement("div");
  limpiarHijos(fuente, salida, doc, null);
  agruparEnParrafos(salida, doc);
  arreglar(salida, doc);
  if (!salida.childNodes.length) salida.innerHTML = "<p><br></p>";
  // el documento no acaba en una tabla o una línea: así siempre se puede escribir después
  const ultimo = salida.lastElementChild;
  if (ultimo && /^(TABLE|HR|UL|OL)$/.test(ultimo.tagName) && ultimo.tagName !== "UL" && ultimo.tagName !== "OL") salida.append(Object.assign(doc.createElement("p"), { innerHTML: "<br>" }));
  return salida.innerHTML;
}

// Para guardar: el contenido del editor sin lo que es solo de pantalla
export function serializar(editor) {
  const copia = editor.cloneNode(true);
  for (const el of copia.querySelectorAll("[data-empuje]")) { el.style.marginTop = ""; el.removeAttribute("data-empuje"); if (!el.getAttribute("style")) el.removeAttribute("style"); }
  for (const el of copia.querySelectorAll(".img-sel")) el.classList.remove("img-sel");
  for (const el of copia.querySelectorAll("[class='']")) el.removeAttribute("class");
  return limpiarHTML(copia.innerHTML);
}
