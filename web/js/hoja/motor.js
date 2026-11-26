// Motor de cálculo de shoja: fórmulas como en Excel en español (=SUMA(A1:A3;1,5)).
// Sin dependencias: lo usa el editor y también el inicio para pintar las miniaturas.
import { NOMBRES, ERRORES } from "./nombres.js";

// =====================================================================
//  direcciones
// =====================================================================
export const MAX_FILAS = 1048576;
export const MAX_COLS = 16384;

export function letras(c) {
  let s = "";
  c += 1;
  while (c > 0) { const r = (c - 1) % 26; s = String.fromCharCode(65 + r) + s; c = Math.floor((c - 1) / 26); }
  return s;
}
export function columna(l) {
  let n = 0;
  for (const ch of l.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}
export const nombreCelda = (c, f) => letras(c) + (f + 1);
export function leerCelda(texto) {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(texto.trim());
  if (!m) return null;
  const c = columna(m[1]), f = Number(m[2]) - 1;
  return c < MAX_COLS && f >= 0 && f < MAX_FILAS ? { c, f } : null;
}
export function leerRango(texto) {
  const [a, b] = texto.trim().split(":");
  const p = leerCelda(a), q = b ? leerCelda(b) : p;
  if (!p || !q) return null;
  return { c1: Math.min(p.c, q.c), f1: Math.min(p.f, q.f), c2: Math.max(p.c, q.c), f2: Math.max(p.f, q.f) };
}
export const textoRango = (r) => (r.c1 === r.c2 && r.f1 === r.f2 ? nombreCelda(r.c1, r.f1) : `${nombreCelda(r.c1, r.f1)}:${nombreCelda(r.c2, r.f2)}`);
export const clave = (c, f) => f * MAX_COLS + c;
export const deClave = (k) => ({ c: k % MAX_COLS, f: Math.floor(k / MAX_COLS) });

export function citarHoja(nombre) {
  return /^[A-Za-zÀ-ÿ_][\wÀ-ÿ]*$/.test(nombre) && !/^[A-Za-z]{1,3}\d+$/.test(nombre) ? nombre : `'${nombre.replace(/'/g, "''")}'`;
}

// =====================================================================
//  errores y valores
// =====================================================================
export class Err {
  constructor(e) { this.e = e; }
  toString() { return this.e; }
}
export const E = {
  NULO: new Err("#¡NULO!"), DIV0: new Err("#¡DIV/0!"), VALOR: new Err("#¡VALOR!"), REF: new Err("#¡REF!"),
  NOMBRE: new Err("#¿NOMBRE?"), NUM: new Err("#¡NUM!"), ND: new Err("#N/D"), CIRC: new Err("#¡CIRC!"),
};
const POR_TEXTO = Object.fromEntries(Object.values(E).map((e) => [e.e, e]));
for (const [es, en] of Object.entries(ERRORES)) if (POR_TEXTO[es]) POR_TEXTO[en] = POR_TEXTO[es];
export const errorDe = (texto) => POR_TEXTO[String(texto).toUpperCase()] || null;
export const esErr = (v) => v instanceof Err;

// Un rango ya resuelto: se lee celda a celda sin copiar la rejilla entera.
export class Rango {
  constructor(libro, hoja, c1, f1, c2, f2) {
    this.libro = libro; this.hoja = hoja;
    this.c1 = c1; this.f1 = f1;
    // Columnas o filas enteras: hasta donde hay datos
    this.c2 = c2 - c1 > 2000 ? Math.min(c2, Math.max(c1, hoja.maxC)) : c2;
    this.f2 = f2 - f1 > 100000 ? Math.min(f2, Math.max(f1, hoja.maxF)) : f2;
  }
  get filas() { return this.f2 - this.f1 + 1; }
  get cols() { return this.c2 - this.c1 + 1; }
  valor(i, j) { return this.libro.valor(this.hoja, this.c1 + j, this.f1 + i); }
  // Recorre solo las celdas con algo (rápido en columnas enteras)
  cadaUna(fn) {
    const area = this.filas * this.cols;
    if (area > this.hoja.celdas.size * 2) {
      for (const k of this.hoja.celdas.keys()) {
        const c = k % MAX_COLS, f = (k - c) / MAX_COLS;
        if (c >= this.c1 && c <= this.c2 && f >= this.f1 && f <= this.f2) fn(this.libro.valor(this.hoja, c, f));
      }
    } else {
      for (let f = this.f1; f <= this.f2; f++) for (let c = this.c1; c <= this.c2; c++) {
        if (this.hoja.celdas.has(clave(c, f))) fn(this.libro.valor(this.hoja, c, f));
      }
    }
  }
  matriz() {
    if (this.filas * this.cols > 4_000_000) return E.NUM;
    const m = [];
    for (let i = 0; i < this.filas; i++) { const fila = []; for (let j = 0; j < this.cols; j++) fila.push(this.valor(i, j)); m.push(fila); }
    return m;
  }
}
const esMatriz = (v) => Array.isArray(v);
const comoMatriz = (v) => (v instanceof Rango ? v.matriz() : esMatriz(v) ? v : [[v]]);
// Lo que vale una celda cuando se usa una sola (=A1:A3 se queda con la primera)
function escalar(v) {
  if (v instanceof Rango) return v.valor(0, 0);
  if (esMatriz(v)) return v[0]?.[0] ?? null;
  return v;
}

// ---------- conversiones ----------
export function numeroDeTexto(t) {
  const s = String(t).trim().replace(/\s/g, "");
  if (!s) return null;
  if (/^[-+]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?([eE][-+]?\d+)?$/.test(s)) return Number(s.replace(/\./g, "").replace(",", "."));
  if (/^[-+]?\d*\.\d+([eE][-+]?\d+)?$/.test(s) || /^[-+]?\d+[eE][-+]?\d+$/.test(s)) return Number(s);
  const pct = /^([-+]?\d+(?:[.,]\d+)?)%$/.exec(s);
  if (pct) return Number(pct[1].replace(",", ".")) / 100;
  const fecha = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (fecha) return serialDe(Number(fecha[3]), Number(fecha[2]), Number(fecha[1]));
  return null;
}
export function aNumero(v) {
  v = escalar(v);
  if (typeof v === "number") return v;
  if (v === null || v === undefined || v === "") return 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (esErr(v)) return v;
  const n = numeroDeTexto(v);
  return n === null ? E.VALOR : n;
}
export function numeroGeneral(x) {
  if (!Number.isFinite(x)) return "#¡NUM!";
  if (x === 0) return "0";
  const abs = Math.abs(x);
  if (abs >= 1e11 || abs < 1e-9) return x.toExponential(5).replace(/\.?0+e/, "e").replace(".", ",").replace("e", "E");
  return String(Number(x.toPrecision(15))).replace(".", ",");
}
export function aTexto(v) {
  v = escalar(v);
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return numeroGeneral(v);
  if (typeof v === "boolean") return v ? "VERDADERO" : "FALSO";
  if (esErr(v)) return v;
  return String(v);
}
export function aBool(v) {
  v = escalar(v);
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (v === null || v === undefined || v === "") return false;
  if (esErr(v)) return v;
  const t = String(v).toUpperCase();
  if (t === "VERDADERO" || t === "TRUE") return true;
  if (t === "FALSO" || t === "FALSE") return false;
  return E.VALOR;
}

// ---------- fechas: número de serie como Excel (días desde el 30/12/1899) ----------
const DIA = 86400000;
const ORIGEN = Date.UTC(1899, 11, 30);
export function serialDe(a, m, d) { return Math.round((Date.UTC(a, m - 1, d) - ORIGEN) / DIA); }
export function fechaDe(serial) { return new Date(ORIGEN + Math.floor(serial) * DIA); }
export function hoySerial() { const d = new Date(); return serialDe(d.getFullYear(), d.getMonth() + 1, d.getDate()); }
export function ahoraSerial() {
  const d = new Date();
  return hoySerial() + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400;
}

// =====================================================================
//  léxico
// =====================================================================
const HOJA = String.raw`(?:'(?:[^']|'')+'|[A-Za-zÀ-ÿ_][\wÀ-ÿ.]*)!`;
const CELDA = String.raw`\$?[A-Za-z]{1,3}\$?\d{1,7}`;
const RE_REF = new RegExp(String.raw`(${HOJA})?(${CELDA}(?::${CELDA})?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}|\$?\d{1,7}:\$?\d{1,7})(?![\wÀ-ÿ(.!])`, "y");
const RE_NOMBRE = /[A-Za-zÀ-ÿ_][\wÀ-ÿ.]*/y;
const RE_NUM = /(?:\d+(?:[,.]\d*)?|,\d+)(?:[eE][-+]?\d+)?/y;
const RE_ERR = /#(?:¡NULO!|¡DIV\/0!|¡VALOR!|¡REF!|¿NOMBRE\?|¡NUM!|N\/D|¡CIRC!|NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A)/iy;

// [{t: num|str|ref|fn|nombre|err|sep|op|par|esp|otro, x: texto, i: posición}]
export function trocear(f) {
  const out = [];
  let i = 0;
  const n = f.length;
  const prueba = (re) => { re.lastIndex = i; const m = re.exec(f); return m && m.index === i ? m : null; };
  while (i < n) {
    const ch = f[i];
    let m;
    if (ch === '"') {
      let j = i + 1;
      while (j < n) { if (f[j] === '"') { if (f[j + 1] === '"') { j += 2; continue; } break; } j++; }
      out.push({ t: "str", x: f.slice(i, j + 1), i, abierta: j >= n });
      i = j + 1; continue;
    }
    if (/\s/.test(ch)) { let j = i; while (j < n && /\s/.test(f[j])) j++; out.push({ t: "esp", x: f.slice(i, j), i }); i = j; continue; }
    if (ch === "#" && (m = prueba(RE_ERR))) { out.push({ t: "err", x: m[0], i }); i += m[0].length; continue; }
    if ((m = prueba(RE_REF))) { out.push({ t: "ref", x: m[0], i }); i += m[0].length; continue; }
    // «,5» es un número salvo detrás de un valor: en =SUMA(A1,1) la coma separa
    const previo = out.findLast((t) => t.t !== "esp");
    const detrasDeValor = previo && (["ref", "num", "str", "nombre", "err"].includes(previo.t) || previo.x === ")");
    if ((/\d/.test(ch) || (ch === "," && !detrasDeValor)) && (m = prueba(RE_NUM))) { out.push({ t: "num", x: m[0], i }); i += m[0].length; continue; }
    if ((m = prueba(RE_NOMBRE))) {
      let k = i + m[0].length;
      while (f[k] === " ") k++;
      out.push({ t: f[k] === "(" ? "fn" : "nombre", x: m[0], i });
      i += m[0].length; continue;
    }
    if (ch === "'" ) { const j = f.indexOf("'", i + 1); const fin = j < 0 ? n : j + 1; out.push({ t: "otro", x: f.slice(i, fin), i }); i = fin; continue; }
    if (ch === ";" || ch === ",") { out.push({ t: "sep", x: ch, i }); i++; continue; }
    const dos = f.slice(i, i + 2);
    if (dos === "<>" || dos === "<=" || dos === ">=") { out.push({ t: "op", x: dos, i }); i += 2; continue; }
    if ("+-*/^&=<>%".includes(ch)) { out.push({ t: "op", x: ch, i }); i++; continue; }
    if (ch === "(" || ch === ")") { out.push({ t: "par", x: ch, i }); i++; continue; }
    out.push({ t: "otro", x: ch, i }); i++;
  }
  return out;
}

// «Hoja2!$A$1:B3» → { hoja, c1, f1, c2, f2, abs: [c1, f1, c2, f2] } (filas/columnas enteras con MAX)
export function leerRefTexto(texto) {
  let hoja = null, ref = texto;
  const corte = texto.lastIndexOf("!");
  if (corte >= 0) {
    hoja = texto.slice(0, corte);
    if (hoja.startsWith("'")) hoja = hoja.slice(1, -1).replace(/''/g, "'");
    ref = texto.slice(corte + 1);
  }
  const partes = ref.split(":");
  const lee = (p) => {
    const m = /^(\$?)([A-Za-z]{1,3})?(\$?)(\d{1,7})?$/.exec(p);
    if (!m) return null;
    return { c: m[2] ? columna(m[2]) : null, f: m[4] ? Number(m[4]) - 1 : null, ac: !!m[1], af: !!m[3] || (!m[2] && !!m[1]) };
  };
  const a = lee(partes[0]), b = partes[1] ? lee(partes[1]) : a;
  if (!a || !b) return null;
  if (!partes[1] && (a.c === null || a.f === null)) return null;
  const c1 = a.c ?? 0, c2 = b.c ?? MAX_COLS - 1, f1 = a.f ?? 0, f2 = b.f ?? MAX_FILAS - 1;
  return {
    hoja, entera: a.c === null ? "fila" : a.f === null ? "col" : null,
    c1: Math.min(c1, c2), c2: Math.max(c1, c2), f1: Math.min(f1, f2), f2: Math.max(f1, f2),
    abs: [a.ac, a.af, b.ac, b.af], rango: !!partes[1],
  };
}

// =====================================================================
//  sintaxis
// =====================================================================
class ErrorSintaxis extends Error {}
const PREC = { "=": 1, "<>": 1, "<": 1, ">": 1, "<=": 1, ">=": 1, "&": 2, "+": 3, "-": 3, "*": 4, "/": 4, "^": 5 };

export function analizar(formula) {
  const toks = trocear(formula.startsWith("=") ? formula.slice(1) : formula).filter((t) => t.t !== "esp");
  let p = 0;
  const ver = () => toks[p];
  const tomar = () => toks[p++];
  const esperar = (x) => { const t = tomar(); if (!t || t.x !== x) throw new ErrorSintaxis(`Falta «${x}»`); return t; };

  function primario() {
    const t = tomar();
    if (!t) throw new ErrorSintaxis("La fórmula está incompleta");
    if (t.t === "num") return { t: "num", v: Number(t.x.replace(",", ".").replace(/\.$/, "")) };
    if (t.t === "str") {
      if (t.abierta) throw new ErrorSintaxis("Falta cerrar las comillas");
      return { t: "str", v: t.x.slice(1, -1).replace(/""/g, '"') };
    }
    if (t.t === "err") return { t: "val", v: errorDe(t.x) || E.VALOR };
    if (t.t === "ref") {
      const r = leerRefTexto(t.x);
      if (!r) return { t: "val", v: E.REF };
      return { t: "ref", ...r };
    }
    if (t.t === "fn") {
      const nombre = t.x.toUpperCase();
      esperar("(");
      const args = [];
      if (ver()?.x !== ")") {
        while (true) {
          if (ver()?.t === "sep" || ver()?.x === ")") args.push({ t: "vacio" });
          else args.push(expr(0));
          if (ver()?.t === "sep") { tomar(); if (ver()?.x === ")") { args.push({ t: "vacio" }); } continue; }
          break;
        }
      }
      esperar(")");
      return { t: "fn", nombre, args };
    }
    if (t.t === "nombre") {
      const n = t.x.toUpperCase();
      if (n === "VERDADERO" || n === "TRUE") return { t: "val", v: true };
      if (n === "FALSO" || n === "FALSE") return { t: "val", v: false };
      return { t: "val", v: E.NOMBRE };
    }
    if (t.x === "(") { const e = expr(0); esperar(")"); return e; }
    if (t.x === "-" || t.x === "+") { const e = expr(6); return t.x === "-" ? { t: "neg", a: e } : e; }
    throw new ErrorSintaxis(`No se esperaba «${t.x}»`);
  }
  function expr(min) {
    let izq = primario();
    while (true) {
      const t = ver();
      if (!t) break;
      if (t.x === "%" && t.t === "op") { tomar(); izq = { t: "pct", a: izq }; continue; }
      const prec = t.t === "op" ? PREC[t.x] : undefined;
      if (prec === undefined || prec <= min) break;
      tomar();
      const der = expr(prec);           // asociativo por la izquierda (también ^, como Excel)
      izq = { t: "op", op: t.x, a: izq, b: der };
    }
    return izq;
  }
  const arbol = expr(0);
  if (p < toks.length) throw new ErrorSintaxis(`Sobra «${toks[p].x}»`);
  return arbol;
}

// =====================================================================
//  el libro: hojas, celdas y cálculo
// =====================================================================
export class Hoja {
  constructor(nombre) {
    this.nombre = nombre;
    this.celdas = new Map();     // clave → { v, s }
    this.cols = new Map();       // índice → px
    this.filas = new Map();
    this.unidas = [];            // [{ c1, f1, c2, f2 }]
    this.ancho = 100; this.alto = 24;
    this.color = null;
    this.maxC = 0; this.maxF = 0;
  }
  celda(c, f) { return this.celdas.get(clave(c, f)); }
  recalcularLimites() {
    let mc = 0, mf = 0;
    for (const k of this.celdas.keys()) { const c = k % MAX_COLS, f = (k - c) / MAX_COLS; if (c > mc) mc = c; if (f > mf) mf = f; }
    this.maxC = mc; this.maxF = mf;
  }
  anchoCol(c) { return this.cols.get(c) ?? this.ancho; }
  altoFila(f) { return this.filas.get(f) ?? this.alto; }
  unidaEn(c, f) { return this.unidas.find((u) => c >= u.c1 && c <= u.c2 && f >= u.f1 && f <= u.f2) || null; }
}

export class Libro {
  constructor() {
    this.hojas = [];
    this.ver = 1;          // sube con cada cambio: invalida los valores calculados
    this.volatiles = false;
  }
  cambiado() { this.ver++; }
  hojaPorNombre(nombre) {
    const n = nombre.toLowerCase();
    return this.hojas.find((h) => h.nombre.toLowerCase() === n) || null;
  }

  // ---- de JSON y a JSON ----
  static desde(contenido) {
    const libro = new Libro();
    for (const h of contenido?.hojas?.length ? contenido.hojas : [{ nombre: "Hoja 1" }]) {
      const hoja = new Hoja(String(h.nombre || `Hoja ${libro.hojas.length + 1}`));
      for (const [ref, celda] of Object.entries(h.celdas || {})) {
        const p = leerCelda(ref);
        if (!p || !celda || typeof celda !== "object") continue;
        const c = {};
        if (celda.v !== undefined && celda.v !== null && celda.v !== "") c.v = celda.v;
        if (celda.s && typeof celda.s === "object" && Object.keys(celda.s).length) c.s = celda.s;
        if (c.v !== undefined || c.s) hoja.celdas.set(clave(p.c, p.f), c);
      }
      for (const [k, v] of Object.entries(h.cols || {})) if (/^\d+$/.test(k) && v > 0) hoja.cols.set(Number(k), Number(v));
      for (const [k, v] of Object.entries(h.filas || {})) if (/^\d+$/.test(k) && v > 0) hoja.filas.set(Number(k), Number(v));
      hoja.unidas = (h.unidas || []).map(leerRango).filter(Boolean);
      if (h.ancho > 0) hoja.ancho = Number(h.ancho);
      if (h.alto > 0) hoja.alto = Number(h.alto);
      hoja.color = h.color || null;
      hoja.recalcularLimites();
      libro.hojas.push(hoja);
    }
    libro.activa = Math.min(Math.max(Number(contenido?.activa) || 0, 0), libro.hojas.length - 1);
    return libro;
  }
  json() {
    return {
      v: 1, activa: this.activa || 0,
      hojas: this.hojas.map((h) => {
        const celdas = {};
        for (const [k, c] of h.celdas) {
          const { c: col, f } = deClave(k);
          const sal = {};
          if (c.v !== undefined) sal.v = c.v;
          if (c.s) sal.s = c.s;
          if (esFormula(c.v)) {
            const r = this.valor(h, col, f);
            // 15 cifras, como Excel: 13.8 y no 13.799999999999999
            sal.r = esErr(r) ? { e: r.e } : typeof r === "number" ? Number(r.toPrecision(15)) : r;
          }
          celdas[nombreCelda(col, f)] = sal;
        }
        const salida = { nombre: h.nombre, celdas, cols: Object.fromEntries(h.cols), filas: Object.fromEntries(h.filas), unidas: h.unidas.map(textoRango) };
        if (h.ancho !== 100) salida.ancho = h.ancho;
        if (h.alto !== 24) salida.alto = h.alto;
        if (h.color) salida.color = h.color;
        return salida;
      }),
    };
  }

  // ---- valores ----
  valor(hoja, c, f) {
    const celda = hoja.celdas.get(clave(c, f));
    if (!celda || celda.v === undefined) return null;
    const v = celda.v;
    if (typeof v !== "string") return v;
    if (v[0] === "'") return v.slice(1);
    if (v[0] !== "=" || v.length < 2) return v;
    if (celda._ver === this.ver) return celda._val;
    if (celda._calculando) return E.CIRC;
    celda._calculando = true;
    let r;
    try {
      if (celda._src !== v) {
        celda._src = v;
        try { celda._ast = analizar(v); celda._malo = null; } catch (err) { celda._ast = null; celda._malo = err.message; }
      }
      r = celda._ast ? escalar(this.evaluar(celda._ast, { hoja, c, f })) : E.NOMBRE;
      if (r === null || r === undefined) r = 0;
      if (typeof r === "number" && !Number.isFinite(r)) r = E.NUM;
    } catch (err) {
      r = err instanceof Err ? err : E.VALOR;
    } finally {
      celda._calculando = false;
    }
    celda._ver = this.ver;
    celda._val = r;
    return r;
  }

  evaluar(n, ctx) {
    switch (n.t) {
      case "num": case "str": case "val": return n.v;
      case "vacio": return null;
      case "ref": {
        const hoja = n.hoja === null ? ctx.hoja : this.hojaPorNombre(n.hoja);
        if (!hoja) return E.REF;
        if (!n.rango) return this.valor(hoja, n.c1, n.f1);
        return new Rango(this, hoja, n.c1, n.f1, n.c2, n.f2);
      }
      case "neg": return aplicar(this.evaluar(n.a, ctx), (x) => { const v = aNumero(x); return esErr(v) ? v : -v; });
      case "pct": return aplicar(this.evaluar(n.a, ctx), (x) => { const v = aNumero(x); return esErr(v) ? v : v / 100; });
      case "op": return operar(n.op, this.evaluar(n.a, ctx), this.evaluar(n.b, ctx));
      case "fn": {
        const def = FUNCIONES[n.nombre] || FUNCIONES[EN_ES[n.nombre]];
        if (!def) return E.NOMBRE;
        if (n.args.length < def.min || n.args.length > (def.max ?? Infinity)) return E.VALOR;
        if (def.volatil) this.volatiles = true;
        const ev = (nodo) => this.evaluar(nodo, ctx);
        if (def.perezosa) return def.fn(n.args, ev, ctx, this);
        // En las que suman, cuentan o juntan, una celda suelta se trata como un rango de una (el texto no cuenta)
        const args = def.rangos
          ? n.args.map((a) => (a.t === "ref" && !a.rango ? (() => { const h = a.hoja === null ? ctx.hoja : this.hojaPorNombre(a.hoja); return h ? new Rango(this, h, a.c1, a.f1, a.c1, a.f1) : E.REF; })() : ev(a)))
          : n.args.map(ev);
        if (!def.errores) for (const a of args) if (esErr(a)) return a;
        return def.fn(args, ctx, this, n.args);
      }
    }
    return E.VALOR;
  }
}

export const esFormula = (v) => typeof v === "string" && v.length > 1 && v[0] === "=";

// ---------- operadores (con matrices: =SUMAPRODUCTO((A1:A3>1)*B1:B3)) ----------
function aplicar(v, fn) {
  if (v instanceof Rango || esMatriz(v)) { const m = comoMatriz(v); return esErr(m) ? m : m.map((fila) => fila.map(fn)); }
  return fn(v);
}
function comparar(a, b) {
  const tipo = (x) => (x === null ? 0 : typeof x === "number" ? 1 : typeof x === "string" ? 2 : 3);
  if (a === null) a = typeof b === "string" ? "" : typeof b === "boolean" ? false : 0;
  if (b === null) b = typeof a === "string" ? "" : typeof a === "boolean" ? false : 0;
  const ta = tipo(a), tb = tipo(b);
  if (ta !== tb) return ta - tb;
  if (ta === 2) { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; }
  if (ta === 3) return (a ? 1 : 0) - (b ? 1 : 0);
  return a < b ? -1 : a > b ? 1 : 0;
}
function operar1(op, a, b) {
  if (esErr(a)) return a;
  if (esErr(b)) return b;
  if (op === "&") { const x = aTexto(a), y = aTexto(b); return esErr(x) ? x : esErr(y) ? y : x + y; }
  if (op === "=" || op === "<>" || op === "<" || op === ">" || op === "<=" || op === ">=") {
    const r = comparar(a, b);
    return op === "=" ? r === 0 : op === "<>" ? r !== 0 : op === "<" ? r < 0 : op === ">" ? r > 0 : op === "<=" ? r <= 0 : r >= 0;
  }
  const x = aNumero(a), y = aNumero(b);
  if (esErr(x)) return x;
  if (esErr(y)) return y;
  switch (op) {
    case "+": return x + y;
    case "-": return x - y;
    case "*": return x * y;
    case "/": return y === 0 ? E.DIV0 : x / y;
    case "^": { const r = Math.pow(x, y); return Number.isFinite(r) ? r : E.NUM; }
  }
  return E.VALOR;
}
function operar(op, a, b) {
  const ma = a instanceof Rango || esMatriz(a), mb = b instanceof Rango || esMatriz(b);
  if (!ma && !mb) return operar1(op, a, b);
  const A = ma ? comoMatriz(a) : null, B = mb ? comoMatriz(b) : null;
  if (esErr(A)) return A;
  if (esErr(B)) return B;
  const filas = Math.max(A?.length || 1, B?.length || 1), cols = Math.max(A?.[0]?.length || 1, B?.[0]?.length || 1);
  const toma = (M, x, i, j) => (M ? (M[M.length === 1 ? 0 : i]?.[M[0].length === 1 ? 0 : j] ?? E.ND) : x);
  const out = [];
  for (let i = 0; i < filas; i++) { const fila = []; for (let j = 0; j < cols; j++) fila.push(operar1(op, toma(A, a, i, j), toma(B, b, i, j))); out.push(fila); }
  return out;
}

// =====================================================================
//  funciones
// =====================================================================
const EN_ES = Object.fromEntries(Object.entries(NOMBRES).map(([es, en]) => [en, es]));

// Todos los valores de los argumentos, aplanados. En los rangos solo cuentan los números (como Excel);
// escritos a mano también valen textos con número y lógicos.
function numeros(args, { error = true } = {}) {
  const out = [];
  for (const a of args) {
    if (a instanceof Rango || esMatriz(a)) {
      const recoge = (v) => { if (typeof v === "number") out.push(v); else if (esErr(v) && error) throw v; };
      if (a instanceof Rango) a.cadaUna(recoge); else a.flat().forEach(recoge);
    } else if (a === null) continue;
    else {
      const n = aNumero(a);
      if (esErr(n)) throw n;
      out.push(n);
    }
  }
  return out;
}
function todos(args) {
  const out = [];
  for (const a of args) {
    if (a instanceof Rango) { for (let i = 0; i < a.filas; i++) for (let j = 0; j < a.cols; j++) out.push(a.valor(i, j)); }
    else if (esMatriz(a)) out.push(...a.flat());
    else out.push(a);
  }
  return out;
}
const seguro = (fn) => (...x) => { try { return fn(...x); } catch (e) { if (e instanceof Err) return e; throw e; } };
const n1 = (fn) => seguro((args) => { const x = aNumero(args[0]); return esErr(x) ? x : fn(x, args); });
const num = (v, def) => (v === null || v === undefined ? def : aNumero(v));
const lista = (v) => (v instanceof Rango ? v : esMatriz(v) ? v : [[v]]);
const dim = (v) => (v instanceof Rango ? [v.filas, v.cols] : esMatriz(v) ? [v.length, v[0]?.length || 0] : [1, 1]);
const en = (v, i, j) => (v instanceof Rango ? v.valor(i, j) : esMatriz(v) ? (v[i]?.[j] ?? null) : v);

// Criterios de CONTAR.SI y compañía: 5, ">3", "<>x", "a*", "=", "<>"
function criterio(c) {
  c = escalar(c);
  if (typeof c === "number" || typeof c === "boolean") return (v) => v === c || (typeof c === "number" && typeof v === "string" && numeroDeTexto(v) === c);
  const t = c === null ? "" : String(c);
  const m = /^(<=|>=|<>|=|<|>)?(.*)$/s.exec(t);
  const op = m[1] || "=", resto = m[2];
  const n = numeroDeTexto(resto);
  const bool = { VERDADERO: true, FALSO: false }[resto.toUpperCase()];
  if (n !== null) {
    return (v) => {
      if (typeof v !== "number") return op === "<>";
      return op === "=" ? v === n : op === "<>" ? v !== n : op === "<" ? v < n : op === ">" ? v > n : op === "<=" ? v <= n : v >= n;
    };
  }
  if (bool !== undefined) return (v) => (op === "<>" ? v !== bool : v === bool);
  if (resto === "") return (v) => (op === "<>" ? v !== null && v !== "" : op === "=" ? v === null || v === "" : false);
  const comodin = /[*?]/.test(resto);
  const re = comodin ? new RegExp("^" + resto.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/~\*/g, "\u0001").replace(/~\?/g, "\u0002").replace(/\*/g, ".*").replace(/\?/g, ".").replace(/\u0001/g, "\\*").replace(/\u0002/g, "\\?") + "$", "is") : null;
  const bajo = resto.toLowerCase();
  return (v) => {
    if (typeof v !== "string") return op === "<>";
    const s = v.toLowerCase();
    const igual = re ? re.test(v) : s === bajo;
    if (op === "=") return igual;
    if (op === "<>") return !igual;
    return op === "<" ? s < bajo : op === ">" ? s > bajo : op === "<=" ? s <= bajo : s >= bajo;
  };
}
function conjunto(args, desde) {
  // pares (rango; criterio) desde el índice «desde»
  const pares = [];
  for (let i = desde; i < args.length; i += 2) pares.push([args[i], criterio(args[i + 1])]);
  const [filas, cols] = dim(pares[0][0]);
  for (const [r] of pares) { const [f, c] = dim(r); if (f !== filas || c !== cols) throw E.VALOR; }
  return { filas, cols, pasa: (i, j) => pares.every(([r, p]) => p(en(r, i, j))) };
}

function buscarExacto(valor, obtener, largo) {
  const p = criterio(typeof valor === "string" ? (/^[<>=]/.test(valor) ? "=" + valor : valor) : valor);
  for (let i = 0; i < largo; i++) { const v = obtener(i); if (typeof valor === "string" ? p(v) : comparar(v, valor) === 0) return i; }
  return -1;
}
function buscarAprox(valor, obtener, largo, orden = 1) {
  // búsqueda binaria como Excel: el último que no se pasa
  let lo = 0, hi = largo - 1, res = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = obtener(mid);
    const c = v === null ? -1 : comparar(v, valor) * orden;
    if (c <= 0) { res = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return res;
}

const redondeo = (x, d, modo) => {
  const f = Math.pow(10, d);
  const y = x * f;
  const r = modo === "mas" ? Math.sign(y) * Math.ceil(Math.abs(y) - 1e-9) : modo === "menos" ? Math.sign(y) * Math.floor(Math.abs(y) + 1e-9) : Math.sign(y) * Math.round(Math.abs(y) + 1e-9);
  return r / f;
};
const DIAS_SEMANA = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export const FUNCIONES = {
  // ---- matemáticas ----
  SUMA: { rangos: true, min: 1, fn: seguro((a) => numeros(a).reduce((s, x) => s + x, 0)) },
  PROMEDIO: { rangos: true, min: 1, fn: seguro((a) => { const n = numeros(a); return n.length ? n.reduce((s, x) => s + x, 0) / n.length : E.DIV0; }) },
  CONTAR: { rangos: true, min: 1, fn: seguro((a) => numeros(a, { error: false }).length) },
  CONTARA: { rangos: true, min: 1, errores: true, fn: (a) => todos(a).filter((v) => v !== null && v !== "").length },
  "CONTAR.BLANCO": { min: 1, max: 1, fn: (a) => todos(a).filter((v) => v === null || v === "").length },
  MAX: { rangos: true, min: 1, fn: seguro((a) => { const n = numeros(a); return n.length ? Math.max(...n) : 0; }) },
  MIN: { rangos: true, min: 1, fn: seguro((a) => { const n = numeros(a); return n.length ? Math.min(...n) : 0; }) },
  PRODUCTO: { rangos: true, min: 1, fn: seguro((a) => numeros(a).reduce((s, x) => s * x, 1)) },
  MEDIANA: { rangos: true, min: 1, fn: seguro((a) => { const n = numeros(a).sort((x, y) => x - y); if (!n.length) return E.NUM; const m = n.length >> 1; return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2; }) },
  MODA: { rangos: true, min: 1, fn: seguro((a) => { const n = numeros(a); const cuenta = new Map(); let mejor = E.ND, max = 1; for (const x of n) { const k = (cuenta.get(x) || 0) + 1; cuenta.set(x, k); if (k > max) { max = k; mejor = x; } } return mejor; }) },
  DESVEST: { rangos: true, min: 1, fn: seguro((a) => varianza(numeros(a), 1, true)) },
  DESVESTP: { rangos: true, min: 1, fn: seguro((a) => varianza(numeros(a), 0, true)) },
  VAR: { rangos: true, min: 1, fn: seguro((a) => varianza(numeros(a), 1, false)) },
  VARP: { rangos: true, min: 1, fn: seguro((a) => varianza(numeros(a), 0, false)) },
  "K.ESIMO.MAYOR": { min: 2, max: 2, fn: seguro((a) => { const n = numeros([a[0]]).sort((x, y) => y - x); const k = aNumero(a[1]); return k >= 1 && k <= n.length ? n[Math.ceil(k) - 1] : E.NUM; }) },
  "K.ESIMO.MENOR": { min: 2, max: 2, fn: seguro((a) => { const n = numeros([a[0]]).sort((x, y) => x - y); const k = aNumero(a[1]); return k >= 1 && k <= n.length ? n[Math.ceil(k) - 1] : E.NUM; }) },
  JERARQUIA: { min: 2, max: 3, fn: seguro((a) => { const x = aNumero(a[0]); if (esErr(x)) return x; const n = numeros([a[1]]); const asc = a[2] !== undefined && aBool(a[2]) === true; if (!n.includes(x)) return E.ND; return 1 + n.filter((y) => (asc ? y < x : y > x)).length; }) },
  ABS: { min: 1, max: 1, fn: n1(Math.abs) },
  RAIZ: { min: 1, max: 1, fn: n1((x) => (x < 0 ? E.NUM : Math.sqrt(x))) },
  POTENCIA: { min: 2, max: 2, fn: (a) => operar1("^", a[0], a[1]) },
  RESIDUO: { min: 2, max: 2, fn: seguro((a) => { const x = aNumero(a[0]), y = aNumero(a[1]); if (esErr(x)) return x; if (esErr(y)) return y; return y === 0 ? E.DIV0 : x - y * Math.floor(x / y); }) },
  COCIENTE: { min: 2, max: 2, fn: seguro((a) => { const x = aNumero(a[0]), y = aNumero(a[1]); if (esErr(x)) return x; if (esErr(y)) return y; return y === 0 ? E.DIV0 : Math.trunc(x / y); }) },
  ENTERO: { min: 1, max: 1, fn: n1(Math.floor) },
  TRUNCAR: { min: 1, max: 2, fn: seguro((a) => { const x = aNumero(a[0]); const d = num(a[1], 0); if (esErr(x)) return x; return redondeo(x, d, "menos"); }) },
  REDONDEAR: { min: 2, max: 2, fn: seguro((a) => { const x = aNumero(a[0]), d = aNumero(a[1]); if (esErr(x)) return x; if (esErr(d)) return d; return redondeo(x, Math.trunc(d)); }) },
  "REDONDEAR.MAS": { min: 2, max: 2, fn: seguro((a) => { const x = aNumero(a[0]), d = aNumero(a[1]); if (esErr(x)) return x; return redondeo(x, Math.trunc(d), "mas"); }) },
  "REDONDEAR.MENOS": { min: 2, max: 2, fn: seguro((a) => { const x = aNumero(a[0]), d = aNumero(a[1]); if (esErr(x)) return x; return redondeo(x, Math.trunc(d), "menos"); }) },
  "MULTIPLO.SUPERIOR": { min: 1, max: 2, fn: seguro((a) => { const x = aNumero(a[0]), m = num(a[1], 1); if (esErr(x)) return x; return m === 0 ? 0 : Math.ceil(x / m - 1e-12) * m; }) },
  "MULTIPLO.INFERIOR": { min: 1, max: 2, fn: seguro((a) => { const x = aNumero(a[0]), m = num(a[1], 1); if (esErr(x)) return x; return m === 0 ? E.DIV0 : Math.floor(x / m + 1e-12) * m; }) },
  SIGNO: { min: 1, max: 1, fn: n1(Math.sign) },
  PI: { min: 0, max: 0, fn: () => Math.PI },
  EXP: { min: 1, max: 1, fn: n1(Math.exp) },
  LN: { min: 1, max: 1, fn: n1((x) => (x <= 0 ? E.NUM : Math.log(x))) },
  LOG10: { min: 1, max: 1, fn: n1((x) => (x <= 0 ? E.NUM : Math.log10(x))) },
  LOG: { min: 1, max: 2, fn: seguro((a) => { const x = aNumero(a[0]), b = num(a[1], 10); if (esErr(x)) return x; return x <= 0 || b <= 0 || b === 1 ? E.NUM : Math.log(x) / Math.log(b); }) },
  "M.C.D": { rangos: true, min: 1, fn: seguro((a) => numeros(a).map(Math.trunc).reduce((x, y) => { while (y) [x, y] = [y, x % y]; return Math.abs(x); }, 0)) },
  "M.C.M": { rangos: true, min: 1, fn: seguro((a) => numeros(a).map(Math.trunc).reduce((x, y) => { if (!x || !y) return 0; let p = x, q = y; while (q) [p, q] = [q, p % q]; return Math.abs(x * y) / p; }, 1)) },
  ALEATORIO: { min: 0, max: 0, volatil: true, fn: () => Math.random() },
  "ALEATORIO.ENTRE": { min: 2, max: 2, volatil: true, fn: seguro((a) => { const x = Math.ceil(aNumero(a[0])), y = Math.floor(aNumero(a[1])); return y < x ? E.NUM : x + Math.floor(Math.random() * (y - x + 1)); }) },
  SUMAPRODUCTO: { min: 1, fn: seguro((a) => {
    const ms = a.map(comoMatriz);
    for (const m of ms) if (esErr(m)) return m;
    const f = ms[0].length, c = ms[0][0]?.length || 0;
    if (ms.some((m) => m.length !== f || (m[0]?.length || 0) !== c)) return E.VALOR;
    let s = 0;
    for (let i = 0; i < f; i++) for (let j = 0; j < c; j++) {
      let p = 1;
      for (const m of ms) { const v = m[i][j]; if (esErr(v)) throw v; p *= typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : 0; }
      s += p;
    }
    return s;
  }) },

  // ---- condicionales ----
  "SUMAR.SI": { min: 2, max: 3, fn: seguro((a) => { const p = criterio(a[1]); const [f, c] = dim(a[0]); const suma = a[2] ?? a[0]; let s = 0; for (let i = 0; i < f; i++) for (let j = 0; j < c; j++) if (p(en(a[0], i, j))) { const v = en(suma, i, j); if (typeof v === "number") s += v; } return s; }) },
  "CONTAR.SI": { min: 2, max: 2, fn: seguro((a) => { const p = criterio(a[1]); const [f, c] = dim(a[0]); let n = 0; for (let i = 0; i < f; i++) for (let j = 0; j < c; j++) if (p(en(a[0], i, j))) n++; return n; }) },
  "PROMEDIO.SI": { min: 2, max: 3, fn: seguro((a) => { const p = criterio(a[1]); const [f, c] = dim(a[0]); const r = a[2] ?? a[0]; let s = 0, n = 0; for (let i = 0; i < f; i++) for (let j = 0; j < c; j++) if (p(en(a[0], i, j))) { const v = en(r, i, j); if (typeof v === "number") { s += v; n++; } } return n ? s / n : E.DIV0; }) },
  "SUMAR.SI.CONJUNTO": { min: 3, fn: seguro((a) => { if (a.length % 2 === 0) return E.VALOR; const k = conjunto(a, 1); let s = 0; for (let i = 0; i < k.filas; i++) for (let j = 0; j < k.cols; j++) if (k.pasa(i, j)) { const v = en(a[0], i, j); if (typeof v === "number") s += v; } return s; }) },
  "CONTAR.SI.CONJUNTO": { min: 2, fn: seguro((a) => { if (a.length % 2) return E.VALOR; const k = conjunto(a, 0); let n = 0; for (let i = 0; i < k.filas; i++) for (let j = 0; j < k.cols; j++) if (k.pasa(i, j)) n++; return n; }) },
  "PROMEDIO.SI.CONJUNTO": { min: 3, fn: seguro((a) => { if (a.length % 2 === 0) return E.VALOR; const k = conjunto(a, 1); let s = 0, n = 0; for (let i = 0; i < k.filas; i++) for (let j = 0; j < k.cols; j++) if (k.pasa(i, j)) { const v = en(a[0], i, j); if (typeof v === "number") { s += v; n++; } } return n ? s / n : E.DIV0; }) },
  "MAX.SI.CONJUNTO": { min: 3, fn: seguro((a) => { if (a.length % 2 === 0) return E.VALOR; const k = conjunto(a, 1); let m = null; for (let i = 0; i < k.filas; i++) for (let j = 0; j < k.cols; j++) if (k.pasa(i, j)) { const v = en(a[0], i, j); if (typeof v === "number" && (m === null || v > m)) m = v; } return m ?? 0; }) },
  "MIN.SI.CONJUNTO": { min: 3, fn: seguro((a) => { if (a.length % 2 === 0) return E.VALOR; const k = conjunto(a, 1); let m = null; for (let i = 0; i < k.filas; i++) for (let j = 0; j < k.cols; j++) if (k.pasa(i, j)) { const v = en(a[0], i, j); if (typeof v === "number" && (m === null || v < m)) m = v; } return m ?? 0; }) },

  // ---- lógicas ----
  SI: { min: 1, max: 3, perezosa: true, fn: (a, ev) => { const c = aBool(ev(a[0])); if (esErr(c)) return c; const rama = c ? a[1] : a[2]; if (!rama || rama.t === "vacio") return c ? (a[1] ? 0 : true) : (a[2] ? 0 : false); return ev(rama); } },
  "SI.CONJUNTO": { min: 2, perezosa: true, fn: (a, ev) => { for (let i = 0; i + 1 < a.length; i += 2) { const c = aBool(ev(a[i])); if (esErr(c)) return c; if (c) return ev(a[i + 1]); } return E.ND; } },
  "SI.ERROR": { min: 2, max: 2, perezosa: true, fn: (a, ev) => { const v = escalar(ev(a[0])); return esErr(v) ? ev(a[1]) : v; } },
  "SI.ND": { min: 2, max: 2, perezosa: true, fn: (a, ev) => { const v = escalar(ev(a[0])); return v === E.ND ? ev(a[1]) : v; } },
  Y: { rangos: true, min: 1, fn: seguro((a) => { for (const v of todos(a)) { if (v === null || typeof v === "string") continue; const b = aBool(v); if (esErr(b)) return b; if (!b) return false; } return true; }) },
  O: { rangos: true, min: 1, fn: seguro((a) => { let r = false; for (const v of todos(a)) { if (v === null || typeof v === "string") continue; const b = aBool(v); if (esErr(b)) return b; if (b) r = true; } return r; }) },
  XO: { rangos: true, min: 1, fn: seguro((a) => { let r = false; for (const v of todos(a)) { if (v === null || typeof v === "string") continue; const b = aBool(v); if (esErr(b)) return b; if (b) r = !r; } return r; }) },
  NO: { min: 1, max: 1, fn: (a) => { const b = aBool(a[0]); return esErr(b) ? b : !b; } },
  VERDADERO: { min: 0, max: 0, fn: () => true },
  FALSO: { min: 0, max: 0, fn: () => false },
  CAMBIAR: { min: 3, perezosa: true, fn: (a, ev) => { const v = escalar(ev(a[0])); if (esErr(v)) return v; let i = 1; for (; i + 1 < a.length; i += 2) if (comparar(escalar(ev(a[i])), v) === 0) return ev(a[i + 1]); return i < a.length ? ev(a[i]) : E.ND; } },
  ELEGIR: { min: 2, perezosa: true, fn: (a, ev) => { const i = aNumero(ev(a[0])); if (esErr(i)) return i; const k = Math.trunc(i); return k >= 1 && k < a.length ? ev(a[k]) : E.VALOR; } },

  // ---- búsqueda ----
  BUSCARV: { min: 3, max: 4, fn: seguro((a) => {
    const t = lista(a[1]); const [f, c] = dim(t); const col = Math.trunc(aNumero(a[2]));
    if (col < 1 || col > c) return col < 1 ? E.VALOR : E.REF;
    const aprox = a[3] === undefined || a[3] === null ? true : aBool(a[3]);
    const i = aprox ? buscarAprox(escalar(a[0]), (k) => en(t, k, 0), f) : buscarExacto(escalar(a[0]), (k) => en(t, k, 0), f);
    return i < 0 ? E.ND : en(t, i, col - 1);
  }) },
  BUSCARH: { min: 3, max: 4, fn: seguro((a) => {
    const t = lista(a[1]); const [f, c] = dim(t); const fila = Math.trunc(aNumero(a[2]));
    if (fila < 1 || fila > f) return fila < 1 ? E.VALOR : E.REF;
    const aprox = a[3] === undefined || a[3] === null ? true : aBool(a[3]);
    const j = aprox ? buscarAprox(escalar(a[0]), (k) => en(t, 0, k), c) : buscarExacto(escalar(a[0]), (k) => en(t, 0, k), c);
    return j < 0 ? E.ND : en(t, fila - 1, j);
  }) },
  BUSCARX: { min: 3, max: 6, fn: seguro((a) => {
    const [fb, cb] = dim(a[1]); const vertical = cb === 1;
    const largo = vertical ? fb : cb;
    const get = (k) => (vertical ? en(a[1], k, 0) : en(a[1], 0, k));
    const modo = a[4] === undefined || a[4] === null ? 0 : aNumero(a[4]);
    let i = buscarExacto(escalar(a[0]), get, largo);
    if (i < 0 && (modo === -1 || modo === 1)) {
      let mejor = -1;
      for (let k = 0; k < largo; k++) { const v = get(k); if (typeof v !== typeof escalar(a[0])) continue; const c = comparar(v, escalar(a[0])); if (modo === -1 ? c < 0 && (mejor < 0 || comparar(v, get(mejor)) > 0) : c > 0 && (mejor < 0 || comparar(v, get(mejor)) < 0)) mejor = k; }
      i = mejor;
    }
    if (i < 0) return a[3] !== undefined && a[3] !== null ? a[3] : E.ND;
    return vertical ? en(a[2], i, 0) : en(a[2], 0, i);
  }) },
  BUSCAR: { min: 2, max: 3, fn: seguro((a) => { const [f, c] = dim(a[1]); const vertical = f >= c; const largo = vertical ? f : c; const get = (k) => (vertical ? en(a[1], k, 0) : en(a[1], 0, k)); const i = buscarAprox(escalar(a[0]), get, largo); if (i < 0) return E.ND; const r = a[2] ?? a[1]; const [rf] = dim(r); return rf > 1 ? en(r, i, 0) : en(r, 0, i); }) },
  COINCIDIR: { min: 2, max: 3, fn: seguro((a) => {
    const [f, c] = dim(a[1]); const vertical = c === 1; const largo = vertical ? f : c;
    const get = (k) => (vertical ? en(a[1], k, 0) : en(a[1], 0, k));
    const tipo = a[2] === undefined || a[2] === null ? 1 : aNumero(a[2]);
    const i = tipo === 0 ? buscarExacto(escalar(a[0]), get, largo) : buscarAprox(escalar(a[0]), get, largo, tipo < 0 ? -1 : 1);
    return i < 0 ? E.ND : i + 1;
  }) },
  INDICE: { min: 2, max: 3, fn: seguro((a) => {
    const [f, c] = dim(a[0]); let i = Math.trunc(aNumero(a[1])); let j = a[2] === undefined || a[2] === null ? 0 : Math.trunc(aNumero(a[2]));
    if (f === 1 && a[2] === undefined) { j = i; i = 1; }
    if (i < 0 || j < 0 || i > f || j > c) return E.REF;
    return en(a[0], Math.max(i, 1) - 1, Math.max(j, 1) - 1);
  }) },
  FILA: { min: 0, max: 1, fn: (a, ctx, l, nodos) => (nodos[0]?.t === "ref" ? nodos[0].f1 + 1 : ctx.f + 1) },
  COLUMNA: { min: 0, max: 1, fn: (a, ctx, l, nodos) => (nodos[0]?.t === "ref" ? nodos[0].c1 + 1 : ctx.c + 1) },
  FILAS: { min: 1, max: 1, fn: (a, ctx, l, nodos) => (nodos[0]?.t === "ref" ? nodos[0].f2 - nodos[0].f1 + 1 : dim(a[0])[0]) },
  COLUMNAS: { min: 1, max: 1, fn: (a, ctx, l, nodos) => (nodos[0]?.t === "ref" ? nodos[0].c2 - nodos[0].c1 + 1 : dim(a[0])[1]) },

  // ---- texto ----
  CONCATENAR: { min: 1, fn: seguro((a) => a.map((v) => { const t = aTexto(v); if (esErr(t)) throw t; return t; }).join("")) },
  CONCAT: { rangos: true, min: 1, fn: seguro((a) => todos(a).map((v) => { const t = aTexto(v); if (esErr(t)) throw t; return t; }).join("")) },
  UNIRCADENAS: { min: 3, fn: seguro((a) => { const sep = aTexto(a[0]); const omitir = aBool(a[1]); const partes = todos(a.slice(2)).map((v) => { const t = aTexto(v); if (esErr(t)) throw t; return t; }); return (omitir ? partes.filter((t) => t !== "") : partes).join(sep); }) },
  IZQUIERDA: { min: 1, max: 2, fn: seguro((a) => { const t = aTexto(a[0]); const n = num(a[1], 1); return n < 0 ? E.VALOR : [...t].slice(0, n).join(""); }) },
  DERECHA: { min: 1, max: 2, fn: seguro((a) => { const t = [...aTexto(a[0])]; const n = num(a[1], 1); return n < 0 ? E.VALOR : n === 0 ? "" : t.slice(-n).join(""); }) },
  EXTRAE: { min: 3, max: 3, fn: seguro((a) => { const t = [...aTexto(a[0])]; const i = aNumero(a[1]), n = aNumero(a[2]); return i < 1 || n < 0 ? E.VALOR : t.slice(i - 1, i - 1 + n).join(""); }) },
  LARGO: { min: 1, max: 1, fn: (a) => { const t = aTexto(a[0]); return esErr(t) ? t : [...t].length; } },
  MAYUSC: { min: 1, max: 1, fn: (a) => { const t = aTexto(a[0]); return esErr(t) ? t : t.toLocaleUpperCase("es"); } },
  MINUSC: { min: 1, max: 1, fn: (a) => { const t = aTexto(a[0]); return esErr(t) ? t : t.toLocaleLowerCase("es"); } },
  NOMPROPIO: { min: 1, max: 1, fn: (a) => { const t = aTexto(a[0]); return esErr(t) ? t : t.toLocaleLowerCase("es").replace(/(^|[^\p{L}])(\p{L})/gu, (m, p, l) => p + l.toLocaleUpperCase("es")); } },
  ESPACIOS: { min: 1, max: 1, fn: (a) => { const t = aTexto(a[0]); return esErr(t) ? t : t.replace(/ +/g, " ").trim(); } },
  SUSTITUIR: { min: 3, max: 4, fn: seguro((a) => { const t = aTexto(a[0]), viejo = aTexto(a[1]), nuevo = aTexto(a[2]); if (!viejo) return t; if (a[3] === undefined) return t.split(viejo).join(nuevo); const n = aNumero(a[3]); let k = 0; return t.replace(new RegExp(viejo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), (m) => (++k === n ? nuevo : m)); }) },
  REEMPLAZAR: { min: 4, max: 4, fn: seguro((a) => { const t = [...aTexto(a[0])]; const i = aNumero(a[1]), n = aNumero(a[2]); if (i < 1 || n < 0) return E.VALOR; t.splice(i - 1, n, aTexto(a[3])); return t.join(""); }) },
  ENCONTRAR: { min: 2, max: 3, fn: seguro((a) => { const que = aTexto(a[0]), donde = aTexto(a[1]); const desde = num(a[2], 1); const i = donde.indexOf(que, desde - 1); return i < 0 || desde < 1 ? E.VALOR : i + 1; }) },
  HALLAR: { min: 2, max: 3, fn: seguro((a) => {
    const que = aTexto(a[0]), donde = aTexto(a[1]); const desde = num(a[2], 1);
    const re = new RegExp(que.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, "."), "i");
    const m = re.exec(donde.slice(desde - 1));
    return m ? m.index + desde : E.VALOR;
  }) },
  TEXTO: { min: 2, max: 2, fn: seguro((a) => { const x = escalar(a[0]); const fmt = codigoDeEspanol(aTexto(a[1])); if (typeof x !== "number") { const n = numeroDeTexto(x); if (n === null) return aTexto(x); return formatoExcel(n, fmt); } return formatoExcel(x, fmt); }) },
  VALOR: { min: 1, max: 1, fn: (a) => { const v = escalar(a[0]); if (typeof v === "number") return v; const n = numeroDeTexto(aTexto(v)); return n === null ? E.VALOR : n; } },
  REPETIR: { min: 2, max: 2, fn: seguro((a) => { const n = Math.trunc(aNumero(a[1])); return n < 0 || n > 32767 ? E.VALOR : aTexto(a[0]).repeat(n); }) },
  IGUAL: { min: 2, max: 2, fn: (a) => aTexto(a[0]) === aTexto(a[1]) },
  CARACTER: { min: 1, max: 1, fn: n1((x) => (x < 1 || x > 255 ? E.VALOR : String.fromCharCode(x))) },
  CODIGO: { min: 1, max: 1, fn: (a) => { const t = aTexto(a[0]); return esErr(t) ? t : t ? t.charCodeAt(0) : E.VALOR; } },

  // ---- fecha y hora ----
  HOY: { min: 0, max: 0, volatil: true, fn: () => hoySerial() },
  AHORA: { min: 0, max: 0, volatil: true, fn: () => ahoraSerial() },
  FECHA: { min: 3, max: 3, fn: seguro((a) => { const [y, m, d] = a.map((v) => Math.trunc(aNumero(v))); const año = y < 1900 ? y + 1900 : y; const s = Math.round((Date.UTC(año, m - 1, d) - ORIGEN) / DIA); return s < 0 ? E.NUM : s; }) },
  NSHORA: { min: 3, max: 3, fn: seguro((a) => { const [h, m, s] = a.map((v) => aNumero(v)); return ((h * 3600 + m * 60 + s) / 86400) % 1; }) },
  AÑO: { min: 1, max: 1, fn: n1((x) => fechaDe(x).getUTCFullYear()) },
  MES: { min: 1, max: 1, fn: n1((x) => fechaDe(x).getUTCMonth() + 1) },
  DIA: { min: 1, max: 1, fn: n1((x) => fechaDe(x).getUTCDate()) },
  HORA: { min: 1, max: 1, fn: n1((x) => Math.floor(((x % 1) * 24) + 1e-9)) },
  MINUTO: { min: 1, max: 1, fn: n1((x) => Math.floor(((x % 1) * 1440 + 1e-9) % 60)) },
  SEGUNDO: { min: 1, max: 1, fn: n1((x) => Math.round((x % 1) * 86400) % 60) },
  DIASEM: { min: 1, max: 2, fn: seguro((a) => { const d = fechaDe(aNumero(a[0])).getUTCDay(); const tipo = num(a[1], 1); return tipo === 2 ? ((d + 6) % 7) + 1 : tipo === 3 ? (d + 6) % 7 : d + 1; }) },
  "NUM.DE.SEMANA": { min: 1, max: 2, fn: seguro((a) => { const x = aNumero(a[0]); const d = fechaDe(x); const inicio = serialDe(d.getUTCFullYear(), 1, 1); const tipo = num(a[1], 1); const dsem = fechaDe(inicio).getUTCDay(); const desfase = tipo === 2 ? (dsem + 6) % 7 : dsem; return Math.floor((x - inicio + desfase) / 7) + 1; }) },
  DIAS: { min: 2, max: 2, fn: seguro((a) => Math.trunc(aNumero(a[0])) - Math.trunc(aNumero(a[1]))) },
  "FECHA.MES": { min: 2, max: 2, fn: seguro((a) => { const d = fechaDe(aNumero(a[0])); const m = Math.trunc(aNumero(a[1])); const nueva = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m, 1)); const ultimo = new Date(Date.UTC(nueva.getUTCFullYear(), nueva.getUTCMonth() + 1, 0)).getUTCDate(); return serialDe(nueva.getUTCFullYear(), nueva.getUTCMonth() + 1, Math.min(d.getUTCDate(), ultimo)); }) },
  "FIN.MES": { min: 2, max: 2, fn: seguro((a) => { const d = fechaDe(aNumero(a[0])); const m = Math.trunc(aNumero(a[1])); return Math.round((Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m + 1, 0) - ORIGEN) / DIA); }) },
  "DIAS.LAB": { min: 2, max: 3, fn: seguro((a) => {
    let x = Math.trunc(aNumero(a[0])), y = Math.trunc(aNumero(a[1])); const signo = x <= y ? 1 : -1; if (signo < 0) [x, y] = [y, x];
    const fiestas = new Set(a[2] !== undefined ? numeros([a[2]]).map(Math.trunc) : []);
    let n = 0; for (let s = x; s <= y; s++) { const d = fechaDe(s).getUTCDay(); if (d !== 0 && d !== 6 && !fiestas.has(s)) n++; }
    return n * signo;
  }) },
  SIFECHA: { min: 3, max: 3, fn: seguro((a) => {
    const x = Math.trunc(aNumero(a[0])), y = Math.trunc(aNumero(a[1])); if (y < x) return E.NUM;
    const d1 = fechaDe(x), d2 = fechaDe(y); const u = aTexto(a[2]).toUpperCase();
    let meses = (d2.getUTCFullYear() - d1.getUTCFullYear()) * 12 + d2.getUTCMonth() - d1.getUTCMonth(); if (d2.getUTCDate() < d1.getUTCDate()) meses--;
    if (u === "D") return y - x; if (u === "M") return meses; if (u === "Y" || u === "A") return Math.floor(meses / 12);
    if (u === "YM" || u === "AM") return meses % 12;
    if (u === "MD") { const base = new Date(Date.UTC(d2.getUTCFullYear(), d2.getUTCMonth() - (d2.getUTCDate() < d1.getUTCDate() ? 1 : 0), d1.getUTCDate())); return Math.round((d2 - base) / DIA); }
    return E.NUM;
  }) },

  // ---- información ----
  ESBLANCO: { min: 1, max: 1, errores: true, fn: (a) => escalar(a[0]) === null },
  ESNUMERO: { min: 1, max: 1, errores: true, fn: (a) => typeof escalar(a[0]) === "number" },
  ESTEXTO: { min: 1, max: 1, errores: true, fn: (a) => typeof escalar(a[0]) === "string" },
  ESLOGICO: { min: 1, max: 1, errores: true, fn: (a) => typeof escalar(a[0]) === "boolean" },
  ESERROR: { min: 1, max: 1, errores: true, fn: (a) => esErr(escalar(a[0])) },
  ESNOD: { min: 1, max: 1, errores: true, fn: (a) => escalar(a[0]) === E.ND },
  NOD: { min: 0, max: 0, fn: () => E.ND },

  // ---- finanzas ----
  PAGO: { min: 3, max: 5, fn: seguro((a) => { const r = aNumero(a[0]), n = aNumero(a[1]), va = aNumero(a[2]), vf = num(a[3], 0), tipo = num(a[4], 0); if (r === 0) return -(va + vf) / n; const p = Math.pow(1 + r, n); return -(r * (vf + p * va)) / ((1 + r * tipo) * (p - 1)); }) },
  VF: { min: 3, max: 5, fn: seguro((a) => { const r = aNumero(a[0]), n = aNumero(a[1]), pago = aNumero(a[2]), va = num(a[3], 0), tipo = num(a[4], 0); if (r === 0) return -(va + pago * n); const p = Math.pow(1 + r, n); return -(va * p + pago * (1 + r * tipo) * (p - 1) / r); }) },
  VA: { min: 3, max: 5, fn: seguro((a) => { const r = aNumero(a[0]), n = aNumero(a[1]), pago = aNumero(a[2]), vf = num(a[3], 0), tipo = num(a[4], 0); if (r === 0) return -(vf + pago * n); const p = Math.pow(1 + r, n); return -(vf + pago * (1 + r * tipo) * (p - 1) / r) / p; }) },
  VNA: { rangos: true, min: 2, fn: seguro((a) => { const r = aNumero(a[0]); return numeros(a.slice(1)).reduce((s, x, i) => s + x / Math.pow(1 + r, i + 1), 0); }) },
};

function varianza(n, menos, raiz) {
  if (n.length - menos <= 0) return E.DIV0;
  const media = n.reduce((s, x) => s + x, 0) / n.length;
  const v = n.reduce((s, x) => s + (x - media) ** 2, 0) / (n.length - menos);
  return raiz ? Math.sqrt(v) : v;
}

// Ayuda de cada función para el autocompletado: [argumentos, qué hace]
export const AYUDA = {
  SUMA: ["número1; [número2]; …", "Suma los números"], PROMEDIO: ["número1; [número2]; …", "La media de los números"],
  CONTAR: ["valor1; [valor2]; …", "Cuántas celdas tienen números"], CONTARA: ["valor1; [valor2]; …", "Cuántas celdas no están vacías"],
  "CONTAR.BLANCO": ["rango", "Cuántas celdas están vacías"], MAX: ["número1; …", "El mayor"], MIN: ["número1; …", "El menor"],
  SI: ["prueba; si_verdadero; [si_falso]", "Un valor u otro según la prueba"], "SI.ERROR": ["valor; si_error", "Otro valor si da error"],
  "SI.CONJUNTO": ["prueba1; valor1; …", "El valor de la primera prueba que se cumple"], "SI.ND": ["valor; si_nd", "Otro valor si da #N/D"],
  Y: ["lógico1; …", "VERDADERO si todas se cumplen"], O: ["lógico1; …", "VERDADERO si alguna se cumple"], NO: ["lógico", "Lo contrario"],
  "SUMAR.SI": ["rango; criterio; [rango_suma]", "Suma lo que cumple el criterio"], "CONTAR.SI": ["rango; criterio", "Cuenta lo que cumple el criterio"],
  "PROMEDIO.SI": ["rango; criterio; [rango_promedio]", "Media de lo que cumple el criterio"],
  "SUMAR.SI.CONJUNTO": ["rango_suma; rango1; criterio1; …", "Suma lo que cumple todos los criterios"],
  "CONTAR.SI.CONJUNTO": ["rango1; criterio1; …", "Cuenta lo que cumple todos los criterios"],
  "PROMEDIO.SI.CONJUNTO": ["rango_promedio; rango1; criterio1; …", "Media de lo que cumple todos los criterios"],
  "MAX.SI.CONJUNTO": ["rango_max; rango1; criterio1; …", "El mayor de lo que cumple los criterios"],
  "MIN.SI.CONJUNTO": ["rango_min; rango1; criterio1; …", "El menor de lo que cumple los criterios"],
  BUSCARV: ["valor; tabla; columna; [aproximado]", "Busca en la primera columna y devuelve otra"],
  BUSCARH: ["valor; tabla; fila; [aproximado]", "Busca en la primera fila y devuelve otra"],
  BUSCARX: ["valor; rango_búsqueda; rango_resultado; [si_no_está]; [modo]", "Busca y devuelve lo que está al lado"],
  COINCIDIR: ["valor; rango; [tipo]", "La posición del valor en el rango"], INDICE: ["rango; fila; [columna]", "El valor en esa posición"],
  REDONDEAR: ["número; decimales", "Redondea"], "REDONDEAR.MAS": ["número; decimales", "Redondea hacia arriba"],
  "REDONDEAR.MENOS": ["número; decimales", "Redondea hacia abajo"], ENTERO: ["número", "La parte entera (hacia abajo)"],
  TRUNCAR: ["número; [decimales]", "Corta los decimales"], ABS: ["número", "El valor absoluto"], RAIZ: ["número", "La raíz cuadrada"],
  POTENCIA: ["número; potencia", "Eleva un número"], RESIDUO: ["número; divisor", "El resto de la división"],
  PRODUCTO: ["número1; …", "Multiplica"], SUMAPRODUCTO: ["matriz1; [matriz2]; …", "Suma los productos"],
  ALEATORIO: ["", "Un número al azar entre 0 y 1"], "ALEATORIO.ENTRE": ["inferior; superior", "Un entero al azar"],
  CONCATENAR: ["texto1; …", "Junta textos"], CONCAT: ["texto1; …", "Junta textos y rangos"],
  UNIRCADENAS: ["separador; omitir_vacíos; texto1; …", "Junta textos con un separador"],
  IZQUIERDA: ["texto; [n]", "Los primeros caracteres"], DERECHA: ["texto; [n]", "Los últimos caracteres"],
  EXTRAE: ["texto; inicio; n", "Caracteres del medio"], LARGO: ["texto", "Cuántos caracteres tiene"],
  MAYUSC: ["texto", "En mayúsculas"], MINUSC: ["texto", "En minúsculas"], NOMPROPIO: ["texto", "Cada Palabra Con Mayúscula"],
  ESPACIOS: ["texto", "Quita los espacios de más"], SUSTITUIR: ["texto; viejo; nuevo; [cuál]", "Cambia un texto por otro"],
  ENCONTRAR: ["buscado; texto; [inicio]", "Dónde está (distingue mayúsculas)"], HALLAR: ["buscado; texto; [inicio]", "Dónde está"],
  TEXTO: ["valor; formato", "Un número con formato, p. ej. \"dd/mm/aaaa\""], VALOR: ["texto", "El número que hay en un texto"],
  HOY: ["", "La fecha de hoy"], AHORA: ["", "La fecha y la hora"], FECHA: ["año; mes; día", "Una fecha"],
  AÑO: ["fecha", "El año"], MES: ["fecha", "El mes"], DIA: ["fecha", "El día del mes"], DIASEM: ["fecha; [tipo]", "El día de la semana"],
  DIAS: ["fin; inicio", "Días entre dos fechas"], "DIAS.LAB": ["inicio; fin; [festivos]", "Días laborables entre dos fechas"],
  SIFECHA: ["inicio; fin; unidad", "Diferencia en \"D\", \"M\" o \"A\""], "FECHA.MES": ["fecha; meses", "La misma fecha meses después"],
  "FIN.MES": ["fecha; meses", "El último día del mes"], MEDIANA: ["número1; …", "El valor del medio"], MODA: ["número1; …", "El que más se repite"],
  DESVEST: ["número1; …", "Desviación típica de una muestra"], JERARQUIA: ["número; rango; [orden]", "El puesto en una lista"],
  "K.ESIMO.MAYOR": ["rango; k", "El k-ésimo mayor"], "K.ESIMO.MENOR": ["rango; k", "El k-ésimo menor"],
  ESBLANCO: ["valor", "Si está vacía"], ESNUMERO: ["valor", "Si es un número"], ESTEXTO: ["valor", "Si es texto"], ESERROR: ["valor", "Si da error"],
  PAGO: ["tasa; nper; va; [vf]; [tipo]", "La cuota de un préstamo"], FILA: ["[ref]", "El número de fila"], COLUMNA: ["[ref]", "El número de columna"],
  ELEGIR: ["índice; valor1; valor2; …", "Elige un valor de la lista"], CAMBIAR: ["expresión; valor1; resultado1; …", "Según el valor, un resultado"],
};

// =====================================================================
//  formato de Excel (para TEXTO y los formatos personalizados)
// =====================================================================
export function formatoExcel(x, codigo) {
  if (typeof x !== "number" || !Number.isFinite(x)) return aTexto(x);
  const secciones = splitSecciones(codigo);
  let sec = secciones[0];
  if (x < 0 && secciones[1] !== undefined) { sec = secciones[1]; x = -x; }
  else if (x === 0 && secciones[2] !== undefined) sec = secciones[2];
  sec = sec.replace(/\[(?:Red|Rojo|Black|Negro|Blue|Azul|Green|Verde|[<>=][^\]]*)\]/gi, "");
  // Los literales («"€"», «\-», «[$€-C0A]») se apartan con un carácter privado cada uno
  const literales = [];
  const apartar = (t) => { literales.push(t); return String.fromCharCode(0xE000 + literales.length - 1); };
  sec = sec.replace(/"([^"]*)"|\\(.)/g, (m, a, b) => apartar(a ?? b));
  sec = sec.replace(/\[\$([^\]-]*)[^\]]*\]/g, (m, s) => apartar(s));
  sec = sec.replace(/_./g, " ").replace(/\*./g, "");
  const devolver = (t) => t.replace(/[\uE000-\uF8FF]/g, (ch) => literales[ch.charCodeAt(0) - 0xE000] ?? "");
  if (/[dmyahs]/i.test(sec.replace(/[\uE000-\uF8FF]/g, "")) && !/[0#?]/.test(sec)) return devolver(formatoFecha(x, sec));
  if (sec.trim() === "@") return aTexto(x);
  const pct = (sec.match(/%/g) || []).length;
  x *= Math.pow(100, pct);
  const exp = /E[+-]/i.test(sec);
  const m = /[0#?][0#?,.]*/.exec(sec);
  if (!m) return devolver(sec);
  const patron = m[0];
  const [ent, dec = ""] = patron.split(".");
  const decimales = (dec.match(/[0#?]/g) || []).length;
  const minimosDec = (dec.match(/0/g) || []).length;
  const grupos = ent.includes(",");
  const minEnt = (ent.match(/0/g) || []).length;
  let cuerpo;
  if (exp) {
    cuerpo = x.toExponential(decimales).replace(".", ",").replace("e", "E").replace(/E(\d)/, "E+$1");
  } else {
    const fijo = Math.abs(x).toFixed(decimales);
    let [pe, pd = ""] = fijo.split(".");
    if (pd.length > minimosDec) pd = pd.replace(/0+$/, "").padEnd(minimosDec, "0");
    pe = pe.replace(/^0+(?=\d)/, "");
    if (pe === "0" && minEnt === 0) pe = "";
    pe = pe.padStart(minEnt, "0");
    if (grupos) pe = pe.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    cuerpo = (x < 0 && Math.abs(x) >= Math.pow(10, -decimales) / 2 ? "-" : "") + pe + (pd ? "," + pd : "");
  }
  const inicio = m.index, fin = m.index + patron.length;
  return devolver(sec.slice(0, inicio) + cuerpo + sec.slice(fin).replace(/[0#?,.]/g, ""));
}
// En TEXTO el formato se escribe como en Excel en español: «#.##0,00» y «dd/mm/aaaa»
export function codigoDeEspanol(codigo) {
  let out = "", comillas = false;
  for (const ch of codigo) {
    if (ch === '"') comillas = !comillas;
    out += comillas ? ch : ch === "." ? "," : ch === "," ? "." : ch;
  }
  return out;
}
function splitSecciones(codigo) {
  const out = [];
  let actual = "", comillas = false;
  for (let i = 0; i < codigo.length; i++) {
    const ch = codigo[i];
    if (ch === '"') comillas = !comillas;
    if (ch === "\\" && !comillas) { actual += ch + (codigo[i + 1] ?? ""); i++; continue; }
    if (ch === ";" && !comillas) { out.push(actual); actual = ""; continue; }
    actual += ch;
  }
  out.push(actual);
  return out;
}
const DIAS_CORTOS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];
function formatoFecha(x, sec) {
  const d = fechaDe(x);
  const segundosDia = Math.round((x - Math.floor(x)) * 86400);
  let h = Math.floor(segundosDia / 3600), mi = Math.floor((segundosDia % 3600) / 60), s = segundosDia % 60;
  const ampm = /AM\/PM|a\.?\s?m\.?\/p\.?\s?m\.?/i.test(sec);
  const tokens = sec.match(/[\uE000-\uF8FF]|AM\/PM|a\.?\s?m\.?\/p\.?\s?m\.?|\[h+\]|yyyy|aaaa|yy|aa|mmmmm|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|0+|./gi) || [];
  let salida = "";
  tokens.forEach((t, i) => {
    const bajo = t.toLowerCase();
    const anterior = tokens.slice(0, i).reverse().find((x) => /^[hs]/i.test(x) || /^[dmy]/i.test(x));
    const siguiente = tokens.slice(i + 1).find((x) => /^[hs]/i.test(x) || /^[dmya]/i.test(x));
    const esMinuto = (bajo === "m" || bajo === "mm") && ((anterior && /^h/i.test(anterior)) || (siguiente && /^s/i.test(siguiente)));
    if (bajo === "yyyy" || bajo === "aaaa") salida += d.getUTCFullYear();
    else if (bajo === "yy" || bajo === "aa") salida += String(d.getUTCFullYear()).slice(-2);
    else if (esMinuto) salida += bajo === "mm" ? String(mi).padStart(2, "0") : mi;
    else if (bajo === "mmmmm") salida += MESES[d.getUTCMonth()][0];
    else if (bajo === "mmmm") salida += MESES[d.getUTCMonth()];
    else if (bajo === "mmm") salida += MESES_CORTOS[d.getUTCMonth()];
    else if (bajo === "mm") salida += String(d.getUTCMonth() + 1).padStart(2, "0");
    else if (bajo === "m") salida += d.getUTCMonth() + 1;
    else if (bajo === "dddd") salida += DIAS_SEMANA[d.getUTCDay()];
    else if (bajo === "ddd") salida += DIAS_CORTOS[d.getUTCDay()];
    else if (bajo === "dd") salida += String(d.getUTCDate()).padStart(2, "0");
    else if (bajo === "d") salida += d.getUTCDate();
    else if (/^\[h+\]$/.test(bajo)) salida += Math.floor(x * 24);
    else if (bajo === "hh" || bajo === "h") { const hh = ampm ? ((h + 11) % 12) + 1 : h; salida += bajo === "hh" ? String(hh).padStart(2, "0") : hh; }
    else if (bajo === "ss") salida += String(s).padStart(2, "0");
    else if (bajo === "s") salida += s;
    else if (/^am\/pm$/i.test(t) || /^a\.?\s?m/i.test(t)) salida += h < 12 ? "a. m." : "p. m.";
    else salida += t;
  });
  return salida;
}

// =====================================================================
//  mover y ajustar referencias
// =====================================================================
function partesRef(texto) {
  const corte = texto.lastIndexOf("!");
  return corte >= 0 ? [texto.slice(0, corte + 1), texto.slice(corte + 1)] : ["", texto];
}
function nombreHojaDe(prefijo) {
  if (!prefijo) return null;
  let h = prefijo.slice(0, -1);
  if (h.startsWith("'")) h = h.slice(1, -1).replace(/''/g, "'");
  return h;
}
const RE_PARTE = /^(\$?)([A-Za-z]{1,3})?(\$?)(\d{1,7})?$/;
// Rehace un trozo de referencia («$A3», «B», «$5»): fn recibe la posición y devuelve la nueva (o null)
function rehacerParte(p, fn) {
  const m = RE_PARTE.exec(p);
  if (!m) return p;
  const [, ac, col, af, fila] = m;
  const absC = !!ac && !!col;
  const absF = !!af || (!col && !!ac);
  const r = fn({ c: col ? columna(col) : null, f: fila ? Number(fila) - 1 : null, ac: absC, af: absF });
  if (r === null) return null;
  return (col ? (absC ? "$" : "") + letras(r.c) : "") + (fila ? (absF ? "$" : "") + (r.f + 1) : "");
}

// Copiar una fórmula de un sitio a otro: las referencias relativas se desplazan.
export function moverFormula(formula, dFila, dCol) {
  if (!esFormula(formula)) return formula;
  return "=" + trocear(formula.slice(1)).map((t) => {
    if (t.t !== "ref") return t.x;
    const [prefijo, ref] = partesRef(t.x);
    const partes = ref.split(":").map((p) => rehacerParte(p, ({ c, f, ac, af }) => {
      const nc = c === null ? null : ac ? c : c + dCol;
      const nf = f === null ? null : af ? f : f + dFila;
      if ((nc !== null && (nc < 0 || nc >= MAX_COLS)) || (nf !== null && (nf < 0 || nf >= MAX_FILAS))) return null;
      return { c: nc, f: nf };
    }));
    return partes.some((p) => p === null) ? "#¡REF!" : prefijo + partes.join(":");
  }).join("");
}

// Insertar (n > 0) o quitar (n < 0) filas o columnas en una hoja: se ajustan las fórmulas que la miran.
export function ajustarFormula(formula, { hojaFormula, hojaCambiada, eje, desde, n }) {
  if (!esFormula(formula)) return formula;
  const enOtra = (prefijo) => {
    const h = nombreHojaDe(prefijo);
    return (h === null ? hojaFormula : h).toLowerCase() !== hojaCambiada.toLowerCase();
  };
  return "=" + trocear(formula.slice(1)).map((t) => {
    if (t.t !== "ref") return t.x;
    const [prefijo, ref] = partesRef(t.x);
    if (enOtra(prefijo)) return t.x;
    const r = leerRefTexto(t.x);
    if (!r) return t.x;
    const k = eje === "f" ? "f" : "c";
    if ((eje === "f" && r.entera === "col") || (eje === "c" && r.entera === "fila")) return t.x;
    const lim = eje === "f" ? MAX_FILAS : MAX_COLS;
    let a = r[k + "1"], b = r[k + "2"];
    if (n > 0) {
      if (a >= desde) a += n;
      if (b >= desde) b += n;
      if (b >= lim) return "#¡REF!";
    } else {
      const fin = desde - n - 1;           // última quitada
      const quitar = -n;
      if (a >= desde && b <= fin) return "#¡REF!";
      const mueve = (x, esFin) => (x > fin ? x - quitar : x >= desde ? (esFin ? desde - 1 : desde) : x);
      a = mueve(a, false); b = mueve(b, true);
      if (b < a) return "#¡REF!";
    }
    const nueva = ref.split(":").map((p, i) => rehacerParte(p, ({ c, f }) => {
      const valor = i === 0 ? a : b;
      return eje === "f" ? { c, f: f === null ? null : valor } : { c: c === null ? null : valor, f };
    }));
    return nueva.some((p) => p === null) ? "#¡REF!" : prefijo + nueva.join(":");
  }).join("");
}

export function renombrarEnFormula(formula, viejo, nuevo) {
  if (!esFormula(formula)) return formula;
  return "=" + trocear(formula.slice(1)).map((t) => {
    if (t.t !== "ref") return t.x;
    const [prefijo, ref] = partesRef(t.x);
    const h = nombreHojaDe(prefijo);
    return h !== null && h.toLowerCase() === viejo.toLowerCase() ? citarHoja(nuevo) + "!" + ref : t.x;
  }).join("");
}

// Al borrar una hoja, lo que la miraba pasa a #¡REF!
export function anularHoja(formula, nombre) {
  if (!esFormula(formula)) return formula;
  return "=" + trocear(formula.slice(1)).map((t) => {
    if (t.t !== "ref") return t.x;
    const h = nombreHojaDe(partesRef(t.x)[0]);
    return h !== null && h.toLowerCase() === nombre.toLowerCase() ? "#¡REF!" : t.x;
  }).join("");
}

// Las referencias de una fórmula, con su posición en el texto (para colorearlas al escribir)
export function referencias(formula) {
  if (!formula.startsWith("=")) return [];
  return trocear(formula.slice(1)).filter((t) => t.t === "ref").map((t) => ({ texto: t.x, i: t.i + 1, ...leerRefTexto(t.x) })).filter((r) => r.c1 !== undefined);
}
