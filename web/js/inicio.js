// El inicio de soffice: entrar, crear, importar y encontrar tus archivos.
import { api, h, icono, avisar, abrirMenu, dialogo, confirmar, haceCuanto, plural, entrar, salir, reducido, cambiarTema, temaActual, flip } from "./util.js";
import { APPS, suite, cargarSuite, abrirDesdeScloud } from "./comun.js";
import { menuSuite } from "/suite/suite.js";
import { Modelo } from "./hoja/modelo.js";
import { estadoMarea, pedir, perla, ola } from "./marea.js";

const raiz = document.getElementById("app");
const estado = { yo: null, registro: true, archivos: [], filtro: "todos", orden: "fecha", busqueda: "", plantillas: null };
const FILTROS = [["todos", "Todo"], ["hoja", "Hojas"], ["texto", "Documentos"], ["destacados", "Destacados"], ["papelera", "Papelera"]];
const EXTENSIONES = ".xlsx,.xlsm,.csv,.tsv,.docx,.txt,.md";

// =====================================================================
//  rutas
// =====================================================================
function ruta() {
  const [camino, consulta] = location.hash.replace(/^#\/?/, "").split("?");
  const q = new URLSearchParams(consulta || "");
  return { vista: camino.split("/")[0], volver: q.get("volver"), app: q.get("app") };
}
const OTRAS = { sforms: "sforms, los formularios", scloud: "scloud, la nube" };
async function navegar() {
  const { vista } = ruta();
  if (!estado.yo) return pantallaAcceso(vista === "registro" ? "registro" : "entrar");
  if (vista === "entrar" || vista === "registro") { history.replaceState(null, "", "#/"); }
  return pantallaInicio();
}
addEventListener("hashchange", navegar);

// =====================================================================
//  entrar y crear cuenta
// =====================================================================
function pantallaAcceso(modo) {
  document.title = "soffice · hojas de cálculo y documentos";
  const registro = modo === "registro";
  const campos = {
    nombre: h("input.entrada", { name: "nombre", autocomplete: "name", maxlength: 80, required: true }),
    correo: h("input.entrada", { name: "correo", type: "email", autocomplete: "email", required: true, inputmode: "email" }),
    contrasena: h("input.entrada", { name: "contrasena", type: "password", autocomplete: registro ? "new-password" : "current-password", minlength: registro ? 8 : null, required: true }),
  };
  const error = h("p.error-campo", { role: "alert", hidden: true });
  const enviar = h("button.boton.boton--primario", { type: "submit" }, registro ? "Crear mi cuenta" : "Entrar");
  const form = h("form.acceso__form", { novalidate: true },
    h("h2.titulo-gota", registro ? "Crea tu cuenta" : "Hola de nuevo"),
    h("p.acceso__sub", OTRAS[ruta().app]
      ? `Tu cuenta de soffice vale también para ${OTRAS[ruta().app]}: ${registro ? "créala y vuelves allí" : "entra y vuelves allí"}.`
      : registro ? "Solo necesitas un correo. Tus archivos se guardan en tu cuenta." : "Entra para seguir con tus hojas y documentos."),
    registro ? h("label.campo", h("span", "Cómo te llamas"), campos.nombre) : null,
    h("label.campo", h("span", "Correo"), campos.correo),
    h("label.campo", h("span", "Contraseña"), campos.contrasena, registro ? h("span.ayuda-campo", "8 caracteres como mínimo.") : null),
    error, enviar,
    estado.registro || !registro ? h("p.acceso__cambio", registro ? "¿Ya tienes cuenta? " : "¿Es tu primera vez? ",
      h("a", { href: (registro ? "#/entrar" : "#/registro") + (location.hash.includes("?") ? "?" + location.hash.split("?")[1] : "") }, registro ? "Entra" : "Crea una cuenta")) : null);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    error.hidden = true;
    Object.values(campos).forEach((c) => c.removeAttribute("aria-invalid"));
    enviar.disabled = true;
    try {
      const datos = { correo: campos.correo.value, contrasena: campos.contrasena.value, ...(registro ? { nombre: campos.nombre.value } : {}) };
      await api(registro ? "/api/registro" : "/api/entrar", { metodo: "POST", datos });
      const { usuario } = await api("/api/yo");
      estado.yo = usuario;
      const { volver } = ruta();
      if (volver && (/^\/[ht]\/\d+$/.test(volver) || /^\/nuevo\/(hoja|texto)$/.test(volver) || /^\/sso\/autorizar\?app=(sforms|scloud)&/.test(volver))) { location.href = volver; return; }
      history.replaceState(null, "", "#/");
      navegar();
    } catch (err) {
      error.hidden = false;
      error.replaceChildren(icono("aviso"), h("span", err.message));
      if (err.campo && campos[err.campo]) { campos[err.campo].setAttribute("aria-invalid", "true"); campos[err.campo].focus(); }
    } finally { enviar.disabled = false; }
  });
  raiz.replaceChildren(h("main#contenido.acceso",
    h("section.acceso__marca",
      h("p.acceso__logo", "soffice"),
      h("h1.titulo-gota.acceso__lema", "Tus hojas de cálculo y tus documentos, en tu propia nube."),
      h("div.acceso__muestras", { "aria-hidden": "true" }, muestraHoja(), muestraTexto()),
      h("ul.acceso__puntos",
        h("li", h("span.punto.punto--hoja"), h("span", h("strong", "shoja"), " · fórmulas en español, varias hojas, Excel (.xlsx) y CSV")),
        h("li", h("span.punto.punto--texto"), h("span", h("strong", "stexto"), " · páginas de verdad, estilos, tablas, imágenes y Word (.docx)")))),
    h("section.acceso__caja.cristal", form)));
  (registro ? campos.nombre : campos.correo).focus();
}
function muestraHoja() {
  const filas = [["Mes", "Ingresos"], ["Enero", "1.200 €"], ["Febrero", "980 €"], ["Total", "2.180 €"]];
  return h("div.muestra.muestra--hoja", { "data-color": "hoja" }, filas.map((f, i) => h(`div.muestra__fila${i === 0 || i === 3 ? ".fuerte" : ""}`, f.map((c) => h("span", c)))));
}
function muestraTexto() {
  return h("div.muestra.muestra--texto", { "data-color": "texto" }, h("span.muestra__titulo", "Informe"), h("span.muestra__linea"), h("span.muestra__linea"), h("span.muestra__linea.corta"), h("span.muestra__linea"), h("span.muestra__linea.corta"));
}

// =====================================================================
//  el inicio
// =====================================================================
async function pantallaInicio() {
  document.title = "Mis archivos · soffice";
  const buscador = h("input.buscador-inicio__campo", { type: "search", placeholder: "Buscar en tus archivos", "aria-label": "Buscar en tus archivos", value: estado.busqueda });
  buscador.addEventListener("input", () => { estado.busqueda = buscador.value; pintarLista(); });
  const barra = h("header.barra.cristal",
    h("a.marca", { href: "#/", "aria-label": "soffice, inicio" }, "soffice"),
    h("label.buscador-inicio", icono("lupa"), buscador),
    h("span.barra__hueco"),
    ui.huecoSuite = h("span.hueco-suite"),
    botonCuenta());
  ui.lista = h("div.archivos", { "aria-live": "polite" });
  ui.filtros = h("div.filtros", { role: "tablist", "aria-label": "Qué archivos ver" });
  ui.gotaFiltro = h("span.filtros__gota", { "aria-hidden": "true" });
  ui.vaciar = h("button.boton.boton--fantasma.boton--pequeno", { type: "button", hidden: true, onclick: vaciarPapelera }, icono("papelera"), "Vaciar la papelera");
  const orden = h("button.boton.boton--fantasma.boton--pequeno", { type: "button", "aria-haspopup": "menu" }, icono("ordenar"), h("span", estado.orden === "nombre" ? "Por nombre" : "Recientes"));
  orden.addEventListener("click", () => abrirMenu(orden, [
    { texto: "Lo último que has tocado", marcado: estado.orden === "fecha", alPulsar: () => { estado.orden = "fecha"; orden.lastChild.textContent = "Recientes"; pintarLista(); } },
    { texto: "Por nombre", marcado: estado.orden === "nombre", alPulsar: () => { estado.orden = "nombre"; orden.lastChild.textContent = "Por nombre"; pintarLista(); } },
  ]));
  const importar = h("button.boton.boton--suave", { type: "button" }, icono("subir"), "Abrir un archivo");
  importar.addEventListener("click", elegirArchivos);
  ui.saludo = h("h1.titulo-gota.saludo", saludo());
  ui.resumen = h("p.saludo__sub", "");
  ui.nuevos = h("div.nuevos", { role: "list" });
  raiz.replaceChildren(barra, h("main#contenido.inicio",
    h("section.cabecera-inicio", h("div", ui.saludo, ui.resumen), ui.accionesInicio = h("div.acciones-inicio", importar)),
    ui.otras = h("section.otras-apps", { hidden: true, "aria-labelledby": "t-otras" }),
    h("section.bloque-nuevo", { "aria-labelledby": "t-nuevo" }, h("h2#t-nuevo.rotulo", "Empieza algo nuevo"), ui.nuevos),
    h("section.bloque-archivos", { "aria-labelledby": "t-archivos" },
      h("div.bloque-archivos__cabeza", h("h2#t-archivos.oculto-vista", "Tus archivos"), h("div.filtros__caja", ui.filtros, ui.gotaFiltro), h("span.barra__hueco"), ui.vaciar, orden),
      ui.lista)),
    h("p.pie-inicio", "Tus archivos se guardan en tu cuenta de soffice. ", h("a", { href: "/privacidad.html" }, "Privacidad")));
  pintarFiltros();
  pintarNuevos();
  ui.lista.replaceChildren(...Array.from({ length: 4 }, () => h("div.tarjeta.tarjeta--esqueleto.esqueleto")));
  await cargar();
  pintarSuite();
}
const ui = {};

function saludo() {
  const hora = new Date().getHours();
  const nombre = (estado.yo?.nombre || "").split(/\s+/)[0];
  return `${hora < 6 ? "Buenas noches" : hora < 14 ? "Buenos días" : hora < 21 ? "Buenas tardes" : "Buenas noches"}${nombre ? `, ${nombre}` : ""}`;
}

async function cargar() {
  try {
    estado.archivos = await api("/api/archivos");
    pintarLista();
  } catch (err) {
    if (err.estado === 401) { estado.yo = null; return navegar(); }
    ui.lista.replaceChildren(h("div.vacio", h("p", err.message), h("button.boton.boton--suave", { type: "button", onclick: cargar }, "Volver a intentarlo")));
  }
}

function botonCuenta() {
  const yo = estado.yo;
  const iniciales = (yo.nombre || "?").split(/\s+/).map((t) => t[0]).slice(0, 2).join("").toUpperCase();
  const avatar = h("button.avatar", { type: "button", "aria-label": `Tu cuenta: ${yo.nombre}`, "aria-haspopup": "menu" }, iniciales);
  avatar.addEventListener("click", async () => {
    let usado = yo.usado, cupo = yo.cupo;
    try { const r = await api("/api/yo"); usado = r.usuario.usado; cupo = r.usuario.cupo; } catch { /* sin red */ }
    const pct = cupo ? Math.min(100, (usado / cupo) * 100) : 0;
    abrirMenu(avatar, [
      h("div.menu__cabeza", h("strong", yo.nombre), h("span", yo.correo),
        h("div.espacio", { title: `${mb(usado)} de ${mb(cupo)}` }, h("div.espacio__barra", h("span", { style: { width: `${Math.max(pct, 1.5)}%` } })), h("small", `${mb(usado)} de ${mb(cupo)}`))),
      "linea",
      { texto: temaActual() === "oscuro" ? "Tema claro" : "Tema oscuro", icono: temaActual() === "oscuro" ? "sol" : "luna", alPulsar: cambiarTema },
      { texto: "Tu cuenta", icono: "usuario", alPulsar: dialogoCuenta },
      "linea",
      { texto: "Salir", icono: "salir", alPulsar: async () => { await api("/api/salir", { metodo: "POST" }).catch(() => {}); estado.yo = null; location.hash = "#/entrar"; navegar(); } },
    ], { ancho: "270px" });
  });
  return avatar;
}
const mb = (b) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024)).toLocaleString("es-ES")} KB` : `${(b / 1024 / 1024).toLocaleString("es-ES", { maximumFractionDigits: 1 })} MB`);

// ---------- nuevo ----------
async function pintarNuevos() {
  if (!estado.plantillas) {
    try { estado.plantillas = await (await fetch("/js/plantillas.json")).json(); } catch { estado.plantillas = []; }
  }
  const marea = await estadoMarea();
  const conMarea = marea?.activa ? [botonCrearConMarea()] : [];
  ui.nuevos.replaceChildren(...conMarea, ...estado.plantillas.map((p) => {
    const vacia = !p.contenido;
    const b = h(`button.nuevo.nuevo--${p.tipo}${vacia ? ".nuevo--vacio" : ""}`, { type: "button", role: "listitem", "data-color": p.tipo, "aria-label": `${vacia ? "Nueva" : "Plantilla"}: ${p.titulo}` },
      h("span.nuevo__papel", vacia ? h("span.nuevo__mas", icono("mas")) : miniatura(p.tipo, vistaDe(p))),
      h("span.nuevo__nombre", p.titulo),
      h("span.nuevo__app", APPS[p.tipo].nombre));
    b.addEventListener("click", () => crear(p, b));
    return b;
  }));
}
// ---------- crear con Marea ----------
function botonCrearConMarea() {
  const b = h("button.nuevo.nuevo--texto.nuevo--marea", { type: "button", role: "listitem", "aria-label": "Créalo con Marea, la IA" },
    h("span.nuevo__papel", perla("perla--enorme")),
    h("span.nuevo__nombre", "Créalo con Marea"),
    h("span.nuevo__app", "con IA"));
  b.addEventListener("click", dialogoMarea);
  return b;
}
const EJEMPLOS = {
  texto: ["Una carta para pedir una beca de estudios", "El acta de una reunión de la comunidad de vecinos", "Un currículum para un primer empleo de dependienta"],
  hoja: ["Los gastos de un viaje de cuatro días a Roma", "Un horario de estudio para la semana de exámenes", "El control de stock de una pequeña librería"],
};
function dialogoMarea() {
  let tipo = "texto";
  const campo = h("textarea.entrada", { maxlength: 600, rows: 3, placeholder: "Cuéntale a Marea qué necesitas…", "aria-label": "Qué necesitas" });
  const chips = h("div.marea__chips");
  const botones = ["texto", "hoja"].map((t) => h("button", { type: "button", "aria-pressed": String(t === tipo), onclick: () => { tipo = t; botones.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.t === tipo))); pintarEjemplos(); }, "data-t": t }, t === "texto" ? "Documento" : "Hoja de cálculo"));
  const pintarEjemplos = () => chips.replaceChildren(...EJEMPLOS[tipo].map((e) => h("button.marea__chip", { type: "button", onclick: () => { campo.value = e; campo.focus(); } }, e)));
  pintarEjemplos();
  const estadoTexto = h("span", "");
  const estadoEl = h("p.marea__estado", { hidden: true }, ola(), estadoTexto);
  const vista = h("div.crear-marea__vista", { "aria-live": "polite" });
  const error = h("p.error-campo", { hidden: true, role: "alert" });
  const nota = h("p.ayuda-campo", "Marea funciona en el servidor de soffice y nada de lo que escribes sale de él. Tarda un poco: lo vas viendo mientras escribe.");
  const d = dialogo({
    titulo: "Créalo con Marea",
    cuerpo: h("div.crear-marea", h("div.crear-marea__tipos", { role: "group", "aria-label": "Qué crear" }, botones), campo, chips, estadoEl, vista, error, nota),
    botones: [{ texto: "Cancelar", clase: "boton--fantasma" }, {
      texto: "Crear", clase: "boton--primario", alPulsar: async (boton) => {
        const peticion = campo.value.trim();
        if (!peticion) { campo.focus(); return false; }
        error.hidden = true; vista.textContent = ""; estadoEl.hidden = false; estadoTexto.textContent = "Marea está pensando…";
        campo.disabled = true; boton.textContent = "Creando…";
        const lento = setTimeout(() => { if (!vista.textContent) estadoTexto.textContent = "La primera vez tarda un poco más: Marea se está despertando…"; }, 9000);
        try {
          const fin = await pedir("crear", { tipo, peticion }, { alEvento: (ev) => {
            if (ev.tipo === "cola") estadoTexto.textContent = `Hay ${ev.delante} ${ev.delante === 1 ? "petición" : "peticiones"} delante; enseguida va la tuya…`;
            else if (ev.tipo === "texto") { estadoTexto.textContent = "Marea está escribiendo…"; vista.textContent += ev.t; vista.scrollTop = vista.scrollHeight; }
          } });
          estadoTexto.textContent = "¡Listo! Abriendo…";
          location.href = `/${APPS[tipo].ruta}/${fin.id}`;
          return false;
        } catch (err) {
          error.hidden = false; error.textContent = err.message; estadoEl.hidden = true;
          campo.disabled = false; boton.textContent = "Crear";
          return false;
        } finally { clearTimeout(lento); }
      },
    }],
  });
  d.el.classList.add("dialogo--ancho");
  setTimeout(() => campo.focus(), 40);
}

function vistaDe(p) {
  if (p._vista) return p._vista;
  if (!p.contenido) return null;
  if (p.tipo === "hoja") p._vista = new Modelo(p.contenido).vista();
  else {
    const caja = document.createElement("template");
    caja.innerHTML = p.contenido.html.replace(/<br\s*\/?>/gi, " ");
    const bloques = [...caja.content.querySelectorAll("p, h1, h2, h3, blockquote, li, pre")].slice(0, 14).map((b) => ({
      k: b.tagName === "P" ? (b.classList.contains("titulo") ? "titulo" : b.classList.contains("subtitulo") ? "subtitulo" : "p") : b.tagName.toLowerCase(),
      t: b.textContent.trim().slice(0, 160),
    }));
    p._vista = { bloques };
  }
  return p._vista;
}
async function crear(p, boton) {
  boton.disabled = true;
  try {
    let contenido = p.contenido, vista;
    if (contenido && p.tipo === "hoja") { const m = new Modelo(contenido); contenido = m.libro.json(); vista = m.vista(); }
    else if (contenido) vista = vistaDe(p);
    const r = await api("/api/archivos", { metodo: "POST", datos: { tipo: p.tipo, titulo: p.nombre, ...(contenido ? { contenido, vista } : {}) } });
    location.href = `/${APPS[p.tipo].ruta}/${r.id}`;
  } catch (err) { avisar(err.message); boton.disabled = false; }
}

// ---------- miniaturas ----------
function miniatura(tipo, vista) {
  if (tipo === "hoja") {
    const filas = vista?.filas || [];
    const celdas = [];
    for (let f = 0; f < 8; f++) {
      for (let c = 0; c < 6; c++) {
        const x = filas[f]?.[c];
        // el texto se sale por las celdas vacías de la derecha, como en la hoja
        let span = 1;
        if (x?.t && !x.n) while (c + span < 6 && span < 4 && !filas[f]?.[c + span]) span++;
        const estilo = { ...(x?.f && /^#[0-9a-f]{6}$/i.test(x.f) ? { background: x.f } : {}), ...(span > 1 ? { gridColumn: `span ${span}` } : {}) };
        celdas.push(h(`span.mini__celda${x?.b ? ".b" : ""}${x?.n ? ".n" : ""}`, { style: Object.keys(estilo).length ? estilo : null }, x?.t || ""));
        c += span - 1;
      }
    }
    return h("span.mini.mini--hoja", celdas);
  }
  const bloques = vista?.bloques || [];
  return h("span.mini.mini--texto", bloques.length ? bloques.map((b) => h(`span.mini__${b.k}`, b.t || " ")) : h("span.mini__p", " "));
}

// ---------- filtros y lista ----------
function pintarFiltros() {
  ui.filtros.replaceChildren(...FILTROS.map(([k, texto]) => {
    const b = h("button.filtro", { type: "button", role: "tab", "aria-selected": String(estado.filtro === k), "data-k": k }, texto);
    b.addEventListener("click", () => {
      estado.filtro = k;
      ui.filtros.querySelectorAll(".filtro").forEach((x) => x.setAttribute("aria-selected", String(x.dataset.k === k)));
      moverGotaFiltro();
      pintarLista();
    });
    return b;
  }));
  requestAnimationFrame(() => moverGotaFiltro(true));
}
function moverGotaFiltro(primera) {
  const activo = ui.filtros.querySelector('[aria-selected="true"]');
  if (!activo) return;
  const g = ui.gotaFiltro;
  if (primera) g.style.transition = "none";
  g.style.width = `${activo.offsetWidth}px`;
  g.style.transform = `translateX(${activo.offsetLeft}px)`;
  if (primera) requestAnimationFrame(() => (g.style.transition = ""));
}
addEventListener("resize", () => ui.filtros && moverGotaFiltro(true));

function visibles() {
  const q = estado.busqueda.trim().toLocaleLowerCase("es").normalize("NFD").replace(/\p{Diacritic}/gu, "");
  let lista = estado.archivos.filter((a) => (estado.filtro === "papelera" ? a.papelera_en : !a.papelera_en));
  if (estado.filtro === "hoja" || estado.filtro === "texto") lista = lista.filter((a) => a.tipo === estado.filtro);
  if (estado.filtro === "destacados") lista = lista.filter((a) => a.destacado);
  if (q) lista = lista.filter((a) => a.titulo.toLocaleLowerCase("es").normalize("NFD").replace(/\p{Diacritic}/gu, "").includes(q));
  if (estado.orden === "nombre") lista.sort((a, b) => a.titulo.localeCompare(b.titulo, "es", { numeric: true }));
  else lista.sort((a, b) => (b.cambiado_en || "").localeCompare(a.cambiado_en || ""));
  return lista;
}

function pintarLista({ animar = false } = {}) {
  const vivos = estado.archivos.filter((a) => !a.papelera_en);
  const hojas = vivos.filter((a) => a.tipo === "hoja").length, textos = vivos.length - hojas;
  ui.resumen.textContent = vivos.length ? `${plural(vivos.length, "archivo", "archivos")}: ${plural(hojas, "hoja", "hojas")} y ${plural(textos, "documento", "documentos")}` : "Todavía no tienes archivos. Empieza con uno en blanco o con una plantilla.";
  const enPapelera = estado.archivos.filter((a) => a.papelera_en).length;
  ui.vaciar.hidden = !(estado.filtro === "papelera" && enPapelera);
  const lista = visibles();
  const pintar = () => {
    if (!lista.length) {
      const textos = {
        papelera: ["La papelera está vacía", "Lo que borres se queda aquí 30 días."],
        destacados: ["Nada destacado", "Pulsa la estrella de un archivo para tenerlo a mano aquí."],
        hoja: ["Sin hojas de cálculo", "Crea una arriba o abre un .xlsx o un .csv."],
        texto: ["Sin documentos", "Crea uno arriba o abre un .docx."],
      }[estado.filtro] || (estado.busqueda ? ["Nada con ese nombre", "Prueba con otra palabra."] : ["Aún no hay nada aquí", "Crea tu primer archivo arriba o arrastra uno a esta página."]);
      ui.lista.replaceChildren(h("div.vacio", h("p.vacio__titulo", textos[0]), h("p", textos[1])));
      return;
    }
    ui.lista.replaceChildren(...lista.map(tarjeta));
  };
  if (animar) flip(() => [...ui.lista.querySelectorAll(".tarjeta")], pintar); else pintar();
  if (!animar && !reducido()) ui.lista.querySelectorAll(".tarjeta").forEach((t, i) => i < 12 && entrar(t, { retraso: i * 25, y: 8 }));
}

function tarjeta(a) {
  const app = APPS[a.tipo];
  const enlace = `/${app.ruta}/${a.id}`;
  const estrella = h("button.tarjeta__estrella.icono-boton", { type: "button", "aria-pressed": String(!!a.destacado), "aria-label": a.destacado ? "Quitar de destacados" : "Destacar", title: a.destacado ? "Quitar de destacados" : "Destacar" }, icono("estrella"));
  estrella.addEventListener("click", (e) => { e.preventDefault(); destacar(a); });
  const menu = h("button.tarjeta__menu.icono-boton", { type: "button", "aria-label": `Opciones de ${a.titulo}`, "aria-haspopup": "menu" }, icono("puntos"));
  menu.addEventListener("click", (e) => { e.preventDefault(); menuArchivo(menu, a); });
  const contenido = [
    h("span.tarjeta__papel", miniatura(a.tipo, a.vista)),
    h("span.tarjeta__pie",
      h("span.tarjeta__icono", icono(a.tipo === "hoja" ? "hoja" : "documento")),
      h("span.tarjeta__texto", h("span.tarjeta__titulo", a.titulo), h("span.tarjeta__meta", a.papelera_en ? `En la papelera · ${haceCuanto(a.papelera_en)}` : `${app.nombre} · ${haceCuanto(a.cambiado_en)}`))),
  ];
  const el = a.papelera_en
    ? h(`div.tarjeta.tarjeta--papelera`, { "data-color": a.tipo, "data-id": a.id }, ...contenido)
    : h(`a.tarjeta`, { href: enlace, "data-color": a.tipo, "data-id": a.id }, ...contenido);
  el.addEventListener("contextmenu", (e) => { e.preventDefault(); menuArchivo(menu, a); });
  return h("div.tarjeta__caja", { "data-color": a.tipo }, el, a.papelera_en ? null : estrella, menu);
}

function menuArchivo(boton, a) {
  const app = APPS[a.tipo];
  if (a.papelera_en) {
    abrirMenu(boton, [
      { texto: "Restaurar", icono: "restaurar", alPulsar: () => restaurar(a) },
      { texto: "Borrar para siempre", icono: "papelera", peligro: true, alPulsar: () => borrarDefinitivo(a) },
    ]);
    return;
  }
  abrirMenu(boton, [
    { texto: "Abrir", icono: "abrir", alPulsar: () => { location.href = `/${app.ruta}/${a.id}`; } },
    { texto: "Abrir en otra pestaña", icono: "abrir", alPulsar: () => window.open(`/${app.ruta}/${a.id}`, "_blank", "noopener") },
    { texto: "Cambiar el nombre", icono: "texto", alPulsar: () => renombrar(a) },
    { texto: "Hacer una copia", icono: "copiar", alPulsar: () => copiar(a) },
    { texto: a.destacado ? "Quitar de destacados" : "Destacar", icono: "estrella", alPulsar: () => destacar(a) },
    "linea",
    ...app.formatos.map(([f, nombre]) => ({ texto: `Descargar en ${nombre}`, icono: "descargar", alPulsar: () => descargar(a, f) })),
    "linea",
    { texto: "Mover a la papelera", icono: "papelera", peligro: true, alPulsar: () => aPapelera(a) },
  ], { ancho: "260px" });
}

// ---------- acciones ----------
async function destacar(a) {
  a.destacado = !a.destacado;
  pintarLista({ animar: true });
  try { await api(`/api/archivos/${a.id}`, { metodo: "PUT", datos: { destacado: a.destacado } }); }
  catch (err) { a.destacado = !a.destacado; pintarLista(); avisar(err.message); }
}
function renombrar(a) {
  const campo = h("input.entrada", { value: a.titulo, maxlength: 200, "aria-label": "Nombre" });
  const d = dialogo({
    titulo: "Cambiar el nombre",
    cuerpo: campo,
    botones: [{ texto: "Cancelar", clase: "boton--fantasma" }, {
      texto: "Guardar", clase: "boton--primario", alPulsar: async () => {
        const t = campo.value.trim();
        if (!t) return false;
        try { await api(`/api/archivos/${a.id}`, { metodo: "PUT", datos: { titulo: t } }); a.titulo = t; pintarLista(); }
        catch (err) { avisar(err.message); return false; }
      },
    }],
  });
  campo.addEventListener("keydown", (e) => { if (e.key === "Enter") d.el.querySelector(".boton--primario").click(); });
  setTimeout(() => campo.select(), 30);
}
async function copiar(a) {
  try { await api(`/api/archivos/${a.id}/copia`, { metodo: "POST" }); await cargar(); avisar("Copia hecha."); }
  catch (err) { avisar(err.message); }
}
function descargar(a, formato) {
  const enlace = h("a", { href: `/api/archivos/${a.id}/exportar?formato=${formato}`, download: "" });
  document.body.append(enlace); enlace.click(); enlace.remove();
}
async function aPapelera(a) {
  try {
    await api(`/api/archivos/${a.id}`, { metodo: "DELETE" });
    a.papelera_en = new Date().toISOString().replace("T", " ").slice(0, 19);
    const caja = ui.lista.querySelector(`[data-id="${a.id}"]`)?.closest(".tarjeta__caja");
    if (caja) await salir(caja);
    pintarLista();
    avisar(`«${a.titulo}» está en la papelera.`, { accion: "Deshacer", alPulsar: () => restaurar(a) });
  } catch (err) { avisar(err.message); }
}
async function restaurar(a) {
  try { await api(`/api/archivos/${a.id}/restaurar`, { metodo: "POST" }); a.papelera_en = null; pintarLista({ animar: true }); }
  catch (err) { avisar(err.message); }
}
async function borrarDefinitivo(a) {
  if (!(await confirmar({ titulo: "¿Borrar para siempre?", texto: `«${a.titulo}» desaparece y no se puede recuperar.`, si: "Borrar para siempre" }))) return;
  try { await api(`/api/archivos/${a.id}?definitivo=1`, { metodo: "DELETE" }); estado.archivos = estado.archivos.filter((x) => x !== a); pintarLista(); }
  catch (err) { avisar(err.message); }
}
async function vaciarPapelera() {
  const n = estado.archivos.filter((a) => a.papelera_en).length;
  if (!(await confirmar({ titulo: "¿Vaciar la papelera?", texto: `Se borran ${plural(n, "archivo", "archivos")} para siempre.`, si: "Vaciar" }))) return;
  try { await api("/api/papelera", { metodo: "DELETE" }); estado.archivos = estado.archivos.filter((a) => !a.papelera_en); pintarLista(); }
  catch (err) { avisar(err.message); }
}

// ---------- importar ----------
function elegirArchivos() {
  const entrada = h("input", { type: "file", accept: EXTENSIONES, multiple: true });
  entrada.addEventListener("change", () => importar([...entrada.files]));
  entrada.click();
}
async function importar(archivos) {
  if (!archivos.length) return;
  let ultimo = null, hechos = 0;
  for (const f of archivos) {
    const quitar = avisar(`Abriendo «${f.name}»…`, { ms: 60000 });
    try {
      const r = await fetch("/api/importar", { method: "POST", headers: { "X-Soffice": "1", "X-Nombre": encodeURIComponent(f.name), "Content-Type": "application/octet-stream" }, body: f, credentials: "same-origin" });
      const cuerpo = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(cuerpo.error || "No se ha podido abrir el archivo.");
      ultimo = cuerpo; hechos++;
    } catch (err) {
      avisar(`«${f.name}»: ${err.message === "Failed to fetch" ? "no hay conexión." : err.message}`, { ms: 8000 });
    } finally { quitar(); }
  }
  if (hechos === 1 && archivos.length === 1 && ultimo) { location.href = `/${APPS[ultimo.tipo].ruta}/${ultimo.id}`; return; }
  if (hechos) { await cargar(); avisar(`${plural(hechos, "archivo abierto", "archivos abiertos")} en soffice.`); }
}
// arrastrar archivos a cualquier parte del inicio
let capa = null, contador = 0;
addEventListener("dragenter", (e) => {
  if (!estado.yo || !e.dataTransfer?.types?.includes("Files") || location.pathname !== "/") return;
  contador++;
  if (!capa) { capa = h("div.soltar", h("div.soltar__caja.cristal", icono("subir"), h("p.titulo-gota", "Suéltalo para abrirlo"), h("p", "Excel (.xlsx), Word (.docx), CSV o texto"))); document.body.append(capa); }
});
addEventListener("dragleave", () => { if (--contador <= 0) { contador = 0; capa?.remove(); capa = null; } });
addEventListener("dragover", (e) => { if (capa) e.preventDefault(); });
addEventListener("drop", (e) => {
  if (!capa) return;
  e.preventDefault();
  contador = 0; capa.remove(); capa = null;
  importar([...e.dataTransfer.files]);
});

// ---------- la cuenta ----------
function dialogoCuenta() {
  const yo = estado.yo;
  const nombre = h("input.entrada", { value: yo.nombre, maxlength: 80, autocomplete: "name" });
  const actual = h("input.entrada", { type: "password", autocomplete: "current-password" });
  const nueva = h("input.entrada", { type: "password", autocomplete: "new-password", minlength: 8 });
  const error = h("p.error-campo", { hidden: true, role: "alert" });
  dialogo({
    titulo: "Tu cuenta",
    cuerpo: h("div", { style: { display: "grid", gap: "var(--e4)" } },
      h("p", { style: { color: "var(--tinta-3)", fontSize: "var(--t-s)" } }, `Entras con ${yo.correo}.`),
      h("label.campo", h("span", "Nombre"), nombre),
      h("details.plegable", h("summary", "Cambiar la contraseña"),
        h("div", { style: { display: "grid", gap: "var(--e3)", marginTop: "var(--e3)" } },
          h("label.campo", h("span", "Contraseña actual"), actual),
          h("label.campo", h("span", "Contraseña nueva"), nueva, h("span.ayuda-campo", "8 caracteres como mínimo.")))),
      error,
      h("button.enlace-peligro", { type: "button", onclick: borrarCuenta }, "Borrar mi cuenta y todos mis archivos")),
    botones: [{ texto: "Cancelar", clase: "boton--fantasma" }, {
      texto: "Guardar", clase: "boton--primario", alPulsar: async () => {
        error.hidden = true;
        try {
          await api("/api/yo", { metodo: "PUT", datos: { nombre: nombre.value, ...(nueva.value ? { actual: actual.value, nueva: nueva.value } : {}) } });
          yo.nombre = nombre.value.trim();
          avisar("Cuenta actualizada.");
          pantallaInicio();
        } catch (err) { error.hidden = false; error.textContent = err.message; return false; }
      },
    }],
  });
}
function borrarCuenta() {
  const clave = h("input.entrada", { type: "password", autocomplete: "current-password" });
  const error = h("p.error-campo", { hidden: true, role: "alert" });
  dialogo({
    titulo: "¿Borrar tu cuenta?",
    cuerpo: h("div", { style: { display: "grid", gap: "var(--e3)" } },
      h("p", { style: { color: "var(--tinta-2)" } }, "Se borran tu cuenta y todos tus archivos, también los de la papelera. No se puede deshacer."),
      suite.activa ? h("p", { style: { color: "var(--tinta-2)" } }, "Es tu cuenta también en sforms y scloud: se borran los formularios y la nube que creaste con ella. Si allí tenías una cuenta de antes, con su propia contraseña, esa no se borra: solo se separa de soffice.") : null,
      h("label.campo", h("span", "Escribe tu contraseña para confirmarlo"), clave), error),
    botones: [{ texto: "Cancelar", clase: "boton--fantasma" }, {
      texto: "Borrar mi cuenta", clase: "boton--peligro", alPulsar: async () => {
        try { await api("/api/yo", { metodo: "DELETE", datos: { contrasena: clave.value } }); estado.yo = null; location.hash = "#/registro"; navegar(); }
        catch (err) { error.hidden = false; error.textContent = err.message; return false; }
      },
    }],
  });
}

// =====================================================================
//  arranque
// =====================================================================
try {
  const r = await api("/api/yo");
  estado.yo = r.usuario;
  estado.registro = r.registro;
} catch {
  estado.yo = null;
}
navegar();

// ---------- sforms y scloud: lo reciente de las otras webs de la cuenta ----------
async function pintarSuite() {
  const suite = await cargarSuite();
  if (!suite.activa) return;
  ui.huecoSuite.replaceChildren(menuSuite({ enlaces: suite.enlaces, actual: "soffice" }));
  if (suite.enlaces.scloud) {
    const b = h("button.boton.boton--fantasma", { type: "button" }, icono("abrir"), "Abrir desde scloud");
    b.addEventListener("click", abrirDesdeScloud);
    ui.accionesInicio.prepend(b);
  }
  let r;
  try { r = await api("/api/suite/recientes"); } catch { return; }
  const columnas = [];
  if (suite.enlaces.sforms) {
    const f = r.sforms;
    columnas.push(h("div.otra-app", { "data-app": "sforms" },
      h("div.otra-app__cabeza", h("span.otra-app__punto"), h("h3", "Tus formularios"), h("a.otra-app__ir", { href: suite.enlaces.sforms }, "Abrir sforms")),
      !f ? h("p.otra-app__vacio", "sforms no responde ahora mismo.")
        : !f.unida ? h("p.otra-app__vacio", "Entra una vez en sforms con tu cuenta de soffice para verlos aquí.")
          : !f.formularios.length ? h("p.otra-app__vacio", "Aún no tienes formularios.")
            : h("ul.otra-app__lista", f.formularios.map((x) => h("li", h("a", { href: x.url },
              h("span.otra-app__titulo", x.titulo), h("span.otra-app__meta", `${plural(x.respuestas, "respuesta", "respuestas")} · ${haceCuanto(x.cambiado_en)}`)))))));
  }
  if (suite.enlaces.scloud) {
    const c = r.scloud;
    columnas.push(h("div.otra-app", { "data-app": "scloud" },
      h("div.otra-app__cabeza", h("span.otra-app__punto"), h("h3", "En tu nube"), h("a.otra-app__ir", { href: suite.enlaces.scloud }, "Abrir scloud")),
      !c ? h("p.otra-app__vacio", "scloud no responde ahora mismo.")
        : !c.unida ? h("p.otra-app__vacio", "Entra una vez en scloud con tu cuenta de soffice para verla aquí.")
          : !c.archivos.length ? h("p.otra-app__vacio", "Tu nube está vacía.")
            : h("ul.otra-app__lista", c.archivos.map((x) => {
              const abrible = /\.(xlsx|xlsm|csv|tsv|docx|txt|md)$/i.test(x.nombre);
              const enlace = h("a", { href: x.url }, h("span.otra-app__titulo", x.nombre), h("span.otra-app__meta", `${x.ruta} · ${haceCuanto(x.modificado)}`));
              if (abrible) enlace.addEventListener("click", async (e) => {
                e.preventDefault();
                try { const res = await api("/api/suite/scloud/abrir", { metodo: "POST", datos: { id: x.id } }); location.href = `/${APPS[res.tipo].ruta}/${res.id}`; }
                catch (err) { avisar(err.message); }
              });
              return h("li", enlace);
            }))));
  }
  if (!columnas.length) return;
  ui.otras.replaceChildren(h("h2#t-otras.rotulo", "En tus otras apps"), h("div.otras-apps__columnas", columnas));
  ui.otras.hidden = false;
}
