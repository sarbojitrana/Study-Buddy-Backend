const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const config = require('../config');
const validate = require('../middleware/validate');
const { authLimiter } = require('../middleware/rateLimiter');
const asyncHandler = require('../utils/asyncHandler');
const userService = require('../services/userService');
const { registerRules, loginRules } = require('../validators/authValidators');

const router = express.Router();

// A real hash to compare against when the account doesn't exist, so a miss
// costs the same wall-clock time as a wrong password (see the login handler).
const DUMMY_HASH = bcrypt.hashSync('unused-placeholder-value', 12);

const jwtCookieOptions = {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: config.jwt.cookieSameSite,
    maxAge: config.jwt.cookieMaxAgeMs,
    path: '/'
};

function issueSession(res, user) {
    const token = jwt.sign({ id: user._id }, config.jwt.secret, {
        expiresIn: config.jwt.expiresIn
    });
    res.cookie('token', token, jwtCookieOptions);
}

// GET: login page
router.get('/login', (req, res) => res.render('login'));

// GET: register page
router.get('/register', (req, res) => res.render('register'));

// POST: register new user
router.post(
    '/register',
    authLimiter,
    validate(registerRules, { view: 'register' }),
    asyncHandler(async (req, res) => {
        const { username, email, password } = req.body;

        const existing = await User.findOne({ $or: [{ email }, { username }] });
        if (existing) {
            const field = existing.email === email ? 'Email' : 'Username';
            return res.status(409).render('register', { error: `${field} already in use` });
        }

        const user = await User.create({ username, email, password });
        issueSession(res, user);

        return res.redirect('/dashboard');
    })
);

// POST: login
router.post(
    '/login',
    authLimiter,
    validate(loginRules, { view: 'login' }),
    asyncHandler(async (req, res) => {
        const { email, password } = req.body;

        const user = await User.findOne({ email });

        // Same message and roughly the same amount of work whether the account
        // exists or not, so this endpoint can't be used to enumerate users.
        if (!user) {
            await bcrypt.compare(password, DUMMY_HASH);
            return res.status(401).render('login', { error: 'Invalid email or password' });
        }

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(401).render('login', { error: 'Invalid email or password' });
        }

        issueSession(res, user);

        // Fire-and-forget: a failed bookkeeping write shouldn't fail the login.
        user.updateLastLogin()
            .then(() => userService.invalidateUser(user._id))
            .catch(err => console.error('[Auth/Login] lastLogin update failed:', err.message));

        return res.redirect('/dashboard');
    })
);

// POST/GET: logout
async function logout(req, res) {
    res.clearCookie('token', { path: '/' });
    return res.redirect('/auth/login');
}

router.post('/logout', logout);
router.get('/logout', logout);

module.exports = router;
