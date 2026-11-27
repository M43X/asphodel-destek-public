/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const { RestClient } = require('./rest');
const { GatewayClient } = require('./gateway');
const { TokenManager } = require('../core/tokens');
const { CATEGORIES, PRIORITIES, WARNING } = require('../config/constants');
const { isMaintenance } = require('../core/maintenance');

/**
 * MicUp istemcisi: yalnizca MicUp REST + Gateway kullanir.
 * Discord.js/Discord API kullanilmaz.
 */
class MicupClient {
  constructor(config, logger, { db, permissions } = {}) {
    this.config = config;
    this.logger = logger;
    this.db = db;
    this.permissions = permissions;
    this.tokens = new TokenManager(config.web.sessionSecret);
    this.rest = new RestClient({
      token: config.token,
      logger,
      discoveryUrl: config.api.discoveryUrl,
      fallbackRest: config.api.restUrl,
      fallbackGateway: config.api.gatewayUrl,
    });
    this.rest.applicationId = config.clientId || '';
    this.gateway = null;
    this.botUser = null;
    this.started = false;
    this._reconnectTimer = null;
    this.handlers = new Map();
    this.caseChannels = null;
    this.guildOwners = new Map();
  }

  async init() {
    await this.rest.discover();
    try {
      this.botUser = await this.rest.getCurrentUser();
      this.logger.info(`MicUp botu: ${this.botUser?.username || this.botUser?.id || 'bilinmiyor'}`);
    } catch (error) {
      this.logger.warn(`Bot kullanici bilgisi alinamadi: ${error.message}`);
    }
    let gatewayUrl = this.config.api.gatewayUrl;
    try {
      const info = await this.rest.getGatewayBot();
      if (info?.url) gatewayUrl = info.url;
    } catch (error) {
      this.logger.warn(`Gateway bilgisi alinamadi, varsayilan kullanilacak: ${error.message}`);
    }
    this.gateway = new GatewayClient({ token: this.config.token, gatewayUrl, logger: this.logger });
    this._wireGateway();
    return this;
  }

  _wireGateway() {
    this.gateway.on('ready', (data) => {
      this.logger.info('MicUp Gateway hazır.', data?.user?.id || '');
      this.db?.upsertUser(data?.user || { id: data?.user?.id });
    });
    this.gateway.on('disconnect', ({ code, reason }) => {
      this.logger.warn(`Gateway baglantisi kesildi (${code} ${reason}). Yeniden baglaniliyor...`);
      this._scheduleReconnect(1500);
    });
    this.gateway.on('reconnect', () => {
      this._scheduleReconnect(1000);
    });
    this.gateway.on('MESSAGE_CREATE', (message) => this._onMessage(message).catch((error) => {
      this.logger.error('MESSAGE_CREATE islenemedi:', error.message);
    }));
    this.gateway.on('INTERACTION_CREATE', (interaction) => this._onInteraction(interaction).catch((error) => {
      this.logger.error('INTERACTION_CREATE islenemedi:', error.message);
    }));
  }

  _scheduleReconnect(delay = 1500) {
    if (!this.started || this._reconnectTimer) return;
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      this._reconnect().catch((error) => this.logger.error('Reconnect hatası:', error.message));
    }, delay);
    this._reconnectTimer.unref?.();
  }

  async _reconnect() {
    if (!this.started) return;
    // Gateway.connect() eski soketi kendisi kapatir; ikinci bir close cagirilmaz.
    await this.gateway.connect();
  }

  async start() {
    if (this.started) return;
    this.started = true;
    try {
      await this.gateway.connect();
    } catch (error) {
      this.logger.warn(`Gateway ilk bağlantısı başarısız: ${error.message}; yeniden denenecek.`);
      this._scheduleReconnect(1500);
    }
  }

  stop() {
    this.started = false;
    if (this._reconnectTimer) clearTimeout(this._reconnectTimer);
    this._reconnectTimer = null;
    this.gateway?.close(true);
  }

  registerHandler(event, fn) {
    this.handlers.set(event, fn);
  }

  /** Sunucu sahibini REST'ten okur ve surebilen komutlar icin onbellege alir. */
  async getGuildOwnerId(guildId) {
    const id = String(guildId || '').trim();
    if (!id || !this.rest) return '';
    if (this.guildOwners.has(id)) return this.guildOwners.get(id);
    try {
      const guild = await this.rest.get(`/guilds/${id}`);
      const ownerId = String(guild?.owner_id || '').trim();
      this.guildOwners.set(id, ownerId);
      return ownerId;
    } catch (error) {
      this.logger?.warn(`Sunucu sahibi okunamadi (${id}): ${error.message}`);
      this.guildOwners.set(id, '');
      return '';
    }
  }

  _extractInteractionUser(interaction) {
    return interaction?.member?.user || interaction?.user || null;
  }

  async _respond(interaction, content, { ephemeral = true, components = [] } = {}) {
    // Prefix komutlari gercek etkilesim degildir; yaniti ayni kanala yazar.
    if (interaction?.__prefix) {
      try {
        await this.rest.sendMessage(interaction.channel_id, {
          content,
          ...(components.length ? { components } : {}),
          allowed_mentions: { parse: [] },
        });
      } catch (error) {
        this.logger.warn('Prefix komutu yaniti gonderilemedi:', error.message);
      }
      return;
    }
    const payload = { type: 4, data: { content, flags: ephemeral ? 64 : 0 } };
    if (components.length) payload.data.components = components;
    try {
      await this.rest.createInteractionResponse(interaction.id, interaction.token, payload);
    } catch (error) {
      this.logger.warn('Etkilesim yaniti gonderilemedi:', error.message);
    }
  }

  /** Discord uyumlu Modal (popup form) yaniti: type 9. */
  async _showModal(interaction, modal) {
    try {
      await this.rest.createInteractionResponse(interaction.id, interaction.token, { type: 9, data: modal });
      this.logger.info(`Modal acildi: ${modal?.custom_id || '(bilinmiyor)'}`);
    } catch (error) {
      this.logger.warn('Modal acilamadi:', error.message);
      await this._respond(interaction, '⚠️ Form açılamadı. Lütfen tekrar deneyin.');
    }
  }

  /** ModalSubmit (type 5) icindeki text input degerlerini okur. */
  _parseModalValues(interaction) {
    const values = {};
    for (const row of interaction?.data?.components || []) {
      for (const component of row?.components || []) {
        if (component?.custom_id) values[component.custom_id] = component.value || '';
      }
    }
    return values;
  }

  async _onInteraction(interaction) {
    const type = Number(interaction?.type);
    const customId = String(interaction?.data?.custom_id || '');
    this.logger?.info(`INTERACTION_CREATE type=${type} customId=${customId}`);

    if (isMaintenance()) {
      await this._respond(interaction, '⚙️ Bot bakım modunda, lütfen birazdan tekrar deneyin.');
      return;
    }

    const user = this._extractInteractionUser(interaction);
    if (!user?.id) {
      await this._respond(interaction, 'Kullanıcı kimliğin doğrulanamadı.');
      return;
    }
    this.db?.upsertUser(user);

    // Slash komutlari (INTERACTION_CREATE type=2): veri.custom_id yerine data.name tasir.
    if (type === 2) {
      const name = String(interaction?.data?.name || '');
      const commandHandler = this.handlers.get(`command:${name}`);
      if (!commandHandler) {
        await this._respond(interaction, '⚠️ Bu komut ASPHODEL DESTEK tarafından tanınmıyor.');
        return;
      }
      await commandHandler(interaction, user);
      return;
    }

    if (Number(this.db?.getSetting('system_enabled', 1)) === 0) {
      await this._respond(interaction, '⚙️ ASPHODEL DESTEK sistemi bu sunucuda kapalı. Yöneticiler `/kurulum` ile yeniden açabilir.');
      return;
    }

    const handler = this.handlers.get(customId);
    if (handler) {
      await handler(interaction, user, customId);
      return;
    }

    // Talep yonetim butonlari: numara custom_id icinde tasinir.
    const ticketRoutes = [
      { prefix: 'asphodel_claim:', event: 'ticket:claim' },
      { prefix: 'asphodel_resolve:', event: 'ticket:resolve' },
      { prefix: 'asphodel_reject:', event: 'ticket:reject' },
    ];
    for (const route of ticketRoutes) {
      if (!customId.startsWith(route.prefix)) continue;
      const ticketHandler = this.handlers.get(route.event);
      if (!ticketHandler) {
        await this._respond(interaction, 'Bu işlem şu anda kullanılamıyor.');
        return;
      }
      await ticketHandler(interaction, user, customId.slice(route.prefix.length));
      return;
    }

    // ModalSubmit (type 5): kanal icinde doldurulan formu isler.
    if (type === 5 && customId.startsWith('asphodel_form:')) {
      await this._handleTicketModalSubmit(interaction, user, customId.slice('asphodel_form:'.length));
      return;
    }

    if (customId.startsWith('asphodel_open:')) {
      const categoryKey = customId.slice('asphodel_open:'.length);
      const category = CATEGORIES.find((item) => item.key === categoryKey);
      if (!category) {
        await this._respond(interaction, 'Bu kategori bulunamadı.');
        return;
      }
      const values = this._parseModalValues(interaction);
      const description = String(values.aciklama || values.description || '').trim();
      const priorityInput = String(values.oncelik || values.priority || '1').trim();
      if (!description) {
        await this._respond(interaction, '⚠️ Lütfen açıklama alanını doldurun.');
        return;
      }
      const priorityId = this._resolvePriority(priorityInput);
      await this.handlers.get('ticket:create')?.(interaction, user, { categoryKey, description, priorityId });
      return;
    }

    await this._respond(interaction, 'Bu etkileşim ASPHODEL DESTEK tarafından tanınmıyor.');
  }

  _resolvePriority(input) {
    const text = String(input).trim().toLocaleLowerCase('tr-TR');
    const byNumber = Number.parseInt(text, 10);
    if (byNumber >= 1 && byNumber <= 4) return byNumber;
    const match = PRIORITIES.find((priority) =>
      text === priority.key ||
      text === priority.plain.toLocaleLowerCase('tr-TR') ||
      text.includes(priority.plain.toLocaleLowerCase('tr-TR')),
    );
    return match?.id || 1;
  }

  buildTicketModal(category) {
    const settings = this.db?.getSettings() || {};
    const minLength = Math.max(1, Number(settings.min_description_length) || 10);
    const maxLength = Math.min(4000, Math.max(minLength + 1, Number(settings.max_description_length) || 4000));
    return {
      title: category.title.slice(0, 45),
      custom_id: `asphodel_form:${category.key}`,
      components: [
        {
          type: 1,
          components: [{
            type: 4,
            custom_id: 'aciklama',
            label: 'Açıklama',
            style: 2,
            placeholder: category.placeholder,
            min_length: minLength,
            max_length: maxLength,
            required: true,
          }],
        },
        {
          type: 1,
          components: [{
            type: 4,
            custom_id: 'oncelik',
            label: 'Öncelik (1-4)',
            style: 1,
            placeholder: '1=Düşük, 2=Orta, 3=Yüksek, 4=Acil',
            max_length: 20,
            required: true,
            value: '1',
          }],
        },
      ],
    };
  }

  async _handleTicketModalSubmit(interaction, user, categoryKey) {
    const category = CATEGORIES.find((item) => item.key === categoryKey);
    if (!category) {
      await this._respond(interaction, 'Bu kategori bulunamadı.');
      return;
    }
    const values = this._parseModalValues(interaction);
    const description = String(values.aciklama || '').trim();
    const priorityId = this._resolvePriority(values.oncelik || '1');
    await this.handlers.get('ticket:create')?.(interaction, user, { categoryKey, description, priorityId });
  }

  async _onMessage(message) {
    const channelId = message.channel_id || message.channel?.id;
    const isCase = Boolean(channelId && this.caseChannels?.isCaseChannel(channelId));
    if (isCase) {
      try {
        this.caseChannels.recordMessage(message);
      } catch (error) {
        this.logger.warn('Özel kanal mesajı kaydedilemedi:', error.message);
      }
      // Özel görüşme kanalında prefix komutu çalıştırılmaz.
      return;
    }
    if (isMaintenance()) return;
    if (message.author?.bot) return;

    // MessageContent intent'i kapalı olabilir: gateway mesajı content alanı
    // olmadan gelir. Metni REST'ten okuyup prefix komutunu yine algıla.
    let source = message;
    if (!String(message.content || '')) {
      if (!message.id || !channelId) return;
      try {
        const full = await this.rest.getMessage(channelId, message.id);
        if (!full?.content) return;
        source = { ...message, ...full };
      } catch (error) {
        this.logger?.warn(`Mesaj içeriği REST'ten okunamadı (${message.id}): ${error.message}`);
        return;
      }
    }
    if (source.author?.bot || !source.content) return;
    const content = String(source.content).trim();
    const commandMatch = content.match(/^\*\s*(destek|talep|asphodel|kurulum(?:-iptal)?)(?:\s+(.+))?$/i);
    if (!commandMatch) return;
    if (!channelId) return;

    const commandName = commandMatch[1].toLocaleLowerCase('tr-TR');
    if (commandName === 'kurulum' || commandName === 'kurulum-iptal') {
      const user = source.author || message.author;
      const handler = this.handlers.get(`command:${commandName}`);
      const interactionLike = {
        __prefix: true,
        id: `prefix-${source.id || Date.now()}`,
        token: '',
        channel_id: channelId,
        guild_id: source.guild_id || this.config.guildId,
        member: { user },
        user,
      };
      if (!handler) {
        await this._respond(interactionLike, '⚠️ Bu komut şu anda kullanılamıyor.');
        return;
      }
      await handler(interactionLike, user);
      return;
    }

    const arg = (commandMatch[2] || '').trim().toLocaleLowerCase('tr-TR');
    const categoryArg = CATEGORIES.find((category) =>
      arg.includes(category.key.split('-')[0]) || arg.includes(category.label.split(' ')[1]?.toLocaleLowerCase('tr-TR') || ''),
    );
    if (categoryArg) {
      // Web linki yerine kanal icinde acilan form butonu gonderilir.
      await this.rest.sendMessage(channelId, {
        content: `${categoryArg.emoji} **${categoryArg.title}**`,
        components: [{
          type: 1,
          components: [{
            type: 2,
            style: { 1: 1, 2: 3, 3: 4, 4: 2 }[categoryArg.color] || 2,
            label: `${categoryArg.emoji} Formu Doldur`,
            custom_id: `asphodel_open:${categoryArg.key}`,
          }],
        }],
        allowed_mentions: { parse: [] },
      });
      return;
    }
    await this.sendPanel(channelId);
  }

  panelEmbed(settings = {}) {
    const title = settings.panel_title || this.config.brand.name;
    const banner = settings.banner_text || 'Aşağıdaki Destek Talebini Oluştur butonuna basarak talebini oluşturabilirsin.';
    const logo = settings.logo_url || (settings.logo_path ? `${this.config.api.mediaUrl}/${settings.logo_path}` : '');
    const bannerUrl = settings.banner_url || (settings.banner_path ? `${this.config.api.mediaUrl}/${settings.banner_path}` : '');
    const embed = {
      title,
      description: `🌿 ${banner}\n\n${settings.welcome_text || ''}`,
      color: Number.parseInt(String(settings.primary_color || '#21B573').replace('#', ''), 16) || 0x21B573,
      footer: { text: 'ASPHODEL DESTEK • Tüm talepler güvenle iletilir.' },
      timestamp: new Date().toISOString(),
    };
    if (logo) embed.thumbnail = { url: logo };
    if (bannerUrl) embed.image = { url: bannerUrl };
    return embed;
  }

  panelComponents() {
    return [{
      type: 1,
      components: CATEGORIES.map((category) => ({
        type: 2,
        style: { 1: 1, 2: 3, 3: 4, 4: 2 }[category.color] || 2,
        label: `${category.emoji} ${category.label.replace(/^\S+\s/, '')}`,
        custom_id: `asphodel_open:${category.key}`,
      })),
    }];
  }

  async sendPanel(channelId) {
    const settings = this.db?.getSettings() || {};
    const payload = {
      embeds: [this.panelEmbed(settings)],
      components: this.panelComponents(),
      allowed_mentions: { parse: [] },
    };
    // Yeniden başlatmalarda buton mesajı çoğalmasın: mevcut panel mesajı güncellenir,
    // varsa eski kopyalar silinir.
    try {
      const messages = await this.rest.getChannelMessages(channelId, { limit: 30 });
      const panels = (messages || []).filter((message) =>
        String(message.embeds?.[0]?.title || '') === 'ASPHODEL DESTEK' && (message.components || []).length > 0);
      if (panels.length) {
        for (const old of panels.slice(1)) {
          await this.rest.deleteMessage(channelId, old.id).catch(() => null);
        }
        return await this.rest.editMessage(channelId, panels[0].id, payload);
      }
    } catch (error) {
      this.logger?.warn(`Mevcut panel mesajı kontrol edilemedi: ${error.message}`);
    }
    return this.rest.sendMessage(channelId, payload);
  }

  /** Kurulum iptalinde destek kanalindaki panel mesajlarini kaldırir. */
  async deletePanel(channelId) {
    if (!channelId) return 0;
    const messages = await this.rest.getChannelMessages(channelId, { limit: 30 });
    let removed = 0;
    for (const message of messages || []) {
      const isPanel = String(message.embeds?.[0]?.title || '') === 'ASPHODEL DESTEK' && (message.components || []).length > 0;
      if (!isPanel) continue;
      await this.rest.deleteMessage(channelId, message.id).catch(() => null);
      removed += 1;
    }
    return removed;
  }

  /** Yonetici slash komutlarini MicUp sunucusuna kaydeder/gunceller. */
  async syncSetupCommands(commands) {
    if (!this.config.guildId || !commands?.length) return [];
    const synced = await this.rest.syncGuildCommands(this.config.guildId, commands);
    this.logger.info(`Slash komutları senkronize edildi: ${synced.map((command) => `/${command.name}`).join(', ')}`);
    return synced;
  }

  async sendAnnouncement(channelId, { title, description, color = 0x21B573 }) {
    return this.rest.sendMessage(channelId, {
      embeds: [{ title, description, color, timestamp: new Date().toISOString() }],
      allowed_mentions: { parse: [] },
    });
  }

  async sendDirectMessage(userId, payload) {
    try {
      const dm = await this.rest.createDm(String(userId));
      const channelId = dm?.id || dm?.channel?.id;
      if (!channelId) throw new Error('DM kanalı oluşturulamadı.');
      return await this.rest.sendMessage(channelId, payload);
    } catch (error) {
      const detail = error?.message || String(error);
      if (/403|50008|50007/i.test(detail)) {
        this.logger.warn(`Kullanıcıya DM gönderilemedi (${userId}): özel mesajlar kapalı olabilir.`);
        return null;
      }
      throw error;
    }
  }

  buildTicketMessage(ticket, { staff = false, caseOpen = false } = {}) {
    const activeCase = (caseOpen || Boolean(ticket.case_channel_id)) && ticket.status === 'ustlenen';
    const embed = {
      title: `${ticket.number} • ${ticket.category_label || ticket.category_key}`,
      color: { acik: 0x21B573, ustlenen: 0x3498DB, cozuldu: 0x2ECC71, reddedildi: 0xE74C3C }[ticket.status] || 0x95A5A6,
      // Durum bilgisi destek kanalında yazılmaz; işlem logları kendi kanallarında tutulur.
      fields: [
        { name: '👤 Sahip', value: `<@${ticket.owner_id}> (${ticket.owner_username || ticket.owner_id})`, inline: true },
        { name: '🎯 Öncelik', value: ticket.priority_label || '', inline: true },
        { name: '📝 Açıklama', value: String(ticket.description || '').slice(0, 1000) },
      ],
      footer: { text: `Oluşturulma: ${new Date(ticket.created_at).toLocaleString('tr-TR')}` },
      timestamp: new Date().toISOString(),
    };
    if (ticket.claimed_by) embed.fields.push({ name: '🙋 Üstlenen', value: `<@${ticket.claimed_by}>`, inline: true });
    if (activeCase) embed.fields.push({ name: '💬 Özel Görüşme', value: `<#${ticket.case_channel_id}>`, inline: true });
    // İşlem butonları yalnızca açık talep kartında görünür. Üstlenme sonrası
    // çözüm/ret akışı özel görüşme kanalında devam eder; panelde buton kalmaz.
    const components = staff && ticket.status === 'acik' ? [{
      type: 1,
      components: [
        { type: 2, style: 3, label: '✅ Talebi Üstlen', custom_id: `asphodel_claim:${ticket.number}` },
        { type: 2, style: 3, label: '🟢 Çözüldü', custom_id: `asphodel_resolve:${ticket.number}` },
        { type: 2, style: 4, label: '🔴 Reddet', custom_id: `asphodel_reject:${ticket.number}` },
      ],
    }] : [];
    return { embeds: [embed], components, allowed_mentions: { parse: [] } };
  }

  async routeTicket(ticket, settings = {}) {
    const channelId = settings.panel_channel_id || this.config.panelChannelId;
    if (!channelId) {
      this.logger.warn('Talep yönlendirme kanalı tanımlı değil (PANEL_CHANNEL_ID).');
      return null;
    }
    try {
      const message = await this.rest.sendMessage(channelId, this.buildTicketMessage(ticket, { staff: true }));
      const messageId = message?.id || null;
      if (messageId) {
        this.db?.run('UPDATE tickets SET panel_message_id = ? WHERE number = ?', messageId, ticket.number);
      }
      return message;
    } catch (error) {
      this.logger.error('Talep kanala gönderilemedi:', error.message);
      throw error;
    }
  }

  async updateTicketMessage(ticket) {
    if (!ticket.panel_message_id) return null;
    const channelId = this.db?.getSetting('panel_channel_id', '') || this.config.panelChannelId;
    if (!channelId) return null;
    try {
      return await this.rest.editMessage(channelId, ticket.panel_message_id, this.buildTicketMessage(ticket, { staff: true }));
    } catch (error) {
      this.logger.warn('Talep mesajı güncellenemedi:', error.message);
      return null;
    }
  }

  /** İşlem yapılan talebin kartını destek kanalından kaldırır. */
  async deleteTicketMessage(ticket) {
    if (!ticket.panel_message_id) return null;
    const channelId = this.db?.getSetting('panel_channel_id', '') || this.config.panelChannelId;
    if (!channelId) return null;
    try {
      await this.rest.deleteMessage(channelId, ticket.panel_message_id);
      this.db?.run('UPDATE tickets SET panel_message_id = ? WHERE number = ?', '', ticket.number);
      return ticket.panel_message_id;
    } catch (error) {
      this.logger.warn('Talep kartı silinemedi:', error.message);
      return null;
    }
  }

  async notifyUser(ticket, text) {
    if (!this.db?.getSetting('notify_user', 1)) return null;
    return this.sendDirectMessage(ticket.owner_id, {
      embeds: [{
        title: `${ticket.number} • ASPHODEL DESTEK`,
        description: text,
        color: 0x21B573,
        timestamp: new Date().toISOString(),
      }],
      allowed_mentions: { parse: [] },
    });
  }

  /** Canli yetenek testi: buton/modal destegini gercek sunucuda dener. */
  async runCapabilityProbe({ guildId, channelId }) {
    const results = { gateway: false, rest: false, components: false, modal: false, interactionEvents: false, details: [] };
    try {
      await this.init();
      await this.start();
      results.gateway = this.gateway.ready;
      results.rest = Boolean(this.botUser?.id);
      const interactionProbe = {};
      this.gateway.on('INTERACTION_CREATE', (interaction) => {
        results.interactionEvents = true;
        const customId = String(interaction?.data?.custom_id || '');
        if (customId.startsWith('asphodel_probe:')) {
          interactionProbe.button = true;
          this._respond(interaction, '✅ ASPHODEL DESTEK: butun etkilesimleri calisiyor.').catch(() => {});
        }
        if (customId === 'asphodel_probe_modal') {
          interactionProbe.modal = true;
          this._respond(interaction, '✅ Modal etkilesimi alindi.').catch(() => {});
        }
      });
      const message = await this.rest.sendMessage(channelId, {
        content: '🧪 ASPHODEL DESTEK yetenek testi (10 saniye)',
        embeds: [{ title: 'Yetenek Testi', description: 'Aşağıdaki butona basılırsa etkileşim desteği doğrulanır.', color: 0x21B573 }],
        components: [{
          type: 1,
          components: [
            { type: 2, style: 3, label: 'Test Et', custom_id: 'asphodel_probe:1' },
            { type: 2, style: 2, label: 'Modal Testi', custom_id: 'asphodel_probe_modal' },
          ],
        }],
      });
      results.details.push(`Test mesajı gönderildi: ${message?.id || 'id bilinmiyor'}`);
      await new Promise((resolve) => setTimeout(resolve, 10000));
      results.components = Boolean(interactionProbe.button);
      results.modal = Boolean(interactionProbe.modal);
      if (message?.id) {
        await this.rest.deleteMessage(channelId, message.id).catch(() => {});
      }
      this.stop();
    } catch (error) {
      results.details.push(`Hata: ${error.message}`);
    }
    return results;
  }
}

module.exports = { MicupClient };
