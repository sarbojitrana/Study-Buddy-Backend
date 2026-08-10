/**
 * Error carrying an HTTP status. Anything thrown that is *not* an AppError is
 * treated as an unexpected bug by the error handler: logged with a stack and
 * reported to the client as a generic 500.
 */
class AppError extends Error {
    constructor(message, statusCode = 500, details = null) {
        super(message);
        this.name = 'AppError';
        this.statusCode = statusCode;
        // Marks the message as safe to show a client.
        this.isOperational = true;
        this.details = details;
        Error.captureStackTrace(this, this.constructor);
    }

    static badRequest(message, details) {
        return new AppError(message, 400, details);
    }

    static unauthorized(message = 'Authentication required') {
        return new AppError(message, 401);
    }

    static forbidden(message = 'You do not have access to this resource') {
        return new AppError(message, 403);
    }

    static notFound(message = 'Resource not found') {
        return new AppError(message, 404);
    }

    static tooManyRequests(message = 'Too many requests') {
        return new AppError(message, 429);
    }
}

module.exports = AppError;
