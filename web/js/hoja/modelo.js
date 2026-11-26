// El libro abierto en shoja: cada cambio pasa por aquí, queda en el historial (deshacer/rehacer)
// y ajusta las fórmulas que hagan falta.
import {
  Libro, Hoja, clave, deClave, MAX_COLS, MAX_FILAS, esFormula, moverFormula, ajustarFormula,
  renombrarEnFormula, anularHoja, fechaDe, referencias,
} from "./motor.js";
import { leerEntrada, mostrar } from "./formato.js";

const MAX_HISTORIA = 200;
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const MAX_PINTAR = 200000;       // celdas como mucho en una operación sobre celdas vacías

export class Modelo {
  constructor(contenido) {
    this.libro = Libro.desde(contenido);
    this.deshacerPila = [];
    this.rehacerPila = [];
    this.tx = null;
    this.alCambiar = () => {};
  }
  get hojas() { return this.libro.hojas; }

  // =================================================================
  //  transacciones e historial
  // =================================================================
  hacer(nombre, fn, sel) {
    if (this.tx) { fn(); return true; }
    const tx = { nombre, log: [], sel };
    this.tx = tx;
    let resultado;
    try { resultado = fn(); } finally { this.tx = null; }
    if (!tx.log.length) return false;
    this.deshacerPila.push(tx);
    if (this.deshacerPila.length > MAX_HISTORIA) this.deshacerPila.shift();
    this.rehacerPila = [];
    this.libro.cambiado();
    this.alCambiar(tx);
    return resultado ?? true;
  }
  _aplicar(e, sentido) {
    const v = sentido ? e.nueva : e.vieja;
    if (e.t === "celda") {
      if (v) { e.hoja.celdas.set(e.k, v); this._crece(e.hoja, e.k); } else e.hoja.celdas.delete(e.k);
    } else if (e.t === "prop") {
      e.hoja[e.prop] = v;
      if (e.prop === "celdas") e.hoja.recalcularLimites();
    } else if (e.t === "hojas") {
      this.libro.hojas = v;
    } else if (e.t === "activa") {
      this.libro.activa = v;
    }
  }
  _crece(hoja, k) {
    const { c, f } = deClave(k);
    if (c > hoja.maxC) hoja.maxC = c;
    if (f > hoja.maxF) hoja.maxF = f;
  }
  deshacer() {
    const tx = this.deshacerPila.pop();
    if (!tx) return null;
    for (let i = tx.log.length - 1; i >= 0; i--) this._aplicar(tx.log[i], false);
    this.rehacerPila.push(tx);
    this.libro.cambiado();
    this.alCambiar(tx);
    return tx;
  }
  rehacer() {
    const tx = this.rehacerPila.pop();
    if (!tx) return null;
    for (const e of tx.log) this._aplicar(e, true);
    this.deshacerPila.push(tx);
    this.libro.cambiado();
    this.alCambiar(tx);
    return tx;
  }

  // ---- lo único que cambia el libro (siempre dentro de hacer) ----
  ponerCelda(hoja, k, celda) {
    if (celda && celda.v === undefined && (!celda.s || !Object.keys(celda.s).length)) celda = undefined;
    if (celda?.s && !Object.keys(celda.s).length) { celda = { ...celda }; delete celda.s; }
    const vieja = hoja.celdas.get(k);
    if (!vieja && !celda) return;
    if (vieja && celda && vieja.v === celda.v && igual(vieja.s, celda.s)) return;
    const e = { t: "celda", hoja, k, vieja, nueva: celda ? { ...(celda.v !== undefined ? { v: celda.v } : {}), ...(celda.s ? { s: celda.s } : {}) } : undefined };
    this.tx.log.push(e);
    this._aplicar(e, true);
  }
  ponerProp(hoja, prop, valor) {
    const e = { t: "prop", hoja, prop, vieja: hoja[prop], nueva: valor };
    this.tx.log.push(e);
    this._aplicar(e, true);
  }
  ponerHojas(lista) {
    const e = { t: "hojas", vieja: this.libro.hojas, nueva: lista };
    this.tx.log.push(e);
    this._aplicar(e, true);
  }
  ponerActiva(i) {
    if (this.libro.activa === i) return;
    const e = { t: "activa", vieja: this.libro.activa, nueva: i };
    this.tx ? this.tx.log.push(e) : null;
    this.libro.activa = i;
  }

  // =================================================================
  //  utilidades de rangos
  // =================================================================
  // Las filas y columnas enteras se recortan hasta donde hay datos
  acotar(hoja, r, { margen = 0 } = {}) {
    return {
      c1: r.c1, f1: r.f1,
      c2: Math.min(r.c2, Math.max(r.c1, hoja.maxC + margen)),
      f2: Math.min(r.f2, Math.max(r.f1, hoja.maxF + margen)),
    };
  }
  *posiciones(hoja, r, { vacias = false } = {}) {
    const a = this.acotar(hoja, r, { margen: vacias ? 0 : 0 });
    const area = (a.c2 - a.c1 + 1) * (a.f2 - a.f1 + 1);
    if (!vacias && area > hoja.celdas.size * 2) {
      for (const k of [...hoja.celdas.keys()]) {
        const { c, f } = deClave(k);
        if (c >= a.c1 && c <= a.c2 && f >= a.f1 && f <= a.f2) yield { c, f, k };
      }
      return;
    }
    if (area > MAX_PINTAR) {
      for (const k of [...hoja.celdas.keys()]) {
        const { c, f } = deClave(k);
        if (c >= a.c1 && c <= a.c2 && f >= a.f1 && f <= a.f2) yield { c, f, k };
      }
      return;
    }
    for (let f = a.f1; f <= a.f2; f++) for (let c = a.c1; c <= a.c2; c++) yield { c, f, k: clave(c, f) };
  }

  // =================================================================
  //  escribir y borrar
  // =================================================================
  escribir(hoja, c, f, texto) {
    const k = clave(c, f);
    const celda = hoja.celdas.get(k);
    const { v, n } = leerEntrada(texto, celda?.s?.n);
    const nueva = { ...(celda || {}) };
    if (v === undefined) delete nueva.v; else nueva.v = v;
    if (n && !celda?.s?.n) nueva.s = { ...(celda?.s || {}), n };
    // Como Excel: una fórmula sin formato toma el de la primera celda a la que mira (=SUMA(B2:B9) en euros)
    if (esFormula(v) && !celda?.s?.n && !/^=(CONTAR|CONTARA|CONTAR\.SI|CONTAR\.SI\.CONJUNTO|CONTAR\.BLANCO|LARGO|FILA|COLUMNA|FILAS|COLUMNAS|DIAS|DIAS\.LAB|SIFECHA|AÑO|MES|DIA|DIASEM|HORA|MINUTO|COINCIDIR|JERARQUIA|ESBLANCO|ESNUMERO|ESTEXTO|TEXTO)\(/i.test(v)) {
      const ref = referencias(v)[0];
      const origen = ref && (ref.hoja === null ? hoja : this.libro.hojaPorNombre(ref.hoja));
      const fmt = origen?.celda(ref.c1, ref.f1)?.s?.n;
      if (fmt && ["moneda", "fecha", "fechahora", "hora", "numero"].includes(fmt.t)) nueva.s = { ...(nueva.s || {}), n: fmt };
    }
    this.ponerCelda(hoja, k, nueva);
  }
  // Ctrl+Intro: lo mismo en todo el rango (las fórmulas se desplazan como al copiar)
  escribirEnRango(hoja, r, c0, f0, texto) {
    const { v, n } = leerEntrada(texto, hoja.celda(c0, f0)?.s?.n);
    for (const { c, f, k } of this.posiciones(hoja, r, { vacias: true })) {
      const celda = hoja.celdas.get(k);
      const nueva = { ...(celda || {}) };
      if (v === undefined) delete nueva.v;
      else nueva.v = esFormula(v) ? moverFormula(v, f - f0, c - c0) : v;
      if (n && !celda?.s?.n) nueva.s = { ...(celda?.s || {}), n };
      this.ponerCelda(hoja, k, nueva);
    }
  }
  borrarContenido(hoja, r) {
    for (const { k } of this.posiciones(hoja, r)) {
      const celda = hoja.celdas.get(k);
      if (celda?.v !== undefined) this.ponerCelda(hoja, k, celda.s ? { s: celda.s } : undefined);
    }
  }
  borrarFormato(hoja, r) {
    for (const { k } of this.posiciones(hoja, r)) {
      const celda = hoja.celdas.get(k);
      if (celda?.s) this.ponerCelda(hoja, k, celda.v !== undefined ? { v: celda.v } : undefined);
    }
    hoja.unidas.some((u) => u.c1 >= r.c1 && u.c2 <= r.c2 && u.f1 >= r.f1 && u.f2 <= r.f2) &&
      this.ponerProp(hoja, "unidas", hoja.unidas.filter((u) => !(u.c1 >= r.c1 && u.c2 <= r.c2 && u.f1 >= r.f1 && u.f2 <= r.f2)));
  }

  // =================================================================
  //  formato
  // =================================================================
  // cambio: (estilo) → estilo nuevo. En filas o columnas enteras se pinta hasta donde hay datos (y un poco más).
  estilo(hoja, r, cambio) {
    const entera = r.f2 - r.f1 > 5000 || r.c2 - r.c1 > 500;
    const a = entera ? this.acotar(hoja, r, { margen: 60 }) : r;
    for (const { k } of this.posiciones(hoja, a, { vacias: true })) {
      const celda = hoja.celdas.get(k);
      const s = cambio({ ...(celda?.s || {}) });
      for (const [x, y] of Object.entries(s)) if (y === undefined || y === null || y === 0 || y === "") delete s[x];
      this.ponerCelda(hoja, k, { ...(celda || {}), s });
    }
  }
  bordes(hoja, r, tipo, color = 1) {
    const a = r.f2 - r.f1 > 5000 || r.c2 - r.c1 > 500 ? this.acotar(hoja, r, { margen: 60 }) : r;
    for (const { c, f, k } of this.posiciones(hoja, a, { vacias: true })) {
      const celda = hoja.celdas.get(k);
      const bd = { ...(celda?.s?.bd || {}) };
      const arriba = f === a.f1, abajo = f === a.f2, izq = c === a.c1, der = c === a.c2;
      if (tipo === "ninguno") { delete bd.a; delete bd.b; delete bd.i; delete bd.d; }
      else if (tipo === "todos") { bd.a = bd.b = bd.i = bd.d = color; }
      else if (tipo === "exterior") { if (arriba) bd.a = color; if (abajo) bd.b = color; if (izq) bd.i = color; if (der) bd.d = color; }
      else if (tipo === "abajo") { if (abajo) bd.b = color; }
      else if (tipo === "arriba") { if (arriba) bd.a = color; }
      else if (tipo === "izq") { if (izq) bd.i = color; }
      else if (tipo === "der") { if (der) bd.d = color; }
      else if (tipo === "interiores") { if (!abajo) bd.b = color; if (!der) bd.d = color; }
      const s = { ...(celda?.s || {}) };
      if (Object.keys(bd).length) s.bd = bd; else delete s.bd;
      this.ponerCelda(hoja, k, { ...(celda || {}), s });
    }
  }

  // =================================================================
  //  combinar
  // =================================================================
  combinar(hoja, r) {
    const fuera = hoja.unidas.filter((u) => u.c2 < r.c1 || u.c1 > r.c2 || u.f2 < r.f1 || u.f1 > r.f2);
    if (r.c1 === r.c2 && r.f1 === r.f2) return;
    let perdidos = 0;
    for (const { c, f, k } of this.posiciones(hoja, r)) {
      if (c === r.c1 && f === r.f1) continue;
      const celda = hoja.celdas.get(k);
      if (celda?.v !== undefined) { perdidos++; this.ponerCelda(hoja, k, celda.s ? { s: celda.s } : undefined); }
    }
    this.ponerProp(hoja, "unidas", [...fuera, { ...r }]);
    return perdidos;
  }
  separar(hoja, r) {
    const quedan = hoja.unidas.filter((u) => u.c2 < r.c1 || u.c1 > r.c2 || u.f2 < r.f1 || u.f1 > r.f2);
    if (quedan.length !== hoja.unidas.length) this.ponerProp(hoja, "unidas", quedan);
  }

  // =================================================================
  //  insertar y quitar filas o columnas
  // =================================================================
  // eje "f" (filas) o "c" (columnas); n > 0 inserta delante de «desde», n < 0 quita -n desde «desde»
  desplazar(hoja, eje, desde, n) {
    const fin = desde - n - 1;
    const nuevo = new Map();
    for (const [k, celda] of hoja.celdas) {
      const { c, f } = deClave(k);
      const x = eje === "f" ? f : c;
      let nx = x;
      if (n > 0 && x >= desde) nx = x + n;
      if (n < 0) { if (x >= desde && x <= fin) continue; if (x > fin) nx = x + n; }
      if (nx >= (eje === "f" ? MAX_FILAS : MAX_COLS)) continue;
      nuevo.set(eje === "f" ? clave(c, nx) : clave(nx, f), celda);
    }
    // las fórmulas de todas las hojas que miran a esta
    const ajusta = (formula, h) => ajustarFormula(formula, { hojaFormula: h.nombre, hojaCambiada: hoja.nombre, eje, desde, n });
    for (const h of this.hojas) {
      const mapa = h === hoja ? nuevo : h.celdas;
      let copia = null;
      for (const [k, celda] of mapa) {
        if (!esFormula(celda.v)) continue;
        const v = ajusta(celda.v, h);
        if (v !== celda.v) {
          if (h === hoja) nuevo.set(k, { ...celda, v });
          else { copia ??= new Map(h.celdas); copia.set(k, { ...celda, v }); }
        }
      }
      if (copia) this.ponerProp(h, "celdas", copia);
    }
    this.ponerProp(hoja, "celdas", nuevo);
    // tamaños
    const prop = eje === "f" ? "filas" : "cols";
    const tamanos = new Map();
    for (const [i, px] of hoja[prop]) {
      if (n > 0) tamanos.set(i >= desde ? i + n : i, px);
      else if (i < desde) tamanos.set(i, px);
      else if (i > fin) tamanos.set(i + n, px);
    }
    this.ponerProp(hoja, prop, tamanos);
    // celdas combinadas
    const unidas = [];
    for (const u of hoja.unidas) {
      const a = eje === "f" ? "f1" : "c1", b = eje === "f" ? "f2" : "c2";
      const v = { ...u };
      if (n > 0) { if (v[a] >= desde) v[a] += n; if (v[b] >= desde) v[b] += n; }
      else {
        if (v[a] >= desde && v[b] <= fin) continue;
        const mueve = (x, esFin) => (x > fin ? x + n : x >= desde ? (esFin ? desde - 1 : desde) : x);
        v[a] = mueve(v[a], false); v[b] = mueve(v[b], true);
        if (v[b] < v[a]) continue;
      }
      if (v.c1 !== v.c2 || v.f1 !== v.f2) unidas.push(v);
    }
    this.ponerProp(hoja, "unidas", unidas);
  }

  // =================================================================
  //  ordenar
  // =================================================================
  tieneEncabezado(hoja, r) {
    if (r.f2 <= r.f1) return false;
    let textos = 0, otros = 0, debajo = 0;
    for (let c = r.c1; c <= r.c2; c++) {
      const v = this.libro.valor(hoja, c, r.f1);
      if (typeof v === "string" && v) textos++; else if (v !== null) otros++;
      const w = this.libro.valor(hoja, c, r.f1 + 1);
      if (typeof w === "number") debajo++;
      if (hoja.celda(c, r.f1)?.s?.b) return true;
    }
    return textos > 0 && otros === 0 && (debajo > 0 || textos === r.c2 - r.c1 + 1);
  }
  ordenar(hoja, r, col, asc, encabezado) {
    const a = this.acotar(hoja, r);
    const f1 = a.f1 + (encabezado ? 1 : 0);
    if (a.f2 <= f1) return;
    const filas = [];
    for (let f = f1; f <= a.f2; f++) {
      const celdas = [];
      for (let c = a.c1; c <= a.c2; c++) celdas.push(hoja.celdas.get(clave(c, f)));
      filas.push({ f, celdas, valor: this.libro.valor(hoja, col, f) });
    }
    const rango = (v) => (v === null || v === "" ? 4 : typeof v === "number" ? 0 : typeof v === "string" ? 1 : typeof v === "boolean" ? 2 : 3);
    filas.sort((x, y) => {
      const rx = rango(x.valor), ry = rango(y.valor);
      if (rx === 4 || ry === 4) return rx - ry;              // vacías siempre al final
      let d = rx - ry;
      if (!d) d = rx === 1 ? String(x.valor).localeCompare(String(y.valor), "es", { sensitivity: "base", numeric: true }) : x.valor < y.valor ? -1 : x.valor > y.valor ? 1 : 0;
      return asc ? d : -d;
    });
    filas.forEach((fila, i) => {
      const destino = f1 + i;
      fila.celdas.forEach((celda, j) => {
        let nueva = celda;
        if (celda && esFormula(celda.v) && fila.f !== destino) nueva = { ...celda, v: moverFormula(celda.v, destino - fila.f, 0) };
        this.ponerCelda(hoja, clave(a.c1 + j, destino), nueva);
      });
    });
  }

  // =================================================================
  //  copiar, cortar, pegar y rellenar
  // =================================================================
  copiar(hoja, r) {
    const a = this.acotar(hoja, r);
    const filas = [];
    for (let f = a.f1; f <= a.f2; f++) {
      const fila = [];
      for (let c = a.c1; c <= a.c2; c++) fila.push(hoja.celdas.get(clave(c, f)) || null);
      filas.push(fila);
    }
    return { filas, c: a.c1, f: a.f1, hoja: hoja.nombre, unidas: hoja.unidas.filter((u) => u.c1 >= a.c1 && u.c2 <= a.c2 && u.f1 >= a.f1 && u.f2 <= a.f2).map((u) => ({ c1: u.c1 - a.c1, c2: u.c2 - a.c1, f1: u.f1 - a.f1, f2: u.f2 - a.f1 })) };
  }
  // datos: lo de copiar() o { filas: [[{ v }]] } de fuera. destino: la selección donde se pega.
  pegar(hoja, destino, datos, { soloValores = false, cortado = false } = {}) {
    const alto = datos.filas.length, ancho = Math.max(1, ...datos.filas.map((f) => f.length));
    // Si la selección es múltiplo de lo copiado, se repite; si no, se pega una vez desde la esquina
    const selAlto = destino.f2 - destino.f1 + 1, selAncho = destino.c2 - destino.c1 + 1;
    const repF = selAlto % alto === 0 && selAlto > alto && selAlto <= 10000 ? selAlto / alto : 1;
    const repC = selAncho % ancho === 0 && selAncho > ancho && selAncho <= 1000 ? selAncho / ancho : 1;
    for (let rf = 0; rf < repF; rf++) for (let rc = 0; rc < repC; rc++) {
      datos.filas.forEach((fila, i) => {
        for (let j = 0; j < ancho; j++) {
          const f = destino.f1 + rf * alto + i, c = destino.c1 + rc * ancho + j;
          if (f >= MAX_FILAS || c >= MAX_COLS) continue;
          const celda = fila[j];
          const k = clave(c, f);
          if (!celda) { if (!soloValores) this.ponerCelda(hoja, k, undefined); else if (hoja.celdas.get(k)?.v !== undefined) this.ponerCelda(hoja, k, hoja.celdas.get(k).s ? { s: hoja.celdas.get(k).s } : undefined); continue; }
          let v = celda.v;
          if (esFormula(v)) {
            if (soloValores) {
              const origen = this.hojas.find((h) => h.nombre === datos.hoja);
              v = origen ? this.libro.valor(origen, datos.c + j, datos.f + i) : undefined;
              if (v && typeof v === "object") v = v.e;
            } else if (!cortado && datos.c !== undefined) v = moverFormula(v, f - (datos.f + i), c - (datos.c + j));
          }
          const anterior = hoja.celdas.get(k);
          const nueva = soloValores ? { ...(anterior?.s ? { s: anterior.s } : {}), ...(v !== undefined && v !== null ? { v } : {}) } : { ...celda, ...(v !== undefined ? { v } : {}) };
          this.ponerCelda(hoja, k, nueva);
        }
      });
    }
    if (!soloValores && datos.unidas?.length) {
      const nuevas = datos.unidas.map((u) => ({ c1: u.c1 + destino.c1, c2: u.c2 + destino.c1, f1: u.f1 + destino.f1, f2: u.f2 + destino.f1 }));
      const quedan = hoja.unidas.filter((u) => !nuevas.some((n) => !(u.c2 < n.c1 || u.c1 > n.c2 || u.f2 < n.f1 || u.f1 > n.f2)));
      this.ponerProp(hoja, "unidas", [...quedan, ...nuevas]);
    }
    return { c1: destino.c1, f1: destino.f1, c2: destino.c1 + ancho * repC - 1, f2: destino.f1 + alto * repF - 1 };
  }
  // Texto pegado de fuera (otra hoja de cálculo, una web): filas con \n y columnas con \t
  static desdeTexto(texto) {
    const lineas = texto.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
    return { filas: lineas.map((l) => l.split("\t").map((x) => (x === "" ? null : { _texto: x }))) };
  }
  pegarTexto(hoja, destino, texto) {
    const datos = Modelo.desdeTexto(texto);
    // cada trozo se lee como si se escribiera a mano (números, fechas, fórmulas…)
    datos.filas = datos.filas.map((fila, i) => fila.map((x, j) => {
      if (!x) return null;
      const anterior = hoja.celda(destino.c1 + j, destino.f1 + i);
      const { v, n } = leerEntrada(x._texto, anterior?.s?.n);
      const s = n && !anterior?.s?.n ? { ...(anterior?.s || {}), n } : anterior?.s;
      return v === undefined ? (s ? { s } : null) : { v, ...(s ? { s } : {}) };
    }));
    return this.pegar(hoja, destino, datos);
  }

  rellenar(hoja, origen, destino) {
    const vertical = destino.c1 === origen.c1 && destino.c2 === origen.c2;
    const haciaAtras = vertical ? destino.f1 < origen.f1 : destino.c1 < origen.c1;
    const lineas = vertical ? [origen.c1, origen.c2] : [origen.f1, origen.f2];
    for (let l = lineas[0]; l <= lineas[1]; l++) {
      const fuente = [];
      const pos = (i) => (vertical ? { c: l, f: origen.f1 + i } : { c: origen.c1 + i, f: l });
      const largo = vertical ? origen.f2 - origen.f1 + 1 : origen.c2 - origen.c1 + 1;
      for (let i = 0; i < largo; i++) { const p = pos(i); fuente.push({ ...p, celda: hoja.celda(p.c, p.f) }); }
      const serie = detectarSerie(fuente.map((x) => x.celda));
      const total = vertical ? destino.f2 - destino.f1 + 1 : destino.c2 - destino.c1 + 1;
      const inicio = vertical ? destino.f1 : destino.c1;
      for (let i = 0; i < total; i++) {
        const x = inicio + i;
        const enOrigen = vertical ? x >= origen.f1 && x <= origen.f2 : x >= origen.c1 && x <= origen.c2;
        if (enOrigen) continue;
        const paso = haciaAtras ? x - (vertical ? origen.f1 : origen.c1) : x - (vertical ? origen.f2 : origen.c2);   // 1, 2, 3… o -1, -2…
        const idx = ((haciaAtras ? (largo + (paso % largo)) % largo : (paso - 1) % largo) + largo) % largo;
        const base = fuente[idx];
        const c = vertical ? l : x, f = vertical ? x : l;
        let nueva = base.celda ? { ...base.celda } : undefined;
        const valor = serie(paso, base.celda);
        if (nueva && valor !== undefined) nueva.v = valor;
        else if (nueva && esFormula(nueva.v)) nueva.v = moverFormula(nueva.v, f - base.f, c - base.c);
        this.ponerCelda(hoja, clave(c, f), nueva);
      }
    }
  }

  // =================================================================
  //  hojas
  // =================================================================
  nombreLibre(base = "Hoja") {
    for (let i = this.hojas.length + 1; ; i++) { const n = `${base} ${i}`; if (!this.libro.hojaPorNombre(n)) return n; }
  }
  validarNombre(nombre, actual) {
    const n = nombre.trim();
    if (!n) return "La hoja necesita un nombre.";
    if (n.length > 31) return "El nombre de una hoja lleva 31 caracteres como mucho.";
    if (/[\[\]:*?/\\]/.test(n)) return "El nombre no puede llevar [ ] : * ? / \\";
    if (n.startsWith("'") || n.endsWith("'")) return "El nombre no puede empezar ni acabar con un apóstrofo.";
    const otra = this.libro.hojaPorNombre(n);
    if (otra && otra !== actual) return "Ya hay una hoja con ese nombre.";
    return null;
  }
  nuevaHoja(despues) {
    const h = new Hoja(this.nombreLibre());
    const lista = [...this.hojas];
    lista.splice(despues + 1, 0, h);
    this.ponerHojas(lista);
    return despues + 1;
  }
  renombrarHoja(hoja, nombre) {
    const viejo = hoja.nombre;
    if (viejo === nombre) return;
    for (const h of this.hojas) {
      let copia = null;
      for (const [k, celda] of h.celdas) {
        if (!esFormula(celda.v)) continue;
        const v = renombrarEnFormula(celda.v, viejo, nombre);
        if (v !== celda.v) { copia ??= new Map(h.celdas); copia.set(k, { ...celda, v }); }
      }
      if (copia) this.ponerProp(h, "celdas", copia);
    }
    this.ponerProp(hoja, "nombre", nombre);
  }
  duplicarHoja(i) {
    const h = this.hojas[i];
    const copia = new Hoja(this.nombreLibre(h.nombre.replace(/\s\d+$/, "").slice(0, 24) || "Hoja"));
    copia.celdas = new Map([...h.celdas].map(([k, c]) => [k, { ...c }]));
    copia.cols = new Map(h.cols); copia.filas = new Map(h.filas);
    copia.unidas = h.unidas.map((u) => ({ ...u }));
    copia.ancho = h.ancho; copia.alto = h.alto; copia.color = h.color;
    copia.recalcularLimites();
    const lista = [...this.hojas];
    lista.splice(i + 1, 0, copia);
    this.ponerHojas(lista);
    return i + 1;
  }
  borrarHoja(i) {
    const h = this.hojas[i];
    const lista = this.hojas.filter((_, j) => j !== i);
    for (const otra of lista) {
      let copia = null;
      for (const [k, celda] of otra.celdas) {
        if (!esFormula(celda.v)) continue;
        const v = anularHoja(celda.v, h.nombre);
        if (v !== celda.v) { copia ??= new Map(otra.celdas); copia.set(k, { ...celda, v }); }
      }
      if (copia) this.ponerProp(otra, "celdas", copia);
    }
    this.ponerHojas(lista);
  }
  moverHoja(i, j) {
    const lista = [...this.hojas];
    const [h] = lista.splice(i, 1);
    lista.splice(j, 0, h);
    this.ponerHojas(lista);
  }

  // =================================================================
  //  miniatura para el inicio
  // =================================================================
  vista(filas = 8, cols = 6) {
    const hoja = this.hojas[this.libro.activa || 0] || this.hojas[0];
    const rejilla = [];
    for (let f = 0; f < filas; f++) {
      const fila = [];
      for (let c = 0; c < cols; c++) {
        const celda = hoja.celda(c, f);
        if (!celda) { fila.push(null); continue; }
        const v = this.libro.valor(hoja, c, f);
        const m = mostrar(v, celda.s?.n);
        const x = { t: String(m.t).slice(0, 40) };
        if (celda.s?.b) x.b = 1;
        if (celda.s?.f) x.f = celda.s.f;
        if (m.al === "der") x.n = 1;
        fila.push(m.t || x.f ? x : null);
      }
      rejilla.push(fila);
    }
    return { filas: rejilla, hojas: this.hojas.length };
  }
}

// =====================================================================
//  series para el controlador de relleno
// =====================================================================
const DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];
const DIAS_C = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MESES_C = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];
const LISTAS = [DIAS, DIAS_C, MESES, MESES_C];

function conMayusculas(modelo, texto) {
  if (modelo === modelo.toUpperCase()) return texto.toUpperCase();
  if (modelo[0] === modelo[0].toUpperCase()) return texto[0].toUpperCase() + texto.slice(1);
  return texto;
}

// Devuelve (paso, celda de origen) → valor nuevo, o undefined para copiar tal cual
function detectarSerie(celdas) {
  const vals = celdas.map((c) => c?.v);
  const n = vals.length;
  if (vals.some((v) => esFormula(v) || v === undefined)) return () => undefined;
  // números (y fechas): progresión lineal; una sola fecha avanza de día en día
  if (vals.every((v) => typeof v === "number")) {
    if (n >= 2) {
      const paso = (vals[n - 1] - vals[0]) / (n - 1);
      return (k) => (k > 0 ? vals[n - 1] + paso * k : vals[0] + paso * k);
    }
    if (["fecha", "fechahora"].includes(celdas[0]?.s?.n?.t)) return (k) => vals[0] + k;
    return () => undefined;
  }
  // nombres de días y meses
  if (vals.every((v) => typeof v === "string")) {
    for (const lista of LISTAS) {
      const idx = vals.map((v) => lista.indexOf(v.toLowerCase()));
      if (idx.every((i) => i >= 0)) {
        const paso = n >= 2 ? idx[1] - idx[0] : 1;
        const ultimo = idx[n - 1], primero = idx[0];
        return (k) => {
          const i = k > 0 ? ultimo + paso * k : primero + paso * k;
          return conMayusculas(vals[0], lista[((i % lista.length) + lista.length) % lista.length]);
        };
      }
    }
    // «Tema 1», «Tema 2»… : el número del final avanza
    const partes = vals.map((v) => /^(.*?)(\d+)$/.exec(v));
    if (partes.every((p) => p && p[1] === partes[0][1])) {
      const nums = partes.map((p) => Number(p[2]));
      const paso = n >= 2 ? (nums[n - 1] - nums[0]) / (n - 1) : 1;
      const ancho = partes[0][2].length;
      return (k) => {
        const x = Math.max(0, Math.round(k > 0 ? nums[n - 1] + paso * k : nums[0] + paso * k));
        return partes[0][1] + String(x).padStart(partes[0][2].startsWith("0") ? ancho : 1, "0");
      };
    }
  }
  return () => undefined;
}

export { fechaDe };
