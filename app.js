const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const mongoSanitize = require('express-mongo-sanitize');
const methodOverride = require('method-override');

const config = require('./config');
const requestContext = require('./middleware/requestContext');
const { globalLimiter } = require('./middleware/rateLimiter');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const requireAuth = require('./middleware/requireAuth');
const { attachUser } = requireAuth;

const authRoutes = require('./routes/authRoutes');
const taskRoutes = require('./routes/taskRoutes');
const healthRoutes = require('./routes/healthRoutes');

const app = express();

// ─── Platform ────────────────────────────────────────────────────────────────
// Behind a PaaS load balancer req.ip is the proxy's address unless we say how
// many hops to trust. Rate limiting is only as good as this setting.
app.set('trust proxy', config.trustProxy);
app.disable('x-powered-by');

// ─── Observability ───────────────────────────────────────────────────────────
app.use(requestContext);

morgan.token('id', (req) => req.id);
app.use(morgan(
    config.isProduction
        ? ':id :remote-addr :method :url :status :res[content-length] - :response-time ms'
        : ':id :method :url :status - :response-time ms',
    {
        skip: (req) => req.path.startsWith('/styles') || req.path === '/health'
    }
));

// ─── Security ────────────────────────────────────────────────────────────────
app.use(helmet({
    // The EJS views carry inline <style> and <script> blocks, so a strict CSP
    // would blank the UI. Everything else helmet sets still applies.
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false
}));

app.use(cors({
    origin(origin, callback) {
        // No Origin header: same-origin navigation, curl, or a server-to-server
        // call. Those aren't subject to CORS anyway.
        if (!origin) return callback(null, true);
        if (config.corsOrigins.includes(origin)) return callback(null, true);
        return callback(new Error(`Origin ${origin} is not allowed by CORS`));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
}));

// ─── Parsing ─────────────────────────────────────────────────────────────────
// Explicit limits: the default 100kb is fine here, and being explicit keeps an
// oversized body a 413 rather than an out-of-memory event.
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
app.use(cookieParser());
app.use(methodOverride('_method'));

// Strips $-prefixed and dotted keys so a body like {"email": {"$ne": null}}
// can't turn a findOne into an operator query.
app.use(mongoSanitize({ replaceWith: '_' }));

// ─── Performance ─────────────────────────────────────────────────────────────
app.use(compression());

// ─── Views and static assets ─────────────────────────────────────────────────
app.set('view engine', 'ejs');
app.set('views', config.viewsDir);
app.use('/styles', express.static(config.stylesDir, {
    maxAge: config.isProduction ? '7d' : 0,
    etag: true
}));

// ─── Rate limiting ───────────────────────────────────────────────────────────
// Registered after static assets so CSS never eats a request from the budget.
app.use(globalLimiter);

// ─── Routes ──────────────────────────────────────────────────────────────────
app.use('/health', healthRoutes);
app.use('/auth', authRoutes);
app.use('/tasks', taskRoutes);

app.get('/', attachUser, (req, res) => {
    res.render('home', { user: req.user });
});

app.get('/dashboard', requireAuth, (req, res) => res.redirect('/tasks'));

// ─── Error handling ──────────────────────────────────────────────────────────
// Order matters: unmatched routes first, then the four-argument error handler.
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;

// Allow both `node app.js` and `node server.js` to boot the service.
if (require.main === module) {
    require('./server');
}
