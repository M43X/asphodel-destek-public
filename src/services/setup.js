/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

/**
 * /kurulum ve /kurulum-iptal slash komutlarinin sunucu tarafindaki isleri.
 *
 * - Eksik destek/log kanallarini MicUp REST ile olusturur.
 * - Mevcut ve erisilebilir kanallari yeniden kullanir (cogaralma olmaz).
 * - Kanallari ve acik/kapali durumunu DB ayarlarina yazar; boylece web paneli
 *   ile bot ayni yapilandirmayi kullanir.
 * - Yalnizca bu servisin olusturdugu kanallari iptalde siler.
 *
 * Discord.js/Discord API kullanilmaz.
 */

const VIEW_CHANNEL = 1 << 10;
const SEND_MESSAGES = 1 << 11;
const MANAGE_CHANNELS = 1 << 4;
const MANAGE_MESSAGES = 1 << 13;
const ADD_REACTIONS = 1 << 6;
const EMBED_LINKS = 1 << 14;
const ATTACH_FILES = 1 << 15;
const READ_MESSAGE_HISTORY = 1 << 16;
const USE_EXTERNAL_EMOJIS = 1 << 18;

const bits = (...values) => String(values.reduce((total, value) => total | value, 0));

const PUBLIC_ALLOW = bits(VIEW_CHANNEL, READ_MESSAGE_HISTORY, EMBED_LINKS);
const BOT_ALLOW = bits(
  VIEW_CHANNEL, SEND_MESSAGES, MANAGE_MESSAGES, MANAGE_CHANNELS,
  ADD_REACTIONS, EMBED_LINKS, ATTACH_FILES, READ_MESSAGE_HISTORY, USE_EXTERNAL_EMOJIS,
);

class SetupService {
  constructor(client, db, config, logger) {
    this.client = client;
    this.db = db;
    this.config = config;
    this.logger = logger;
  }

  _rest() {
    if (!this.client?.rest) throw new Error('MicUp bağlantısı kurulu değil.');
    return this.client.rest;
  }

  _fallback(settingKey, configKey, { localOnly = false } = {}) {
    const fromDb = String(this.db.getSetting(settingKey, '') || '').trim();
    // Baska bir sunucuda kurulum yapiliyorsa .env'deki (ana sunucu) kanal
    // ID'leri yeniden kullanilmaz; hedef sunucuda yeni kanallar acilir.
    if (localOnly) return fromDb;
    return fromDb || String(this.config[configKey] || '').trim();
  }

  async _existingChannel(channelId) {
    if (!channelId) return null;
    try {
      const channel = await this._rest().getChannel(channelId);
      return channel?.id ? channel : null;
    } catch {
      return null;
    }
  }

  _overwrites(guildId, { publicChannel = true } = {}) {
    const overwrites = [];
    if (guildId) {
      overwrites.push({
        id: String(guildId),
        type: 0,
        allow: publicChannel ? PUBLIC_ALLOW : '0',
        deny: publicChannel ? bits(SEND_MESSAGES) : bits(VIEW_CHANNEL),
      });
    }
    const botId = String(this.client?.botUser?.id || this.client?.rest?.applicationId || '').trim();
    if (botId) overwrites.push({ id: botId, type: 1, allow: BOT_ALLOW, deny: '0' });
    return overwrites;
  }

  async _ensure(guildId, { settingKey, configKey, name, type = 0, topic, publicChannel = true, parentId = '', localOnly = false }) {
    let channel = await this._existingChannel(this._fallback(settingKey, configKey, { localOnly }));
    if (channel) return { channel, created: false };

    const body = {
      name,
      type,
      permission_overwrites: this._overwrites(guildId, { publicChannel }),
    };
    if (topic) body.topic = topic;
    if (parentId) body.parent_id = parentId;
    channel = await this._rest().createGuildChannel(guildId, body);
    if (!channel?.id) throw new Error(`${name} kanalı oluşturulamadı.`);
    return { channel, created: true };
  }

  _createdIds() {
    const value = this.db.getSetting('setup_created_channel_ids', []);
    return Array.isArray(value) ? value.map(String).filter(Boolean) : [];
  }

  async setup(actor, guildIdOverride = '') {
    const guildId = String(guildIdOverride || this.config.guildId || '').trim();
    if (!guildId) throw new Error('GUILD_ID tanımlı değil; önce sunucu kimliğini ayarlayın.');
    if (!this.client?.rest) throw new Error('MicUp bağlantısı kurulu değil.');

    const storedGuild = String(this.db.getSetting('setup_guild_id', '') || '').trim();
    const configuredGuild = String(this.config.guildId || '').trim();
    // Kayitli bir sunucu varsa ona gore, yoksa .env'deki sunucuya gore karar ver.
    // Farkli sunucuda kurulum: DB'deki eski kanal ID'leri de atlanir.
    const freshGuild = storedGuild
      ? storedGuild !== guildId
      : Boolean(configuredGuild && configuredGuild !== guildId);
    const created = [...this._createdIds()];
    const reused = [];
    const remember = (label, result) => {
      if (result.created) created.push(String(result.channel.id));
      else reused.push(label);
      return String(result.channel.id);
    };

    const category = await this._ensure(guildId, {
      settingKey: 'case_channel_category_id',
      configKey: 'caseChannelCategoryId',
      name: '🎫 ASPHODEL DESTEK',
      type: 4,
      publicChannel: false,
      localOnly: freshGuild,
    });
    const caseCategoryId = remember('özel görüşme kategorisi', category);

    const panel = await this._ensure(guildId, {
      settingKey: 'panel_channel_id',
      configKey: 'panelChannelId',
      name: 'destek',
      topic: 'ASPHODEL DESTEK talepleri. Şifre ve kişisel bilgilerinizi paylaşmayın.',
      publicChannel: true,
      localOnly: freshGuild,
    });
    const panelChannelId = remember('destek kanalı', panel);

    const log = await this._ensure(guildId, {
      settingKey: 'log_channel_id',
      configKey: 'logChannelId',
      name: 'talep-logu',
      topic: 'ASPHODEL DESTEK talep işlem logları.',
      publicChannel: false,
      localOnly: freshGuild,
    });
    const logChannelId = remember('talep log kanalı', log);

    const complaintLog = await this._ensure(guildId, {
      settingKey: 'complaint_log_channel_id',
      configKey: 'complaintLogChannelId',
      name: 'sikayet-logu',
      topic: 'ASPHODEL DESTEK şikayet logları.',
      publicChannel: false,
      localOnly: freshGuild,
    });
    const complaintLogChannelId = remember('şikayet log kanalı', complaintLog);

    this.db.withTransaction(() => {
      this.db.setSetting('panel_channel_id', panelChannelId, actor);
      this.db.setSetting('log_channel_id', logChannelId, actor);
      this.db.setSetting('complaint_log_channel_id', complaintLogChannelId, actor);
      this.db.setSetting('case_channel_category_id', caseCategoryId, actor);
      this.db.setSetting('case_channel_enabled', 1, actor);
      this.db.setSetting('log_enabled', 1, actor);
      this.db.setSetting('notify_user', 1, actor);
      this.db.setSetting('system_enabled', 1, actor);
      for (const key of ['yetkili-alim', 'sikayet', 'soru-destek']) {
        this.db.setSetting(`intake_enabled_${key}`, 1, actor);
      }
      this.db.setSetting('setup_guild_id', guildId, actor);
      this.db.setSetting('setup_created_channel_ids', [...new Set(created)], actor);
      this.db.setSetting('setup_at', new Date().toISOString(), actor);
      this.db.setSetting('setup_by', String(actor?.id || ''), actor);
    });
    this.config.guildId = guildId;

    let panelNote = '';
    try {
      await this.client.sendPanel(panelChannelId);
      panelNote = 'Panel mesajı hazır.';
    } catch (error) {
      this.logger?.warn(`Kurulumda panel gönderilemedi: ${error.message}`);
      panelNote = 'Panel mesajı gönderilemedi; bot tekrar başlatıldığında yeniden denenecek.';
    }

    this.db.addAudit({
      action: 'settings',
      actor,
      newValue: `${panelChannelId} / ${logChannelId} / ${complaintLogChannelId}`,
      details: `ASPHODEL DESTEK kurulumu tamamlandı. Yeni: ${created.length}, mevcut: ${reused.length}.`,
    });

    const lines = [
      '✅ **ASPHODEL DESTEK kurulumu tamamlandı.**',
      `• Destek kanalı: <#${panelChannelId}>`,
      `• Talep logu: <#${logChannelId}>`,
      `• Şikayet logu: <#${complaintLogChannelId}>`,
      `• Özel görüşme kategorisi: <#${caseCategoryId}>`,
      `• Oluşturulan kanal: ${created.length} · Yeniden kullanılan: ${reused.length}`,
      panelNote,
    ];
    return lines.join('\n');
  }

  async cancel(actor, guildIdOverride = '') {
    const guildId = String(guildIdOverride || this.config.guildId || '').trim();
    const created = this._createdIds();
    let deleted = 0;
    let failed = 0;

    for (const channelId of created) {
      try {
        await this._rest().deleteChannel(channelId);
        deleted += 1;
      } catch (error) {
        failed += 1;
        this.logger?.warn(`Kurulum kanalı silinemedi (${channelId}): ${error.message}`);
      }
    }

    const supportId = this._fallback('panel_channel_id', 'panelChannelId');
    let panelCount = 0;
    if (supportId && this.client?.deletePanel) {
      try {
        panelCount = await this.client.deletePanel(supportId);
      } catch (error) {
        this.logger?.warn(`Panel mesajları silinemedi: ${error.message}`);
      }
    }

    this.db.withTransaction(() => {
      for (const key of ['panel_channel_id', 'log_channel_id', 'complaint_log_channel_id', 'case_channel_category_id']) {
        this.db.setSetting(key, '', actor);
      }
      this.db.setSetting('setup_created_channel_ids', [], actor);
      this.db.setSetting('setup_guild_id', '', actor);
      this.db.setSetting('setup_at', '', actor);
      this.db.setSetting('setup_by', '', actor);
      this.db.setSetting('system_enabled', 0, actor);
      this.db.setSetting('case_channel_enabled', 0, actor);
      this.db.setSetting('log_enabled', 0, actor);
      this.db.setSetting('notify_user', 0, actor);
      for (const key of ['yetkili-alim', 'sikayet', 'soru-destek']) {
        this.db.setSetting(`intake_enabled_${key}`, 0, actor);
      }
    });

    this.db.addAudit({
      action: 'settings',
      actor,
      previousValue: guildId,
      details: `ASPHODEL DESTEK kurulumu iptal edildi. Silinen kanal: ${deleted}, silinemeyen: ${failed}, panel mesajı: ${panelCount}.`,
    });

    return [
      '🔒 **ASPHODEL DESTEK kurulumu iptal edildi.**',
      `• Silinen kanal: ${deleted}${failed ? ` · Silinemeyen: ${failed}` : ''}`,
      `• Kaldırılan panel mesajı: ${panelCount}`,
      '• Talep alımı kapatıldı; yeniden açmak için `/kurulum` kullanın.',
    ].join('\n');
  }
}

module.exports = { SetupService };
