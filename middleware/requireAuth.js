const jwt = require('jsonwebtoken');
const config = require('../config');
const userService = require('../services/userService');
const { wantsJson } = require('../utils/http');

/**
 * Resolves the JWT cookie to a user, or null. Never throws — an invalid or
 * expired token is an ordinary outcome, not an error.
 */
async function resolveUser(req) {
    const token = req.cookies && req.cookies.token;
    if (!token) return null;

    let decoded;
    try {
        decoded = jwt.verify(token, config.jwt.secret);
    } catch (err) {
        return null;
    }

    const user = await userService.getUserById(decoded.id);
    if (!user || user.isActive === false) return null;

    return user;
}

/**
 * Hard gate: no valid session, no access.
 */
async function requireAuth(req, res, next) {
    try {
        const user = await resolveUser(req);

        if (!user) {
            res.clearCookie('token');
            // A fetch() call expects a status it can branch on, not a 302 to
            // an HTML login page it will silently follow and fail to parse.
            if (wantsJson(req)) {
                return res.status(401).json({ success: false, error: 'Authentication required' });
            }
            return res.redirect('/auth/login');
        }

        req.user = user;
        return next();
    } catch (err) {
        return next(err);
    }
}

/**
 * Soft variant for pages that render differently when signed in (the landing
 * page) but are public either way.
 */
async function attachUser(req, res, next) {
    try {
        req.user = await resolveUser(req);
    } catch (err) {
        req.user = null;
    }
    return next();
}

module.exports = requireAuth;
module.exports.requireAuth = requireAuth;
module.exports.attachUser = attachUser;
module.exports.resolveUser = resolveUser;
