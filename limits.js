// Small in-memory limit on repeated attempts, so a public address cannot be hammered for passwords.
export function limiter({ max, windowMs }) {
  const seen = new Map();
  const fresh = (key) => {
    const entry = seen.get(key);
    if (entry && entry.until > Date.now()) return entry;
    seen.delete(key);
    return null;
  };
  setInterval(() => [...seen.keys()].forEach(fresh), windowMs).unref();
  return {
    blocked: (key) => (fresh(key)?.count ?? 0) >= max,
    hit: (key) => {
      const entry = fresh(key) ?? { count: 0, until: Date.now() + windowMs };
      entry.count++;
      seen.set(key, entry);
    },
    clear: (key) => seen.delete(key),
  };
}
