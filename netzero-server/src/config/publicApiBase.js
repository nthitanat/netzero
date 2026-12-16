function getPublicApiBase({ apiPrefix, apiVersion, port, isProduction }, env = process.env) {
  const apiPath = `${apiPrefix}/${apiVersion}`;
  const configuredBase =
    env.NETZERO_PUBLIC_API_BASE_URL ||
    (isProduction ? env.NETZERO_AUTH_EXTERNAL_BASE_URL : `http://localhost:${port}`);
  let base;
  try {
    base = new URL(configuredBase);
  } catch {
    throw new Error('Set NETZERO_PUBLIC_API_BASE_URL to the public API mount');
  }
  const mount = base.pathname.replace(/\/+$/, '');
  if (
    !['https:', ...(isProduction ? [] : ['http:'])].includes(base.protocol) ||
    base.username ||
    base.password ||
    /[?#]/.test(base.href) ||
    mount.includes(apiPath + apiPath)
  ) {
    throw new Error('NETZERO_PUBLIC_API_BASE_URL is invalid for this deployment');
  }
  return base.origin + mount + (mount.endsWith(apiPath) ? '' : apiPath);
}

module.exports = { getPublicApiBase };
