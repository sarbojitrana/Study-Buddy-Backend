/**
 * Wraps an async route handler so a rejected promise reaches Express's error
 * handler instead of hanging the request. Without this, every handler needs its
 * own try/catch.
 */
module.exports = function asyncHandler(fn) {
    return function wrapped(req, res, next) {
        Promise.resolve(fn(req, res, next)).catch(next);
    };
};
