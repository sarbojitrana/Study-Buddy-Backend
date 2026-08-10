const Redis = require('ioredis');
const config = require('./index');

/**
 * Redis is an optional dependency of this app. When REDIS_URL is unset (local
 * dev, CI) everything degrades gracefully: caching becomes a no-op and rate
 * limiting falls back to express-rate-limit's in-memory store.
 */

let client = null;
let ready = false;
// Sticks once the first connection succeeds. Lets callers tell "still starting
// up" apart from "was up and has now fallen over" — the two want opposite
// behaviour: queue in the first case, fail fast in the second.
let everConnected = false;
// Bumped on every successful (re)connect. Consumers that cache connection-bound
// state — such as server-side LUA script SHAs — watch this to know when to
// rebuild, since a restarted Redis has an empty script cache.
let generation = 0;

if (config.redis.url) {
    // No ioredis `keyPrefix` on purpose: it is applied inconsistently to
    // EVALSHA/SCAN, which both the cache and the rate-limit store rely on.
    // Callers prefix their own keys instead (see utils/cache.js).
    client = new Redis(config.redis.url, {
        // Don't let a slow or unreachable Redis hold requests open. These three
        // together bound the worst case: a command waits at most commandTimeout,
        // and gives up entirely after maxRetriesPerRequest reconnect attempts.
        connectTimeout: 5000,
        commandTimeout: 2000,
        maxRetriesPerRequest: 2,
        // Off deliberately: a queued command waits out commandTimeout before
        // failing, so during an outage every request would stall seconds before
        // falling back. Failing instantly is what keeps a cache outage from
        // becoming an availability incident. Callers that need a live connection
        // check isReady() first (see utils/cache.js and middleware/rateLimiter.js).
        enableOfflineQueue: false,
        retryStrategy: (attempt) => Math.min(attempt * 200, 5000)
    });

    client.on('ready', () => {
        ready = true;
        everConnected = true;
        generation += 1;
        console.log('[Redis] Connected');
    });

    client.on('end', () => {
        ready = false;
        console.warn('[Redis] Connection closed');
    });

    let lastErrorAt = 0;
    client.on('error', (err) => {
        ready = false;
        // ioredis retries aggressively; throttle the log so a dead Redis
        // doesn't flood stdout.
        const now = Date.now();
        if (now - lastErrorAt > 10000) {
            lastErrorAt = now;
            console.error('[Redis] Error:', err.message);
        }
    });
} else {
    console.warn('[Redis] REDIS_URL not set — caching disabled, rate limiting will use in-memory store');
}

module.exports = {
    client,
    isEnabled: () => Boolean(client),
    isReady: () => ready,
    hasConnected: () => everConnected,
    generation: () => generation,
    async ping() {
        if (!client) return false;
        try {
            const pong = await client.ping();
            return pong === 'PONG';
        } catch (err) {
            return false;
        }
    },
    async quit() {
        if (!client) return;
        try {
            await client.quit();
        } catch (err) {
            client.disconnect();
        }
    }
};
