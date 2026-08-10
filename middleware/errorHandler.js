const AppError = require('../utils/AppError');
const config = require('../config');
const { wantsJson } = require('../utils/http');

/**
 * Anything that falls through the router is a 404. Registered *before* the
 * error handler, which is the order Express requires.
 */
function notFoundHandler(req, res, next) {
    if (wantsJson(req)) {
        return res.status(404).json({
            success: false,
            error: `Cannot ${req.method} ${req.originalUrl}`
        });
    }
    return res.status(404).render('404', { url: req.originalUrl });
}

/**
 * Translates driver- and library-specific failures into an AppError so the
 * response shape stays uniform and internals stay unexposed.
 */
function normalize(err) {
    if (err instanceof AppError) return err;

    // Mongoose schema validation
    if (err.name === 'ValidationError' && err.errors) {
        const details = Object.values(err.errors).map(e => ({
            field: e.path,
            message: e.message
        }));
        return new AppError('Validation failed', 400, details);
    }

    // Malformed ObjectId and friends
    if (err.name === 'CastError') {
        return new AppError(`Invalid value for ${err.path}`, 400);
    }

    // Unique index violation
    if (err.code === 11000) {
        const field = Object.keys(err.keyValue || {})[0] || 'field';
        return new AppError(`That ${field} is already in use`, 409);
    }

    if (err.name === 'JsonWebTokenError') return AppError.unauthorized('Invalid session token');
    if (err.name === 'TokenExpiredError') return AppError.unauthorized('Session expired');

    // Body parser rejecting malformed JSON
    if (err.type === 'entity.parse.failed') return new AppError('Malformed JSON body', 400);
    if (err.type === 'entity.too.large') return new AppError('Request body too large', 413);

    return null;
}

// eslint-disable-next-line no-unused-vars -- Express identifies error handlers by arity
function errorHandler(err, req, res, next) {
    const normalized = normalize(err);
    const isOperational = Boolean(normalized);
    const statusCode = normalized ? normalized.statusCode : 500;

    const logContext = `[${req.id || '-'}] ${req.method} ${req.originalUrl}`;
    if (isOperational && statusCode < 500) {
        console.warn(`${logContext} -> ${statusCode}: ${normalized.message}`);
    } else {
        // Unexpected: keep the full stack, it's a bug until proven otherwise.
        console.error(`${logContext} -> ${statusCode}:`, err);
    }

    // Never mask a 500 as a 200 if headers already went out.
    if (res.headersSent) return next(err);

    const clientMessage = isOperational
        ? normalized.message
        : 'Something went wrong on our end. Please try again.';

    if (wantsJson(req)) {
        const body = {
            success: false,
            error: clientMessage,
            requestId: req.id
        };
        if (normalized && normalized.details) body.details = normalized.details;
        if (!config.isProduction && !isOperational) body.stack = err.stack;
        return res.status(statusCode).json(body);
    }

    return res.status(statusCode).render('error', {
        message: clientMessage,
        error: config.isProduction ? {} : err
    });
}

module.exports = { notFoundHandler, errorHandler };
