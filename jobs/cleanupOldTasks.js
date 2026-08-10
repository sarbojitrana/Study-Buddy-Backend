const Task = require('../models/Task');
const config = require('../config');
const taskService = require('../services/taskService');

/**
 * Deletes tasks older than the retention window.
 *
 * This used to be request middleware: every single authenticated page view ran
 * a deleteMany against Mongo before doing any real work. It is housekeeping, so
 * it belongs on a timer, not on the request path.
 */

let running = false;
let timer = null;

async function runCleanup() {
    // A slow run must not overlap with the next tick.
    if (running) return { skipped: true };
    running = true;

    const startedAt = Date.now();
    try {
        const cutoff = new Date(Date.now() - config.cleanup.retentionDays * 24 * 60 * 60 * 1000);
        const query = { scheduledFor: { $lt: cutoff } };

        // Collect owners first so their cached task lists can be dropped;
        // otherwise deleted tasks linger in cache until the TTL expires.
        const affectedUserIds = await Task.distinct('userId', query);
        if (affectedUserIds.length === 0) {
            return { deletedCount: 0, users: 0, durationMs: Date.now() - startedAt };
        }

        const { deletedCount } = await Task.deleteMany(query);
        await Promise.all(affectedUserIds.map(id => taskService.invalidateUser(id)));

        console.log(
            `[Cleanup] Removed ${deletedCount} task(s) older than ${config.cleanup.retentionDays} days ` +
            `across ${affectedUserIds.length} user(s) in ${Date.now() - startedAt}ms`
        );

        return { deletedCount, users: affectedUserIds.length, durationMs: Date.now() - startedAt };
    } catch (err) {
        console.error('[Cleanup] Failed:', err.message);
        return { error: err.message };
    } finally {
        running = false;
    }
}

function start() {
    if (timer) return timer;

    // Stagger the first run so several instances booting together don't all
    // hit Mongo at the same moment.
    const initialDelay = 30_000 + Math.floor(Math.random() * 30_000);

    timer = setTimeout(function tick() {
        runCleanup().finally(() => {
            timer = setTimeout(tick, config.cleanup.intervalMs);
            timer.unref();
        });
    }, initialDelay);

    // Don't let a pending timer keep the process alive during shutdown.
    timer.unref();
    return timer;
}

function stop() {
    if (timer) {
        clearTimeout(timer);
        timer = null;
    }
}

module.exports = { start, stop, runCleanup };
