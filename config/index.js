const dotenv = require('dotenv');
const path = require('path');

dotenv.config();

// Fail fast at boot rather than at the first request that needs the value.
const REQUIRED = ['MONGO_URI', 'JWT_SECRET'];

const missing = REQUIRED.filter(key => !process.env[key]);
if (missing.length) {
    console.error(`[Config] Missing required environment variables: ${missing.join(', ')}`);
    process.exit(1);
}

if (process.env.JWT_SECRET.length < 32) {
    console.warn('[Config] JWT_SECRET is shorter than 32 characters — use a longer secret in production.');
}

const env = process.env.NODE_ENV || 'development';

// Comma-separated list, e.g. "https://a.com,https://b.com"
const corsOrigins = (process.env.CORS_ORIGINS || 'https://study-buddy-one.vercel.app')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);

const toInt = (value, fallback) => {
    const parsed = parseInt(value, 10);
    return Number.isNaN(parsed) ? fallback : parsed;
};

module.exports = {
    env,
    isProduction: env === 'production',
    isTest: env === 'test',
    port: toInt(process.env.PORT, 5000),
    // Number of proxy hops to trust (Render/Railway/Heroku sit behind one).
    trustProxy: toInt(process.env.TRUST_PROXY, 1),
    viewsDir: path.join(__dirname, '..', 'client/views'),
    stylesDir: path.join(__dirname, '..', 'client/styles'),
    mongoUri: process.env.MONGO_URI,
    jwt: {
        secret: process.env.JWT_SECRET,
        expiresIn: process.env.JWT_EXPIRES_IN || '1d',
        cookieMaxAgeMs: toInt(process.env.JWT_COOKIE_MAX_AGE_MS, 24 * 60 * 60 * 1000),
        // 'lax' is the safe default and blocks cross-site form POSTs, which is
        // most of the CSRF surface for a cookie session. A browser front end on
        // a *different* origin cannot send the cookie at all under 'lax' — that
        // setup needs 'none', which browsers only honour together with Secure.
        cookieSameSite: process.env.COOKIE_SAMESITE || 'lax'
    },
    corsOrigins,
    redis: {
        url: process.env.REDIS_URL || null,
        keyPrefix: process.env.REDIS_KEY_PREFIX || 'studybuddy:',
        // Cache TTLs in seconds
        ttl: {
            user: toInt(process.env.CACHE_TTL_USER, 300),
            taskList: toInt(process.env.CACHE_TTL_TASK_LIST, 60),
            calendar: toInt(process.env.CACHE_TTL_CALENDAR, 120)
        }
    },
    rateLimit: {
        windowMs: toInt(process.env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
        global: toInt(process.env.RATE_LIMIT_GLOBAL_MAX, 300),
        auth: toInt(process.env.RATE_LIMIT_AUTH_MAX, 10),
        write: toInt(process.env.RATE_LIMIT_WRITE_MAX, 60)
    },
    cleanup: {
        // Delete tasks scheduled more than this many days ago.
        retentionDays: toInt(process.env.TASK_RETENTION_DAYS, 30),
        intervalMs: toInt(process.env.TASK_CLEANUP_INTERVAL_MS, 6 * 60 * 60 * 1000)
    }
};
