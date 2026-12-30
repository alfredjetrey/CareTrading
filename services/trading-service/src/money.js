/**
 * Money helpers. Prices are held as INTEGER CENTS in memory and as NUMERIC in
 * PostgreSQL - never as binary floating point - so there are no rounding
 * errors in balances.
 */

/** @param {number} cents */
export const centsToDecimal = (cents) => {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
};

/** @param {string|number} decimal */
export const decimalToCents = (decimal) => Math.round(Number(decimal) * 100);
