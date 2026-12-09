// backend/src/utils/logger.js
// Winston logger — structured JSON in production, readable in dev.

import path from 'path';
import { createLogger, format, transports } from 'winston';

const { combine, timestamp, printf, colorize, errors, json } = format;

const devFormat = printf(({ level, message, timestamp, stack, ...meta }) => {
  const metaStr = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
  return `${timestamp} [${level}] ${stack || message}${metaStr}`;
});

const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: combine(
    errors({ stack: true }),
    timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    process.env.NODE_ENV === 'production' ? json() : combine(colorize(), devFormat)
  ),
  transports: [
    new transports.Console(),
    // Log files only when LOG_DIR is set; each file is capped at 10 MB, keeping 5
    ...(process.env.LOG_DIR
      ? [
          new transports.File({ filename: path.join(process.env.LOG_DIR, 'error.log'), level: 'error', maxsize: 10 * 1024 * 1024, maxFiles: 5 }),
          new transports.File({ filename: path.join(process.env.LOG_DIR, 'combined.log'), maxsize: 10 * 1024 * 1024, maxFiles: 5 }),
        ]
      : []),
  ],
  exitOnError: false,
});

export default logger;
