/** Locale-aware formatting helpers (Canadian English, CAD). */
const money = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });
const date = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'medium' });

export const fmtMoney = (n: number | string) => money.format(Number(n));
export const fmtDate = (iso: string) => date.format(new Date(iso));
export const fmtPct = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
