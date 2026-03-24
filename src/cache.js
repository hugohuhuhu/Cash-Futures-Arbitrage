const cacheStore = new Map();

async function remember(key, ttlMs, loader) {
  const now = Date.now();
  const existing = cacheStore.get(key);

  if (existing?.value !== undefined && existing.expiresAt > now) {
    return existing.value;
  }

  if (existing?.promise) {
    return existing.promise;
  }

  const promise = Promise.resolve()
    .then(loader)
    .then((value) => {
      cacheStore.set(key, {
        value,
        expiresAt: Date.now() + ttlMs,
      });
      return value;
    })
    .catch((error) => {
      cacheStore.delete(key);
      throw error;
    });

  cacheStore.set(key, {
    promise,
    expiresAt: 0,
  });

  return promise;
}

module.exports = {
  remember,
};
