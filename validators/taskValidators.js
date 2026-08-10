const { body, param } = require('express-validator');

const TASK_STATUSES = ['pending', 'completed', 'missed'];

const taskIdRule = [
    param('id').isMongoId().withMessage('Invalid task id')
];

const dateParamRule = [
    param('date')
        .matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Date must be in YYYY-MM-DD format')
        .custom(value => !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)))
        .withMessage('Date is not a real calendar date')
];

const createTaskRules = [
    body('title')
        .trim()
        .notEmpty().withMessage('Title is required')
        .isLength({ max: 200 }).withMessage('Title must be 200 characters or fewer'),
    body('description')
        .optional({ values: 'falsy' })
        .trim()
        .isLength({ max: 2000 }).withMessage('Description must be 2000 characters or fewer'),
    body('scheduledFor')
        .notEmpty().withMessage('A scheduled date and time is required')
        .custom(value => !Number.isNaN(Date.parse(value)))
        .withMessage('Scheduled date is not a valid date')
];

const updateTaskRules = [
    ...taskIdRule,
    body('title')
        .trim()
        .notEmpty().withMessage('Title is required')
        .isLength({ max: 200 }).withMessage('Title must be 200 characters or fewer'),
    body('description')
        .optional({ values: 'falsy' })
        .trim()
        .isLength({ max: 2000 }).withMessage('Description must be 2000 characters or fewer'),
    body('scheduledFor')
        .optional({ values: 'falsy' })
        .custom(value => !Number.isNaN(Date.parse(value)))
        .withMessage('Scheduled date is not a valid date'),
    body('status')
        .optional({ values: 'falsy' })
        .isIn(TASK_STATUSES).withMessage(`Status must be one of: ${TASK_STATUSES.join(', ')}`)
];

const statusRules = [
    ...taskIdRule,
    body('status')
        .notEmpty().withMessage('Status is required')
        .isIn(TASK_STATUSES).withMessage(`Status must be one of: ${TASK_STATUSES.join(', ')}`)
];

module.exports = {
    TASK_STATUSES,
    taskIdRule,
    dateParamRule,
    createTaskRules,
    updateTaskRules,
    statusRules
};
