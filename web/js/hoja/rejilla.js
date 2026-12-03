// La rejilla de shoja: pinta solo lo que se ve, mueve la selección (la gota) y edita las celdas.
import { clave, deClave, letras, nombreCelda, MAX_FILAS, MAX_COLS, esFormula, referencias, AYUDA, FUNCIONES, textoRango, citarHoja } from "./motor.js";
import { mostrar, textoParaEditar } from "./formato.js";

const CAB_ALTO = 28, CAB_ANCHO = 52;
export const COLORES_REF = ["#3b78d8", "#d2486f", "#239a68", "#a35cd0", "#d1861b", "#1c97ac", "#c2553a"];
const esc = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
const COLOR_OK = /^#[0-9a-fA-F]{6}$/;
const FUENTE_OK = /^[\w \-]{1,60}$/;
const PUNTEO = /[=(;,+\-*/^&<>:]\s*$/;
const NOMBRES_FUNCIONES = Object.keys(FUNCIONES).sort();
const TACTIL = matchMedia("(pointer: coarse)").matches;

export class Rejilla {
  constructor(raiz, modelo, op = {}) {
    this.m = modelo;
    this.op = op;
    this.z = 1;
    this.hojaIdx = modelo.libro.activa || 0;
    this.sel = { c: 0, f: 0 };
    this.rango = { c1: 0, f1: 0, c2: 0, f2: 0 };
    this.ancla = { c: 0, f: 0 };
    this.extraF = 0; this.extraC = 0;
    this.edicion = null;
    this.portapapeles = null;
    this._geo = { cols: null, filas: null };
    this.construir(raiz);
  }
  get hoja() { return this.m.hojas[this.hojaIdx]; }

  // =================================================================
  //  DOM
  // =================================================================
  construir(raiz) {
    const div = (cls, padre, etq = "div") => { const el = document.createElement(etq); el.className = cls; padre?.append(el); return el; };
    this.el = div("rejilla", raiz);
    this.esquina = div("rejilla__esquina", this.el);
    this.esquina.title = "Seleccionar todo";
    this.cabCols = div("rejilla__cols", this.el);
    this.pistaCols = div("rejilla__pista", this.cabCols);
    this.cabFilas = div("rejilla__filas", this.el);
    this.pistaFilas = div("rejilla__pista", this.cabFilas);
    this.cuerpo = div("rejilla__cuerpo", this.el);
    this.tam = div("rejilla__tam", this.cuerpo);
    this.lineas = div("rejilla__lineas", this.cuerpo);
    this.capa = div("rejilla__capa", this.cuerpo);
    this.refs = div("rejilla__refs", this.cuerpo);
    this.marcaCopia = div("rejilla__copia", this.cuerpo);
    this.marcaRango = div("rejilla__rango", this.cuerpo);
    this.marcaActiva = div("rejilla__activa", this.cuerpo);
    this.asa = div("rejilla__asa", this.cuerpo);
    this.marcaRelleno = div("rejilla__relleno", this.cuerpo);
    this.marcaRelleno.hidden = true;
    this.marcaCopia.hidden = true;
    this.editor = div("rejilla__editor", this.cuerpo, "textarea");
    this.editor.setAttribute("aria-label", "Celda");
    this.editor.setAttribute("spellcheck", "false");
    this.editor.setAttribute("autocomplete", "off");
    this.editor.setAttribute("autocapitalize", "off");
    this.ayuda = div("rejilla__ayuda cristal", document.body);
    this.ayuda.hidden = true;
    this.ayuda.setAttribute("role", "listbox");
    this.medidor = div("rejilla__medidor", document.body);

    this.cuerpo.addEventListener("scroll", () => this.pintarPronto(), { passive: true });
    new ResizeObserver(() => this.pintar()).observe(this.cuerpo);
    this.cuerpo.addEventListener("pointerdown", (e) => this.alPulsar(e));
    this.cuerpo.addEventListener("dblclick", (e) => { if (e.target === this.editor && this.edicion) return; const p = this.celdaEn(e); if (p) { this.seleccionar(p.c, p.f); this.empezarEdicion("editar"); } });
    this.cuerpo.addEventListener("contextmenu", (e) => this.alMenuCelda(e));
    this.asa.addEventListener("pointerdown", (e) => this.alRellenar(e));
    this.esquina.addEventListener("click", () => { this.seleccionarRango({ c1: 0, f1: 0, c2: MAX_COLS - 1, f2: MAX_FILAS - 1 }, { c: 0, f: 0 }); this.enfocar(); });
    this.cabCols.addEventListener("pointerdown", (e) => this.alPulsarCabecera(e, "c"));
    this.cabFilas.addEventListener("pointerdown", (e) => this.alPulsarCabecera(e, "f"));
    this.cabCols.addEventListener("dblclick", (e) => { const i = e.target.dataset?.borde; if (i !== undefined) this.autoajustar("c", Number(i)); });
    this.cabFilas.addEventListener("dblclick", (e) => { const i = e.target.dataset?.borde; if (i !== undefined) this.autoajustar("f", Number(i)); });
    this.cabCols.addEventListener("contextmenu", (e) => { e.preventDefault(); this.op.alMenu?.(e, "cols"); });
    this.cabFilas.addEventListener("contextmenu", (e) => { e.preventDefault(); this.op.alMenu?.(e, "filas"); });
    this.cabCols.addEventListener("wheel", (e) => { this.cuerpo.scrollLeft += e.deltaX || e.deltaY; e.preventDefault(); }, { passive: false });
    this.cabFilas.addEventListener("wheel", (e) => { this.cuerpo.scrollTop += e.deltaY; e.preventDefault(); }, { passive: false });

    this.editor.addEventListener("keydown", (e) => this.alTeclear(e));
    this.editor.addEventListener("input", () => this.alEscribir());
    this.editor.addEventListener("compositionstart", () => { if (!this.edicion) this.empezarEdicion("entrar", ""); });
    this.editor.addEventListener("keyup", () => { if (this.edicion) this.actualizarAyuda(); });
    this.editor.addEventListener("click", () => { if (this.edicion) { this.edicion.modo = "editar"; this.actualizarAyuda(); } });
    this.editor.addEventListener("blur", () => setTimeout(() => { if (!this.ayuda.contains(document.activeElement)) this.ayuda.hidden = true; }, 120));
    document.addEventListener("copy", (e) => this.alCopiar(e, false));
    document.addEventListener("cut", (e) => this.alCopiar(e, true));
    document.addEventListener("paste", (e) => this.alPegar(e));
  }

  enfocar() { if (document.activeElement !== this.editor) this.editor.focus({ preventScroll: true }); }
  tieneFoco() { return document.activeElement === this.editor; }

  // =================================================================
  //  geometría (con el zoom aplicado)
  // =================================================================
  _tabla(eje) {
    const h = this.hoja;
    const mapa = eje === "c" ? h.cols : h.filas;
    const base = Math.max(1, Math.round((eje === "c" ? h.ancho : h.alto) * this.z));
    const g = this._geo[eje];
    if (g && g.mapa === mapa && g.base === base && g.z === this.z && g.hoja === h) return g;
    const propios = [...mapa].map(([i, px]) => [i, Math.max(eje === "c" ? 2 : 2, Math.round(px * this.z))]).sort((a, b) => a[0] - b[0]);
    // desplazamiento acumulado de los tamaños propios
    let acc = 0;
    const sumas = propios.map(([i, px]) => { const antes = acc; acc += px - base; return [i, px, antes]; });
    return (this._geo[eje] = { mapa, base, z: this.z, hoja: h, propios: sumas, extra: acc });
  }
  tamano(eje, i) {
    const t = this._tabla(eje);
    const p = t.propios.find((x) => x[0] === i);
    return p ? p[1] : t.base;
  }
  pos(eje, i) {
    const t = this._tabla(eje);
    let extra = 0;
    // búsqueda binaria del último tamaño propio antes de i
    let lo = 0, hi = t.propios.length - 1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (t.propios[mid][0] < i) { extra = t.propios[mid][2] + t.propios[mid][1] - t.base; lo = mid + 1; } else hi = mid - 1; }
    return i * t.base + extra;
  }
  indiceEn(eje, x) {
    let lo = 0, hi = eje === "c" ? MAX_COLS - 1 : MAX_FILAS - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.pos(eje, mid) <= x) lo = mid; else hi = mid - 1; }
    return lo;
  }
  numCols() { return Math.min(MAX_COLS, Math.max(26, this.hoja.maxC + 12, this.sel.c + 4, this.rango.c2 < MAX_COLS - 1 ? this.rango.c2 + 2 : 0, this.extraC)); }
  numFilas() { return Math.min(MAX_FILAS, Math.max(100, this.hoja.maxF + 40, this.sel.f + 20, this.rango.f2 < MAX_FILAS - 1 ? this.rango.f2 + 5 : 0, this.extraF)); }
  rect(r) {
    const nc = this.numCols(), nf = this.numFilas();
    const c2 = Math.min(r.c2, nc - 1), f2 = Math.min(r.f2, nf - 1);
    const x = this.pos("c", r.c1), y = this.pos("f", r.f1);
    return { x, y, w: this.pos("c", c2 + 1) - x, h: this.pos("f", f2 + 1) - y };
  }
  rectCelda(c, f) {
    const u = this.hoja.unidaEn(c, f);
    return this.rect(u || { c1: c, f1: f, c2: c, f2: f });
  }
  celdaEn(e) {
    const caja = this.cuerpo.getBoundingClientRect();
    const x = e.clientX - caja.left + this.cuerpo.scrollLeft, y = e.clientY - caja.top + this.cuerpo.scrollTop;
    if (x < 0 || y < 0) return null;
    return { c: this.indiceEn("c", x), f: this.indiceEn("f", y) };
  }

  // =================================================================
  //  pintar
  // =================================================================
  pintarPronto() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = null; this.pintar(); });
  }
  pintar() {
    const cu = this.cuerpo;
    const h = this.hoja;
    if (!h) return;
    const W = cu.clientWidth, H = cu.clientHeight;
    const sx = cu.scrollLeft, sy = cu.scrollTop;
    // crecer al llegar al final, como si la hoja no acabara
    const nf = this.numFilas(), nc = this.numCols();
    const altoTotal = this.pos("f", nf), anchoTotal = this.pos("c", nc);
    if (sy + H > altoTotal - 300 && nf < MAX_FILAS) this.extraF = nf + 100;
    if (sx + W > anchoTotal - 300 && nc < MAX_COLS) this.extraC = nc + 10;
    const ancho = this.pos("c", this.numCols()), alto = this.pos("f", this.numFilas());
    this.tam.style.width = `${ancho}px`;
    this.tam.style.height = `${alto}px`;

    const c0 = this.indiceEn("c", sx), c1 = Math.min(this.numCols() - 1, this.indiceEn("c", sx + W) + 1);
    const f0 = this.indiceEn("f", sy), f1 = Math.min(this.numFilas() - 1, this.indiceEn("f", sy + H) + 1);
    this.ventana = { c0, c1, f0, f1 };

    // líneas de la rejilla
    let lineas = "";
    for (let c = c0; c <= c1 + 1; c++) lineas += `<i class="lv" style="left:${this.pos("c", c) - 1}px;top:${sy}px;height:${H}px"></i>`;
    for (let f = f0; f <= f1 + 1; f++) lineas += `<i class="lh" style="top:${this.pos("f", f) - 1}px;left:${sx}px;width:${W}px"></i>`;
    this.lineas.innerHTML = lineas;

    // celdas combinadas que se ven y celdas que tapan
    const tapadas = new Set();
    const unidas = h.unidas.filter((u) => u.c2 >= c0 && u.c1 <= c1 && u.f2 >= f0 && u.f1 <= f1);
    for (const u of unidas) for (let f = u.f1; f <= u.f2; f++) for (let c = u.c1; c <= u.c2; c++) if (c !== u.c1 || f !== u.f1) tapadas.add(clave(c, f));

    let html = "";
    const pintarCelda = (c, f, r, celda, unida) => {
      const v = this.m.libro.valor(h, c, f);
      const s = celda?.s || {};
      const m = mostrar(v, s.n);
      const clases = ["c"];
      const estilo = [`left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`];
      const al = s.a || (m.al === "der" ? "der" : m.al === "centro" ? "centro" : "izq");
      clases.push(`al-${al === "just" ? "izq" : al}`);
      if (s.va === "arriba") clases.push("va-arriba"); else if (s.va === "abajo") clases.push("va-abajo");
      if (s.b) clases.push("b");
      if (s.i) clases.push("i");
      if (s.u || s.t) estilo.push(`text-decoration:${s.u ? "underline" : ""} ${s.t ? "line-through" : ""}`);
      if (s.w) clases.push("w");
      if (m.error) clases.push("err");
      if (unida) clases.push("unida");
      if (s.c && COLOR_OK.test(s.c)) estilo.push(`color:${s.c}`);
      else if (m.neg && (s.n?.t === "moneda")) estilo.push("color:var(--negativo)");
      if (s.f && COLOR_OK.test(s.f)) estilo.push(`background:${s.f}`);
      if (s.z) estilo.push(`font-size:${(Number(s.z) * 4 / 3 * this.z).toFixed(1)}px`);
      if (s.fn && FUENTE_OK.test(s.fn)) estilo.push(`font-family:'${s.fn}',var(--f-celda)`);
      const bd = s.bd;
      if (bd) {
        const col = (x) => (typeof x === "string" && COLOR_OK.test(x) ? x : "var(--borde-celda)");
        const sombras = [];
        if (bd.a) sombras.push(`inset 0 1px 0 ${col(bd.a)}`);
        if (bd.b) sombras.push(`inset 0 -1px 0 ${col(bd.b)}`);
        if (bd.i) sombras.push(`inset 1px 0 0 ${col(bd.i)}`);
        if (bd.d) sombras.push(`inset -1px 0 0 ${col(bd.d)}`);
        if (sombras.length) estilo.push(`box-shadow:${sombras.join(",")}`);
      }
      let interior = esc(m.t);
      // el texto a la izquierda se sale por las celdas vacías de la derecha
      if (m.t && al === "izq" && !s.w && !unida && typeof v === "string") {
        let extra = r.w, cc = c + 1;
        while (cc <= c1 + 1 && cc - c < 40 && !h.celdas.get(clave(cc, f))?.v && !tapadas.has(clave(cc, f)) && !h.unidaEn(cc, f)) { extra += this.tamano("c", cc); cc++; }
        if (extra > r.w) { clases.push("sale"); interior = `<span class="t" style="max-width:${extra - 6}px">${interior}</span>`; return `<div class="${clases.join(" ")}" style="${estilo.join(";")}">${interior}</div>`; }
      }
      return `<div class="${clases.join(" ")}" style="${estilo.join(";")}"><span class="t">${interior}</span></div>`;
    };
    // por filas: así lo que se sale a la derecha va por debajo de lo de su derecha
    const visibles = (c1 - c0 + 1) * (f1 - f0 + 1);
    if (h.celdas.size < visibles) {
      const lista = [];
      for (const [k, celda] of h.celdas) {
        const { c, f } = deClave(k);
        if (c >= c0 && c <= c1 && f >= f0 && f <= f1 && !tapadas.has(k) && !h.unidaEn(c, f)) lista.push([f, c, celda]);
      }
      lista.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      for (const [f, c, celda] of lista) html += pintarCelda(c, f, this.rect({ c1: c, f1: f, c2: c, f2: f }), celda, false);
    } else {
      for (let f = f0; f <= f1; f++) for (let c = c0; c <= c1; c++) {
        const k = clave(c, f);
        const celda = h.celdas.get(k);
        if (!celda || tapadas.has(k) || h.unidaEn(c, f)) continue;
        html += pintarCelda(c, f, this.rect({ c1: c, f1: f, c2: c, f2: f }), celda, false);
      }
    }
    for (const u of unidas) html += pintarCelda(u.c1, u.f1, this.rect(u), h.celda(u.c1, u.f1), true);
    this.capa.innerHTML = html;

    // cabeceras
    const enRangoC = (c) => c >= this.rango.c1 && c <= this.rango.c2;
    const enRangoF = (f) => f >= this.rango.f1 && f <= this.rango.f2;
    const filasEnteras = this.rango.f1 === 0 && this.rango.f2 >= MAX_FILAS - 1;
    const colsEnteras = this.rango.c1 === 0 && this.rango.c2 >= MAX_COLS - 1;
    let cab = "";
    for (let c = c0; c <= c1; c++) {
      const x = this.pos("c", c), w = this.tamano("c", c);
      cab += `<div class="hc${enRangoC(c) ? (filasEnteras ? " todo" : " sel") : ""}" style="left:${x}px;width:${w}px" data-c="${c}">${letras(c)}<span class="borde" data-borde="${c}"></span></div>`;
    }
    this.pistaCols.innerHTML = cab;
    this.pistaCols.style.transform = `translateX(${-sx}px)`;
    cab = "";
    for (let f = f0; f <= f1; f++) {
      const y = this.pos("f", f), hh = this.tamano("f", f);
      cab += `<div class="hf${enRangoF(f) ? (colsEnteras ? " todo" : " sel") : ""}" style="top:${y}px;height:${hh}px" data-f="${f}">${f + 1}<span class="borde" data-borde="${f}"></span></div>`;
    }
    this.pistaFilas.innerHTML = cab;
    this.pistaFilas.style.transform = `translateY(${-sy}px)`;
    this.pintarSeleccion();
  }

  pintarSeleccion({ sinAnimar = false } = {}) {
    const ra = this.rect(this.rango);
    const una = this.rango.c1 === this.rango.c2 && this.rango.f1 === this.rango.f2 || (() => { const u = this.hoja.unidaEn(this.sel.c, this.sel.f); return u && u.c1 === this.rango.c1 && u.c2 === this.rango.c2 && u.f1 === this.rango.f1 && u.f2 === this.rango.f2; })();
    const poner = (el, r) => { el.style.transform = `translate(${r.x}px, ${r.y}px)`; el.style.width = `${r.w}px`; el.style.height = `${r.h}px`; };
    if (sinAnimar) { this.marcaActiva.classList.add("quieta"); this.marcaRango.classList.add("quieta"); }
    poner(this.marcaRango, ra);
    this.marcaRango.hidden = una;
    poner(this.marcaActiva, this.rectCelda(this.sel.c, this.sel.f));
    this.asa.style.transform = `translate(${ra.x + ra.w - 5}px, ${ra.y + ra.h - 5}px)`;
    this.asa.hidden = !!this.edicion;
    if (sinAnimar) requestAnimationFrame(() => { this.marcaActiva.classList.remove("quieta"); this.marcaRango.classList.remove("quieta"); });
    if (this.portapapeles && this.portapapeles.hoja === this.hoja.nombre) { this.marcaCopia.hidden = false; poner(this.marcaCopia, this.rect(this.portapapeles.rango)); }
    else this.marcaCopia.hidden = true;
    if (!this.edicion) this.colocarEditorQuieto();
  }

  // =================================================================
  //  selección
  // =================================================================
  seleccionar(c, f, { extender = false, sinAnimar = false } = {}) {
    c = Math.max(0, Math.min(MAX_COLS - 1, c));
    f = Math.max(0, Math.min(MAX_FILAS - 1, f));
    if (extender) {
      this.sel = { ...this.sel };
      this.rango = this.expandirUnidas({ c1: Math.min(this.ancla.c, c), f1: Math.min(this.ancla.f, f), c2: Math.max(this.ancla.c, c), f2: Math.max(this.ancla.f, f) });
      this._punta = { c, f };
    } else {
      const u = this.hoja.unidaEn(c, f);
      if (u) { c = u.c1; f = u.f1; }
      this.sel = { c, f };
      this.ancla = { c, f };
      this._punta = { c, f };
      this.rango = u ? { ...u } : { c1: c, f1: f, c2: c, f2: f };
    }
    this.asegurarVisible(extender ? this._punta : this.sel);
    this.pintar();
    if (sinAnimar) this.pintarSeleccion({ sinAnimar: true });
    this.op.alSeleccionar?.();
  }
  seleccionarRango(r, activa) {
    this.rango = { ...r };
    this.sel = activa ? { ...activa } : { c: r.c1, f: r.f1 };
    this.ancla = { ...this.sel };
    this._punta = { c: r.c2, f: r.f2 };
    this.pintar();
    this.op.alSeleccionar?.();
  }
  // un rango que toca una combinada la incluye entera
  expandirUnidas(r) {
    let cambio = true;
    const out = { ...r };
    while (cambio) {
      cambio = false;
      for (const u of this.hoja.unidas) {
        if (u.c2 < out.c1 || u.c1 > out.c2 || u.f2 < out.f1 || u.f1 > out.f2) continue;
        if (u.c1 < out.c1 || u.c2 > out.c2 || u.f1 < out.f1 || u.f2 > out.f2) {
          out.c1 = Math.min(out.c1, u.c1); out.c2 = Math.max(out.c2, u.c2); out.f1 = Math.min(out.f1, u.f1); out.f2 = Math.max(out.f2, u.f2);
          cambio = true;
        }
      }
    }
    return out;
  }
  asegurarVisible({ c, f }) {
    const cu = this.cuerpo;
    if (c < MAX_COLS - 1 && !(this.rango.c1 === 0 && this.rango.c2 === MAX_COLS - 1 && c !== this.sel.c)) {
      const x = this.pos("c", c), w = this.tamano("c", c);
      if (x < cu.scrollLeft) cu.scrollLeft = x;
      else if (x + w > cu.scrollLeft + cu.clientWidth) cu.scrollLeft = x + w - cu.clientWidth + 2;
    }
    if (f < MAX_FILAS - 1) {
      const y = this.pos("f", f), hh = this.tamano("f", f);
      if (y < cu.scrollTop) cu.scrollTop = y;
      else if (y + hh > cu.scrollTop + cu.clientHeight) cu.scrollTop = y + hh - cu.clientHeight + 2;
    }
  }
  // Ctrl+flecha: hasta el borde del bloque de datos
  salto(c, f, dc, df) {
    const h = this.hoja;
    const lleno = (cc, ff) => { const v = h.celdas.get(clave(cc, ff))?.v; return v !== undefined && v !== ""; };
    const limC = Math.max(h.maxC, c), limF = Math.max(h.maxF, f);
    const dentro = (cc, ff) => cc >= 0 && ff >= 0 && cc <= limC + 1 && ff <= limF + 1;
    let cc = c + dc, ff = f + df;
    if (!dentro(cc, ff)) return { c: Math.max(0, Math.min(c, limC)), f: Math.max(0, Math.min(f, limF)) };
    if (lleno(c, f) && lleno(cc, ff)) {
      while (dentro(cc + dc, ff + df) && lleno(cc + dc, ff + df)) { cc += dc; ff += df; }
      return { c: cc, f: ff };
    }
    while (dentro(cc, ff) && !lleno(cc, ff)) { cc += dc; ff += df; }
    if (!dentro(cc, ff)) return { c: dc ? (dc > 0 ? limC : 0) : c, f: df ? (df > 0 ? limF : 0) : f };
    return { c: cc, f: ff };
  }
  mover(dc, df, { extender = false, saltar = false } = {}) {
    this._inicioTab = undefined;
    const base = extender ? this._punta || this.sel : this.sel;
    let { c, f } = base;
    if (saltar) ({ c, f } = this.salto(c, f, dc, df));
    else {
      // salir de una combinada por su borde
      const u = this.hoja.unidaEn(c, f);
      if (u && !extender) { if (dc > 0) c = u.c2; if (df > 0) f = u.f2; }
      c += dc; f += df;
    }
    this.seleccionar(c, f, { extender });
  }
  // Intro y Tab dentro de un rango seleccionado: recorren el rango
  avanzarEnRango(dc, df) {
    const r = this.rango;
    const una = r.c1 === r.c2 && r.f1 === r.f2;
    // Como Excel: tras rellenar una fila con Tab, Intro vuelve a la columna donde empezaste
    if (una && dc) { const inicio = this._inicioTab ?? this.sel.c; this.mover(dc, 0); this._inicioTab = inicio; return; }
    if (una && df > 0 && this._inicioTab !== undefined) { const c = this._inicioTab; this._inicioTab = undefined; return this.seleccionar(c, this.sel.f + 1); }
    else this._inicioTab = undefined;
    if (r.c1 === r.c2 && r.f1 === r.f2 || this.hoja.unidaEn(this.sel.c, this.sel.f)?.c1 === r.c1 && this.hoja.unidaEn(this.sel.c, this.sel.f)?.f2 === r.f2) return this.mover(dc, df);
    let { c, f } = this.sel;
    if (df) { f += df; if (f > r.f2) { f = r.f1; c = c + 1 > r.c2 ? r.c1 : c + 1; } if (f < r.f1) { f = r.f2; c = c - 1 < r.c1 ? r.c2 : c - 1; } }
    if (dc) { c += dc; if (c > r.c2) { c = r.c1; f = f + 1 > r.f2 ? r.f1 : f + 1; } if (c < r.c1) { c = r.c2; f = f - 1 < r.f1 ? r.f2 : f - 1; } }
    this.sel = { c, f };
    this.asegurarVisible(this.sel);
    this.pintar();
    this.op.alSeleccionar?.();
  }
  cambiarHoja(i) {
    this.terminarEdicion(true);
    this.hojaIdx = i;
    this.m.ponerActiva(i);
    this._geo = { cols: null, filas: null };
    this.extraF = this.extraC = 0;
    const g = this._recuerdo?.[i] || { sel: { c: 0, f: 0 }, scroll: [0, 0] };
    this.sel = { ...g.sel }; this.ancla = { ...g.sel };
    this.rango = { c1: g.sel.c, f1: g.sel.f, c2: g.sel.c, f2: g.sel.f };
    this.cuerpo.scrollLeft = g.scroll[0]; this.cuerpo.scrollTop = g.scroll[1];
    this.pintar();
    this.pintarSeleccion({ sinAnimar: true });
    this.op.alSeleccionar?.();
  }
  recordarHoja() {
    this._recuerdo ??= {};
    this._recuerdo[this.hojaIdx] = { sel: { ...this.sel }, scroll: [this.cuerpo.scrollLeft, this.cuerpo.scrollTop] };
  }
  ponerZoom(z) {
    this.z = z;
    this.el.style.setProperty("--zoom", z);
    this._geo = { cols: null, filas: null };
    this.pintar();
    this.pintarSeleccion({ sinAnimar: true });
  }

  // =================================================================
  //  ratón y dedo
  // =================================================================
  alPulsar(e) {
    if (e.button !== 0 || e.target === this.asa) return;
    if (e.target === this.editor && this.edicion) return;
    const p = this.celdaEn(e);
    if (!p) return;
    // escribiendo una fórmula: pulsar una celda mete su referencia
    if (this.edicion && this.puedeSenalar()) {
      e.preventDefault();
      this.senalar(p, p, true);
      const mover = (ev) => { const q = this.celdaEn(ev); if (q) this.senalar(p, q, false); };
      const soltar = () => { this.cuerpo.removeEventListener("pointermove", mover); this.editor.focus(); };
      this.cuerpo.setPointerCapture(e.pointerId);
      this.cuerpo.addEventListener("pointermove", mover);
      this.cuerpo.addEventListener("pointerup", soltar, { once: true });
      return;
    }
    if (this.edicion) this.terminarEdicion(true);
    if (e.pointerType === "touch") {
      // con el dedo se desplaza; tocar sin mover selecciona
      const x0 = e.clientX, y0 = e.clientY;
      const soltar = (ev) => {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 8) {
          const ahora = Date.now();
          const doble = this._toque && ahora - this._toque.t < 350 && this._toque.c === p.c && this._toque.f === p.f;
          this._toque = { t: ahora, ...p };
          this.seleccionar(p.c, p.f, { extender: e.shiftKey });
          if (doble) this.empezarEdicion("editar");
          else this.enfocar();
        }
      };
      this.cuerpo.addEventListener("pointerup", soltar, { once: true });
      return;
    }
    e.preventDefault();
    this.seleccionar(p.c, p.f, { extender: e.shiftKey });
    this.enfocar();
    this.arrastrar(e, (q) => this.seleccionar(q.c, q.f, { extender: true }));
  }
  arrastrar(e, alMover) {
    let ultima = null, auto = null, ev0 = e;
    const paso = () => {
      const caja = this.cuerpo.getBoundingClientRect();
      let dx = 0, dy = 0;
      if (ev0.clientX > caja.right - 20) dx = 20; else if (ev0.clientX < caja.left + 10) dx = -20;
      if (ev0.clientY > caja.bottom - 20) dy = 20; else if (ev0.clientY < caja.top + 10) dy = -20;
      if (dx || dy) { this.cuerpo.scrollLeft += dx; this.cuerpo.scrollTop += dy; mover(ev0); }
    };
    const mover = (ev) => {
      ev0 = ev;
      const q = this.celdaEn(ev) || { c: 0, f: 0 };
      const caja = this.cuerpo.getBoundingClientRect();
      q.c = Math.max(0, q.c); q.f = Math.max(0, q.f);
      if (ev.clientX < caja.left) q.c = this.indiceEn("c", this.cuerpo.scrollLeft);
      if (ev.clientY < caja.top) q.f = this.indiceEn("f", this.cuerpo.scrollTop);
      if (!ultima || ultima.c !== q.c || ultima.f !== q.f) { ultima = q; alMover(q); }
    };
    const soltar = () => {
      clearInterval(auto);
      document.removeEventListener("pointermove", mover);
      document.removeEventListener("pointerup", soltar);
    };
    auto = setInterval(paso, 50);
    document.addEventListener("pointermove", mover);
    document.addEventListener("pointerup", soltar);
  }
  alMenuCelda(e) {
    e.preventDefault();
    const p = this.celdaEn(e);
    if (p && !(p.c >= this.rango.c1 && p.c <= this.rango.c2 && p.f >= this.rango.f1 && p.f <= this.rango.f2)) this.seleccionar(p.c, p.f);
    this.op.alMenu?.(e, "celda");
  }
  alPulsarCabecera(e, eje) {
    if (e.button !== 0) {
      const el = e.target.closest(eje === "c" ? ".hc" : ".hf");
      if (el && e.button === 2) {
        const i = Number(el.dataset[eje]);
        const dentro = eje === "c" ? i >= this.rango.c1 && i <= this.rango.c2 && this.rango.f2 >= MAX_FILAS - 1 : i >= this.rango.f1 && i <= this.rango.f2 && this.rango.c2 >= MAX_COLS - 1;
        if (!dentro) this.seleccionarEje(eje, i, i);
      }
      return;
    }
    this.terminarEdicion(true);
    const borde = e.target.dataset?.borde;
    if (borde !== undefined) return this.redimensionar(e, eje, Number(borde));
    const el = e.target.closest(eje === "c" ? ".hc" : ".hf");
    if (!el) return;
    e.preventDefault();
    const i = Number(el.dataset[eje]);
    const desde = e.shiftKey ? (eje === "c" ? this.sel.c : this.sel.f) : i;
    this.seleccionarEje(eje, desde, i);
    this.enfocar();
    const caja = (eje === "c" ? this.cabCols : this.cabFilas).getBoundingClientRect();
    const mover = (ev) => {
      const x = eje === "c" ? ev.clientX - caja.left + this.cuerpo.scrollLeft : ev.clientY - caja.top + this.cuerpo.scrollTop;
      this.seleccionarEje(eje, desde, this.indiceEn(eje, Math.max(0, x)));
    };
    const soltar = () => { document.removeEventListener("pointermove", mover); document.removeEventListener("pointerup", soltar); };
    document.addEventListener("pointermove", mover);
    document.addEventListener("pointerup", soltar);
  }
  seleccionarEje(eje, a, b) {
    const i1 = Math.min(a, b), i2 = Math.max(a, b);
    this.rango = eje === "c" ? { c1: i1, c2: i2, f1: 0, f2: MAX_FILAS - 1 } : { f1: i1, f2: i2, c1: 0, c2: MAX_COLS - 1 };
    this.sel = eje === "c" ? { c: a, f: 0 } : { c: 0, f: a };
    this.ancla = { ...this.sel };
    this._punta = eje === "c" ? { c: b, f: 0 } : { c: 0, f: b };
    this.pintar();
    this.op.alSeleccionar?.();
  }
  redimensionar(e, eje, i) {
    e.preventDefault();
    const inicio = eje === "c" ? e.clientX : e.clientY;
    const mapa = eje === "c" ? this.hoja.cols : this.hoja.filas;
    const original = (mapa.get(i) ?? (eje === "c" ? this.hoja.ancho : this.hoja.alto));
    // si la columna está en una selección de columnas enteras, cambian todas
    const r = this.rango;
    const todas = eje === "c" ? (r.f2 >= MAX_FILAS - 1 && i >= r.c1 && i <= r.c2 ? [r.c1, r.c2] : [i, i]) : (r.c2 >= MAX_COLS - 1 && i >= r.f1 && i <= r.f2 ? [r.f1, r.f2] : [i, i]);
    const guia = document.createElement("div");
    guia.className = `rejilla__guia rejilla__guia--${eje}`;
    this.el.append(guia);
    let tam = original;
    const mover = (ev) => {
      const d = ((eje === "c" ? ev.clientX : ev.clientY) - inicio) / this.z;
      tam = Math.max(eje === "c" ? 8 : 10, Math.round(original + d));
      const temporal = new Map(mapa);
      for (let k = todas[0]; k <= todas[1]; k++) temporal.set(k, tam);
      this.hoja[eje === "c" ? "cols" : "filas"] = temporal;
      this.pintar();
      this.op.alRedimensionar?.(eje, tam);
    };
    const soltar = () => {
      document.removeEventListener("pointermove", mover);
      document.removeEventListener("pointerup", soltar);
      guia.remove();
      const final = this.hoja[eje === "c" ? "cols" : "filas"];
      this.hoja[eje === "c" ? "cols" : "filas"] = mapa;
      if (tam !== original) this.m.hacer(eje === "c" ? "Ancho de columna" : "Alto de fila", () => this.m.ponerProp(this.hoja, eje === "c" ? "cols" : "filas", final), this.estadoSel());
      this.pintar();
      this.enfocar();
    };
    document.addEventListener("pointermove", mover);
    document.addEventListener("pointerup", soltar);
  }
  // doble clic en el borde: al tamaño del contenido
  autoajustar(eje, i) {
    const h = this.hoja;
    const r = this.rango;
    const lista = eje === "c" ? (r.f2 >= MAX_FILAS - 1 && i >= r.c1 && i <= r.c2 ? [r.c1, r.c2] : [i, i]) : (r.c2 >= MAX_COLS - 1 && i >= r.f1 && i <= r.f2 ? [r.f1, r.f2] : [i, i]);
    const nuevo = new Map(eje === "c" ? h.cols : h.filas);
    const med = this.medidor;
    for (let k = lista[0]; k <= lista[1]; k++) {
      let max = 0;
      for (const [cl, celda] of h.celdas) {
        const { c, f } = deClave(cl);
        if ((eje === "c" ? c : f) !== k || h.unidaEn(c, f)) continue;
        const m = mostrar(this.m.libro.valor(h, c, f), celda.s?.n);
        if (!m.t) continue;
        med.style.font = `${celda.s?.b ? 600 : 400} ${celda.s?.i ? "italic" : ""} ${celda.s?.z ? celda.s.z * 4 / 3 : 13.33}px ${celda.s?.fn && FUENTE_OK.test(celda.s.fn) ? `'${celda.s.fn}',` : ""} "DM Sans", sans-serif`;
        if (eje === "c") { med.style.width = "auto"; med.style.whiteSpace = "pre"; med.textContent = m.t; max = Math.max(max, med.offsetWidth + 14); }
        else { med.style.width = `${h.anchoCol(c) - 10}px`; med.style.whiteSpace = celda.s?.w ? "pre-wrap" : "pre"; med.textContent = m.t; max = Math.max(max, med.offsetHeight + 8); }
      }
      const base = eje === "c" ? h.ancho : h.alto;
      if (!max) nuevo.delete(k);
      else nuevo.set(k, Math.min(eje === "c" ? 1000 : 600, Math.max(eje === "c" ? 24 : 18, Math.ceil(max))));
      if (nuevo.get(k) === base) nuevo.delete(k);
    }
    this.m.hacer("Ajustar al contenido", () => this.m.ponerProp(h, eje === "c" ? "cols" : "filas", nuevo), this.estadoSel());
  }

  // ---- controlador de relleno ----
  alRellenar(e) {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    this.terminarEdicion(true);
    const origen = { ...this.rango };
    let destino = { ...origen };
    this.marcaRelleno.hidden = false;
    const poner = (r) => { const x = this.rect(r); Object.assign(this.marcaRelleno.style, { transform: `translate(${x.x}px, ${x.y}px)`, width: `${x.w}px`, height: `${x.h}px` }); };
    poner(origen);
    this.arrastrar(e, (q) => {
      const abajo = q.f - origen.f2, arriba = origen.f1 - q.f, der = q.c - origen.c2, izq = origen.c1 - q.c;
      const vert = Math.max(abajo, arriba), horiz = Math.max(der, izq);
      destino = { ...origen };
      if (vert > 0 && vert >= horiz) { if (abajo > 0) destino.f2 = q.f; else destino.f1 = q.f; }
      else if (horiz > 0) { if (der > 0) destino.c2 = q.c; else destino.c1 = q.c; }
      poner(destino);
    });
    const soltar = () => {
      document.removeEventListener("pointerup", soltar);
      this.marcaRelleno.hidden = true;
      if (destino.c1 === origen.c1 && destino.c2 === origen.c2 && destino.f1 === origen.f1 && destino.f2 === origen.f2) return;
      this.m.hacer("Rellenar", () => this.m.rellenar(this.hoja, origen, destino), this.estadoSel());
      this.seleccionarRango(destino, this.sel);
      this.enfocar();
    };
    document.addEventListener("pointerup", soltar);
  }

  // =================================================================
  //  edición
  // =================================================================
  estadoSel() { return { hoja: this.hojaIdx, sel: { ...this.sel }, rango: { ...this.rango } }; }
  colocarEditorQuieto() {
    const r = this.rectCelda(this.sel.c, this.sel.f);
    const ed = this.editor;
    ed.className = "rejilla__editor";
    Object.assign(ed.style, { transform: `translate(${r.x}px, ${r.y}px)`, width: `${Math.max(r.w, 4)}px`, height: `${Math.max(r.h, 4)}px`, font: "", color: "", background: "", textAlign: "" });
    if (ed.value) ed.value = "";
    // con pantalla táctil, el teclado solo sale al editar (doble toque)
    if (TACTIL) ed.inputMode = "none";
  }
  empezarEdicion(modo, texto, { origen = "celda" } = {}) {
    const { c, f } = this.sel;
    const celda = this.hoja.celda(c, f);
    const original = textoParaEditar(celda);
    this.edicion = { c, f, modo, origen, original };
    const ed = this.editor;
    ed.value = texto ?? original;
    ed.classList.add("editando");
    const s = celda?.s || {};
    ed.style.fontWeight = s.b ? "600" : "";
    ed.style.fontStyle = s.i ? "italic" : "";
    ed.style.fontSize = s.z ? `${s.z * 4 / 3 * this.z}px` : `${13.33 * this.z}px`;
    if (s.fn && FUENTE_OK.test(s.fn)) ed.style.fontFamily = `'${s.fn}', var(--f-celda)`;
    ed.style.textAlign = s.a === "centro" ? "center" : s.a === "der" ? "right" : "left";
    if (s.c && COLOR_OK.test(s.c)) ed.style.color = s.c;
    if (s.f && COLOR_OK.test(s.f)) ed.style.background = s.f;
    this.asa.hidden = true;
    this.ajustarEditor();
    if (TACTIL && ed.inputMode === "none") { ed.inputMode = "text"; if (origen === "celda") { ed.blur(); ed.focus({ preventScroll: true }); } }
    if (origen === "celda") {
      this.enfocar();
      const fin = ed.value.length;
      ed.setSelectionRange(fin, fin);
    }
    this.op.alEditar?.(ed.value);
    this.pintarRefs();
  }
  ajustarEditor() {
    if (!this.edicion) return;
    const ed = this.editor;
    const r = this.rectCelda(this.edicion.c, this.edicion.f);
    const maxW = Math.max(r.w, this.cuerpo.scrollLeft + this.cuerpo.clientWidth - r.x - 8);
    ed.style.transform = `translate(${r.x}px, ${r.y}px)`;
    ed.style.height = `${r.h}px`;
    ed.style.width = `${r.w}px`;
    const multilinea = ed.value.includes("\n") || this.hoja.celda(this.edicion.c, this.edicion.f)?.s?.w;
    ed.style.whiteSpace = multilinea ? "pre-wrap" : "pre";
    if (ed.scrollWidth > ed.clientWidth) ed.style.width = `${Math.min(maxW, ed.scrollWidth + 16)}px`;
    if (ed.scrollWidth > ed.clientWidth + 2) ed.style.whiteSpace = "pre-wrap";
    ed.style.height = "0px";
    ed.style.height = `${Math.max(r.h, ed.scrollHeight)}px`;
  }
  alEscribir() {
    if (!this.edicion) {
      const texto = this.editor.value;
      this.empezarEdicion("entrar", texto);
      return;
    }
    this._refInsertada = null;
    this.ajustarEditor();
    this.op.alEditar?.(this.editor.value);
    this.pintarRefs();
    this.actualizarAyuda();
  }
  // lo que se escribe en la barra de fórmulas
  desdeBarra(texto) {
    if (!this.edicion) this.empezarEdicion("editar", texto, { origen: "barra" });
    else this.editor.value = texto;
    this._refInsertada = null;
    this.ajustarEditor();
    this.pintarRefs();
  }
  terminarEdicion(guardar, { dc = 0, df = 0, enRango = false } = {}) {
    const ed = this.edicion;
    if (!ed) return false;
    const texto = this.editor.value;
    this.edicion = null;
    this._refInsertada = null;
    this.ayuda.hidden = true;
    this.refs.innerHTML = "";
    this.editor.classList.remove("editando");
    this.editor.value = "";
    // «?pregunta» en una celda: no se escribe, se le pregunta a Marea
    if (guardar && /^\?\s*\S/.test(texto) && this.op.alPreguntar) {
      this.op.alEditar?.(null);
      this.pintar();
      this.op.alPreguntar(texto.replace(/^\?\s*/, ""));
      return true;
    }
    if (guardar && texto !== ed.original) {
      if (enRango) this.m.hacer("Escribir", () => this.m.escribirEnRango(this.hoja, this.rango, ed.c, ed.f, texto), this.estadoSel());
      else this.m.hacer("Escribir", () => this.m.escribir(this.hoja, ed.c, ed.f, texto), this.estadoSel());
    }
    this.op.alEditar?.(null);
    if (dc || df) this.avanzarEnRango(dc, df);
    else { this.pintar(); this.op.alSeleccionar?.(); }
    return true;
  }

  // ---- señalar celdas mientras se escribe una fórmula ----
  puedeSenalar() {
    if (!this.edicion) return false;
    const t = this.editor.value;
    if (!t.startsWith("=")) return false;
    if (this._refInsertada) return true;
    const antes = t.slice(0, this.editor.selectionStart);
    return PUNTEO.test(antes);
  }
  senalar(a, b, nuevo) {
    const r = { c1: Math.min(a.c, b.c), f1: Math.min(a.f, b.f), c2: Math.max(a.c, b.c), f2: Math.max(a.f, b.f) };
    const ed = this.editor;
    const prefijo = this.hojaIdx !== this.edicion.hojaIdx && this.edicion.hojaIdx !== undefined ? citarHoja(this.hoja.nombre) + "!" : "";
    const texto = prefijo + textoRango(r);
    let ini = ed.selectionStart, fin = ed.selectionEnd;
    if (this._refInsertada && !nuevo) ({ ini, fin } = this._refInsertada);
    else if (this._refInsertada && nuevo && this._refInsertada.fin === ini) ini = this._refInsertada.ini;
    ed.value = ed.value.slice(0, ini) + texto + ed.value.slice(fin);
    this._refInsertada = { ini, fin: ini + texto.length };
    ed.setSelectionRange(ini + texto.length, ini + texto.length);
    this.ajustarEditor();
    this.op.alEditar?.(ed.value);
    this.pintarRefs();
  }
  pintarRefs() {
    if (!this.edicion || !esFormula(this.editor.value)) { this.refs.innerHTML = ""; return; }
    const propia = this.hoja.nombre.toLowerCase();
    let html = "", i = 0;
    const colores = new Map();
    for (const r of referencias(this.editor.value)) {
      const color = colores.get(r.texto.toUpperCase()) ?? COLORES_REF[i++ % COLORES_REF.length];
      colores.set(r.texto.toUpperCase(), color);
      if (r.hoja !== null && r.hoja.toLowerCase() !== propia) continue;
      const x = this.rect(r);
      html += `<div class="ref" style="--color:${color};transform:translate(${x.x}px,${x.y}px);width:${x.w}px;height:${x.h}px"></div>`;
    }
    this.refs.innerHTML = html;
    this.op.alColorear?.(colores);
  }

  // ---- autocompletado y ayuda de funciones ----
  actualizarAyuda() {
    const ed = this.editor;
    const t = ed.value;
    if (!this.edicion || !t.startsWith("=")) { this.ayuda.hidden = true; return; }
    const antes = t.slice(0, ed.selectionStart);
    const m = /(^|[=(;,+\-*/^&<>:\s])([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ.\d]*)$/.exec(antes);
    if (m && !/^[A-Za-z]{1,3}\d+$/.test(m[2])) {
      const prefijo = m[2].toUpperCase();
      const lista = NOMBRES_FUNCIONES.filter((n) => n.startsWith(prefijo)).slice(0, 8);
      if (lista.length && !(lista.length === 1 && lista[0] === prefijo && t[ed.selectionStart] === "(")) {
        this._sugerencias = { lista, i: 0, prefijo: m[2] };
        return this.pintarAyuda();
      }
    }
    this._sugerencias = null;
    // dentro de una función: su ayuda, con el argumento en el que estás
    let nivel = 0, sep = 0;
    for (let i = antes.length - 1; i >= 0; i--) {
      const ch = antes[i];
      if (ch === '"') { const j = antes.lastIndexOf('"', i - 1); if (j < 0) break; i = j; continue; }
      if (ch === ")") nivel++;
      else if (ch === "(") {
        if (nivel === 0) {
          const nombre = /([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ.\d]*)\s*$/.exec(antes.slice(0, i))?.[1]?.toUpperCase();
          if (nombre && FUNCIONES[nombre]) return this.pintarFirma(nombre, sep);
          break;
        }
        nivel--;
      } else if ((ch === ";" || ch === ",") && nivel === 0) sep++;
    }
    this.ayuda.hidden = true;
  }
  colocarAyuda() {
    const r = this.editor.getBoundingClientRect();
    this.ayuda.hidden = false;
    const alto = this.ayuda.offsetHeight;
    const abajo = r.bottom + 6 + alto < innerHeight;
    this.ayuda.style.left = `${Math.min(r.left, innerWidth - this.ayuda.offsetWidth - 12)}px`;
    this.ayuda.style.top = `${abajo ? r.bottom + 6 : r.top - alto - 6}px`;
  }
  pintarAyuda() {
    const { lista, i } = this._sugerencias;
    this.ayuda.innerHTML = lista.map((n, k) => `<button type="button" class="sugerencia" role="option" aria-selected="${k === i}" data-n="${esc(n)}"><b>${esc(n)}</b><span>${esc(AYUDA[n]?.[1] || "")}</span></button>`).join("");
    this.ayuda.querySelectorAll("button").forEach((b) => b.addEventListener("pointerdown", (e) => { e.preventDefault(); this.aceptarSugerencia(b.dataset.n); }));
    this.colocarAyuda();
  }
  pintarFirma(nombre, arg) {
    const [args = "", que = ""] = AYUDA[nombre] || [];
    const partes = args ? args.split(";").map((x) => x.trim()) : [];
    const marcado = partes.map((p, k) => (k === Math.min(arg, partes.length - 1) || (p.includes("…") && arg >= k) ? `<b>${esc(p)}</b>` : esc(p))).join("; ");
    this.ayuda.innerHTML = `<div class="firma"><code>${esc(nombre)}(${marcado})</code>${que ? `<span>${esc(que)}</span>` : ""}</div>`;
    this.colocarAyuda();
  }
  aceptarSugerencia(nombre) {
    const ed = this.editor;
    const pos = ed.selectionStart;
    const { prefijo } = this._sugerencias;
    const ini = pos - prefijo.length;
    const sigue = ed.value[pos] === "(";
    ed.value = ed.value.slice(0, ini) + nombre + (sigue ? "" : "(") + ed.value.slice(pos);
    const fin = ini + nombre.length + 1;
    ed.setSelectionRange(fin, fin);
    this._sugerencias = null;
    this.ajustarEditor();
    this.op.alEditar?.(ed.value);
    this.actualizarAyuda();
    ed.focus();
  }

  // =================================================================
  //  teclado
  // =================================================================
  alTeclear(e) {
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.isComposing) return;
    if (this.edicion) {
      const sug = this._sugerencias && !this.ayuda.hidden;
      if (sug && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        const n = this._sugerencias.lista.length;
        this._sugerencias.i = (this._sugerencias.i + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
        return this.pintarAyuda();
      }
      if (sug && (e.key === "Tab" || (e.key === "Enter" && !e.altKey))) { e.preventDefault(); return this.aceptarSugerencia(this._sugerencias.lista[this._sugerencias.i]); }
      if (e.key === "Escape" && !this.ayuda.hidden) { e.preventDefault(); this.ayuda.hidden = true; this._sugerencias = null; return; }
      if (e.key === "Enter" && (e.altKey || (e.shiftKey && ctrl))) {
        e.preventDefault();
        const ed = this.editor, p = ed.selectionStart;
        ed.value = ed.value.slice(0, p) + "\n" + ed.value.slice(ed.selectionEnd);
        ed.setSelectionRange(p + 1, p + 1);
        return this.alEscribir();
      }
      if (e.key === "Enter") { e.preventDefault(); return this.terminarEdicion(true, ctrl ? { enRango: true } : { df: e.shiftKey ? -1 : 1 }); }
      if (e.key === "Tab") { e.preventDefault(); return this.terminarEdicion(true, { dc: e.shiftKey ? -1 : 1 }); }
      if (e.key === "Escape") { e.preventDefault(); return this.terminarEdicion(false); }
      if (e.key === "F2") { e.preventDefault(); this.edicion.modo = this.edicion.modo === "entrar" ? "editar" : "entrar"; return; }
      if (this.edicion.modo === "entrar" && e.key.startsWith("Arrow") && !this.puedeSenalar()) {
        e.preventDefault();
        const d = { ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
        return this.terminarEdicion(true, { dc: d[0], df: d[1] });
      }
      if (this.edicion.modo === "entrar" && e.key.startsWith("Arrow") && this.puedeSenalar()) {
        // con las flechas también se señala
        e.preventDefault();
        const d = { ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
        const base = this._senal || { c: this.edicion.c, f: this.edicion.f };
        const p = { c: Math.max(0, base.c + d[0]), f: Math.max(0, base.f + d[1]) };
        this._senal = p;
        return this.senalar(p, p, !this._refInsertada);
      }
      this._senal = null;
      return;
    }
    // ---- navegando ----
    const flechas = { ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    if (flechas[e.key]) { e.preventDefault(); const [dc, df] = flechas[e.key]; return this.mover(dc, df, { extender: e.shiftKey, saltar: ctrl }); }
    if (e.key === "Enter") { e.preventDefault(); return this.avanzarEnRango(0, e.shiftKey ? -1 : 1); }
    if (e.key === "Tab") { e.preventDefault(); return this.avanzarEnRango(e.shiftKey ? -1 : 1, 0); }
    if (e.key === "F2") { e.preventDefault(); return this.empezarEdicion("editar"); }
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      this.m.hacer("Borrar", () => this.m.borrarContenido(this.hoja, this.rango), this.estadoSel());
      if (e.key === "Backspace" && this.rango.c1 === this.rango.c2 && this.rango.f1 === this.rango.f2) this.empezarEdicion("entrar", "");
      return;
    }
    if (e.key === "Escape") { if (this.portapapeles) { this.portapapeles = null; this.pintarSeleccion(); } return; }
    if (e.key === "Home") { e.preventDefault(); return this.seleccionar(ctrl ? 0 : 0, ctrl ? 0 : this.sel.f, { extender: e.shiftKey }); }
    if (e.key === "End" && ctrl) { e.preventDefault(); return this.seleccionar(this.hoja.maxC, this.hoja.maxF, { extender: e.shiftKey }); }
    if (e.key === "PageDown" || e.key === "PageUp") {
      e.preventDefault();
      const filas = Math.max(1, Math.floor(this.cuerpo.clientHeight / this.tamano("f", this.sel.f)) - 1);
      if (e.altKey) return this.mover((e.key === "PageDown" ? 1 : -1) * 8, 0, { extender: e.shiftKey });
      this.cuerpo.scrollTop += (e.key === "PageDown" ? 1 : -1) * filas * this.tamano("f", 0);
      return this.mover(0, (e.key === "PageDown" ? 1 : -1) * filas, { extender: e.shiftKey });
    }
    if (e.key === " " && e.shiftKey && !ctrl) { e.preventDefault(); return this.seleccionarEje("f", this.sel.f, this.sel.f); }
    if (e.key === " " && ctrl) { e.preventDefault(); return this.seleccionarEje("c", this.sel.c, this.sel.c); }
    if (ctrl && e.key.toLowerCase() === "a") { e.preventDefault(); return this.seleccionarRango({ c1: 0, f1: 0, c2: MAX_COLS - 1, f2: MAX_FILAS - 1 }, { c: 0, f: 0 }); }
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      const r = this.rectCelda(this.sel.c, this.sel.f), caja = this.cuerpo.getBoundingClientRect();
      return this.op.alMenu?.({ clientX: caja.left + r.x - this.cuerpo.scrollLeft + r.w / 2, clientY: caja.top + r.y - this.cuerpo.scrollTop + r.h }, "celda");
    }
    if (ctrl || e.altKey) this.op.alAtajo?.(e);
  }

  // =================================================================
  //  portapapeles
  // =================================================================
  textoDe(r) {
    const a = this.m.acotar(this.hoja, r);
    const filas = [], html = [];
    for (let f = a.f1; f <= a.f2; f++) {
      const fila = [], tds = [];
      for (let c = a.c1; c <= a.c2; c++) {
        const celda = this.hoja.celda(c, f);
        const m = mostrar(this.m.libro.valor(this.hoja, c, f), celda?.s?.n);
        const t = String(m.t);
        fila.push(/[\t\n"]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t);
        const s = celda?.s || {};
        const est = [s.b ? "font-weight:bold" : "", s.i ? "font-style:italic" : "", s.c && COLOR_OK.test(s.c) ? `color:${s.c}` : "", s.f && COLOR_OK.test(s.f) ? `background:${s.f}` : "", m.al === "der" ? "text-align:right" : ""].filter(Boolean).join(";");
        tds.push(`<td${est ? ` style="${est}"` : ""}>${esc(t)}</td>`);
      }
      filas.push(fila.join("\t"));
      html.push(`<tr>${tds.join("")}</tr>`);
    }
    return { tsv: filas.join("\n"), html: `<table>${html.join("")}</table>` };
  }
  alCopiar(e, cortar) {
    if (!this.tieneFoco() || this.edicion) return;
    e.preventDefault();
    const { tsv, html } = this.textoDe(this.rango);
    e.clipboardData.setData("text/plain", tsv);
    e.clipboardData.setData("text/html", html);
    this.portapapeles = { datos: this.m.copiar(this.hoja, this.rango), tsv, cortar, hoja: this.hoja.nombre, rango: this.m.acotar(this.hoja, this.rango) };
    this.pintarSeleccion();
    this.op.alCopiar?.(cortar);
  }
  alPegar(e) {
    if (!this.tieneFoco() || this.edicion) return;
    e.preventDefault();
    const texto = e.clipboardData.getData("text/plain");
    const p = this.portapapeles;
    const destino = this.rango.c1 === this.rango.c2 && this.rango.f1 === this.rango.f2 ? { c1: this.sel.c, f1: this.sel.f, c2: this.sel.c, f2: this.sel.f } : this.rango;
    let nuevo;
    if (p && texto.replace(/\r/g, "") === p.tsv.replace(/\r/g, "")) {
      const origen = this.m.hojas.find((h) => h.nombre === p.hoja);
      this.m.hacer(p.cortar ? "Mover" : "Pegar", () => {
        if (p.cortar && origen) {
          for (let f = p.rango.f1; f <= p.rango.f2; f++) for (let c = p.rango.c1; c <= p.rango.c2; c++) this.m.ponerCelda(origen, clave(c, f), undefined);
        }
        nuevo = this.m.pegar(this.hoja, destino, p.datos, { cortado: p.cortar });
      }, this.estadoSel());
      if (p.cortar) this.portapapeles = null;
    } else if (texto) {
      this.m.hacer("Pegar", () => { nuevo = this.m.pegarTexto(this.hoja, destino, texto); }, this.estadoSel());
    }
    if (nuevo) this.seleccionarRango(nuevo, { c: nuevo.c1, f: nuevo.f1 });
  }
  pegarSoloValores() {
    const p = this.portapapeles;
    if (!p) return false;
    let nuevo;
    this.m.hacer("Pegar valores", () => { nuevo = this.m.pegar(this.hoja, this.rango, p.datos, { soloValores: true }); }, this.estadoSel());
    if (nuevo) this.seleccionarRango(nuevo, { c: nuevo.c1, f: nuevo.f1 });
    return true;
  }
}

export { nombreCelda, textoRango };
