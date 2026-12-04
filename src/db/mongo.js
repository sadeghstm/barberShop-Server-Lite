'use strict';

const mongoose = require('mongoose');
const { config } = require('../config');
const { logger } = require('../helpers/logger');

async function cleanupStaleIndexes() {
  try {
    const usersCol = mongoose.connection.collection('users');
    const indexes = await usersCol.indexes();
    if (indexes.some((idx) => idx.name === 'referralCode_1')) {
      await usersCol.dropIndex('referralCode_1');
      logger.warn('dropped stale index referralCode_1 from users collection (leftover from full version)');
    }
  } catch (err) {
    if (err.code !== 26 && err.codeName !== 'NamespaceNotFound') {
      logger.warn({ err }, 'could not inspect stale indexes on users collection');
    }
  }
}

async function connectMongo() {
  mongoose.set('strictQuery', true);

  mongoose.connection.on('disconnected', () => logger.warn('mongo disconnected'));
  mongoose.connection.on('reconnected', () => logger.info('mongo reconnected'));
  mongoose.connection.on('error', (err) => logger.error({ err }, 'mongo error'));

  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
  logger.info('mongo connected');
  await cleanupStaleIndexes();
}

async function pingMongo() {
  if (mongoose.connection.readyState !== 1) return false;
  await mongoose.connection.db.command({ ping: 1 });
  return true;
}

async function disconnectMongo() {
  await mongoose.disconnect();
}

module.exports = { connectMongo, pingMongo, disconnectMongo };
