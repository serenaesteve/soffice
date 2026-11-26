// Cómo se ve cada valor y cómo se entiende lo que escribe la persona (en español: 1.234,5 · 15 % · 22/11/2026).
import { esErr, esFormula, numeroGeneral, formatoExcel, serialDe, fechaDe, trocear } from "./motor.js";

const cache = new Map();
function nf(d, miles) {
  const k = `${d}|${miles}`;
  if (!cache.has(k)) cache.set(k, new Intl.NumberFormat("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: miles ? "always" : false }));
  return cache.get(k);
}
const dos = (n) => String(n).padStart(2, "0");

export function textoFecha(serial) {
  const d = fechaDe(serial);
  return `${dos(d.getUTCDate())}/${dos(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}
export function textoHora(serial, segundos = false) {
  const t = Math.round((serial - Math.floor(serial)) * 86400);
  const h = Math.floor(t / 3600) % 24, m = Math.floor((t % 3600) / 60), s = t % 60;
  return `${dos(h)}:${dos(m)}${segundos || s ? ":" + dos(s) : ""}`;
}

// «General» como en Excel: el número cabe en unos 11 caracteres (2,216666667 y no 2,21666666666667)
export function generalCorto(x) {
  const abs = Math.abs(x);
  if (abs !== 0 && (abs >= 1e11 || abs < 1e-9)) return numeroGeneral(x);
  const enteros = abs >= 1 ? Math.floor(Math.log10(abs)) + 1 : 1;
  const decimales = Math.max(0, 10 - enteros - (x < 0 ? 1 : 0));
  const r = Number(x.toFixed(decimales));
  return numeroGeneral(r);
}

// → { t: texto, al: "izq" | "der" | "centro", neg: es negativo }
export function mostrar(valor, n) {
  if (valor === null || valor === undefined) return { t: "", al: "izq" };
  if (esErr(valor)) return { t: valor.e, al: "centro", error: true };
  if (typeof valor === "boolean") return { t: valor ? "VERDADERO" : "FALSO", al: "centro" };
  if (typeof valor === "string") return { t: valor, al: "izq" };
  if (typeof valor !== "number") return { t: String(valor), al: "izq" };
  if (!Number.isFinite(valor)) return { t: "#¡NUM!", al: "centro", error: true };
  const tipo = n?.t || "general";
  const d = Number.isInteger(n?.d) ? Math.max(0, Math.min(10, n.d)) : 2;
  let t;
  try {
    if (n?.x) t = formatoExcel(valor, n.x);
    else switch (tipo) {
      case "numero": t = nf(n.d ?? 2, n.m !== 0).format(valor); break;
      case "moneda": t = `${nf(d, true).format(valor)} ${n.s || "€"}`; break;
      case "porcentaje": t = `${nf(n.d ?? 0, true).format(valor * 100)}%`; break;
      case "cientifico": t = valor.toExponential(d).replace(".", ",").replace("e", "E").replace(/E(\d)/, "E+$1"); break;
      case "fecha": t = textoFecha(valor); break;
      case "hora": t = textoHora(valor); break;
      case "fechahora": t = `${textoFecha(valor)} ${textoHora(valor)}`; break;
      default: t = generalCorto(valor);
    }
  } catch {
    t = numeroGeneral(valor);
  }
  return { t, al: "der", neg: valor < 0 };
}

// Lo que sale en la barra de fórmulas al editar una celda
export function textoParaEditar(celda) {
  if (!celda || celda.v === undefined || celda.v === null) return "";
  const v = celda.v;
  if (typeof v === "boolean") return v ? "VERDADERO" : "FALSO";
  if (typeof v === "number") {
    const t = celda.s?.n?.t;
    if (t === "fecha") return textoFecha(v);
    if (t === "hora") return textoHora(v, true);
    if (t === "fechahora") return `${textoFecha(v)} ${textoHora(v, true)}`;
    if (t === "porcentaje") return numeroGeneral(Math.round(v * 100 * 1e10) / 1e10) + "%";
    return numeroGeneral(v);
  }
  return String(v);
}

// Lo que escribe la persona → { v, n } (v undefined = vaciar la celda; n = formato que sugiere lo escrito)
export function leerEntrada(texto, formatoActual) {
  const crudo = String(texto ?? "");
  const t = crudo.trim();
  if (t === "") return { v: undefined };
  if (t.startsWith("=") && t.length > 1) return { v: normalizarFormula(t) };
  if (crudo.startsWith("'")) return { v: crudo };
  if (formatoActual?.t === "texto") return { v: /^[=']/.test(crudo) ? "'" + crudo : crudo };
  const mayus = t.toUpperCase();
  if (mayus === "VERDADERO" || mayus === "TRUE") return { v: true };
  if (mayus === "FALSO" || mayus === "FALSE") return { v: false };

  let m;
  // número con miles y coma decimal, o con punto decimal suelto
  const numero = (s) => {
    s = s.replace(/\s/g, "");
    if (/^[-+]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/.test(s)) return { x: Number(s.replace(/\./g, "").replace(",", ".")), miles: s.includes("."), dec: (s.split(",")[1] || "").length };
    if (/^[-+]?\d+\.\d+$/.test(s) && !/^[-+]?\d{1,3}\.\d{3}$/.test(s)) return { x: Number(s), miles: false, dec: s.split(".")[1].length };
    if (/^[-+]?\d+(,\d+)?[eE][-+]?\d+$/.test(s)) return { x: Number(s.replace(",", ".")), miles: false, dec: 2, exp: true };
    return null;
  };
  const sin = numero(t);
  if (sin) return { v: sin.x, n: sin.exp ? { t: "cientifico", d: 2 } : sin.miles ? { t: "numero", d: sin.dec, m: 1 } : undefined };
  if ((m = /^(.+?)\s?%$/.exec(t))) {
    const p = numero(m[1]);
    if (p) return { v: p.x / 100, n: { t: "porcentaje", d: p.dec } };
  }
  if ((m = /^(?:([€$£])\s?(.+)|(.+?)\s?([€$£]))$/.exec(t))) {
    const p = numero(m[2] ?? m[3]);
    if (p) return { v: p.x, n: { t: "moneda", d: 2, s: m[1] || m[4] } };
  }
  // fechas: 22/11/2026 · 22-11-26 · 22/11 · 2026-11-22, con hora opcional
  if ((m = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(t))) {
    const d = Number(m[1]), mes = Number(m[2]);
    let a = m[3] ? Number(m[3]) : new Date().getFullYear();
    if (m[3]?.length === 2) a += a < 50 ? 2000 : 1900;
    if (mes >= 1 && mes <= 12 && d >= 1 && d <= new Date(Date.UTC(a, mes, 0)).getUTCDate()) {
      const s = serialDe(a, mes, d);
      if (m[4] !== undefined) return { v: s + (Number(m[4]) * 3600 + Number(m[5]) * 60 + Number(m[6] || 0)) / 86400, n: { t: "fechahora" } };
      return { v: s, n: { t: "fecha" } };
    }
  }
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t))) {
    const a = Number(m[1]), mes = Number(m[2]), d = Number(m[3]);
    if (mes >= 1 && mes <= 12 && d >= 1 && d <= 31) return { v: serialDe(a, mes, d), n: { t: "fecha" } };
  }
  if ((m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t))) {
    const h = Number(m[1]), mi = Number(m[2]), s = Number(m[3] || 0);
    if (h < 24 && mi < 60 && s < 60) return { v: (h * 3600 + mi * 60 + s) / 86400, n: { t: "hora" } };
  }
  return { v: crudo };
}

// =suma(a1:b2) → =SUMA(A1:B2): funciones y referencias en mayúsculas, el resto como se escribió
export function normalizarFormula(f) {
  return "=" + trocear(f.slice(1)).map((t) => {
    if (t.t === "fn") return t.x.toUpperCase();
    if (t.t === "ref") { const i = t.x.lastIndexOf("!"); return t.x.slice(0, i + 1) + t.x.slice(i + 1).toUpperCase(); }
    if (t.t === "nombre" && /^(verdadero|falso)$/i.test(t.x)) return t.x.toUpperCase();
    return t.x;
  }).join("");
}

export { esFormula };
