export function formatMoney(minorUnits: number, currency: string, notation: Intl.NumberFormatOptions['notation'] = 'standard') {
  const amount = minorUnits / 100;
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency, notation, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

export function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
