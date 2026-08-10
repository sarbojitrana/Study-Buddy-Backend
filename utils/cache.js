const redis = require('../config/redis');
const config = require('../config');

// The ioredis client deliberately carries no keyPrefix, so namespacing happens
// here. Everything the cache writes lives under `<prefix>cache:`.
const NS = `${config.redis.keyPrefix}cache:`;
const k = (key) => `${NS}${key}`;

/**
 * Thin caching facade over Redis.
 *
 * Two rules govern everything here:
 *  1. A cache failure is never a request failure — every method swallows errors
 *     and behaves as a miss.
 *  2. Invalidation is O(1). Instead of SCAN-ing for keys to delete, each
 *     namespace (e.g. a user's tasks) carries a version counter baked into the
 *     key. Bumping the counter orphans every old key at once; the orphans age
 *     out via their own TTL.
 */

const stats = { hits: 0, misses: 0, errors: 0, sets: 0, invalidations: 0 };

const enabled = () => redis.isEnabled() && redis.isReady();

async function get(key) {
    if (!enabled()) return null;
    try {
        const raw = await redis.client.get(k(key));
        if (raw === null) {
            stats.misses += 1;
            return null;
        }
        stats.hits += 1;
        return JSON.parse(raw);
    } catch (err) {
        stats.errors += 1;
        return null;
    }
}

async function set(key, value, ttlSeconds) {
    if (!enabled()) return false;
    try {
        await redis.client.set(k(key), JSON.stringify(value), 'EX', ttlSeconds);
        stats.sets += 1;
        return true;
    } catch (err) {
        stats.errors += 1;
        return false;
    }
}

async function del(...keys) {
    if (!enabled() || keys.length === 0) return false;
    try {
        await redis.client.del(...keys.map(k));
        return true;
    } catch (err) {
        stats.errors += 1;
        return false;
    }
}

/**
 * Current version of a namespace. Missing counter == version 1.
 */
async function version(namespace) {
    if (!enabled()) return 0;
    try {
        const value = await redis.client.get(k(`ver:${namespace}`));
        return value ? Number(value) : 1;
    } catch (err) {
        stats.errors += 1;
        return 0;
    }
}

/**
 * Invalidate every key in a namespace in a single round trip.
 */
async function invalidate(namespace) {
    if (!enabled()) return false;
    try {
        await redis.client.incr(k(`ver:${namespace}`));
        stats.invalidations += 1;
        return true;
    } catch (err) {
        stats.errors += 1;
        return false;
    }
}

/**
 * Read-through cache. On a miss it runs `producer`, stores the result, and
 * returns it. `namespace` opts the key into versioned invalidation.
 */
async function wrap(key, ttlSeconds, producer, namespace = null) {
    if (!enabled()) return producer();

    let fullKey = key;
    if (namespace) {
        const v = await version(namespace);
        // version() returning 0 means Redis just failed — skip the cache path.
        if (v === 0) return producer();
        fullKey = `${namespace}:v${v}:${key}`;
    }

    const cached = await get(fullKey);
    if (cached !== null) return cached;

    const fresh = await producer();
    if (fresh !== undefined && fresh !== null) {
        await set(fullKey, fresh, ttlSeconds);
    }
    return fresh;
}

const keys = {
    user: (userId) => `user:${userId}`,
    userTasks: (userId) => `tasks:${userId}`,
    taskList: () => 'list',
    calendar: () => 'calendar',
    day: (date) => `day:${date}`
};

function getStats() {
    const total = stats.hits + stats.misses;
    return {
        ...stats,
        hitRate: total === 0 ? null : Number((stats.hits / total).toFixed(3))
    };
}

module.exports = { get, set, del, wrap, version, invalidate, keys, getStats, enabled };
