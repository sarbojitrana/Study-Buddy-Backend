/**
 * This app serves both server-rendered EJS pages and JSON to the front end, so
 * almost every non-happy path needs to answer "which one is this?". Centralised
 * here so the answer is consistent across routes, the rate limiter, and the
 * error handler.
 */
function wantsJson(req) {
    if (req.xhr) return true;
    if (req.path.startsWith('/api')) return true;

    const accept = req.headers.accept || '';
    if (accept.includes('application/json')) return true;

    // A JSON body with no explicit Accept header is almost always a fetch call.
    const contentType = req.headers['content-type'] || '';
    if (contentType.includes('application/json') && !accept.includes('text/html')) return true;

    return false;
}

module.exports = { wantsJson };
