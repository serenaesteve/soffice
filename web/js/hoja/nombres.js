// Nombres de las funciones en español (como en Excel en español) y su nombre en los archivos .xlsx.
// Lo lee también el servidor (api/ooxml/formulas.py) para traducir las fórmulas al importar y
// exportar: entre las llaves solo puede haber JSON.
export const NOMBRES = {
  "SUMA": "SUM", "PROMEDIO": "AVERAGE", "CONTAR": "COUNT", "CONTARA": "COUNTA", "CONTAR.BLANCO": "COUNTBLANK",
  "CONTAR.SI": "COUNTIF", "CONTAR.SI.CONJUNTO": "COUNTIFS", "SUMAR.SI": "SUMIF", "SUMAR.SI.CONJUNTO": "SUMIFS",
  "PROMEDIO.SI": "AVERAGEIF", "PROMEDIO.SI.CONJUNTO": "AVERAGEIFS", "MAX.SI.CONJUNTO": "MAXIFS", "MIN.SI.CONJUNTO": "MINIFS",
  "MAX": "MAX", "MIN": "MIN", "MEDIANA": "MEDIAN", "MODA": "MODE", "DESVEST": "STDEV", "DESVESTP": "STDEVP",
  "VAR": "VAR", "VARP": "VARP", "JERARQUIA": "RANK", "K.ESIMO.MAYOR": "LARGE", "K.ESIMO.MENOR": "SMALL",
  "SI": "IF", "SI.CONJUNTO": "IFS", "SI.ERROR": "IFERROR", "SI.ND": "IFNA", "Y": "AND", "O": "OR", "NO": "NOT", "XO": "XOR",
  "VERDADERO": "TRUE", "FALSO": "FALSE", "CAMBIAR": "SWITCH",
  "BUSCARV": "VLOOKUP", "BUSCARH": "HLOOKUP", "BUSCARX": "XLOOKUP", "BUSCAR": "LOOKUP", "COINCIDIR": "MATCH",
  "INDICE": "INDEX", "ELEGIR": "CHOOSE", "FILA": "ROW", "FILAS": "ROWS", "COLUMNA": "COLUMN", "COLUMNAS": "COLUMNS",
  "REDONDEAR": "ROUND", "REDONDEAR.MAS": "ROUNDUP", "REDONDEAR.MENOS": "ROUNDDOWN", "ENTERO": "INT", "TRUNCAR": "TRUNC",
  "ABS": "ABS", "RAIZ": "SQRT", "POTENCIA": "POWER", "RESIDUO": "MOD", "PRODUCTO": "PRODUCT", "SUMAPRODUCTO": "SUMPRODUCT",
  "ALEATORIO": "RAND", "ALEATORIO.ENTRE": "RANDBETWEEN", "PI": "PI", "EXP": "EXP", "LN": "LN", "LOG": "LOG", "LOG10": "LOG10",
  "SIGNO": "SIGN", "MULTIPLO.SUPERIOR": "CEILING", "MULTIPLO.INFERIOR": "FLOOR", "COCIENTE": "QUOTIENT", "M.C.D": "GCD", "M.C.M": "LCM",
  "CONCATENAR": "CONCATENATE", "CONCAT": "CONCAT", "UNIRCADENAS": "TEXTJOIN", "IZQUIERDA": "LEFT", "DERECHA": "RIGHT",
  "EXTRAE": "MID", "LARGO": "LEN", "MAYUSC": "UPPER", "MINUSC": "LOWER", "NOMPROPIO": "PROPER", "ESPACIOS": "TRIM",
  "SUSTITUIR": "SUBSTITUTE", "REEMPLAZAR": "REPLACE", "ENCONTRAR": "FIND", "HALLAR": "SEARCH", "TEXTO": "TEXT",
  "VALOR": "VALUE", "REPETIR": "REPT", "IGUAL": "EXACT", "CARACTER": "CHAR", "CODIGO": "CODE",
  "HOY": "TODAY", "AHORA": "NOW", "FECHA": "DATE", "NSHORA": "TIME", "AÑO": "YEAR", "MES": "MONTH", "DIA": "DAY",
  "HORA": "HOUR", "MINUTO": "MINUTE", "SEGUNDO": "SECOND", "DIASEM": "WEEKDAY", "NUM.DE.SEMANA": "WEEKNUM",
  "DIAS": "DAYS", "FECHA.MES": "EDATE", "FIN.MES": "EOMONTH", "DIAS.LAB": "NETWORKDAYS", "SIFECHA": "DATEDIF",
  "ESBLANCO": "ISBLANK", "ESNUMERO": "ISNUMBER", "ESTEXTO": "ISTEXT", "ESERROR": "ISERROR", "ESNOD": "ISNA",
  "ESLOGICO": "ISLOGICAL", "NOD": "NA",
  "PAGO": "PMT", "VF": "FV", "VA": "PV", "VNA": "NPV"
};

// Funciones que en el .xlsx van con el prefijo _xlfn. (llegaron después de Excel 2007).
export const XLFN = ["XLOOKUP", "CONCAT", "TEXTJOIN", "IFS", "MAXIFS", "MINIFS", "SWITCH", "DAYS", "IFNA", "XOR"];

// Errores: como se escriben en español y en el archivo.
export const ERRORES = {
  "#¡NULO!": "#NULL!", "#¡DIV/0!": "#DIV/0!", "#¡VALOR!": "#VALUE!", "#¡REF!": "#REF!",
  "#¿NOMBRE?": "#NAME?", "#¡NUM!": "#NUM!", "#N/D": "#N/A", "#¡CIRC!": "#REF!"
};
