// El menú común de soffice, sforms y scloud: el mismo archivo en las tres webs (sin dependencias).
// menuSuite({ enlaces: { soffice, sforms, scloud }, actual: "sforms" }) → el botón que abre el menú.
const APPS = [
  { id: "soffice", nombre: "Inicio", detalle: "soffice", ruta: "/" },
  { id: "shoja", nombre: "Hoja", detalle: "shoja · nueva", base: "soffice", ruta: "/nuevo/hoja" },
  { id: "stexto", nombre: "Documento", detalle: "stexto · nuevo", base: "soffice", ruta: "/nuevo/texto" },
  { id: "sforms", nombre: "Formularios", detalle: "sforms", ruta: "/" },
  { id: "scloud", nombre: "Nube", detalle: "scloud", ruta: "/" },
];

function crear(etq, clase, attrs = {}, ...hijos) {
  const el = document.createElement(etq);
  if (clase) el.className = clase;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...hijos);
  return el;
}

export function menuSuite({ enlaces = {}, actual = "" } = {}) {
  const boton = crear("button", "suite__boton", { type: "button", "aria-label": "Tus aplicaciones", title: "Tus aplicaciones", "aria-haspopup": "menu", "aria-expanded": "false" });
  boton.append(...Array.from({ length: 6 }, () => crear("span", "suite__punto")));
  let menu = null;
  const cerrar = () => {
    if (!menu) return;
    menu.remove(); menu = null;
    boton.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", fuera, true);
    document.removeEventListener("keydown", tecla, true);
  };
  const fuera = (e) => { if (menu && !menu.contains(e.target) && !boton.contains(e.target)) cerrar(); };
  const tecla = (e) => { if (e.key === "Escape") { cerrar(); boton.focus(); } };
  boton.addEventListener("click", () => {
    if (menu) return cerrar();
    menu = crear("nav", "suite__menu", { "aria-label": "Tus aplicaciones" });
    menu.append(crear("p", "suite__titulo", {}, "Con tu cuenta de soffice"));
    const rejilla = crear("div", "suite__rejilla");
    for (const a of APPS) {
      const base = enlaces[a.base || a.id];
      if (!base) continue;
      const enlace = crear("a", "suite__app", { href: base.replace(/\/$/, "") + a.ruta, ...(a.id === actual ? { "aria-current": "page" } : {}) },
        crear("span", `suite__icono suite__icono--${a.id}`, { "aria-hidden": "true" }),
        crear("span", "suite__nombre", {}, a.nombre),
        crear("span", "suite__detalle", {}, a.detalle));
      rejilla.append(enlace);
    }
    menu.append(rejilla);
    document.body.append(menu);
    const r = boton.getBoundingClientRect();
    const ancho = menu.offsetWidth;
    menu.style.top = `${r.bottom + 8}px`;
    menu.style.left = `${Math.max(12, Math.min(innerWidth - ancho - 12, r.right - ancho))}px`;
    boton.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", fuera, true);
    document.addEventListener("keydown", tecla, true);
    menu.querySelector("a")?.focus();
  });
  return boton;
}
