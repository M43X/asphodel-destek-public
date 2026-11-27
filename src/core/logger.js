/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const colors = { debug: '\x1b[90m', info: '\x1b[36m', warn: '\x1b[33m', error: '\x1b[31m' };
const reset = '\x1b[0m';

class Logger {
  constructor(level = 'info', logDir = null) {
    this.level = LEVELS[String(level).toLowerCase()] ?? LEVELS.info;
    this.logDir = logDir;
    if (logDir) fs.mkdirSync(logDir, { recursive: true });
  }

  _write(level, args) {
    if (LEVELS[level] < this.level) return;
    const stamp = new Date().toISOString();
    const message = args
      .map((a) => {
        if (a instanceof Error) return `${a.message}\n${a.stack || ''}`;
        if (typeof a === 'object') {
          try {
            return JSON.stringify(a);
          } catch {
            return String(a);
          }
        }
        return String(a);
      })
      .join(' ');
    const line = `[${stamp}] [${level.toUpperCase()}] ${message}`;
    if (process.stdout.isTTY) console.log(`${colors[level]}[${level.toUpperCase()}]${reset} ${message}`);
    else console.log(line);
    if (this.logDir) {
      try {
        fs.appendFileSync(path.join(this.logDir, `${new Date().toISOString().slice(0, 10)}.log`), line + '\n');
      } catch {
        // Disk doluysa konsol loglamasi yeterli.
      }
    }
  }

  debug(...a) { this._write('debug', a); }
  info(...a) { this._write('info', a); }
  warn(...a) { this._write('warn', a); }
  error(...a) { this._write('error', a); }
}

module.exports = { Logger, LEVELS };
