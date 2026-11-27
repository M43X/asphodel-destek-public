/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const crypto = require('node:crypto');
const { now } = require('../db/database');
const { ACTION_LABELS } = require('../config/constants');

class TicketError extends Error {
  constructor(message, code = 'TICKET_ERROR') {
    super(message);
    this.name = 'TicketError';
    this.code = code;
  }
}

function normalizeDescription(text) {
  return String(text || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR');
}

function hashDescription(text) {
  return crypto.createHash('sha256').update(normalizeDescription(text)).digest('hex');
}

/**
 * Talep is akisi. Butun durum degisiklikleri tek transaction icinde yapilir;
 * ticket numaralari BEGIN IMMEDIATE + sequence tablosu uretildiği icin cakisma olmaz.
 */
class TicketService {
  constructor(db, config, { permissions, notifier, logger } = {}) {
    this.db = db;
    this.config = config;
    this.permissions = permissions;
    this.notifier = notifier;
    this.logger = logger;
  }

  validate(categoryKey, priorityId, description) {
    const category = this.db.getCategory(categoryKey);
    if (!category || !category.enabled) throw new TicketError('Bu kategori şu anda kullanılamıyor.', 'INVALID_CATEGORY');
    const priority = this.db.get('SELECT * FROM priorities WHERE id = ?', Number(priorityId));
    if (!priority) throw new TicketError('Geçersiz öncelik seçildi.', 'INVALID_PRIORITY');
    const settings = this.db.getSettings();
    const text = String(description || '').trim();
    const min = Number(settings.min_description_length) || 10;
    const max = Number(settings.max_description_length) || 4000;
    if (text.length < min) throw new TicketError(`Açıklama en az ${min} karakter olmalıdır.`, 'TOO_SHORT');
    if (text.length > max) throw new TicketError(`Açıklama en fazla ${max} karakter olabilir.`, 'TOO_LONG');
    return { category, priority, description: text, settings };
  }

  _spamCheck(userId, categoryKey, description, settings) {
    const openCount = this.db.get(`
      SELECT COUNT(*) AS count FROM tickets WHERE owner_id = ? AND status IN ('acik', 'ustlenen')
    `, String(userId))?.count || 0;
    const maxOpen = Number(settings.max_open_tickets);
    if (Number.isFinite(maxOpen) && maxOpen > 0 && openCount >= maxOpen) {
      throw new TicketError(`En fazla ${maxOpen} açık talebin olabilir. Mevcut açık taleplerini kapatman gerekiyor.`, 'MAX_OPEN');
    }

    const last = this.db.get(`
      SELECT created_at FROM tickets WHERE owner_id = ? ORDER BY created_at DESC LIMIT 1
    `, String(userId));
    const cooldown = Number(settings.cooldown_seconds) || 0;
    if (last && cooldown > 0) {
      const elapsed = (Date.now() - new Date(last.created_at).getTime()) / 1000;
      if (elapsed < cooldown) {
        throw new TicketError(`Yeni talep oluşturmadan önce ${Math.ceil(cooldown - elapsed)} saniye beklemelisin.`, 'COOLDOWN');
      }
    }

    const window = Number(settings.duplicate_window_seconds) || 0;
    if (window > 0) {
      const cutoff = new Date(Date.now() - window * 1000).toISOString();
      const duplicate = this.db.get(`
        SELECT number FROM tickets WHERE owner_id = ? AND description_hash = ? AND created_at >= ? LIMIT 1
      `, String(userId), hashDescription(description), cutoff);
      if (duplicate) {
        throw new TicketError(`Aynı içerikte bir talebin zaten var: ${duplicate.number}`, 'DUPLICATE');
      }
    }
  }

  async createTicket({ user, categoryKey, priorityId, description, channelId = '' }) {
    const { category, priority, description: text, settings } = this.validate(categoryKey, priorityId, description);
    if (!user?.id) throw new TicketError('Kullanıcı kimliği doğrulanamadı.', 'INVALID_USER');
    if (Number(settings.system_enabled) === 0) {
      throw new TicketError('ASPHODEL DESTEK sistemi bu sunucuda kapalı.', 'SYSTEM_DISABLED');
    }
    if (settings[`intake_enabled_${categoryKey}`] === 0) {
      throw new TicketError('Bu kategori için talep alımı yönetici tarafından kapatıldı.', 'CATEGORY_DISABLED');
    }

    const actor = { id: String(user.id), username: user.username || user.global_name || '' };
    let ticket;
    this.db.withTransaction((tx) => {
      this.db.upsertUser(user);
      this._spamCheck(String(user.id), categoryKey, text, settings);
      const number = this.db.nextTicketNumber(tx);
      const stamp = now();
      const result = tx.prepare(`
        INSERT INTO tickets (number, guild_id, channel_id, owner_id, owner_username, category_key, priority_id,
          status, description, description_hash, created_at, updated_at, last_actor_id, last_actor_username)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'acik', ?, ?, ?, ?, ?, ?)
      `).run(number, String(this.config.guildId || ''), String(channelId || ''), String(user.id),
        actor.username, categoryKey, priority.id, text, hashDescription(text), stamp, stamp, actor.id, actor.username);
      const ticketId = Number(result.lastInsertRowid);
      tx.prepare(`
        INSERT INTO ticket_history (ticket_number, ticket_id, action, actor_id, actor_username, previous_status, new_status, details, created_at)
        VALUES (?, ?, 'create', ?, ?, '', 'acik', ?, ?)
      `).run(number, ticketId, actor.id, actor.username, `${category.label} | ${priority.label} | ${text}`, stamp);
      ticket = tx.prepare('SELECT * FROM tickets WHERE id = ?').get(ticketId);
    });

    this.db.addAudit({
      action: 'create', ticketNumber: ticket.number, actor, target: actor,
      previousValue: '', newValue: 'acik',
      details: `${category.label} | ${priority.label}`,
    });
    await this._notify(ticket, 'create', actor, 'create');
    return this.getTicket(ticket.number);
  }

  getTicket(number) {
    const ticket = this.db.get('SELECT * FROM tickets WHERE number = ?', String(number));
    if (!ticket) return null;
    return this.enrichTicket(ticket);
  }

  enrichTicket(ticket) {
    const category = this.db.getCategory(ticket.category_key);
    const priority = this.db.get('SELECT * FROM priorities WHERE id = ?', ticket.priority_id);
    const status = this.db.get('SELECT * FROM statuses WHERE key = ?', ticket.status);
    const history = this.db.all(`
      SELECT id, action, actor_id, actor_username, previous_status, new_status, details, created_at
      FROM ticket_history WHERE ticket_number = ? ORDER BY created_at ASC, id ASC
    `, ticket.number);
    const caseMessages = this.db.all(`
      SELECT id, message_id, author_id, author_username, content, created_at
      FROM case_messages WHERE ticket_number = ? ORDER BY created_at ASC, id ASC
    `, ticket.number);
    return {
      ...ticket,
      category_label: category?.label || ticket.category_key,
      priority_label: priority?.label || '',
      status_label: status?.label || ticket.status,
      history,
      case_messages: caseMessages,
    };
  }

  listTickets({ user, status, category, priority, actorId, limit = 50, offset = 0 } = {}) {
    const where = [];
    const params = [];
    if (user && !this.permissions?.isAdmin(user)) {
      if (this.permissions?.isStaff(user)) {
        const allowed = this.permissions.getStaffCategories(user.id);
        if (!allowed.length) return { items: [], total: 0 };
        if (!allowed.includes('*')) {
          where.push(`t.category_key IN (${allowed.map(() => '?').join(',')})`);
          params.push(...allowed);
        }
      } else {
        where.push('t.owner_id = ?');
        params.push(String(user.id));
      }
    }
    if (status) { where.push('t.status = ?'); params.push(status); }
    if (category) { where.push('t.category_key = ?'); params.push(category); }
    if (priority) { where.push('t.priority_id = ?'); params.push(Number(priority)); }
    if (actorId) { where.push('t.claimed_by = ?'); params.push(String(actorId)); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = this.db.get(`SELECT COUNT(*) AS count FROM tickets t ${clause}`, ...params)?.count || 0;
    const rows = this.db.all(`
      SELECT t.* FROM tickets t ${clause}
      ORDER BY CASE t.status WHEN 'acik' THEN 0 WHEN 'ustlenen' THEN 1 ELSE 2 END,
        t.priority_id DESC, t.created_at DESC
      LIMIT ? OFFSET ?
    `, ...params, Math.min(Number(limit) || 50, 200), Math.max(Number(offset) || 0, 0));
    return { items: rows.map((row) => this.enrichTicket(row)), total };
  }

  searchTickets(query, user, { limit = 50 } = {}) {
    const term = String(query || '').trim();
    if (!term) return { items: [], total: 0 };
    const pattern = `%${term}%`;
    const where = `(t.number LIKE ? OR t.owner_id LIKE ? OR t.owner_username LIKE ? OR t.description LIKE ?)`;
    const params = [pattern, pattern, pattern, pattern];
    if (user && !this.permissions?.isAdmin(user)) {
      if (this.permissions?.isStaff(user)) {
        const allowed = this.permissions.getStaffCategories(user.id);
        if (!allowed.length) return { items: [], total: 0 };
        if (!allowed.includes('*')) {
          where += ` AND t.category_key IN (${allowed.map(() => '?').join(',')})`;
          params.push(...allowed);
        }
      } else {
        where += ' AND t.owner_id = ?';
        params.push(String(user.id));
      }
    }
    const rows = this.db.all(`
      SELECT t.* FROM tickets t WHERE ${where} ORDER BY t.created_at DESC LIMIT ?
    `, ...params, Math.min(Number(limit) || 50, 200));
    return { items: rows.map((row) => this.enrichTicket(row)), total: rows.length };
  }

  _getRaw(number) {
    const ticket = this.db.get('SELECT * FROM tickets WHERE number = ?', String(number));
    if (!ticket) throw new TicketError('Talep bulunamadı.', 'NOT_FOUND');
    return ticket;
  }

  _assertManage(user, ticket, { requireClaim = false } = {}) {
    if (!this.permissions?.canManageTicket(user, ticket)) {
      throw new TicketError('Bu talebi yönetme yetkin yok.', 'FORBIDDEN');
    }
    if (requireClaim && !this.permissions?.isAdmin(user) && String(ticket.claimed_by) !== String(user.id)) {
      throw new TicketError('Bu talebi yönetmek için önce üstlenmelisin.', 'NOT_CLAIMED');
    }
  }

  async claim(number, actor) {
    let ticket;
    this.db.withTransaction(() => {
      const current = this._getRaw(number);
      this._assertManage(actor, current);
      if (current.status !== 'acik') {
        throw new TicketError(`Talep zaten ${current.status === 'ustlenen' ? 'üstlenildi' : 'kapatıldı'}.`, 'ALREADY_CLAIMED');
      }
      if (current.claimed_by) throw new TicketError('Bu talep zaten üstlenildi.', 'ALREADY_CLAIMED');
      const stamp = now();
      this.db.run(`
        UPDATE tickets SET status = 'ustlenen', claimed_by = ?, claimed_by_username = ?, claimed_at = ?,
          updated_at = ?, last_actor_id = ?, last_actor_username = ? WHERE number = ?
      `, String(actor.id), actor.username || '', stamp, stamp, String(actor.id), actor.username || '', current.number);
      this.db.addHistory(current, 'claim', actor, 'Talep üstlenildi.', 'acik', 'ustlenen');
      ticket = this.db.get('SELECT * FROM tickets WHERE number = ?', current.number);
    });
    this.db.addAudit({
      action: 'claim', ticketNumber: ticket.number, actor,
      previousValue: 'acik', newValue: 'ustlenen', details: 'Talep üstlenildi.',
    });
    await this._notify(ticket, 'claim', actor, 'claim');
    return this.getTicket(ticket.number);
  }

  async resolve(number, actor, note = '') {
    let ticket;
    let previousStatus = '';
    this.db.withTransaction(() => {
      const current = this._getRaw(number);
      previousStatus = current.status;
      this._assertManage(actor, current, { requireClaim: true });
      if (current.status === 'cozuldu') throw new TicketError('Talep zaten çözüldü.', 'ALREADY_CLOSED');
      if (current.status === 'reddedildi') throw new TicketError('Reddedilmiş talep çözülemez.', 'ALREADY_REJECTED');
      const stamp = now();
      this.db.run(`
        UPDATE tickets SET status = 'cozuldu', resolved_at = ?, updated_at = ?,
          last_actor_id = ?, last_actor_username = ? WHERE number = ?
      `, stamp, stamp, String(actor.id), actor.username || '', current.number);
      this.db.addHistory(current, 'resolve', actor, note || 'Talep çözüldü.', current.status, 'cozuldu');
      ticket = this.db.get('SELECT * FROM tickets WHERE number = ?', current.number);
    });
    this.db.addAudit({
      action: 'resolve', ticketNumber: ticket.number, actor,
      previousValue: previousStatus, newValue: 'cozuldu', details: note || 'Talep çözüldü.',
    });
    await this._notify(ticket, 'resolve', actor, 'resolve');
    return this.getTicket(ticket.number);
  }

  async reject(number, actor, note = '') {
    let ticket;
    let previousStatus = '';
    this.db.withTransaction(() => {
      const current = this._getRaw(number);
      previousStatus = current.status;
      this._assertManage(actor, current, { requireClaim: true });
      if (current.status === 'reddedildi') throw new TicketError('Talep zaten reddedildi.', 'ALREADY_CLOSED');
      const stamp = now();
      this.db.run(`
        UPDATE tickets SET status = 'reddedildi', resolved_at = ?, updated_at = ?,
          last_actor_id = ?, last_actor_username = ? WHERE number = ?
      `, stamp, stamp, String(actor.id), actor.username || '', current.number);
      this.db.addHistory(current, 'reject', actor, note || 'Talep reddedildi.', current.status, 'reddedildi');
      ticket = this.db.get('SELECT * FROM tickets WHERE number = ?', current.number);
    });
    this.db.addAudit({
      action: 'reject', ticketNumber: ticket.number, actor,
      previousValue: previousStatus, newValue: 'reddedildi', details: note || 'Talep reddedildi.',
    });
    await this._notify(ticket, 'reject', actor, 'reject');
    return this.getTicket(ticket.number);
  }

  async _notify(ticket, kind, actor, template) {
    if (!this.notifier) return;
    try {
      // Log/DM şablonları kategori ve öncelik etiketlerini istiyor; ham satırı zenginleştir.
      const enriched = this.getTicket(ticket.number);
      await this.notifier.notifyTicketEvent(enriched, kind, actor, template);
    } catch (error) {
      this.logger?.error('Bildirim gönderilemedi:', error.message);
      this.db.addAudit({
        action: 'notification', ticketNumber: ticket.number, actor,
        details: `Bildirim hatası: ${error.message}`,
      });
    }
  }
}

module.exports = { TicketService, TicketError, hashDescription, normalizeDescription };
