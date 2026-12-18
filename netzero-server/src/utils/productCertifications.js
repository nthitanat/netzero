// mysql2 returns a JSON column parsed; a driver returning text is parsed here.
function parseCertifications(value) {
  if (value === null || value === undefined) return [];
  return typeof value === 'string' ? JSON.parse(value) : value;
}

module.exports = { parseCertifications };
