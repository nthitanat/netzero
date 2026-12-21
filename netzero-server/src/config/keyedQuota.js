const positive = (value) => Number.isSafeInteger(value) && value > 0;

// In-memory sliding-window quota per key. When maxKeys is reached the least recently used key
// is forgotten, so memory stays bounded however many keys arrive.
function createKeyedQuota({ limit, windowMs, maxKeys = 10000, clock = Date.now } = {}) {
  if (!positive(limit) || !positive(windowMs) || !positive(maxKeys)) {
    throw new TypeError('Keyed quota limits must be positive integers');
  }
  const takes = new Map();
  function take(key) {
    const now = clock();
    const recent = (takes.get(key) || []).filter((at) => at > now - windowMs);
    takes.delete(key);
    if (takes.size >= maxKeys) takes.delete(takes.keys().next().value);
    const allowed = recent.length < limit;
    if (allowed) recent.push(now);
    takes.set(key, recent);
    return allowed;
  }
  return { take, size: () => takes.size };
}

module.exports = { createKeyedQuota };
