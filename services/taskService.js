const Task = require('../models/Task');
const cache = require('../utils/cache');
const config = require('../config');

/**
 * Read paths for tasks, with Redis caching in front of Mongo.
 *
 * Cached entries are plain JSON, but the EJS views call real Date methods
 * (`task.scheduledFor.toISOString()`), so every value that leaves this module —
 * cached or fresh — is put through `revive()` and comes back with Date objects
 * intact. Skipping that would break the dashboard only on cache hits, which is
 * exactly the kind of bug that survives testing and fails in production.
 */

const DATE_FIELDS = ['scheduledFor', 'completedAt', 'createdAt', 'updatedAt'];

const namespaceFor = (userId) => cache.keys.userTasks(userId);

function serialize(doc) {
    return doc.toObject({ virtuals: true, versionKey: false });
}

function revive(task) {
    if (!task) return task;
    for (const field of DATE_FIELDS) {
        if (typeof task[field] === 'string') task[field] = new Date(task[field]);
    }
    // Derived from the clock, so never trust the cached value.
    task.isOverdue = task.status === 'pending' && task.scheduledFor < new Date();
    return task;
}

const reviveAll = (tasks) => (Array.isArray(tasks) ? tasks.map(revive) : tasks);

/**
 * Flip every past-due pending task to "missed" in one round trip.
 *
 * The previous implementation loaded each task and called save() individually —
 * N writes per page load. Returns the number of tasks changed so callers know
 * whether cached views need dropping.
 */
async function sweepMissed(userId) {
    const result = await Task.updateMany(
        { userId, status: 'pending', scheduledFor: { $lt: new Date() } },
        { $set: { status: 'missed', completedAt: null } }
    );
    return result.modifiedCount || 0;
}

async function invalidateUser(userId) {
    return cache.invalidate(namespaceFor(userId));
}

/**
 * Sweeps, then reads. Deliberately called from *inside* the cache producer, so
 * it only runs when we were going to query Mongo anyway.
 *
 * Putting it outside would mean a database write attempt on every page load,
 * cache hit or not — which is most of what made the old per-request cleanup
 * middleware expensive. The cost is that a task can read as "pending" for up to
 * one TTL after its time passes. That is a status derived from the clock, and
 * bounded staleness on it is the trade a cache exists to make.
 */
async function sweepThen(userId, producer) {
    await sweepMissed(userId);
    return producer();
}

async function listTasks(userId) {
    const tasks = await cache.wrap(
        cache.keys.taskList(),
        config.redis.ttl.taskList,
        () => sweepThen(userId, async () => {
            const docs = await Task.find({ userId }).sort({ scheduledFor: 1 });
            return docs.map(serialize);
        }),
        namespaceFor(userId)
    );
    return reviveAll(tasks);
}

/**
 * date -> [{ status }] map used by the month view.
 */
async function calendarMap(userId) {
    return cache.wrap(
        cache.keys.calendar(),
        config.redis.ttl.calendar,
        () => sweepThen(userId, async () => {
            const tasks = await Task.find({ userId }).select('scheduledFor status');
            const taskMap = {};
            for (const task of tasks) {
                const dateKey = task.scheduledFor.toISOString().split('T')[0];
                if (!taskMap[dateKey]) taskMap[dateKey] = [];
                taskMap[dateKey].push({ status: task.status });
            }
            return taskMap;
        }),
        namespaceFor(userId)
    );
}

async function tasksForDay(userId, date) {
    const tasks = await cache.wrap(
        cache.keys.day(date),
        config.redis.ttl.taskList,
        () => sweepThen(userId, async () => {
            const docs = await Task.getTasksForDateRange(
                userId,
                new Date(`${date}T00:00:00.000Z`),
                new Date(`${date}T23:59:59.999Z`)
            );
            return docs.map(serialize);
        }),
        namespaceFor(userId)
    );
    return reviveAll(tasks);
}

/**
 * Single task by id, scoped to its owner.
 *
 * Sweeps first so this endpoint can't report "pending" for a task the list view
 * already shows as "missed". Deliberately uncached: it backs the edit form,
 * where reading a stale copy and saving it would write the staleness back.
 */
async function getTask(userId, taskId) {
    await sweepMissed(userId);
    return Task.findOne({ _id: taskId, userId });
}

module.exports = {
    listTasks,
    calendarMap,
    tasksForDay,
    getTask,
    sweepMissed,
    invalidateUser,
    serialize,
    revive
};
