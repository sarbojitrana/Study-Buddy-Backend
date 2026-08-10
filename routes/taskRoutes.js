const express = require('express');
const Task = require('../models/Task');
const requireAuth = require('../middleware/requireAuth');
const validate = require('../middleware/validate');
const { writeLimiter } = require('../middleware/rateLimiter');
const taskService = require('../services/taskService');
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const { wantsJson } = require('../utils/http');
const {
    taskIdRule,
    dateParamRule,
    createTaskRules,
    updateTaskRules,
    statusRules
} = require('../validators/taskValidators');

const router = express.Router();

router.use(requireAuth);

/**
 * Every mutation drops this user's cached views. Invalidation is a single INCR
 * against a version counter, so it costs one round trip regardless of how many
 * cached keys the user has.
 */
const afterWrite = (userId) => taskService.invalidateUser(userId);

/**
 * Redirect back to a form-friendly location, or answer JSON for fetch callers.
 */
function respond(req, res, { json, redirectTo }) {
    if (wantsJson(req)) return res.json({ success: true, ...json });
    return res.redirect(redirectTo);
}

// DASHBOARD VIEW — main tasks page
router.get('/', asyncHandler(async (req, res) => {
    const tasks = await taskService.listTasks(req.user._id);

    if (wantsJson(req)) {
        return res.json({ success: true, tasks, user: req.user });
    }
    return res.render('dashboard', {
        user: req.user,
        tasks,
        error: typeof req.query.error === 'string' ? req.query.error : null
    });
}));

// MONTHLY CALENDAR VIEW
router.get('/calendar', asyncHandler(async (req, res) => {
    const taskMap = await taskService.calendarMap(req.user._id);

    if (wantsJson(req)) return res.json({ success: true, taskMap });
    return res.render('calendar', { taskMap });
}));

// DAILY TASK VIEW
router.get('/day/:date', validate(dateParamRule), asyncHandler(async (req, res) => {
    const { date } = req.params;
    const tasks = await taskService.tasksForDay(req.user._id, date);

    if (wantsJson(req)) return res.json({ success: true, date, tasks });
    return res.render('day', { date, tasks });
}));

// CREATE TASK
router.post(
    '/create',
    writeLimiter,
    validate(createTaskRules, { redirectTo: '/tasks' }),
    asyncHandler(async (req, res) => {
        const { title, description, scheduledFor } = req.body;

        const task = await Task.create({
            userId: req.user._id,
            title,
            description,
            scheduledFor: new Date(scheduledFor),
            status: 'pending'
        });

        await afterWrite(req.user._id);

        return respond(req, res, {
            json: { task, message: 'Task created successfully' },
            redirectTo: '/tasks'
        });
    })
);

/**
 * "completed" is whatever the user says it is. Anything else is derived from
 * the clock, so a client cannot mark a future task as missed or resurrect a
 * past one as pending.
 */
function determineStatus(scheduledFor, requestedStatus) {
    if (requestedStatus === 'completed') return 'completed';
    return new Date(scheduledFor) < new Date() ? 'missed' : 'pending';
}

// UPDATE TASK
router.put(
    '/:id',
    writeLimiter,
    validate(updateTaskRules, { redirectTo: '/tasks' }),
    asyncHandler(async (req, res) => {
        const { title, description, status, scheduledFor } = req.body;

        // Scoped by userId, not just _id: without it any signed-in user could
        // edit any other user's task by guessing an id.
        const task = await Task.findOne({ _id: req.params.id, userId: req.user._id });
        if (!task) throw AppError.notFound('Task not found');

        task.title = title;
        task.description = description;
        if (scheduledFor) task.scheduledFor = new Date(scheduledFor);
        task.status = determineStatus(task.scheduledFor, status);

        await task.save();
        await afterWrite(req.user._id);

        const taskDate = task.scheduledFor.toISOString().split('T')[0];
        return respond(req, res, {
            json: { task, message: 'Task updated successfully' },
            redirectTo: `/tasks/day/${taskDate}`
        });
    })
);

// UPDATE TASK STATUS
router.post(
    '/:id/status',
    writeLimiter,
    validate(statusRules, { redirectTo: '/tasks' }),
    asyncHandler(async (req, res) => {
        const task = await Task.findOne({ _id: req.params.id, userId: req.user._id });
        if (!task) throw AppError.notFound('Task not found');

        // Goes through save() so the model's completedAt hook runs.
        task.status = req.body.status;
        await task.save();
        await afterWrite(req.user._id);

        return respond(req, res, {
            json: { task, message: 'Task status updated successfully' },
            redirectTo: '/tasks'
        });
    })
);

// DELETE TASK
router.delete(
    '/:id',
    writeLimiter,
    validate(taskIdRule),
    asyncHandler(async (req, res) => {
        const task = await Task.findOneAndDelete({
            _id: req.params.id,
            userId: req.user._id
        });

        if (!task) throw AppError.notFound('Task not found');
        await afterWrite(req.user._id);

        return respond(req, res, {
            json: { message: 'Task deleted successfully' },
            redirectTo: '/tasks'
        });
    })
);

// GET SINGLE TASK (for editing)
router.get('/:id', validate(taskIdRule), asyncHandler(async (req, res) => {
    const task = await taskService.getTask(req.user._id, req.params.id);
    if (!task) throw AppError.notFound('Task not found');

    return res.json({ success: true, task });
}));

module.exports = router;
