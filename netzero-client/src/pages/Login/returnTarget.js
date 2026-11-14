export function marketProductId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value)) return null;
  const id = Number(value);
  return id <= 2147483647 ? id : null;
}

export function safeReturnTarget(value) {
  if (value === '/' || value === '/market') return value;
  if (typeof value !== 'string' || !value.startsWith('/market/')) return null;
  const id = marketProductId(value.slice('/market/'.length));
  return id ? '/market/' + id : null;
}
