/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

/**
 * Üstlenilen talepler için yalnızca talep sahibi, talebi üstlenen yetkili ve bot
 * tarafından görülebilen özel bir MicUp kanalı açar. Kanal içindeki konuşma
 * veritabanına yazılır; çözüm/ret sonrası kanal kapatılabilir.
 *
 * Discord.js/Discord API kullanılmaz; tüm işlemler MicUp REST üzerindendir.
 */

const VIEW_CHANNEL = 1 << 10;
const SEND_MESSAGES = 1 << 11;
const ADD_REACTIONS = 1 << 6;
const EMBED_LINKS = 1 << 14;
const ATTACH_FILES = 1 << 15;
const READ_MESSAGE_HISTORY = 1 << 16;
const USE_EXTERNAL_EMOJIS = 1 << 18;
const CASE_ALLOW = String(
  VIEW_CHANNEL | SEND_MESSAGES | ADD_REACTIONS | EMBED_LINKS |
  ATTACH_FILES | READ_MESSAGE_HISTORY | USE_EXTERNAL_EMOJIS,
);

class CaseChannelService {
  constructor(client, db, config, logger) {
    this.client = client;
    this.db = db;
    this.config = config;
    this.logger = logger;
    // Kapanis kilidi: kanal kapatildiktan sonra (owner/admin istisnasiyla)
    // gelen mesajlar arsive ve DM loguna girmez.
    this.closeLocks = new Map();
  }

  _lockedAfter(createdAt, channelId) {
    const lock = this.closeLocks.get(String(channelId || ''));
    if (!lock) return false;
    const stamp = Date.parse(String(createdAt || ''));
    return Number.isFinite(stamp) && stamp > Date.parse(lock);
  }

  _enabled() {
    return Number(this.db.getSetting('case_channel_enabled', 1)) === 1;
  }

  _parentId() {
    return String(this.db.getSetting('case_channel_category_id', '') || this.config.caseChannelCategoryId || '').trim();
  }

  _channelName(ticket) {
    const digits = String(ticket.number || '').replace(/\D/g, '').slice(-6) || '0000';
    return `destek-${digits}`;
  }

  _overwrites(ticket, actor) {
    const everyoneId = String(this.config.guildId || '');
    const participants = [actor?.id || ticket.claimed_by, ticket.owner_id, this.client?.botUser?.id]
      .map((id) => String(id || '').trim())
      .filter(Boolean);
    const overwrites = [];
    if (everyoneId) {
      overwrites.push({ id: everyoneId, type: 0, allow: '0', deny: String(VIEW_CHANNEL) });
    }
    for (const id of new Set(participants)) {
      overwrites.push({ id, type: 1, allow: CASE_ALLOW, deny: '0' });
    }
    return overwrites;
  }

  async open(ticket, actor) {
    if (!this.client?.rest || !this._enabled()) return null;
    const rest = this.client.rest;
    let channelId = String(ticket.case_channel_id || '');

    if (channelId) {
      try {
        const existing = await rest.getChannel(channelId);
        if (existing?.id) return existing;
      } catch (error) {
        if (error?.status !== 404) {
          this.logger?.warn(`Özel kanal kontrolü yapılamadı (${channelId}): ${error.message}`);
        }
        channelId = '';
      }
    }

    const body = {
      name: this._channelName(ticket),
      type: 0,
      topic: `${ticket.number} · ${ticket.category_label || ticket.category_key || ''} · ${ticket.owner_username || ticket.owner_id}`.slice(0, 1024),
      permission_overwrites: this._overwrites(ticket, actor),
    };
    const parentId = this._parentId();
    if (parentId) body.parent_id = parentId;

    let channel;
    try {
      channel = await rest.createGuildChannel(String(this.config.guildId || ''), body);
      channelId = String(channel?.id || '');
    } catch (error) {
      this.logger?.warn(`Özel kanal açılamadı (${ticket.number}): ${error.message}`);
      this.db.addAudit({
        action: 'case_channel', ticketNumber: ticket.number, actor,
        details: `Özel kanal açılamadı: ${error.message}`,
      });
      this.db.addHistory(ticket, 'case_channel', actor, `Özel kanal açılamadı: ${error.message}`);
      return null;
    }

    if (!channelId) {
      this.logger?.warn(`Özel kanal yanıtında kanal ID'si yok (${ticket.number}).`);
      return null;
    }

    this.db.run('UPDATE tickets SET case_channel_id = ? WHERE number = ?', channelId, ticket.number);
    ticket.case_channel_id = channelId;
    this.db.addAudit({
      action: 'case_channel', ticketNumber: ticket.number, actor,
      newValue: channelId, details: `Özel kanal açıldı: ${channel.name || channelId}`,
    });
    this.db.addHistory(ticket, 'case_channel', actor, `Özel kanal açıldı: <#${channelId}>`);

    await this._sendWelcome(ticket, actor, channelId).catch((error) => {
      this.logger?.warn(`Özel kanal karşılama mesajı gönderilemedi (${ticket.number}): ${error.message}`);
    });
    // Talep kartı claim anında destek kanalından silinir; özel kanal bağlantısı
    // yalnızca özel kanalda ve kullanıcı DM'inde paylaşılır.
    await this.client.notifyUser(ticket, `🔵 **${ticket.number}** numaralı talebin için özel görüşme kanalı açıldı: <#${channelId}>\nYetkili ile buradan güvenle yazışabilirsin.`).catch(() => null);
    return channel;
  }

  async _sendWelcome(ticket, actor, channelId) {
    const embed = {
      title: `🔒 ${ticket.number} • Özel Görüşme`,
      color: 0x3498DB,
      description: [
        `**Kategori:** ${ticket.category_label || ticket.category_key || ''}`,
        `**Öncelik:** ${ticket.priority_label || ''}`,
        `**Talep sahibi:** <@${ticket.owner_id}>`,
        `**Üstlenen:** <@${actor?.id || ticket.claimed_by}>`,
        '',
        String(ticket.description || '').slice(0, 1000),
      ].join('\n'),
      footer: { text: '⚠️ Şifrelerini ya da diğer hassas bilgilerini paylaşma.' },
      timestamp: new Date().toISOString(),
    };
    return this.client.rest.sendMessage(channelId, {
      content: `<@${ticket.owner_id}> <@${actor?.id || ticket.claimed_by}>`,
      embeds: [embed],
      components: [{
        type: 1,
        components: [
          { type: 2, style: 3, label: '🟢 Çözüldü', custom_id: `asphodel_resolve:${ticket.number}` },
          { type: 2, style: 4, label: '🔴 Reddet', custom_id: `asphodel_reject:${ticket.number}` },
        ],
      }],
      allowed_mentions: { parse: [] },
    });
  }

  /** Kanal içindeki kullanıcı mesajlarını kalıcı geçmişe yazar. */
  recordMessage(message) {
    const channelId = String(message?.channel_id || message?.channel?.id || '');
    if (!channelId || message?.author?.bot) return false;
    if (this._lockedAfter(message?.created_at, channelId)) return true;
    const ticket = this.db.get('SELECT number FROM tickets WHERE case_channel_id = ?', channelId);
    if (!ticket) return false;
    const content = String(message.content || '').trim();
    const attachmentCount = Array.isArray(message.attachments) ? message.attachments.length : 0;
    if (!content && !attachmentCount) return true;
    this.db.run(`
      INSERT INTO case_messages (ticket_number, message_id, author_id, author_username, content, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `, ticket.number, String(message.id || ''), String(message.author?.id || ''),
      message.author?.username || '', content || `[${attachmentCount} ek]`, message.created_at || new Date().toISOString());
    return true;
  }

  isCaseChannel(channelId) {
    if (!channelId) return false;
    return Boolean(this.db.get('SELECT 1 AS ok FROM tickets WHERE case_channel_id = ?', String(channelId)));
  }

  /** Kanal silinmeden önce konuşmayı REST üzerinden arşivler. */
  async archiveMessages(channelId, ticketNumber, cutoff = '') {
    if (!channelId || !this.client?.rest?.getChannelMessages) return 0;
    let messages;
    try {
      // MicUp 100/50limit isteklerini bos dondurebiliyor; 30 ile dogrulandi.
      messages = await this.client.rest.getChannelMessages(channelId, { limit: 30 });
    } catch (error) {
      this.logger?.warn(`Özel kanal geçmişi okunamadı (${ticketNumber}): ${error.message}`);
      return 0;
    }
    if (!Array.isArray(messages)) return 0;
    const seen = new Set(this.db.all('SELECT message_id FROM case_messages WHERE ticket_number = ?', ticketNumber)
      .map((row) => String(row.message_id)));
    let saved = 0;
    for (const message of messages.reverse()) {
      const messageId = String(message?.id || '');
      if (!messageId || seen.has(messageId) || message?.author?.bot) continue;
      if (cutoff && this._lockedAfter(message.created_at, channelId)) continue;
      const content = String(message.content || '').trim();
      const attachmentCount = Array.isArray(message.attachments) ? message.attachments.length : 0;
      if (!content && !attachmentCount) continue;
      this.db.run(`
        INSERT INTO case_messages (ticket_number, message_id, author_id, author_username, content, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `, ticketNumber, messageId, String(message.author?.id || ''),
        message.author?.username || '', content || `[${attachmentCount} ek]`, message.created_at || new Date().toISOString());
      seen.add(messageId);
      saved += 1;
    }
    return saved;
  }

  /** Kapanan talep için arşivlenen görüşmeyi DM olarak özetler. */
  _transcriptLines(ticket, cutoff) {
    const rows = this.db.all(`
      SELECT author_id, author_username, content, created_at FROM case_messages
      WHERE ticket_number = ? ORDER BY created_at ASC, message_id ASC
    `, ticket.number);
    const ownerId = String(ticket.owner_id || '');
    return rows
      .filter((row) => {
        if (!cutoff) return true;
        const stamp = Date.parse(String(row.created_at || ''));
        return !Number.isFinite(stamp) || stamp <= Date.parse(cutoff);
      })
      .map((row) => {
        const time = new Date(row.created_at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
        const who = String(row.author_id || '') === ownerId
          ? `👤 ${row.author_username || 'Talep sahibi'}`
          : `🛠️ ${row.author_username || 'Yetkili'}`;
        return `[${time}] ${who}: ${String(row.content || '').slice(0, 500)}`;
      });
  }

  async sendCloseLog(ticket, actor, kind, cutoff = '') {
    if (Number(this.db.getSetting('close_log_dm_enabled', 1)) !== 1) return 0;
    if (!this.client?.notifyUser) return 0;
    const lines = this._transcriptLines(ticket, cutoff);
    if (!lines.length) return 0;

    const header = `📜 **${ticket.number} • Görüşme Logu**\n${kind === 'reject' ? '🔴 Talep reddedildi' : '✅ Talep çözüldü'}\n\n`;
    const chunks = [];
    let current = header;
    for (const line of lines) {
      const next = `${current}${line}\n`;
      if (next.length > 3500) {
        chunks.push(current);
        current = `📜 **${ticket.number} • Görüşme Logu (devam)**\n\n${line}\n`;
      } else {
        current = next;
      }
    }
    chunks.push(current);

    let sent = 0;
    for (const chunk of chunks) {
      try {
        const message = await this.client.notifyUser(ticket, chunk);
        if (message) sent += 1;
      } catch (error) {
        this.logger?.warn(`Kapanış logu DM ile gönderilemedi (${ticket.number}): ${error.message}`);
      }
    }
    return sent;
  }

  async close(ticket, actor, kind = 'resolve') {
    const channelId = String(ticket.case_channel_id || '');
    if (!channelId || !this.client?.rest) return null;
    if (Number(this.db.getSetting('close_case_channel', 1)) !== 1) return null;

    // Kapanış kilidi bu andan sonraki mesajları arşiv/DM logu dışında bırakır.
    const closedAt = new Date().toISOString();
    this.closeLocks.set(channelId, closedAt);
    await this.archiveMessages(channelId, ticket.number, closedAt);

    try {
      await this.client.rest.sendMessage(channelId, {
        content: kind === 'reject'
          ? `🔴 **${ticket.number}** talebi reddedildi. Bu özel kanal kapatılıyor.`
          : `✅ **${ticket.number}** talebi çözüldü. Bu özel kanal kapatılıyor.`,
        allowed_mentions: { parse: [] },
      });
    } catch (error) {
      this.logger?.warn(`Özel kanal kapanış mesajı gönderilemedi (${ticket.number}): ${error.message}`);
    }

    try {
      await this.client.rest.deleteChannel(channelId);
    } catch (error) {
      this.logger?.warn(`Özel kanal kapatılamadı (${ticket.number}): ${error.message}`);
      this.db.addAudit({
        action: 'channel_close', ticketNumber: ticket.number, actor,
        details: `Özel kanal kapatılamadı: ${error.message}`,
      });
      this.closeLocks.delete(channelId);
      return null;
    }

    this.db.addAudit({
      action: 'channel_close', ticketNumber: ticket.number, actor,
      previousValue: channelId, details: 'Özel görüşme kanalı kapatıldı.',
    });
    this.db.addHistory(ticket, 'channel_close', actor, 'Özel görüşme kanalı kapatıldı.');
    try {
      const sent = await this.sendCloseLog(ticket, actor, kind, closedAt);
      if (sent) this.logger?.info(`Kapanış görüşme logu DM ile gönderildi: ${ticket.number} (${sent} mesaj)`);
    } finally {
      this.closeLocks.delete(channelId);
    }
    return channelId;
  }
}

module.exports = { CaseChannelService };
