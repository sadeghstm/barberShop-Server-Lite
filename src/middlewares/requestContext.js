'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const crypto = require('node:crypto');

const storage = new AsyncLocalStorage();

const ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;

function requestContext(req, res, next) {
  const incoming = req.get('x-request-id');
  const requestId = incoming && ID_PATTERN.test(incoming) ? incoming : crypto.randomUUID();
  req.id = requestId;
  res.setHeader('X-Request-Id', requestId);
  storage.run({ requestId }, next);
}

function getContext() {
  const store = storage.getStore();
  return store ? { requestId: store.requestId } : {};
}

module.exports = { requestContext, getContext };
