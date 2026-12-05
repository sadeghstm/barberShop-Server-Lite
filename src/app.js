'use strict';

const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { config } = require('./config');
const { requestContext } = require('./middlewares/requestContext');
const requestLogger = require('./middlewares/requestLogger');
const attachAudit = require('./middlewares/audit');
const { notFoundHandler, errorHandler } = require('./middlewares/errorHandler');
const routes = require('./routes');

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);

app.use(requestContext);
app.use(requestLogger);
app.use(cors({ origin: config.corsOrigin, credentials: true }));
app.use(cookieParser());
app.use(express.json({ limit: config.bodyLimit }));
app.use(attachAudit);

app.use(routes);

app.use(notFoundHandler);
app.use((err, req, res, next) => {
  if (
    err &&
    (err.name === 'MongooseError' ||
      err.name === 'MongoNetworkError' ||
      (typeof err.message === 'string' && err.message.includes('buffering timed out')))
  ) {
    console.warn('[AI Studio] Database offline — returning mock empty response');
    if (req.method === 'GET') {
      return res.json(req.path.endsWith('s') || req.path.endsWith('s/') ? [] : {});
    }
    return res.status(503).json({ error: 'Service temporarily unavailable (database offline)' });
  }
  next(err);
});
app.use(errorHandler);

module.exports = app;

