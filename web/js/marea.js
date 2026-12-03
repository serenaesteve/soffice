// Marea, la IA de soffice: pedirle cosas (con la respuesta en directo) y su panel flotante.
import { api, h, icono, avisar, ErrorApi, reducido } from "./util.js";

let estadoCache = null;
export async function estadoMarea({ refrescar = false } = {}) {
  if (!estadoCache || refrescar) {
    estadoCache = api("/api/ia").catch(() => ({ activa: false }));
  }
  return estadoCache;
}

// Pide algo a Marea. alEvento recibe {tipo: cola|pensando|texto}; devuelve el evento «fin».
export async function pedir(accion, datos, { alEvento, senal } = {}) {
  let r;
  try {
    r = await fetch(`/api/ia/${accion}`, {
      method: "POST", headers: { "X-Soffice": "1", "Content-Type": "application/json" },
      body: JSON.stringify(datos), credentials: "same-origin", signal: senal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new ErrorApi(0, "No hay conexión con el servidor.");
  }
  if (!r.ok) {
    let cuerpo = {};
    try { cuerpo = await r.json(); } catch { /* sin cuerpo */ }
    throw new ErrorApi(r.status, cuerpo.error || "Marea no puede responder ahora.");
  }
  const lector = r.body.getReader();
  const decodificador = new TextDecoder();
  let resto = "", fin = null;
  while (true) {
    const { value, done } = await lector.read();
    if (done) break;
    resto += decodificador.decode(value, { stream: true });
    const lineas = resto.split("\n");
    resto = lineas.pop();
    for (const linea of lineas) {
      if (!linea.trim()) continue;
      const ev = JSON.parse(linea);
      if (ev.tipo === "error") throw new ErrorApi(500, ev.error);
      if (ev.tipo === "fin") fin = ev;
      else alEvento?.(ev);
    }
  }
  if (!fin) throw new ErrorApi(500, "La respuesta de Marea se ha cortado. Vuelve a intentarlo.");
  return fin;
}

// ---------- la perla (el icono de Marea) ----------
export function perla(clase = "") {
  return h(`span.perla${clase ? "." + clase : ""}`, { "aria-hidden": "true" });
}

// ---------- la ola de «pensando» ----------
export function ola() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 120 16");
  svg.setAttribute("class", "ola");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", "M0 8 Q 7.5 0 15 8 T 30 8 T 45 8 T 60 8 T 75 8 T 90 8 T 105 8 T 120 8 T 135 8 T 150 8");
  svg.append(p);
  return svg;
}

// ---------- el panel ----------
let panelAbierto = null;
export function cerrarPanel() {
  if (!panelAbierto) return;
  const p = panelAbierto;
  panelAbierto = null;
  p.controlador?.abort();
  p.el.dataset.saliendo = "";
  setTimeout(() => p.el.remove(), reducido() ? 0 : 180);
  p.alCerrar?.();
}

// Abre el panel de Marea. Devuelve { el, cuerpo, pie, estado(…), controlador }.
export function abrirPanel({ titulo = "Marea", subtitulo, alCerrar } = {}) {
  cerrarPanel();
  const cerrar = h("button.icono-boton.marea__cerrar", { type: "button", "aria-label": "Cerrar Marea", onclick: cerrarPanel }, icono("x"));
  const cuerpo = h("div.marea__cuerpo");
  const pie = h("p.marea__pie", "Marea es la IA de soffice. Funciona en este servidor y nada de lo que le pides sale de él. Puede equivocarse: revisa lo que te propone.");
  const el = h("aside.marea.cristal", { role: "dialog", "aria-label": titulo },
    h("header.marea__cabeza", perla("perla--grande"), h("div", h("strong", titulo), subtitulo ? h("span", subtitulo) : null), cerrar),
    cuerpo, pie);
  el.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); cerrarPanel(); } });
  document.body.append(el);
  panelAbierto = { el, alCerrar, controlador: null };
  estadoMarea({ refrescar: true }).then((e) => { if (e?.quedan !== null && e?.quedan !== undefined) pie.textContent = `${pie.textContent} Te quedan ${e.quedan} usos hoy.`; });
  return panelAbierto && { el, cuerpo, pie, panel: panelAbierto };
}

// Una tarjeta de respuesta: enseña la cola, la ola mientras piensa y el texto según llega.
export function tarjetaRespuesta(contenedor, { etiqueta, oculto = false } = {}) {
  const estado = h("p.marea__estado", ola(), h("span", "Marea está pensando…"));
  const texto = h("div.marea__texto", { "aria-live": "polite" });
  const acciones = h("div.marea__acciones");
  const tarjeta = h("section.marea__tarjeta", etiqueta ? h("p.rotulo", etiqueta) : null, estado, texto, acciones);
  contenedor.append(tarjeta);
  tarjeta.scrollIntoView?.({ block: "nearest" });
  let lento = setTimeout(() => { if (!texto.textContent) estado.lastChild.textContent = "La primera vez tarda un poco más: Marea se está despertando…"; }, 9000);
  return {
    tarjeta, texto, acciones,
    alEvento(ev) {
      if (ev.tipo === "cola") estado.lastChild.textContent = ev.delante === 1 ? "Hay una petición delante; enseguida va la tuya…" : `Hay ${ev.delante} peticiones delante; enseguida va la tuya…`;
      else if (ev.tipo === "pensando") estado.lastChild.textContent = "Marea está pensando…";
      else if (ev.tipo === "texto" && oculto) estado.lastChild.textContent = "Marea está escribiendo…";
      else if (ev.tipo === "texto") { estado.hidden = true; texto.textContent += ev.t; }
    },
    listo() { clearTimeout(lento); estado.hidden = true; },
    fallo(mensaje) { clearTimeout(lento); estado.hidden = true; tarjeta.classList.add("marea__tarjeta--error"); texto.textContent = mensaje; },
  };
}

// Lanza una petición en el panel con su tarjeta; devuelve el «fin» o null si falla o se cancela.
export async function preguntar(panel, accion, datos, opciones = {}) {
  const t = tarjetaRespuesta(panel.cuerpo, opciones);
  const controlador = new AbortController();
  if (panel.panel) panel.panel.controlador = controlador;
  try {
    const fin = await pedir(accion, datos, { alEvento: (ev) => t.alEvento(ev), senal: controlador.signal });
    t.listo();
    return { fin, ...t };
  } catch (err) {
    if (err.name === "AbortError") return null;
    t.fallo(err.message);
    if (err.estado === 429) estadoMarea({ refrescar: true });
    return null;
  }
}

export function botonAccion(texto, alPulsar, { principal = false, ic } = {}) {
  const b = h(`button.boton.boton--pequeno${principal ? ".boton--primario" : ".boton--suave"}`, { type: "button" }, ic ? icono(ic) : null, texto);
  b.addEventListener("pointerdown", (e) => e.preventDefault());
  b.addEventListener("click", () => alPulsar(b));
  return b;
}

export { avisar };
