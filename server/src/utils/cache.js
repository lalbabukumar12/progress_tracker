class TtlCache {
  constructor() {
    this.store = new Map();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key, value, ttlMs) {
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
    });
  }

  delete(key) {
    this.store.delete(key);
  }

  deleteByPrefix(prefix) {
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
      }
    }
  }
}

const CACHE_TTL = {
  PROFILE_MS: 10 * 60 * 1000,
  CONTESTS_MS: 30 * 60 * 1000,
  LEADERBOARD_MS: 5 * 60 * 1000,
};

const appCache = new TtlCache();

module.exports = { TtlCache, CACHE_TTL, appCache };
