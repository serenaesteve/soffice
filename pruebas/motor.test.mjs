// Pruebas del motor de cálculo de shoja:  node pruebas/motor.test.mjs
import { Libro, analizar, moverFormula, ajustarFormula, renombrarEnFormula, formatoExcel, E, serialDe } from "../web/js/hoja/motor.js";
import assert from "node:assert/strict";

let pasadas = 0;
const prueba = (nombre, fn) => { try { fn(); pasadas++; } catch (e) { console.error("✕", nombre, "\n ", e.message); process.exitCode = 1; } };

function libro(celdas, otra) {
  const hojas = [{ nombre: "Hoja 1", celdas: Object.fromEntries(Object.entries(celdas).map(([k, v]) => [k, { v }])) }];
  if (otra) hojas.push({ nombre: "Datos", celdas: Object.fromEntries(Object.entries(otra).map(([k, v]) => [k, { v }])) });
  return Libro.desde({ hojas });
}
const val = (l, ref, h = 0) => { const m = /^([A-Z]+)(\d+)$/.exec(ref); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return l.valor(l.hojas[h], c - 1, Number(m[2]) - 1); };
const f = (formula, celdas = {}) => val(libro({ ...celdas, Z99: formula }), "Z99");

prueba("aritmética y precedencia", () => {
  assert.equal(f("=1+2*3"), 7);
  assert.equal(f("=(1+2)*3"), 9);
  assert.equal(f("=-2^2"), 4);
  assert.equal(f("=2^3^2"), 64);
  assert.equal(f("=10/4"), 2.5);
  assert.equal(f("=1,5*2"), 3);
  assert.equal(f("=50%"), 0.5);
  assert.equal(f("=1/0"), E.DIV0);
  assert.equal(f('="a"&"b"&1,5'), "ab1,5");
  assert.equal(f("=3>2"), true);
  assert.equal(f('="abc"="ABC"'), true);
});
prueba("referencias y rangos", () => {
  const c = { A1: 10, A2: 20, A3: "texto", A4: 30, B1: "=A1*2" };
  assert.equal(f("=SUMA(A1:A4)", c), 60);
  assert.equal(f("=SUMA(A1;A3;A4)", c), 40);
  assert.equal(f("=SUMA(A:A)", c), 60);
  assert.equal(f("=PROMEDIO(A1:A4)", c), 20);
  assert.equal(f("=CONTAR(A1:A4)", c), 3);
  assert.equal(f("=CONTARA(A1:A4)", c), 4);
  assert.equal(f("=B1+1", c), 21);
  assert.equal(f("=$A$1+A$2", c), 30);
  assert.equal(f("=SUMA(A1,A2)", c), 30);
  assert.equal(f("=sum(a1:a2)", c), 30);
});
prueba("otra hoja", () => {
  const l = libro({ A1: "=Datos!B2*2", A2: "=SUMA(Datos!B1:B3)", A3: "=NoExiste!A1" }, { B1: 1, B2: 5, B3: 4 });
  assert.equal(val(l, "A1"), 10);
  assert.equal(val(l, "A2"), 10);
  assert.equal(val(l, "A3"), E.REF);
});
prueba("circular", () => {
  const l = libro({ A1: "=B1+1", B1: "=A1+1" });
  assert.equal(val(l, "A1"), E.CIRC);
});
prueba("lógicas", () => {
  assert.equal(f('=SI(A1>5;"alto";"bajo")', { A1: 7 }), "alto");
  assert.equal(f("=SI(FALSO;1)"), false);
  assert.equal(f("=SI.ERROR(1/0;\"nada\")"), "nada");
  assert.equal(f("=Y(1>0;2>1)"), true);
  assert.equal(f("=O(1>2;FALSO)"), false);
  assert.equal(f("=SI.CONJUNTO(A1<5;\"a\";A1<10;\"b\")", { A1: 7 }), "b");
});
prueba("condicionales", () => {
  const c = { A1: "pan", A2: "leche", A3: "pan", B1: 2, B2: 3, B3: 5 };
  assert.equal(f('=SUMAR.SI(A1:A3;"pan";B1:B3)', c), 7);
  assert.equal(f('=CONTAR.SI(B1:B3;">2")', c), 2);
  assert.equal(f('=CONTAR.SI(A1:A3;"p*")', c), 2);
  assert.equal(f('=SUMAR.SI.CONJUNTO(B1:B3;A1:A3;"pan";B1:B3;">2")', c), 5);
  assert.equal(f('=PROMEDIO.SI(A1:A3;"pan";B1:B3)', c), 3.5);
});
prueba("búsqueda", () => {
  const c = { A1: "Ana", A2: "Luis", A3: "Marta", B1: 30, B2: 25, B3: 41 };
  assert.equal(f('=BUSCARV("Luis";A1:B3;2;FALSO)', c), 25);
  assert.equal(f('=BUSCARV("Nadie";A1:B3;2;FALSO)', c), E.ND);
  assert.equal(f('=BUSCARX("Marta";A1:A3;B1:B3)', c), 41);
  assert.equal(f('=COINCIDIR("Luis";A1:A3;0)', c), 2);
  assert.equal(f("=INDICE(A1:B3;3;2)", c), 41);
  assert.equal(f("=BUSCARV(26;B1:B3;1)", { B1: 10, B2: 20, B3: 30 }), 20);
});
prueba("texto", () => {
  assert.equal(f('=CONCATENAR("a";"b";1)'), "ab1");
  assert.equal(f('=IZQUIERDA("soffice";2)'), "so");
  assert.equal(f('=EXTRAE("soffice";2;3)'), "off");
  assert.equal(f('=LARGO("año")'), 3);
  assert.equal(f('=MAYUSC("ñu")'), "ÑU");
  assert.equal(f('=NOMPROPIO("maría josé")'), "María José");
  assert.equal(f('=SUSTITUIR("a-b-c";"-";"/")'), "a/b/c");
  assert.equal(f('=HALLAR("FI";"soffice")'), 4);
  assert.equal(f('=UNIRCADENAS(", ";VERDADERO;"a";"";"b")'), "a, b");
  assert.equal(f('=TEXTO(1234,5;"#.##0,00")'), "1.234,50");
  assert.equal(f('=TEXTO(0,256;"0,0%")'), "25,6%");
});
prueba("fechas", () => {
  const s = serialDe(2026, 11, 22);
  assert.equal(s, 46348);
  assert.equal(f("=FECHA(2026;11;22)"), 46348);
  assert.equal(f("=AÑO(A1)", { A1: s }), 2026);
  assert.equal(f("=MES(A1)", { A1: s }), 11);
  assert.equal(f("=DIASEM(A1;2)", { A1: s }), 7);
  assert.equal(f('=TEXTO(A1;"dd/mm/aaaa")', { A1: s }), "22/11/2026");
  assert.equal(f('=TEXTO(A1;"dddd d ""de"" mmmm")', { A1: s }), "domingo 22 de noviembre");
  assert.equal(f("=FIN.MES(A1;0)", { A1: s }), serialDe(2026, 11, 30));
  assert.equal(f('=SIFECHA(A1;A2;"A")', { A1: serialDe(2000, 5, 10), A2: s }), 26);
});
prueba("matemáticas", () => {
  assert.equal(f("=REDONDEAR(2,345;2)"), 2.35);
  assert.equal(f("=REDONDEAR(-2,5;0)"), -3);
  assert.equal(f("=RESIDUO(-3;2)"), 1);
  assert.equal(f("=ENTERO(-1,5)"), -2);
  assert.equal(f("=SUMAPRODUCTO(A1:A2;B1:B2)", { A1: 2, A2: 3, B1: 4, B2: 5 }), 23);
  assert.equal(f("=SUMAPRODUCTO((A1:A3>1)*B1:B3)", { A1: 1, A2: 2, A3: 3, B1: 10, B2: 20, B3: 30 }), 50);
  assert.ok(Math.abs(f("=PAGO(0,05/12;360;200000)") + 1073.64) < 0.01);
});
prueba("errores de sintaxis", () => {
  assert.equal(f("=SUMA(1;"), E.NOMBRE);
  assert.equal(f("=NOEXISTE(1)"), E.NOMBRE);
  assert.equal(f("=hola"), E.NOMBRE);
  assert.throws(() => analizar("=1+"));
});
prueba("mover fórmulas", () => {
  assert.equal(moverFormula("=A1+$B$2+C$3+$D4", 1, 2), "=C2+$B$2+E$3+$D5");
  assert.equal(moverFormula("=SUMA(A1:A3)", 2, 0), "=SUMA(A3:A5)");
  assert.equal(moverFormula("=A1", -1, 0), "=#¡REF!");
  assert.equal(moverFormula("=Datos!A1", 1, 0), "=Datos!A2");
  assert.equal(moverFormula('="A1"&A1', 1, 0), '="A1"&A2');
  assert.equal(moverFormula("=SUMA(A:A)", 3, 1), "=SUMA(B:B)");
});
prueba("insertar y quitar filas", () => {
  const op = (formula, eje, desde, n) => ajustarFormula(formula, { hojaFormula: "Hoja 1", hojaCambiada: "Hoja 1", eje, desde, n });
  assert.equal(op("=SUMA(A1:A10)", "f", 4, 2), "=SUMA(A1:A12)");
  assert.equal(op("=A5", "f", 2, 1), "=A6");
  assert.equal(op("=A2", "f", 2, 1), "=A2");
  assert.equal(op("=SUMA(A1:A10)", "f", 2, -3), "=SUMA(A1:A7)");
  assert.equal(op("=A4", "f", 2, -3), "=#¡REF!");
  assert.equal(op("=A8", "f", 2, -3), "=A5");
  assert.equal(op("=$C$1+D1", "c", 0, 1), "=$D$1+E1");
  assert.equal(op("=SUMA(A:A)", "f", 0, 5), "=SUMA(A:A)");
  assert.equal(ajustarFormula("=Datos!A5+A5", { hojaFormula: "Hoja 1", hojaCambiada: "Datos", eje: "f", desde: 0, n: 1 }), "=Datos!A6+A5");
});
prueba("renombrar hoja", () => {
  assert.equal(renombrarEnFormula("=Datos!A1+datos!B2", "Datos", "Mis datos"), "='Mis datos'!A1+'Mis datos'!B2");
});
prueba("formatos", () => {
  assert.equal(formatoExcel(1234.5, "#,##0.00"), "1.234,50");
  assert.equal(formatoExcel(0.256, "0.0%"), "25,6%");
  assert.equal(formatoExcel(-5, '#,##0.00 "€";[Red]-#,##0.00 "€"'), "-5,00 €");
  assert.equal(formatoExcel(3, "000"), "003");
  assert.equal(formatoExcel(46348.5, "dd/mm/yyyy hh:mm"), "22/11/2026 12:00");
  assert.equal(formatoExcel(0.75, "h:mm AM/PM"), "6:00 p. m.");
});
console.log(`${pasadas} grupos de pruebas del motor pasan${process.exitCode ? " (con fallos)" : ""}`);

// ---------------- modelo ----------------
const { Modelo } = await import("../web/js/hoja/modelo.js");
const mod = (celdas, extra = []) => new Modelo({ hojas: [{ nombre: "Hoja 1", celdas: Object.fromEntries(Object.entries(celdas).map(([k, v]) => [k, typeof v === "object" ? v : { v }])) }, ...extra] });
const V = (m, ref, h = 0) => val(m.libro, ref, h);
const R = (t) => { const [a, b] = t.split(":"); const p = (x) => { const mm = /^([A-Z]+)(\d+)$/.exec(x); let c = 0; for (const ch of mm[1]) c = c * 26 + ch.charCodeAt(0) - 64; return { c: c - 1, f: Number(mm[2]) - 1 }; }; const x = p(a), y = p(b || a); return { c1: x.c, f1: x.f, c2: y.c, f2: y.f }; };
const H = (m, i = 0) => m.hojas[i];

prueba("escribir con lo que se entiende", () => {
  const m = mod({});
  m.hacer("x", () => { m.escribir(H(m), 0, 0, "1.234,5"); m.escribir(H(m), 0, 1, "15%"); m.escribir(H(m), 0, 2, "22/11/2026"); m.escribir(H(m), 0, 3, "=suma(a1:a2)"); m.escribir(H(m), 0, 4, "12,50 €"); });
  assert.equal(V(m, "A1"), 1234.5);
  assert.equal(V(m, "A2"), 0.15);
  assert.equal(H(m).celda(0, 1).s.n.t, "porcentaje");
  assert.equal(V(m, "A3"), 46348);
  assert.equal(H(m).celda(0, 3).v, "=SUMA(A1:A2)");
  assert.equal(H(m).celda(0, 4).s.n.t, "moneda");
  m.deshacer();
  assert.equal(H(m).celdas.size, 0);
  m.rehacer();
  assert.equal(V(m, "A4"), 1234.65);
});
prueba("insertar y quitar filas con fórmulas", () => {
  const m = mod({ A1: 1, A2: 2, A3: 3, A4: "=SUMA(A1:A3)" }, [{ nombre: "Otra", celdas: { A1: { v: "='Hoja 1'!A3*10" } } }]);
  m.hacer("x", () => m.desplazar(H(m), "f", 1, 2));
  assert.equal(H(m).celda(0, 5).v, "=SUMA(A1:A5)");
  assert.equal(V(m, "A6"), 6);
  assert.equal(H(m, 1).celda(0, 0).v, "='Hoja 1'!A5*10");
  m.hacer("x", () => m.desplazar(H(m), "f", 0, -1));
  assert.equal(H(m).celda(0, 4).v, "=SUMA(A1:A4)");
  assert.equal(V(m, "A5"), 5);
  m.deshacer(); m.deshacer();
  assert.equal(H(m).celda(0, 3).v, "=SUMA(A1:A3)");
  assert.equal(H(m, 1).celda(0, 0).v, "='Hoja 1'!A3*10");
});
prueba("rellenar series", () => {
  const m = mod({ A1: 1, A2: 3, B1: "lunes", C1: "Tema 1", D1: "=A1*2", E1: { v: 46348, s: { n: { t: "fecha" } } } });
  m.hacer("x", () => { m.rellenar(H(m), R("A1:A2"), R("A1:A5")); m.rellenar(H(m), R("B1"), R("B1:B3")); m.rellenar(H(m), R("C1"), R("C1:C3")); m.rellenar(H(m), R("D1"), R("D1:D3")); m.rellenar(H(m), R("E1"), R("E1:E2")); });
  assert.deepEqual([V(m, "A3"), V(m, "A4"), V(m, "A5")], [5, 7, 9]);
  assert.deepEqual([V(m, "B2"), V(m, "B3")], ["martes", "miércoles"]);
  assert.equal(V(m, "C3"), "Tema 3");
  assert.equal(H(m).celda(3, 2).v, "=A3*2");
  assert.equal(V(m, "E2"), 46349);
});
prueba("ordenar con encabezado", () => {
  const m = mod({ A1: "Nombre", B1: "Edad", A2: "Luis", B2: 30, A3: "ana", B3: 25, A4: "Marta", B4: 41, C2: "=B2*2" });
  assert.equal(m.tieneEncabezado(H(m), R("A1:C4")), true);
  m.hacer("x", () => m.ordenar(H(m), R("A1:C4"), 0, true, true));
  assert.deepEqual([V(m, "A2"), V(m, "A3"), V(m, "A4")], ["ana", "Luis", "Marta"]);
  assert.equal(H(m).celda(2, 2).v, "=B3*2");
  m.hacer("x", () => m.ordenar(H(m), R("A1:C4"), 1, false, true));
  assert.deepEqual([V(m, "B2"), V(m, "B3"), V(m, "B4")], [41, 30, 25]);
});
prueba("copiar y pegar", () => {
  const m = mod({ A1: 2, B1: "=A1*10" });
  const datos = m.copiar(H(m), R("A1:B1"));
  m.hacer("x", () => m.pegar(H(m), R("A3"), datos));
  assert.equal(H(m).celda(1, 2).v, "=A3*10");
  assert.equal(V(m, "B3"), 20);
  m.hacer("x", () => m.pegar(H(m), R("A5"), datos, { soloValores: true }));
  assert.equal(H(m).celda(1, 4).v, 20);
  m.hacer("x", () => m.pegarTexto(H(m), R("D1"), "1,5\tx\n=D1*2\t22/11/2026"));
  assert.equal(V(m, "D1"), 1.5);
  assert.equal(V(m, "D2"), 3);
  assert.equal(V(m, "E2"), 46348);
});
prueba("hojas", () => {
  const m = mod({ A1: "=Datos!A1" }, [{ nombre: "Datos", celdas: { A1: { v: 7 } } }]);
  m.hacer("x", () => m.renombrarHoja(H(m, 1), "Mis datos"));
  assert.equal(H(m).celda(0, 0).v, "='Mis datos'!A1");
  assert.equal(V(m, "A1"), 7);
  assert.equal(m.validarNombre("Hoja 1", H(m, 1)), "Ya hay una hoja con ese nombre.");
  m.hacer("x", () => m.borrarHoja(1));
  assert.equal(H(m).celda(0, 0).v, "=#¡REF!");
  m.deshacer();
  assert.equal(m.hojas.length, 2);
});
prueba("guardar y volver a abrir", () => {
  const m = mod({ A1: 2, A2: "=A1+1", B1: { v: "x", s: { b: 1 } } });
  const json = m.libro.json();
  assert.equal(json.hojas[0].celdas.A2.r, 3);
  const otra = new Modelo(json);
  assert.equal(V(otra, "A2"), 3);
  assert.equal(otra.hojas[0].celda(1, 0).s.b, 1);
});
console.log(`${pasadas} grupos en total`);
