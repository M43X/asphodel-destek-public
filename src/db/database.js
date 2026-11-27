/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { CATEGORIES, PRIORITIES, STATUSES, DEFAULT_SETTINGS } = require('../config/constants');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  is_bot INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_roles (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (guild_id, user_id, role_id)
);

CREATE TABLE IF NOT EXISTS staff (
  user_id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('admin', 'staff')),
  permissions TEXT NOT NULL DEFAULT '[]',
  guild_id TEXT NOT NULL DEFAULT '',
  added_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  emoji TEXT NOT NULL,
  title TEXT NOT NULL,
  placeholder TEXT NOT NULL,
  description_label TEXT NOT NULL,
  color INTEGER NOT NULL,
  sort_order INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  channel_id TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS staff_categories (
  user_id TEXT NOT NULL,
  category_key TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, category_key),
  FOREIGN KEY (category_key) REFERENCES categories(key)
);

CREATE TABLE IF NOT EXISTS priorities (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  plain_label TEXT NOT NULL,
  rank INTEGER NOT NULL,
  color INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS statuses (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  emoji TEXT NOT NULL,
  sort_order INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ticket_sequence (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_value INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE,
  guild_id TEXT NOT NULL DEFAULT '',
  channel_id TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL,
  owner_username TEXT NOT NULL DEFAULT '',
  category_key TEXT NOT NULL,
  priority_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'acik',
  description TEXT NOT NULL,
  description_hash TEXT NOT NULL DEFAULT '',
  claimed_by TEXT NOT NULL DEFAULT '',
  claimed_by_username TEXT NOT NULL DEFAULT '',
  claimed_at TEXT,
  resolved_at TEXT,
  last_actor_id TEXT NOT NULL DEFAULT '',
  last_actor_username TEXT NOT NULL DEFAULT '',
  panel_message_id TEXT NOT NULL DEFAULT '',
  dm_channel_id TEXT NOT NULL DEFAULT '',
  case_channel_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES users(id),
  FOREIGN KEY (category_key) REFERENCES categories(key),
  FOREIGN KEY (priority_id) REFERENCES priorities(id),
  FOREIGN KEY (status) REFERENCES statuses(key)
);

CREATE TABLE IF NOT EXISTS ticket_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_number TEXT NOT NULL,
  ticket_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  actor_id TEXT NOT NULL DEFAULT '',
  actor_username TEXT NOT NULL DEFAULT '',
  previous_status TEXT NOT NULL DEFAULT '',
  new_status TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (ticket_number) REFERENCES tickets(number)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  ticket_number TEXT NOT NULL DEFAULT '',
  actor_id TEXT NOT NULL DEFAULT '',
  actor_username TEXT NOT NULL DEFAULT '',
  target_user_id TEXT NOT NULL DEFAULT '',
  target_username TEXT NOT NULL DEFAULT '',
  previous_value TEXT NOT NULL DEFAULT '',
  new_value TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS case_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_number TEXT NOT NULL,
  message_id TEXT NOT NULL DEFAULT '',
  author_id TEXT NOT NULL DEFAULT '',
  author_username TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (ticket_number) REFERENCES tickets(number)
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tickets_owner ON tickets(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_category ON tickets(category_key);
CREATE INDEX IF NOT EXISTS idx_tickets_claimed ON tickets(claimed_by);
CREATE INDEX IF NOT EXISTS idx_history_ticket ON ticket_history(ticket_number, created_at);
CREATE INDEX IF NOT EXISTS idx_case_messages_ticket ON case_messages(ticket_number, created_at);
CREATE INDEX IF NOT EXISTS idx_logs_action ON audit_logs(action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_logs_ticket ON audit_logs(ticket_number);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
`;

function now() {
  return new Date().toISOString();
}

class Database {
  constructor(filePath, { logger } = {}) {
    this.filePath = filePath;
    this.logger = logger;
    this.inTransaction = false;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.db = new DatabaseSync(filePath);
    this._bootstrap();
  }

  _bootstrap() {
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA synchronous = NORMAL');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA busy_timeout = 10000');
    this.db.exec(SCHEMA);
    this._migrate();
    this._seed();
  }

  _migrate() {
    const columns = this.db.prepare('PRAGMA table_info(tickets)').all();
    if (!columns.some((column) => column.name === 'case_channel_id')) {
      this.db.exec("ALTER TABLE tickets ADD COLUMN case_channel_id TEXT NOT NULL DEFAULT ''");
      this.logger?.info('DB göçü: tickets.case_channel_id eklendi.');
    }
  }

  _seed() {
    const stamp = now();
    const insertCategory = this.db.prepare(`
      INSERT INTO categories (key, label, emoji, title, placeholder, description_label, color, sort_order, enabled, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(key) DO UPDATE SET
        label = excluded.label, emoji = excluded.emoji, title = excluded.title,
        placeholder = excluded.placeholder, description_label = excluded.description_label,
        color = excluded.color, sort_order = excluded.sort_order, updated_at = excluded.updated_at
    `);
    CATEGORIES.forEach((category, index) => {
      insertCategory.run(
        category.key, category.label, category.emoji, category.title, category.placeholder,
        `${category.emoji} ${category.label} Detayları *`, category.color, index + 1, stamp,
      );
    });

    const insertPriority = this.db.prepare(`
      INSERT INTO priorities (id, key, label, plain_label, rank, color)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET key = excluded.key, label = excluded.label,
        plain_label = excluded.plain_label, rank = excluded.rank, color = excluded.color
    `);
    PRIORITIES.forEach((priority) => {
      insertPriority.run(priority.id, priority.key, priority.label, priority.plain, priority.rank, priority.color);
    });

    const insertStatus = this.db.prepare(`
      INSERT INTO statuses (key, label, emoji, sort_order) VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET label = excluded.label, emoji = excluded.emoji, sort_order = excluded.sort_order
    `);
    STATUSES.forEach((status, index) => insertStatus.run(status.key, status.label, status.emoji, index + 1));

    this.db.prepare('INSERT OR IGNORE INTO ticket_sequence (id, last_value) VALUES (1, 0)').run();
    const insertSetting = this.db.prepare(`
      INSERT OR IGNORE INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, '')
    `);
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      insertSetting.run(key, JSON.stringify(value), stamp);
    }
  }

  withTransaction(fn) {
    if (this.inTransaction) return fn(this.db);
    this.db.exec('BEGIN IMMEDIATE');
    this.inTransaction = true;
    try {
      const result = fn(this.db);
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* zaten rollback olmus olabilir */ }
      throw error;
    } finally {
      this.inTransaction = false;
    }
  }

  prepare(sql) {
    return this.db.prepare(sql);
  }

  get(sql, ...params) {
    return this.db.prepare(sql).get(...params);
  }

  all(sql, ...params) {
    return this.db.prepare(sql).all(...params);
  }

  run(sql, ...params) {
    return this.db.prepare(sql).run(...params);
  }

  upsertUser(user) {
    if (!user || !user.id) return null;
    const stamp = now();
    this.run(`
      INSERT INTO users (id, username, display_name, avatar_url, is_bot, first_seen_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        username = excluded.username, display_name = excluded.display_name,
        avatar_url = excluded.avatar_url, is_bot = excluded.is_bot, last_seen_at = excluded.last_seen_at
    `, String(user.id), user.username || user.tag || '', user.global_name || user.display_name || user.username || '',
      user.avatar_url || '', user.bot ? 1 : 0, stamp, stamp);
    return this.get('SELECT * FROM users WHERE id = ?', String(user.id));
  }

  syncUserRoles(userId, roles, guildId = '') {
    const stamp = now();
    const del = this.db.prepare('DELETE FROM user_roles WHERE user_id = ? AND guild_id = ?');
    const ins = this.db.prepare('INSERT OR REPLACE INTO user_roles (guild_id, user_id, role_id, updated_at) VALUES (?, ?, ?, ?)');
    this.withTransaction(() => {
      del.run(String(userId), String(guildId));
      for (const roleId of new Set((roles || []).map(String))) {
        if (roleId) ins.run(String(guildId), String(userId), roleId, stamp);
      }
    });
  }

  getUserRoles(userId, guildId = '') {
    return this.all('SELECT role_id FROM user_roles WHERE user_id = ? AND guild_id = ?', String(userId), String(guildId))
      .map((row) => row.role_id);
  }

  getSetting(key, fallback = undefined) {
    const row = this.get('SELECT value FROM settings WHERE key = ?', key);
    if (!row) return fallback;
    try { return JSON.parse(row.value); } catch { return row.value; }
  }

  getSettings() {
    const result = {};
    for (const row of this.all('SELECT key, value FROM settings')) {
      try { result[row.key] = JSON.parse(row.value); } catch { result[row.key] = row.value; }
    }
    return { ...DEFAULT_SETTINGS, ...result };
  }

  setSetting(key, value, actor = {}) {
    const stamp = now();
    this.run(`
      INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by
    `, key, JSON.stringify(value), stamp, String(actor?.id || ''));
  }

  getCategories(includeDisabled = false) {
    return this.all(`SELECT * FROM categories ${includeDisabled ? '' : 'WHERE enabled = 1'} ORDER BY sort_order ASC`);
  }

  getCategory(key) {
    return this.get('SELECT * FROM categories WHERE key = ?', key);
  }

  getPriorities() {
    return this.all('SELECT * FROM priorities ORDER BY rank ASC');
  }

  getStatuses() {
    return this.all('SELECT * FROM statuses ORDER BY sort_order ASC');
  }

  addAudit(entry) {
    return this.run(`
      INSERT INTO audit_logs (action, ticket_number, actor_id, actor_username, target_user_id, target_username, previous_value, new_value, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, entry.action || '', entry.ticketNumber || '', String(entry.actor?.id || ''), entry.actor?.username || '',
      String(entry.target?.id || ''), entry.target?.username || '', entry.previousValue || '', entry.newValue || '',
      entry.details || '', now());
  }

  addHistory(ticket, action, actor, details = '', previousStatus = '', newStatus = '') {
    return this.run(`
      INSERT INTO ticket_history (ticket_number, ticket_id, action, actor_id, actor_username, previous_status, new_status, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, ticket.number, ticket.id, action, String(actor?.id || ticket.owner_id || ''),
      actor?.username || ticket.owner_username || '', previousStatus, newStatus, details, now());
  }

  nextTicketNumber(txDb) {
    const row = txDb.prepare('SELECT last_value FROM ticket_sequence WHERE id = 1').get();
    const next = (Number(row?.last_value) || 0) + 1;
    txDb.prepare('UPDATE ticket_sequence SET last_value = ? WHERE id = 1').run(next);
    return `${this.ticketPrefix()}${String(next).padStart(4, '0')}`;
  }

  ticketPrefix() {
    return 'ASPHODEL-';
  }

  close() {
    try { this.db.close(); } catch { /* zaten kapali */ }
  }
}

module.exports = { Database, now };
