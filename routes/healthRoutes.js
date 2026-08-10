const express = require('express');
const mongoose = require('mongoose');
const redis = require('../config/redis');
const cache = require('../utils/cache');
const config = require('../config');

const router = express.Router();

/**
 * Two distinct questions, because orchestrators ask them for different reasons:
 *
 *   /health       Is the process alive? A failure here means "restart me."
 *   /health/ready Can it serve traffic? A failure means "route around me,"
 *                 which is not the same thing and must not trigger a restart.
 */

// Liveness — deliberately dependency-free.
router.get('/', (req, res) => {
    res.json({
        status: 'ok',
        uptime: Math.floor(process.uptime()),
        timestamp: new Date().toISOString()
    });
});

// Readiness — checks the things a request actually needs.
router.get('/ready', async (req, res) => {
    const mongoState = mongoose.connection.readyState; // 1 = connected
    const mongoOk = mongoState === 1;

    // Redis is optional infrastructure. Its absence degrades performance, not
    // correctness, so it never fails readiness.
    let redisStatus = 'disabled';
    if (redis.isEnabled()) {
        redisStatus = (await redis.ping()) ? 'ok' : 'unreachable';
    }

    const ready = mongoOk;

    res.status(ready ? 200 : 503).json({
        status: ready ? 'ready' : 'not_ready',
        checks: {
            mongo: mongoOk ? 'ok' : `not_connected (readyState=${mongoState})`,
            redis: redisStatus
        },
        cache: cache.getStats(),
        environment: config.env,
        timestamp: new Date().toISOString()
    });
});

module.exports = router;
