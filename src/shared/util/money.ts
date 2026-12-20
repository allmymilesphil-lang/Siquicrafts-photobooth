/**
 * Money is stored as integer centavos to avoid floating point errors.
 * Display currency is Philippine peso (PHP).
 */
export const CURRENCY = 'PHP';

export function formatPeso(centavos: number): string {
  return new Intl.NumberFormat('en-PH', { style: 'currency', currency: CURRENCY }).format(centavos / 100);
}

export function pesosToCentavos(pesos: number): number {
  return Math.round(pesos * 100);
}
