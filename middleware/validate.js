const { validationResult } = require('express-validator');
const AppError = require('../utils/AppError');
const { wantsJson } = require('../utils/http');

/**
 * Runs a set of express-validator rules and short-circuits on failure.
 *
 * How an HTML failure is presented matters: a form post should land back on the
 * form with a readable message, not on a generic "something broke" page. Pass
 * `view` to re-render a form in place, or `redirectTo` to bounce back to the
 * page the form lives on. API callers always get the field-by-field breakdown.
 */
function validate(rules, { view = null, redirectTo = null } = {}) {
    return [
        ...rules,
        (req, res, next) => {
            const result = validationResult(req);
            if (result.isEmpty()) return next();

            const details = result.array().map(e => ({
                field: e.path || e.param,
                message: e.msg
            }));

            if (!wantsJson(req)) {
                if (view) {
                    return res.status(400).render(view, { error: details[0].message });
                }
                if (redirectTo) {
                    const separator = redirectTo.includes('?') ? '&' : '?';
                    return res.redirect(
                        `${redirectTo}${separator}error=${encodeURIComponent(details[0].message)}`
                    );
                }
            }

            return next(new AppError('Validation failed', 400, details));
        }
    ];
}

module.exports = validate;
