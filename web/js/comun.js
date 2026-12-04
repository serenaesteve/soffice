// Lo que comparten shoja y stexto: abrir el archivo, la barra de arriba, el autoguardado y el menú Archivo.
import { api, h, icono, avisar, abrirMenu, cerrarMenu, dialogo, confirmar, cambiarTema, temaActual, haceCuanto } from "./util.js";
import { menuSuite } from "/suite/suite.js";

// La cuenta común (sforms y scloud): los enlaces del menú común, si soffice está unida a ellas
export let suite = { activa: false, enlaces: {} };
export async function cargarSuite() {
  try { suite = await api("/api/suite"); } catch { /* sin cuenta común */ }
  return suite;
}

export const APPS = {
  hoja: { nombre: "shoja", ruta: "h", nuevo: "Hoja de cálculo", formatos: [["xlsx", "Excel (.xlsx)"], ["csv", "CSV de esta hoja (.csv)"]] },
  texto: { nombre: "stexto", ruta: "t", nuevo: "Documento", formatos: [["docx", "Word (.docx)"], ["txt", "Texto sin formato (.txt)"]] },
};

// ---------- abrir ----------
export async function abrir(tipo) {
  const id = Number(location.pathname.split("/")[2]);
  let yo;
  try {
    ({ usuario: yo } = await api("/api/yo"));
  } catch (err) {
    return pantallaError("No se puede abrir", err.message);
  }
  if (!yo) { location.replace(`/#/entrar?volver=${encodeURIComponent(location.pathname)}`); return null; }
  try {
    const archivo = await api(`/api/archivos/${id}`);
    if (archivo.tipo !== tipo) { location.replace(`/${APPS[archivo.tipo].ruta}/${id}`); return null; }
    document.title = `${archivo.titulo} · ${APPS[tipo].nombre}`;
    await cargarSuite();
    return { yo, archivo };
  } catch (err) {
    pantallaError(err.estado === 404 ? "Este archivo no existe" : "No se puede abrir", err.estado === 404 ? "Puede que lo hayas borrado o que el enlace no sea tuyo." : err.message);
    return null;
  }
}

function pantallaError(titulo, texto) {
  document.getElementById("app").replaceChildren(h("main.vacio-doc",
    h("div.vacio-doc__caja.cristal",
      h("h1.titulo-gota", titulo), h("p", texto),
      h("a.boton.boton--primario", { href: "/" }, icono("atras"), "Volver a mis archivos"))));
}

// ---------- autoguardado ----------
// obtener() → { contenido, vista }. Guarda un poco después del último cambio; si dos ventanas tocan el
// mismo archivo, la versión que manda el servidor lo detecta.
export class Guardado {
  constructor({ id, version, obtener, alEstado, alRecargar }) {
    Object.assign(this, { id, version, obtener, alEstado, alRecargar });
    this.pendiente = false;
    this.enCurso = null;
    this.reintentos = 0;
    this.estado("guardado");
    addEventListener("beforeunload", (e) => { if (this.pendiente || this.enCurso) { e.preventDefault(); e.returnValue = ""; } });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && this.pendiente) this.guardarYa(); });
    addEventListener("online", () => { if (this.pendiente) this.guardarYa(); });
  }
  estado(e, detalle) { this._estado = e; this.alEstado?.(e, detalle); }
  cambiado() {
    this.pendiente = true;
    this.estado("cambios");
    clearTimeout(this._t);
    this._t = setTimeout(() => this.guardarYa(), 900);
  }
  async guardarYa({ forzar = false } = {}) {
    clearTimeout(this._t);
    if (this.enCurso) { await this.enCurso.catch(() => {}); if (!this.pendiente) return; }
    if (!this.pendiente && !forzar) return;
    this.pendiente = false;
    this.estado("guardando");
    const { contenido, vista } = this.obtener();
    this.enCurso = api(`/api/archivos/${this.id}`, { metodo: "PUT", datos: { contenido, vista, version: this.version, ...(forzar ? { forzar: true } : {}) } });
    try {
      const r = await this.enCurso;
      this.version = r.version;
      this.reintentos = 0;
      this.estado(this.pendiente ? "cambios" : "guardado", r.cambiado_en);
    } catch (err) {
      this.pendiente = true;
      if (err.estado === 409 && err.campo === "version") { this.estado("conflicto"); this.conflicto(); }
      else if (err.estado === 0 || err.estado >= 500) {
        this.estado("sinconexion", err.message);
        this.reintentos++;
        this._t = setTimeout(() => this.guardarYa(), Math.min(30000, 2000 * this.reintentos));
      } else { this.estado("error", err.message); avisar(err.message, { ms: 7000 }); }
    } finally {
      this.enCurso = null;
    }
  }
  conflicto() {
    dialogo({
      titulo: "Este archivo ha cambiado en otra ventana",
      cuerpo: h("p", { style: { color: "var(--tinta-2)" } }, "Mientras lo editabas aquí, se ha guardado otra versión (en otra pestaña o en otro dispositivo). Elige con cuál te quedas."),
      botones: [
        { texto: "Abrir la otra versión", clase: "boton--fantasma", alPulsar: () => { this.pendiente = false; this.alRecargar ? this.alRecargar() : location.reload(); } },
        { texto: "Guardar la mía encima", clase: "boton--primario", alPulsar: () => { this.guardarYa({ forzar: true }); } },
      ],
    });
  }
}

const ESTADOS = {
  guardado: ["check", "Guardado"],
  cambios: ["reloj", "Cambios sin guardar"],
  guardando: ["reloj", "Guardando…"],
  sinconexion: ["aviso", "Sin conexión: se guardará al volver"],
  conflicto: ["aviso", "Hay otra versión"],
  error: ["aviso", "No se ha podido guardar"],
};

// ---------- la barra de arriba ----------
export function barraDocumento({ tipo, archivo, yo, guardado, menuArchivo = [], extra = [] }) {
  const app = APPS[tipo];
  const titulo = h("input.barra-doc__titulo", { value: archivo.titulo, "aria-label": "Nombre del archivo", maxlength: 200, spellcheck: "false" });
  const medir = () => { titulo.style.width = `${Math.min(420, Math.max(120, titulo.value.length * 9 + 24))}px`; };
  medir();
  titulo.addEventListener("input", medir);
  titulo.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === "Escape") { if (e.key === "Escape") titulo.value = archivo.titulo; titulo.blur(); } });
  titulo.addEventListener("change", async () => {
    const nuevo = titulo.value.trim() || archivo.titulo;
    titulo.value = nuevo;
    medir();
    if (nuevo === archivo.titulo) return;
    try {
      await api(`/api/archivos/${archivo.id}`, { metodo: "PUT", datos: { titulo: nuevo } });
      archivo.titulo = nuevo;
      document.title = `${nuevo} · ${app.nombre}`;
    } catch (err) { avisar(err.message); titulo.value = archivo.titulo; }
  });
  titulo.addEventListener("focus", () => titulo.select());

  const estado = h("span.estado-guardado", { role: "status", "aria-live": "polite" });
  guardado.alEstado = (e, detalle) => {
    const [ic, texto] = ESTADOS[e] || ESTADOS.guardado;
    estado.dataset.estado = e;
    estado.replaceChildren(icono(ic), h("span", e === "guardado" && detalle ? `Guardado ${haceCuanto(detalle)}` : texto));
    estado.title = detalle && e !== "guardado" ? detalle : "";
  };
  guardado.alEstado(guardado._estado || "guardado");

  const botonArchivo = h("button.boton.boton--fantasma.boton--pequeno.barra-doc__menu", { type: "button", "aria-haspopup": "menu" }, "Archivo", icono("abajo"));
  botonArchivo.addEventListener("click", () => abrirMenu(botonArchivo, [
    { texto: `${APPS.hoja.nuevo} nueva`, icono: "hoja", alPulsar: () => crearYAbrir("hoja") },
    { texto: `${APPS.texto.nuevo} nuevo`, icono: "documento", alPulsar: () => crearYAbrir("texto") },
    { texto: "Hacer una copia", icono: "copiar", alPulsar: () => copiar(archivo, guardado) },
    "linea",
    ...app.formatos.map(([f, nombre]) => ({ texto: `Descargar en ${nombre}`, icono: "descargar", alPulsar: () => descargar(archivo, f, guardado) })),
    ...menuArchivo,
    ...(suite.enlaces?.scloud ? ["linea",
      { texto: archivo.origen?.app === "scloud" ? "Guardar en scloud (encima del original)" : "Guardar una copia en scloud", icono: "subir", alPulsar: () => guardarEnScloud(archivo, guardado) },
      { texto: "Abrir desde scloud", icono: "abrir", alPulsar: abrirDesdeScloud }] : []),
    "linea",
    { texto: "Mover a la papelera", icono: "papelera", peligro: true, alPulsar: () => aPapelera(archivo, guardado) },
  ], { ancho: "260px" }));

  const iniciales = (yo.nombre || "?").split(/\s+/).map((t) => t[0]).slice(0, 2).join("").toUpperCase();
  const avatar = h("button.avatar", { type: "button", "aria-label": `Tu cuenta: ${yo.nombre}`, "aria-haspopup": "menu" }, iniciales);
  avatar.addEventListener("click", () => abrirMenu(avatar, [
    h("div.menu__cabeza", h("strong", yo.nombre), h("span", yo.correo)),
    "linea",
    { texto: temaActual() === "oscuro" ? "Tema claro" : "Tema oscuro", icono: temaActual() === "oscuro" ? "sol" : "luna", alPulsar: () => { cambiarTema(); dispatchEvent(new Event("cambio-tema")); } },
    { texto: "Atajos de teclado", icono: "teclado", alPulsar: () => dispatchEvent(new Event("ver-atajos")) },
    { texto: "Mis archivos", icono: "lista", alPulsar: () => { location.href = "/"; } },
  ]));

  return h("header.barra-doc.cristal",
    h("a.barra-doc__volver", { href: "/", "aria-label": "Volver a mis archivos", title: "Mis archivos" }, icono("atras")),
    h("div.barra-doc__nombre",
      h("span.barra-doc__app", h("span.barra-doc__punto"), app.nombre),
      titulo),
    estado,
    h("span.barra__hueco"),
    ...extra,
    botonArchivo,
    suite.activa ? menuSuite({ enlaces: suite.enlaces, actual: tipo === "hoja" ? "shoja" : "stexto" }) : null,
    avatar);
}

export async function crearYAbrir(tipo) {
  try {
    const r = await api("/api/archivos", { metodo: "POST", datos: { tipo } });
    location.href = `/${APPS[tipo].ruta}/${r.id}`;
  } catch (err) { avisar(err.message); }
}

async function copiar(archivo, guardado) {
  await guardado.guardarYa();
  try {
    const r = await api(`/api/archivos/${archivo.id}/copia`, { metodo: "POST" });
    avisar("Copia hecha.", { accion: "Abrirla", alPulsar: () => { location.href = `/${APPS[archivo.tipo].ruta}/${r.id}`; } });
  } catch (err) { avisar(err.message); }
}

export async function descargar(archivo, formato, guardado, extra = "") {
  await guardado.guardarYa();
  if (guardado.pendiente) { avisar("Antes hay que guardar los cambios: revisa la conexión."); return; }
  const a = h("a", { href: `/api/archivos/${archivo.id}/exportar?formato=${formato}${extra}`, download: "" });
  document.body.append(a);
  a.click();
  a.remove();
}

async function aPapelera(archivo, guardado) {
  if (!(await confirmar({ titulo: "¿Mover a la papelera?", texto: `«${archivo.titulo}» se queda 30 días en la papelera del inicio y luego se borra para siempre.`, si: "Mover a la papelera" }))) return;
  await guardado.guardarYa();
  try {
    await api(`/api/archivos/${archivo.id}`, { metodo: "DELETE" });
    guardado.pendiente = false;
    location.href = "/";
  } catch (err) { avisar(err.message); }
}

// Un menú en un punto de la pantalla (clic derecho)
export function menuEn(x, y, items, opciones) {
  const ancla = h("span", { style: { position: "fixed", left: `${x}px`, top: `${y}px`, width: "1px", height: "1px" } });
  document.body.append(ancla);
  const el = abrirMenu(ancla, items, { compacto: true, sinFoco: true, alaDerecha: true, ...opciones, alCerrar: () => { ancla.remove(); opciones?.alCerrar?.(); } });
  return el;
}

// La paleta de colores para texto, relleno y resaltado
export const PALETA = [
  ["#000000", "#434343", "#666666", "#999999", "#c8c8c8", "#ececec", "#ffffff"],
  ["#c0392b", "#e67e22", "#d4ac0d", "#27ae60", "#16a085", "#2e7fd0", "#8e44ad"],
  ["#f6d5d3", "#fbe1c8", "#fbf0c2", "#d3efdb", "#cdeee7", "#d4e5f7", "#e6daf4"],
  ["#ecaaa6", "#f6c08f", "#f3de85", "#a9dfb8", "#9cdccf", "#a9cbee", "#cdb6e9"],
  ["#7b241c", "#9c4a0e", "#8a6d0b", "#1e7445", "#0e6655", "#1a4f84", "#5b2c6f"],
];
export function selectorColor(boton, { alElegir, sinColor = "Sin color", actual }) {
  const rejilla = h("div.paleta", { role: "group", "aria-label": "Colores" });
  for (const fila of PALETA) for (const color of fila) {
    rejilla.append(h("button.paleta__color", { type: "button", style: { "--color": color }, "aria-label": color, "aria-pressed": String(actual === color), title: color, onclick: () => { cerrar(); alElegir(color); } }));
  }
  const propio = h("input.paleta__propio", { type: "color", value: actual && /^#[0-9a-f]{6}$/i.test(actual) ? actual : "#3b78d8", "aria-label": "Otro color" });
  propio.addEventListener("change", () => { cerrar(); alElegir(propio.value); });
  const el = abrirMenu(boton, [
    rejilla,
    "linea",
    h("div.paleta__pie",
      h("button.menu__item", { type: "button", onclick: () => { cerrar(); alElegir(null); } }, icono("x"), h("span", sinColor)),
      h("label.paleta__otro", icono("paleta"), h("span", "Otro…"), propio)),
  ], { rol: "dialog" });
  const cerrar = () => cerrarMenu();
  return el;
}

// Atajos: un diálogo con la lista
export function verAtajos(lista) {
  dialogo({
    titulo: "Atajos de teclado",
    cuerpo: h("dl.atajos", lista.flatMap(([teclas, que]) => [h("dt", teclas.split(" + ").map((t, i) => [i ? " + " : "", h("kbd", t)])), h("dd", que)])),
    botones: [{ texto: "Cerrar", clase: "boton--primario" }],
  });
}
export const CTRL = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";

// ---------- scloud ----------
async function guardarEnScloud(archivo, guardado) {
  await guardado.guardarYa();
  if (guardado.pendiente) { avisar("Antes hay que guardar los cambios: revisa la conexión."); return; }
  const quitar = avisar("Guardando en scloud…", { ms: 60000 });
  try {
    const r = await api(`/api/archivos/${archivo.id}/scloud`, { metodo: "POST" });
    quitar();
    archivo.origen = { app: "scloud", id: r.id, ruta: r.ruta };
    avisar(`Guardado en scloud: ${r.ruta}`, { accion: "Ver en scloud", alPulsar: () => window.open(r.url || suite.enlaces.scloud, "_blank", "noopener"), ms: 6000 });
  } catch (err) { quitar(); avisar(err.message, { ms: 7000 }); }
}

// Elegir un archivo de scloud (Excel, Word, CSV o texto) y abrirlo en soffice
export function abrirDesdeScloud() {
  const buscar = h("input.entrada", { type: "search", placeholder: "Buscar en tu nube", "aria-label": "Buscar en tu nube" });
  const lista = h("div.scloud-lista", { role: "list" }, h("p.ayuda-campo", "Cargando tu nube…"));
  const pintar = async () => {
    try {
      const r = await api(`/api/suite/scloud/archivos?buscar=${encodeURIComponent(buscar.value)}`);
      if (!r.unida) { lista.replaceChildren(h("p.ayuda-campo", "Todavía no has entrado en scloud con tu cuenta de soffice. Entra una vez y vuelve.")); return; }
      if (!r.archivos.length) { lista.replaceChildren(h("p.ayuda-campo", buscar.value ? "Nada con ese nombre." : "No hay hojas ni documentos en tu nube.")); return; }
      lista.replaceChildren(...r.archivos.map((a) => {
        const b = h("button.scloud-archivo", { type: "button", role: "listitem" },
          icono(/\.(xlsx|csv|tsv)$/i.test(a.nombre) ? "hoja" : "documento"),
          h("span", h("strong", a.nombre), h("small", a.ruta)));
        b.addEventListener("click", async () => {
          b.disabled = true;
          try {
            const res = await api("/api/suite/scloud/abrir", { metodo: "POST", datos: { id: a.id } });
            location.href = `/${APPS[res.tipo].ruta}/${res.id}`;
          } catch (err) { avisar(err.message); b.disabled = false; }
        });
        return b;
      }));
    } catch (err) { lista.replaceChildren(h("p.error-campo", err.message)); }
  };
  let espera;
  buscar.addEventListener("input", () => { clearTimeout(espera); espera = setTimeout(pintar, 250); });
  dialogo({ titulo: "Abrir desde scloud", cuerpo: h("div", { style: { display: "grid", gap: "var(--e3)" } }, buscar, lista), botones: [{ texto: "Cerrar", clase: "boton--fantasma" }] });
  pintar();
  setTimeout(() => buscar.focus(), 40);
}
