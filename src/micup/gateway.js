/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

// Discord uyumlu niyet bitleri; MicUp gateway'i bu alanlari destekler.
const INTENTS = {
  GUILDS: 1 << 0,
  GUILD_MEMBERS: 1 << 1,
  GUILD_MESSAGES: 1 << 9,
  GUILD_MESSAGE_REACTIONS: 1 << 10,
  DIRECT_MESSAGES: 1 << 12,
  MESSAGE_CONTENT: 1 << 15,
};
// MicUp uygulamalarinda varsayilan olarak yalnizca bu niyetler aciktir.
// Daha fazla niyet (orneyin reactions/members) yalnizca uygulama ayarlarindan
// acildiginda kullanilabilir; 4014 almamak icin minimal set ile basliyoruz.
const DEFAULT_INTENTS = INTENTS.GUILDS | INTENTS.GUILD_MESSAGES;

/**
 * MicUp Gateway istemcisi (ham WebSocket).
 * Discord.js kullanilmaz; yalnizca MicUp'in sagladigi gateway adresine baglanilir.
 */
class GatewayClient extends EventEmitter {
  constructor({ token, gatewayUrl, logger, intents = DEFAULT_INTENTS, protocolVersion = 10, heartbeatTimeoutMs = 45000 }) {
    super();
    this.token = token;
    this.gatewayUrl = gatewayUrl;
    this.logger = logger;
    this.intents = intents;
    this.protocolVersion = protocolVersion;
    this.heartbeatTimeoutMs = heartbeatTimeoutMs;
    this.ws = null;
    this.generation = 0;
    this.sequence = null;
    this.sessionId = null;
    this.heartbeatTimer = null;
    this.heartbeatAckTimer = null;
    this.acknowledged = true;
    this.reconnectAttempts = 0;
    this.closed = false;
    this.ready = false;
    this.presence = null;
  }

  _url() {
    const url = new URL(this.gatewayUrl);
    if (!url.searchParams.has('v')) url.searchParams.set('v', String(this.protocolVersion));
    if (!url.searchParams.has('encoding')) url.searchParams.set('encoding', 'json');
    return url.toString();
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.closed = false;
      this.ready = false;
      this.acknowledged = true;
      this._clearTimers();
      this.logger?.info(`MicUp Gateway baglaniliyor (v${this.protocolVersion})`);

      // Onceki soketi sessizce kapat; eski close olayi yeni baglantiyi tetiklemesin.
      this._detachCurrentSocket();
      const generation = ++this.generation;
      const ws = new WebSocket(this._url());
      this.ws = ws;
      let settled = false;
      const resolveOnce = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      const rejectOnce = (error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };

      ws.on('open', () => {
        if (this.ws === ws) this.logger?.debug('Gateway websocket acildi.');
      });

      ws.on('message', (raw) => {
        if (this.ws !== ws || generation !== this.generation) return;
        let packet;
        try { packet = JSON.parse(raw.toString()); } catch { return; }
        this._handlePacket(packet, resolveOnce, rejectOnce);
      });

      ws.on('error', (error) => {
        if (this.ws !== ws || generation !== this.generation) return;
        this.logger?.error('Gateway websocket hatasi:', error.message);
        rejectOnce(error);
      });

      ws.on('close', (code, reason) => {
        if (this.ws !== ws || generation !== this.generation) return;
        this.ws = null;
        this._clearTimers();
        const text = reason ? reason.toString() : '';
        this.logger?.warn(`Gateway kapandi: ${code} ${text}`);
        this.ready = false;
        rejectOnce(new Error(`Gateway kapandi: ${code} ${text}`));
        if (!this.closed) this.emit('disconnect', { code, reason: text });
      });
    });
  }

  _detachCurrentSocket() {
    const ws = this.ws;
    this.ws = null;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try { ws.close(1000); } catch { /* zaten kapanmis */ }
    }
  }

  _handlePacket(packet, resolve, reject) {
    const { op, d, t, s } = packet;
    if (typeof s === 'number') this.sequence = s;

    switch (op) {
      case 10: {
        const interval = Number(d?.heartbeat_interval) || 41250;
        this._startHeartbeat(interval);
        const identify = {
          op: 2,
          d: {
            token: this.token,
            intents: this.intents,
            properties: {
              os: process.platform,
              browser: 'ASPHODEL DESTEK',
              device: 'ASPHODEL DESTEK',
            },
            ...(this.presence ? { presence: this._presencePayload(this.presence) } : {}),
          },
        };
        if (this.sessionId && this.sequence !== null) {
          identify.op = 6;
          identify.d = { token: this.token, session_id: this.sessionId, seq: this.sequence };
        }
        this._send(identify);
        break;
      }
      case 0: {
        if (t === 'READY') {
          this.sessionId = d?.session_id || null;
          this.ready = true;
          this.reconnectAttempts = 0;
          this.emit('ready', d);
          resolve(d);
        } else if (t === 'RESUMED') {
          this.ready = true;
          this.emit('resumed', d);
          resolve(d);
        }
        this.emit('event', t, d);
        if (t) this.emit(t, d);
        break;
      }
      case 1:
        this._heartbeat();
        break;
      case 11:
        this.acknowledged = true;
        this._clearAckTimer();
        break;
      case 7:
        this.logger?.info('Gateway reconnect istedi.');
        this.emit('reconnect');
        this.close(false);
        break;
      case 9:
        this.sessionId = null;
        this.sequence = null;
        this.logger?.warn('Gateway oturumu gecersiz; yeniden kimlik dogrulanacak.');
        this._send({ op: 2, d: {
          token: this.token,
          intents: this.intents,
          properties: { os: process.platform, browser: 'ASPHODEL DESTEK', device: 'ASPHODEL DESTEK' },
          ...(this.presence ? { presence: this._presencePayload(this.presence) } : {}),
        } });
        break;
      default:
        this.logger?.debug('Bilinmeyen gateway op:', op);
    }
  }

  _presencePayload(presence) {
    return {
      since: presence.since ?? null,
      activities: presence.activities || [],
      status: presence.status || 'online',
      afk: Boolean(presence.afk),
    };
  }

  /** Discord uyumlu OP 3 PRESENCE_UPDATE; MicUp gateway'i bu paketi kabul eder. */
  setPresence(presence) {
    this.presence = presence;
    return this._send({ op: 3, d: this._presencePayload(presence) });
  }

  _startHeartbeat(interval) {
    this._clearTimers();
    this.heartbeatTimer = setInterval(() => this._heartbeat(), interval);
    this.heartbeatTimer.unref?.();
  }

  _heartbeat() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    // MicUp gateway'i OP 11 ACK döndürmeyebiliyor. ACK eksikliğinde kendimizi
    // koparmak yerine heartbeat göndermeye devam ederiz; gerçek kopmalarda
    // sunucu close paketiyle zaten disconnect olayını üretir.
    this._send({ op: 1, d: this.sequence });
  }

  _clearTimers() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.heartbeatAckTimer) clearTimeout(this.heartbeatAckTimer);
    this.heartbeatTimer = null;
    this.heartbeatAckTimer = null;
  }

  _clearAckTimer() {
    if (this.heartbeatAckTimer) clearTimeout(this.heartbeatAckTimer);
    this.heartbeatAckTimer = null;
  }

  _send(payload) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.logger?.warn('Gateway kapali, payload gonderilemedi:', payload.op);
      return false;
    }
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  close(permanent = true) {
    this.closed = permanent;
    this._clearTimers();
    this._detachCurrentSocket();
  }
}

module.exports = { GatewayClient, INTENTS, DEFAULT_INTENTS };
