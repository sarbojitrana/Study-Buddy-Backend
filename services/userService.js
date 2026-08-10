const mongoose = require('mongoose');
const User = require('../models/User');
const cache = require('../utils/cache');
const config = require('../config');

/**
 * Every authenticated request used to hit Mongo for the same user document.
 * That lookup is now read through Redis, which removes one database round trip
 * from the hot path of essentially the whole app.
 */

const DATE_FIELDS = ['createdAt', 'updatedAt', 'lastLogin'];

function serialize(doc) {
    const user = doc.toObject({ virtuals: true, versionKey: false });
    // Belt and braces — the caller already selects it out, but a password hash
    // must never reach Redis.
    delete user.password;
    return user;
}

function revive(user) {
    if (!user) return user;
    for (const field of DATE_FIELDS) {
        if (typeof user[field] === 'string') user[field] = new Date(user[field]);
    }
    return user;
}

async function getUserById(userId) {
    if (!mongoose.Types.ObjectId.isValid(userId)) return null;

    const user = await cache.wrap(
        cache.keys.user(userId),
        config.redis.ttl.user,
        async () => {
            const doc = await User.findById(userId).select('-password -__v');
            return doc ? serialize(doc) : null;
        }
    );

    return revive(user);
}

async function invalidateUser(userId) {
    return cache.del(cache.keys.user(userId));
}

module.exports = { getUserById, invalidateUser, serialize };
