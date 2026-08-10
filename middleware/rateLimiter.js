const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { RedisStore } = require('rate-limit-redis');
const redis = require('../config/redis');
const config = require('../config');
const { wantsJson } = require('../utils/http');

/**
 * Rate limiting, backed by Redis when available so limits hold across every
 * instance of the app. Without Redis it silently falls back to
 * express-rate-limit's per-process memory store, which is correct for a single
 * dyno and merely lenient for several.
 */

/**
 * A Redis-backed store that survives Redis not being there.
 *
 * RedisStore loads two LUA scripts the moment it is constructed and caches
 * their SHAs forever. That makes it fragile in two ways worth guarding against:
 *
 *   - Constructed while Redis is unreachable (a limiter is built at import
 *     time, before the socket connects, and Redis may be slow or down at
 *     deploy), the script load rejects and the store never recovers — rate
 *     limiting is then silently off for the life of the process.
 *   - After a Redis restart the cached SHAs point at scripts that no longer
 *     exist.
 *
 * So the real store is built lazily, only while the connection is up, and
 * rebuilt whenever the connection generation changes.
 */
class ResilientRedisStore {
    constructor(name) {
        this.name = name;
        this.prefix = `${config.redis.keyPrefix}rl:${name}:`;
        // Keys live in Redis and are shared between instances.
        this.localKeys = false;
        this.options = null;
        this.delegate = null;
        this.generation = -1;
    }

    init(options) {
        this.options = options;
    }

    resolve() {
        if (!redis.isReady()) return null;
        if (this.delegate && this.generation === redis.generation()) return this.delegate;

        const store = new RedisStore({
            prefix: this.prefix,
            sendCommand: (...args) => redis.client.call(...args)
        });

        // init() is async and rejects if the connection drops mid-load. Nothing
        // else awaits it, so an uncaught rejection here would reach the
        // process-level handler and take the server down.
        Promise.resolve(store.init(this.options)).catch(() => {
            if (this.delegate === store) this.delegate = null;
        });

        this.delegate = store;
        this.generation = redis.generation();
        return store;
    }

    async increment(key) {
        const store = this.resolve();
        if (!store) throw new Error(`Redis unavailable — "${this.name}" limit not enforced`);
        try {
            return await store.increment(key);
        } catch (err) {
            // Drop a poisoned delegate so the next request rebuilds it.
            this.delegate = null;
            throw err;
        }
    }

    async decrement(key) {
        const store = this.resolve();
        if (store) await store.decrement(key);
    }

    async resetKey(key) {
        const store = this.resolve();
        if (store) await store.resetKey(key);
    }

    async get(key) {
        const store = this.resolve();
        return store ? store.get(key) : undefined;
    }
}

function buildStore(name) {
    if (!redis.isEnabled()) return undefined; // express-rate-limit's MemoryStore
    return new ResilientRedisStore(name);
}

/**
 * Limits are per-user once we know who the user is, and per-IP before that.
 * Keying authenticated traffic by IP alone would let one office NAT exhaust the
 * quota for everyone behind it.
 */
function defaultKeyGenerator(req) {
    if (req.user && req.user._id) return `u:${req.user._id}`;
    return `ip:${ipKeyGenerator(req.ip)}`;
}

function createLimiter({ name, max, windowMs = config.rateLimit.windowMs, message, keyGenerator, ...rest }) {
    return rateLimit({
        windowMs,
        limit: max,
        standardHeaders: 'draft-7', // RateLimit / RateLimit-Policy headers
        legacyHeaders: false,
        // If Redis is down, allow the request through rather than 500 the API.
        passOnStoreError: true,
        store: buildStore(name),
        keyGenerator: keyGenerator || defaultKeyGenerator,
        handler: (req, res, next, options) => {
            const retryAfterSeconds = Math.ceil(options.windowMs / 1000);
            res.setHeader('Retry-After', retryAfterSeconds);

            const text = message || 'Too many requests. Please try again later.';
            if (wantsJson(req)) {
                return res.status(429).json({
                    success: false,
                    error: text,
                    retryAfter: retryAfterSeconds
                });
            }
            return res.status(429).render('error', { message: text, error: {} });
        },
        ...rest
    });
}

// Broad backstop for all traffic.
const globalLimiter = createLimiter({
    name: 'global',
    max: config.rateLimit.global,
    message: 'Too many requests from this client. Please slow down.',
    // Static assets and health probes shouldn't consume the budget.
    skip: (req) => req.path.startsWith('/styles') || req.path.startsWith('/health')
});

// Credential endpoints: the ones worth brute-forcing.
const authLimiter = createLimiter({
    name: 'auth',
    max: config.rateLimit.auth,
    message: 'Too many authentication attempts. Please try again in 15 minutes.',
    // Only failed attempts count, so a legitimate user logging in repeatedly
    // across devices isn't punished.
    skipSuccessfulRequests: true,
    // Always per-IP: there is no req.user yet, and keying on the submitted
    // email would let an attacker rotate emails to dodge the limit.
    keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip)}`
});

// Mutating task endpoints.
const writeLimiter = createLimiter({
    name: 'write',
    max: config.rateLimit.write,
    windowMs: 60 * 1000,
    message: 'You are creating or changing tasks too quickly. Please wait a moment.'
});

module.exports = { globalLimiter, authLimiter, writeLimiter, createLimiter };
