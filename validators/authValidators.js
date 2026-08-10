const { body } = require('express-validator');

/**
 * Input rules for the credential endpoints. These run before any database work,
 * so junk payloads never reach Mongo and never cost a bcrypt comparison.
 */

const registerRules = [
    body('username')
        .trim()
        .notEmpty().withMessage('Username is required')
        .isLength({ min: 3, max: 50 }).withMessage('Username must be between 3 and 50 characters')
        .matches(/^[a-zA-Z0-9_.-]+$/).withMessage('Username may only contain letters, numbers, and . _ -')
        .toLowerCase(),
    body('email')
        .trim()
        .notEmpty().withMessage('Email is required')
        .isEmail().withMessage('Please enter a valid email address')
        // Deliberately just lowercase, not normalizeEmail(): normalisation
        // strips Gmail +subaddresses and dots, which would stop existing
        // accounts registered under the raw address from logging in.
        .toLowerCase()
        .isLength({ max: 254 }).withMessage('Email is too long'),
    body('password')
        .isString().withMessage('Password is required')
        .isLength({ min: 6, max: 128 }).withMessage('Password must be between 6 and 128 characters')
];

const loginRules = [
    body('email')
        .trim()
        .notEmpty().withMessage('Email is required')
        .isEmail().withMessage('Please enter a valid email address')
        // Deliberately just lowercase, not normalizeEmail(): normalisation
        // strips Gmail +subaddresses and dots, which would stop existing
        // accounts registered under the raw address from logging in.
        .toLowerCase(),
    body('password')
        .isString().withMessage('Password is required')
        .notEmpty().withMessage('Password is required')
        .isLength({ max: 128 }).withMessage('Password is too long')
];

module.exports = { registerRules, loginRules };
