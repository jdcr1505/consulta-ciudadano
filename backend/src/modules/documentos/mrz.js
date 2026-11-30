// Lectura de la zona MRZ de la cédula de ciudadanía DIGITAL colombiana (ICAO 9303, 3 líneas × 30 caracteres).
//
// Distribución de ESTA cédula (confirmada leyendo una cédula real):
//   Línea 1: "ICCOL" + números propios del documento (NO es la cédula) + "<<<"
//   Línea 2: AAMMDD nacimiento + dígito, sexo, AAMMDD vencimiento + dígito, "COL",
//            NÚMERO DE CÉDULA (11 posiciones, relleno con "<") + dígito de control compuesto
//   Línea 3: apellidos << nombres

const PESOS = [7, 3, 1];
const valor = (c) => (c === '<' ? 0 : /[0-9]/.test(c) ? Number(c) : c.charCodeAt(0) - 55); // A=10 … Z=35

export const digitoControl = (s) => [...s].reduce((acc, c, i) => acc + valor(c) * PESOS[i % 3], 0) % 10;

// Confusiones típicas del OCR en zonas numéricas.
const A_DIGITO = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', B: '8', G: '6', T: '7' };
export const aDigitos = (s) => [...s].map((c) => A_DIGITO[c] ?? c).join('');

const sinCeros = (d) => d.replace(/^0+(?=\d)/, '');
const unicos = (xs) => [...new Set(xs)];

/** Mayúsculas, sin espacios; recompone líneas MRZ si Tesseract las partió en dos renglones. */
export function normalizarTexto(texto) {
  const crudas = String(texto ?? '')
    .toUpperCase()
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, '').replace(/[^A-Z0-9<]/g, '<'))
    .filter((l) => l.length >= 8);

  const candidatas = [...crudas];
  for (let i = 0; i < crudas.length - 1; i++) {
    const unida = crudas[i] + crudas[i + 1];
    if (unida.length >= 24 && unida.length <= 38) {
      candidatas.push(unida);
    }
  }
  return candidatas.filter((l) => l.length >= 20);
}

const D = '[0-9OQDILZSBGT]';
const SEXO = '[MFX<K]';
const COL = 'C[O0QD][L1I]';
// Línea 2: nacimiento(6)+dígito, sexo, vencimiento(6)+dígito, COL, y el resto (cédula + dígito compuesto).
const LINEA2 = new RegExp(`(${D}{6})(${D})(${SEXO})(${D}{6})(${D})${COL}([A-Z0-9<]{8,16})`);
// Tolera confusiones habituales en "ICCOL" (1CCOL, ICC0L, 1CC01, etc.).
const INICIO_LINEA1 = /[I1L][CG<][CG][O0QD][L1I]/;

/** Línea 1 exacta de 30 caracteres (tolera ruido inicial y relleno '<<<' leído como K/C/E). */
function buscarLinea1(lineas) {
  for (const l of lineas) {
    const i = l.search(INICIO_LINEA1);
    if (i >= 0 && i <= 6) {
      const limpia = l
        .slice(i)
        .replace(/[KCE]{2,}$/, '')
        .padEnd(30, '<')
        .slice(0, 30);
      return limpia;
    }
  }
  return null;
}

/** Reconstruye las posibles colas de 12 caracteres (11 de cédula + 1 de control compuesto). */
function colasPosibles(cola) {
  if (cola.length === 12) return [cola];
  if (cola.length < 12) return [cola.slice(0, -1).padEnd(11, '<') + cola.slice(-1)];
  return unicos([
    cola.slice(0, 12),
    cola.slice(0, 11) + cola.slice(-1), // cuando Tesseract inserta un '<' extra en medio
    cola.slice(-12),
  ]);
}

/** Interpreta una línea candidata a "línea 2". Devuelve null si no tiene esa forma. */
export function interpretarLinea2(linea, linea1) {
  const m = linea.match(LINEA2);
  if (!m) return null;
  const nac = aDigitos(m[1]);
  const dn = Number(aDigitos(m[2]));
  const exp = aDigitos(m[4]);
  const de = Number(aDigitos(m[5]));
  const fechasOk = digitoControl(nac) === dn && digitoControl(exp) === de;

  for (const cola of colasPosibles(m[6])) {
    const opcional = cola.slice(0, 11);
    const bruto = opcional.match(/^[0-9OQDILZSBGT]+/)?.[0];
    if (!bruto) continue;

    // Si Tesseract leyó el primer '<' después de la cédula como 'L' o 'I', probamos ambos casos.
    const variantesBruto = /[LI]$/.test(bruto) && bruto.length > 6 ? [bruto, bruto.slice(0, -1)] : [bruto];

    for (const candidatoBruto of variantesBruto) {
      const numero = sinCeros(aDigitos(candidatoBruto));
      if (!/^\d{6,10}$/.test(numero)) continue;

      // Todo lo que sigue al número dentro de las 11 posiciones es relleno '<' (corrige K/C/E).
      const opcionalCorregido = aDigitos(candidatoBruto).padEnd(11, '<');
      const controlCompuesto = Number(aDigitos(cola.slice(11)));
      const compuestoOk =
        linea1 !== null &&
        digitoControl(linea1.slice(5, 30) + nac + dn + exp + de + opcionalCorregido) === controlCompuesto;

      if (compuestoOk) return { estructura: true, numero, confianza: 'alta', metodo: 'linea2_compuesto' };
      if (fechasOk) return { estructura: true, numero, confianza: 'media', metodo: 'linea2_fechas' };
    }
  }
  return { estructura: true };
}

/** Huella no sensible del texto leído (9 = dígito, A = letra, < = relleno) para diagnóstico. */
export function huellaMrz(texto) {
  return normalizarTexto(texto).map((l) => l.replace(/[0-9]/g, '9').replace(/[A-Z]/g, 'A'));
}

/**
 * Interpreta el texto crudo del OCR.
 *  confianza 'alta' : el dígito de control compuesto (líneas 1 y 2) cuadra.
 *  confianza 'media': cuadran los dígitos de control de las dos fechas, pero no se pudo validar el compuesto.
 */
export function interpretarMrz(texto) {
  const lineas = normalizarTexto(texto);
  const linea1 = buscarLinea1(lineas);
  let mejor = null;
  let hayEstructura = false;
  for (const l of lineas) {
    const r = interpretarLinea2(l, linea1);
    if (!r) continue;
    hayEstructura = true;
    if (r.numero && (!mejor || (r.confianza === 'alta' && mejor.confianza !== 'alta'))) mejor = r;
  }
  if (mejor) return { valido: true, identificacion: mejor.numero, confianza: mejor.confianza, metodo: mejor.metodo };
  return { valido: false, motivo: hayEstructura ? 'DIGITO_CONTROL_INVALIDO' : 'MRZ_NO_ENCONTRADA' };
}