const { randomUUID } = require('crypto');

/**
 * Tags each request with an id, echoes it back on the response, and exposes it
 * to logs and error output. When a user reports "it broke at 14:32" this is
 * what turns that into a single grep.
 */
module.exports = function requestContext(req, res, next) {
    const incoming = req.headers['x-request-id'];
    req.id = typeof incoming === 'string' && incoming.length <= 200 ? incoming : randomUUID();
    res.setHeader('X-Request-Id', req.id);
    next();
};
