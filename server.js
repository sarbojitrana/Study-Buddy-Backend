const mongoose = require('mongoose');

const config = require('./config');
const app = require('./app');
const redis = require('./config/redis');
const cleanupJob = require('./jobs/cleanupOldTasks');

let server = null;
let shuttingDown = false;

async function start() {
    mongoose.set('strictQuery', true);

    await mongoose.connect(config.mongoUri, {
        // Fail fast instead of buffering commands for 30s behind a dead primary.
        serverSelectionTimeoutMS: 10_000,
        socketTimeoutMS: 45_000,
        maxPoolSize: 20,
        minPoolSize: 2
    });
    console.log('[Mongo] Connected');

    mongoose.connection.on('error', err => console.error('[Mongo] Error:', err.message));
    mongoose.connection.on('disconnected', () => console.warn('[Mongo] Disconnected'));

    server = app.listen(config.port, () => {
        console.log(`[Server] Listening on http://localhost:${config.port} (${config.env})`);
    });

    // Slightly above the typical 60s load-balancer idle timeout, so the proxy
    // closes idle connections rather than the app closing one mid-request.
    server.keepAliveTimeout = 65_000;
    server.headersTimeout = 66_000;

    cleanupJob.start();
}

/**
 * Stop accepting new connections, let in-flight requests finish, then release
 * Mongo and Redis. Without this, a deploy kills active requests mid-write.
 */
async function shutdown(signal, exitCode = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Server] ${signal} received — shutting down`);

    const forceExit = setTimeout(() => {
        console.error('[Server] Graceful shutdown timed out — forcing exit');
        process.exit(1);
    }, 15_000);
    forceExit.unref();

    try {
        cleanupJob.stop();

        if (server) {
            await new Promise(resolve => server.close(resolve));
            console.log('[Server] HTTP server closed');
        }

        await mongoose.connection.close(false);
        console.log('[Mongo] Connection closed');

        await redis.quit();

        clearTimeout(forceExit);
        process.exit(exitCode);
    } catch (err) {
        console.error('[Server] Error during shutdown:', err.message);
        process.exit(1);
    }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// An unhandled rejection or uncaught exception leaves the process in an unknown
// state. Log it, drain, and let the platform restart us clean.
process.on('unhandledRejection', (reason) => {
    console.error('[Process] Unhandled promise rejection:', reason);
    shutdown('unhandledRejection', 1);
});

process.on('uncaughtException', (err) => {
    console.error('[Process] Uncaught exception:', err);
    shutdown('uncaughtException', 1);
});

start().catch(err => {
    console.error('[Server] Failed to start:', err.message);
    process.exit(1);
});

module.exports = { start, shutdown };
