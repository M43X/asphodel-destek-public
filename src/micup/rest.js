/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

/**
 * MicUp REST istemcisi.
 * Discord.js veya herhangi bir Discord SDK kullanilmaz: istekler dogrudan
 * micup.gg uzerine, platformun kendi discovery belgesinden ogrenilen
 * taban URL'e gonderilir.
 */

class MicupApiError extends Error {
  constructor(status, code, message, method, path, body) {
    super(message || `MicUp API hatasi (${status})`);
    this.name = 'MicupApiError';
    this.status = status;
    this.code = code || null;
    this.method = method;
    this.path = path;
    this.apiBody = body;
  }
}

class RestClient {
  constructor({ token, logger, discoveryUrl, fallbackRest, fallbackGateway, fetchImpl = globalThis.fetch }) {
    if (!token) throw new Error('MICUP_TOKEN tanimli degil. .env dosyasini kontrol edin.');
    this.token = token;
    this.logger = logger;
    this.fetch = fetchImpl;
    this.discoveryUrl = discoveryUrl;
    this.baseUrl = String(fallbackRest || '').replace(/\/$/, '') || null;
    this.gatewayUrl = fallbackGateway || null;
    this.mediaUrl = null;
    this.discovery = null;
    this.bucketLocks = new Map();
  }

  async discover() {
    if (this.discovery) return this.discovery;
    let doc = null;
    try {
      const res = await this.fetch(this.discoveryUrl, { headers: { Accept: 'application/json' } });
      if (res.ok) doc = await res.json();
    } catch (error) {
      this.logger?.warn('Discovery belgesi alinamadi, varsayilan MicUp adresleri kullanilacak:', error.message);
    }
    const endpoints = doc?.endpoints || {};
    this.discovery = doc;
    this.baseUrl = String(endpoints.api_public || endpoints.api || endpoints.api_client || this.baseUrl || '').replace(/\/$/, '');
    this.gatewayUrl = String(endpoints.gateway || this.gatewayUrl || '').replace(/\/$/, '');
    this.mediaUrl = String(endpoints.media || this.mediaUrl || '').replace(/\/$/, '');
    if (!this.baseUrl) throw new Error('MicUp API taban adresi bulunamadi.');
    this.logger?.info(`MicUp API: ${this.baseUrl} | Gateway: ${this.gatewayUrl}`);
    return this.discovery;
  }

  async request(method, route, { body, query, headers = {}, timeoutMs = 20000, retries = 3, auth = true } = {}) {
    await this.discover();
    const qs = query && Object.keys(query).length
      ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null)).toString()
      : '';
    const url = `${this.baseUrl}${route}${qs}`;
    const init = {
      method,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ASPHODEL-DESTEK/1.0 (+MicUp)',
        ...(auth ? { Authorization: `Bot ${this.token}` } : {}),
        ...headers,
      },
      signal: AbortSignal.timeout(timeoutMs),
    };
    if (body !== undefined) {
      if (body instanceof FormData) init.body = body;
      else {
        init.headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
    }

    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
      let response;
      try {
        response = await this.fetch(url, init);
      } catch (error) {
        lastError = error;
        if (attempt === retries) break;
        await this._sleep(300 * 2 ** attempt);
        continue;
      }

      if (response.status === 429 || response.status >= 500) {
        const retryAfter = Number(response.headers.get('retry-after')) ||
          Number(response.headers.get('x-ratelimit-reset-after')) ||
          Math.pow(2, attempt);
        const waitMs = Math.min(Number.isFinite(retryAfter) ? retryAfter * 1000 : 1000, 30000);
        if (attempt < retries) {
          this.logger?.warn(`API ${response.status}, ${waitMs}ms bekleniyor (${method} ${route})`);
          await this._sleep(waitMs);
          continue;
        }
      }

      const text = await response.text();
      let data = null;
      if (text) {
        try { data = JSON.parse(text); } catch { data = text; }
      }
      if (!response.ok) {
        const code = data && typeof data === 'object' ? data.code : null;
        const message = data && typeof data === 'object' ? (data.message || response.statusText) : (data || response.statusText);
        throw new MicupApiError(response.status, code, String(message), method, route, data);
      }
      return data;
    }
    throw lastError || new Error(`MicUp istegi basarisiz: ${method} ${route}`);
  }

  get(route, options) { return this.request('GET', route, options); }
  post(route, body, options = {}) { return this.request('POST', route, { ...options, body }); }
  put(route, body, options = {}) { return this.request('PUT', route, { ...options, body }); }
  patch(route, body, options = {}) { return this.request('PATCH', route, { ...options, body }); }
  delete(route, options) { return this.request('DELETE', route, options); }

  async getGatewayBot() {
    return this.get('/gateway/bot');
  }

  async getCurrentUser() {
    return this.get('/users/@me');
  }

  async sendMessage(channelId, payload) {
    return this.post(`/channels/${channelId}/messages`, payload);
  }

  async getChannelMessages(channelId, { limit = 100, before, after } = {}) {
    return this.get(`/channels/${channelId}/messages`, {
      query: { limit, before, after },
    });
  }

  async getMessage(channelId, messageId) {
    return this.get(`/channels/${channelId}/messages/${messageId}`);
  }

  async editMessage(channelId, messageId, payload) {
    return this.patch(`/channels/${channelId}/messages/${messageId}`, payload);
  }

  async deleteMessage(channelId, messageId) {
    return this.delete(`/channels/${channelId}/messages/${messageId}`);
  }

  async createDm(userId) {
    return this.post('/users/@me/channels', { recipient_id: String(userId) });
  }

  async getChannel(channelId) {
    return this.get(`/channels/${channelId}`);
  }

  async createGuildChannel(guildId, body) {
    return this.post(`/guilds/${guildId}/channels`, body);
  }

  async deleteChannel(channelId) {
    return this.delete(`/channels/${channelId}`);
  }

  async setChannelOverwrite(channelId, overwriteId, body) {
    return this.put(`/channels/${channelId}/permissions/${overwriteId}`, body);
  }

  async getMember(guildId, userId) {
    return this.get(`/guilds/${guildId}/members/${userId}`);
  }

  async getGuildRoles(guildId) {
    return this.get(`/guilds/${guildId}/roles`);
  }

  async createInteractionResponse(interactionId, token, payload) {
    return this.post(`/interactions/${interactionId}/${token}/callback`, payload, { auth: false });
  }

  async followupInteraction(token, payload) {
    return this.post(`/webhooks/${this.applicationId || '@me'}/${token}`, payload, { auth: false });
  }

  /** Uygulama kimligi: .env'de clientId yoksa MicUp'tan sorgulanir. */
  async resolveApplicationId() {
    if (!this.applicationId) {
      const app = await this.get('/v1/applications/@me');
      this.applicationId = String(app?.id || '');
    }
    if (!this.applicationId) throw new Error('MicUp uygulama kimliği alınamadı.');
    return this.applicationId;
  }

  _commandsRoute(guildId) {
    if (!guildId) throw new Error('Sunucu (guild) kimliği gerekli.');
    return `/v1/applications/${this.applicationId}/guilds/${guildId}/commands`;
  }

  async listGuildCommands(guildId) {
    await this.resolveApplicationId();
    return this.get(this._commandsRoute(guildId));
  }

  async createGuildCommand(guildId, command) {
    await this.resolveApplicationId();
    return this.post(this._commandsRoute(guildId), command);
  }

  async deleteGuildCommand(guildId, commandId) {
    await this.resolveApplicationId();
    return this.delete(`${this._commandsRoute(guildId)}/${commandId}`);
  }

  /** Kurulum komutlarini guzel kimliklerle senkronize eder (cogaralma olmaz). */
  async syncGuildCommands(guildId, commands) {
    await this.resolveApplicationId();
    const route = this._commandsRoute(guildId);
    const existing = await this.get(route);
    const byName = new Map((existing || []).map((command) => [String(command?.name || ''), command]));
    const result = [];
    for (const command of commands || []) {
      const current = byName.get(command.name);
      if (current?.id && this._commandMatches(current, command)) {
        // Tanim zaten guncel: gereksiz PATCH ile API sinirini doldurma.
        byName.delete(command.name);
        result.push(current);
        continue;
      }
      if (current?.id) {
        byName.delete(command.name);
        const editable = {
          name: command.name,
          description: command.description,
          default_member_permissions: command.default_member_permissions,
          dm_permission: command.dm_permission,
        };
        if (command.options) editable.options = command.options;
        result.push(await this.patch(`${route}/${current.id}`, editable));
      } else {
        result.push(await this.post(route, command));
      }
    }
    // Bu uygulamaya ait olup artik taninmayan komutlari kaldirma: baska bot
    // komutlarini etkilememek icin yalnizca bilinen ASPHODEL komutlari silinir.
    for (const [name, stale] of byName) {
      if (/^asphodel[-_]|^kurulum(?:-iptal)?$/.test(name) && stale?.id) {
        await this.delete(`${route}/${stale.id}`).catch(() => null);
      }
    }
    return result;
  }

  _commandMatches(current, desired) {
    return String(current?.description || '') === String(desired?.description || '')
      && String(current?.default_member_permissions ?? '') === String(desired?.default_member_permissions ?? '')
      && Boolean(current?.dm_permission) === Boolean(desired?.dm_permission)
      && JSON.stringify(current?.options || []) === JSON.stringify(desired?.options || []);
  }

  _sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

module.exports = { RestClient, MicupApiError };
