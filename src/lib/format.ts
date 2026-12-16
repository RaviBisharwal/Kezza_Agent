// Creating an Intl formatter is slow on phones, so each one is made once.
const moneyFormats = new Map<string, Intl.NumberFormat>();
const dateFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

function moneyFormat(currency: string, notation: Intl.NumberFormatOptions['notation']) {
  const key = `${currency} ${notation}`;
  let format = moneyFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat('en-IN', { style: 'currency', currency, notation, maximumFractionDigits: 2 });
    moneyFormats.set(key, format);
  }
  return format;
}

export function formatMoney(minorUnits: number, currency: string, notation: Intl.NumberFormatOptions['notation'] = 'standard') {
  const amount = minorUnits / 100;
  try {
    return moneyFormat(currency, notation).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

export function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : dateFormat.format(date);
}
