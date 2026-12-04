'use strict';

const path = require('node:path');
const { config } = require('../config');
const { getContext } = require('../middlewares/requestContext');

const LEVELS = Object.freeze({ debug: 10, info: 20, warn: 30, error: 40, silent: 100 });

const ANSI = Object.freeze({
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  underline: '\x1b[4m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
  gray: '\x1b[90m',
  brightRed: '\x1b[91m',
  brightCyan: '\x1b[96m',
});

const paint = (color, text, useColor) => (useColor ? `${color}${text}${ANSI.reset}` : String(text));

const LEVEL_STYLE = Object.freeze({
  debug: { label: 'DEBUG', color: ANSI.magenta },
  info: { label: 'INFO ', color: ANSI.green },
  warn: { label: 'WARN ', color: ANSI.yellow },
  error: { label: 'ERROR', color: `${ANSI.bold}${ANSI.brightRed}` },
});

const METHOD_COLOR = Object.freeze({
  GET: ANSI.cyan,
  POST: ANSI.green,
  PUT: ANSI.yellow,
  PATCH: ANSI.yellow,
  DELETE: ANSI.red,
});

function serializeError(err) {
  if (!(err instanceof Error)) return err;
  const out = { type: err.name, message: err.message, stack: err.stack };
  if (err.code !== undefined) out.code = err.code;
  if (err.cause) out.cause = serializeError(err.cause);
  return out;
}

function safeStringify(record) {
  try {
    return JSON.stringify(record);
  } catch {
    return JSON.stringify({
      level: record.level,
      time: record.time,
      msg: record.msg,
      logError: 'unserializable log payload',
    });
  }
}

function formatClock(isoTime) {
  const d = new Date(isoTime);
  if (Number.isNaN(d.getTime())) return String(isoTime);
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

// Convert absolute workspace path to space-free relative path so Ctrl+Click works in VS Code even when parent dirs have spaces
function toClickableLocation(rawPath, line, col) {
  if (rawPath.startsWith('node:') || rawPath.startsWith('internal/')) {
    return { loc: `${rawPath}:${line}:${col}`, isApp: false };
  }

  let cleanPath = rawPath.replace(/^file:\/\/\//i, '');
  if (/^\/[A-Za-z]:\//.test(cleanPath)) cleanPath = cleanPath.slice(1);
  try {
    cleanPath = decodeURIComponent(cleanPath);
  } catch {
    // keep as-is
  }

  const cwd = process.cwd();
  let displayPath = cleanPath;
  if (path.isAbsolute(cleanPath)) {
    const rel = path.relative(cwd, cleanPath);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      displayPath = rel.split(path.sep).join('/');
    } else {
      displayPath = cleanPath.split(path.sep).join('/');
    }
  } else {
    displayPath = cleanPath.replace(/\\/g, '/');
  }

  const isApp = !displayPath.includes('node_modules/') && !displayPath.startsWith('node:');
  return { loc: `${displayPath}:${line}:${col}`, isApp };
}

const FRAME_WITH_FN = /^at\s+(.+?)\s+\((.+):(\d+):(\d+)\)$/;
const FRAME_BARE = /^at\s+(.+):(\d+):(\d+)$/;

function formatStackLines(stack, useColor, indent = '    ') {
  if (typeof stack !== 'string' || !stack.trim()) return [];
  const rawLines = stack.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const frameLines = rawLines.filter((l) => l.startsWith('at '));
  if (!frameLines.length) return [];

  return frameLines.map((line) => {
    let fnName = '';
    let file = '';
    let ln = '';
    let col = '';

    const m1 = FRAME_WITH_FN.exec(line);
    if (m1) {
      [, fnName, file, ln, col] = m1;
    } else {
      const m2 = FRAME_BARE.exec(line);
      if (m2) {
        [, file, ln, col] = m2;
      } else {
        return `${indent}${paint(ANSI.gray, line, useColor)}`;
      }
    }

    const { loc, isApp } = toClickableLocation(file, ln, col);
    // Keep loc as a single uninterrupted token (no ANSI codes inside path:line:col) for reliable Ctrl+Click
    if (isApp) {
      const bullet = paint(ANSI.brightRed, '▸', useColor);
      const fnPart = fnName ? `${paint(ANSI.white, fnName, useColor)} ` : '';
      const linkPart = paint(`${ANSI.brightCyan}${ANSI.underline}`, loc, useColor);
      return `${indent}${bullet} ${fnPart}${linkPart}`;
    }
    const fnPart = fnName ? `${fnName} ` : '';
    return `${indent}  ${paint(ANSI.gray, `${fnPart}${loc}`, useColor)}`;
  });
}

function formatErrorBlock(errObj, useColor, heading = '', indent = '  ') {
  if (!errObj) return [];
  if (typeof errObj !== 'object') {
    return [`${indent}${paint(ANSI.red, String(errObj), useColor)}`];
  }

  const type = errObj.type || errObj.name || 'Error';
  const codePart = errObj.code !== undefined ? ` (${errObj.code})` : '';
  const prefix = heading ? `${paint(ANSI.yellow, heading, useColor)} ` : '';
  const header = `${indent}${prefix}${paint(`${ANSI.bold}${ANSI.brightRed}`, `${type}${codePart}:`, useColor)} ${paint(ANSI.red, errObj.message ?? '', useColor)}`;

  const lines = [header];
  const stackLines = formatStackLines(errObj.stack, useColor, `${indent}  `);
  if (stackLines.length) lines.push(...stackLines);

  if (errObj.cause) {
    lines.push(...formatErrorBlock(errObj.cause, useColor, 'Caused by:', indent));
  }
  return lines;
}

function formatValue(val) {
  if (val === null) return 'null';
  if (typeof val === 'string') return /\s/.test(val) ? JSON.stringify(val) : val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return '[Unserializable]';
  }
}

function formatStatus(status, useColor) {
  const code = Number(status);
  const color = code >= 500 ? ANSI.brightRed : code >= 400 ? ANSI.yellow : code >= 300 ? ANSI.cyan : ANSI.green;
  return paint(`${ANSI.bold}${color}`, code, useColor);
}

function formatPretty(record, useColor) {
  const time = paint(ANSI.gray, formatClock(record.time), useColor);
  const lvl = LEVEL_STYLE[record.level] ?? { label: String(record.level).toUpperCase().padEnd(5), color: ANSI.white };
  const levelBadge = paint(lvl.color, lvl.label, useColor);
  const reqTag = record.requestId ? ` ${paint(ANSI.gray, `[req:${String(record.requestId).slice(0, 8)}]`, useColor)}` : '';

  // Special clean one-liner for HTTP access logs
  if (record.msg === 'request' && record.method && record.url !== undefined && record.status !== undefined) {
    const methodColor = METHOD_COLOR[record.method] ?? ANSI.white;
    const method = paint(`${ANSI.bold}${methodColor}`, String(record.method).padEnd(6), useColor);
    const url = paint(ANSI.white, record.url, useColor);
    const status = formatStatus(record.status, useColor);
    const ms = record.durationMs !== undefined ? paint(ANSI.gray, `${record.durationMs}ms`, useColor) : '';
    return `${time}  ${levelBadge}  ${method} ${url}  ${status}  ${ms}${reqTag}`;
  }

  const msgText = record.msg !== undefined ? paint(record.level === 'error' ? ANSI.brightRed : ANSI.white, record.msg, useColor) : '';

  const skip = new Set(['app', 'level', 'time', 'msg', 'requestId', 'err']);
  const metaPairs = [];
  for (const [k, v] of Object.entries(record)) {
    if (skip.has(k) || v === undefined) continue;
    metaPairs.push(`${paint(ANSI.gray, `${k}=`, useColor)}${paint(ANSI.cyan, formatValue(v), useColor)}`);
  }
  const metaPart = metaPairs.length ? `  ${metaPairs.join(' ')}` : '';

  const lines = [`${time}  ${levelBadge}  ${msgText}${metaPart}${reqTag}`.trimEnd()];
  if (record.err) {
    lines.push(...formatErrorBlock(record.err, useColor));
  }
  return lines.join('\n');
}

function createLogger({
  level = 'info',
  format = 'json',
  color = true,
  base = {},
  stream = process.stdout,
  getContext = () => ({}),
  now = () => new Date(),
} = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;

  const build = (bindings) => {
    const emit = (levelName, args) => {
      if (LEVELS[levelName] < threshold) return;

      const [first, second] = args;
      let fields = {};
      let msg;
      if (first instanceof Error) {
        fields = { err: serializeError(first) };
        msg = second;
      } else if (first !== null && typeof first === 'object') {
        fields = { ...first };
        if (fields.err instanceof Error) fields.err = serializeError(fields.err);
        msg = second;
      } else {
        msg = first;
      }

      const record = {
        ...base,
        ...bindings,
        ...getContext(),
        ...fields,
        level: levelName,
        time: now().toISOString(),
      };
      if (msg !== undefined) record.msg = msg;

      const line = format === 'pretty' ? formatPretty(record, color) : safeStringify(record);
      stream.write(`${line}\n`);
    };

    return {
      debug: (...args) => emit('debug', args),
      info: (...args) => emit('info', args),
      warn: (...args) => emit('warn', args),
      error: (...args) => emit('error', args),
      child: (extra) => build({ ...bindings, ...extra }),
    };
  };

  return build({});
}

const logger = createLogger({
  level: config.logLevel,
  format: config.logFormat,
  color: process.env.NO_COLOR ? false : true,
  base: { app: 'barbershop-api' },
  getContext,
});

module.exports = { logger, createLogger, serializeError, formatPretty, toClickableLocation, LEVELS };
