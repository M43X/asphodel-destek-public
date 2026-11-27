/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const T = require('./templates');
const { CATEGORIES } = require('../config/constants');
const { now } = require('../db/database');
const { TokenManager } = require('../core/tokens');

const SESSION_COOKIE = 'asphodel_monitor';
const LOGIN_CSRF_COOKIE = 'asphodel_login_csrf';
const SESSION_TTL = 12 * 3600;
const LOGIN_TTL = 600;

/**
 * Salt okunur izleme paneli.
 * Talep olusturma ve kullanici talep goruntuleme web'den tamamen kaldirildi;
 * talepler yalnizca MicUp kanalindaki bot akisindan gelir.
 */
class WebServer {
  constructor({ config, db, permissions, tickets, stats, notifier, caseChannels, client, logger }) {
    this.config = config;
    this.db = db;
    this.permissions = permissions;
    this.tickets = tickets;
    this.stats = stats;
    this.notifier = notifier;
    this.caseChannels = caseChannels;
    this.client = client;
    this.logger = logger;
    this.tokens = new TokenManager(config.web.sessionSecret);
    this.server = http.createServer((req, res) => this._handle(req, res).catch((error) => this._fatal(req, res, error)));
  }

  listen() {
    return new Promise((resolve) => {
      this.server.listen(this.config.web.port, this.config.web.host, () => {
        this.logger.info(`İzleme paneli: http://${this.config.web.host}:${this.config.web.port}`);
        resolve(this.server);
      });
    });
  }

  close() {
    return new Promise((resolve) => {
      this.server.close(resolve);
      this.server.closeAllConnections?.();
      this.server.closeIdleConnections?.();
    });
  }

  _fatal(req, res, error) {
    this.logger.error(`HTTP ${req.method} ${req.url}: ${error.stack || error.message}`);
    if (res.headersSent) return res.end();
    this._send(res, 500, T.errorPage('Sunucu hatası oluştu. Lütfen daha sonra tekrar deneyin.'));
  }

  _send(res, status, body, type = 'text/html; charset=utf-8', headers = {}) {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
    res.end(body);
  }

  _json(res, status, data) {
    this._send(res, status, JSON.stringify(data), 'application/json; charset=utf-8');
  }

  _redirect(res, location) {
    res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
    res.end();
  }

  async _body(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 1_000_000) throw new Error('İstek gövdesi çok büyük.');
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    const type = String(req.headers['content-type'] || '');
    if (type.includes('application/json')) {
      if (!text) return {};
      return JSON.parse(text);
    }
    return Object.fromEntries(new URLSearchParams(text));
  }

  _cookie(req, name) {
    const raw = String(req.headers.cookie || '');
    for (const part of raw.split(';')) {
      const [key, ...rest] = part.trim().split('=');
      if (key === name) return decodeURIComponent(rest.join('='));
    }
    return null;
  }

  _secureCookie() {
    return this.config.web.publicBaseUrl.startsWith('https://') || Boolean(this.config.web.trustProxy);
  }

  _setMonitorCookie(res, user) {
    const token = this.tokens.sign({ role: 'monitor', user: user.username }, SESSION_TTL);
    const parts = [
      `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
      'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${SESSION_TTL}`,
    ];
    if (this._secureCookie()) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  _clearMonitorCookie(res) {
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  }

  _monitor(req) {
    const token = this._cookie(req, SESSION_COOKIE);
    const payload = token ? this.tokens.verify(token) : null;
    if (payload?.role !== 'monitor') return null;
    const username = payload.user || this.config.monitor?.user || this.config.panelUser || 'monitor';
    return { id: 'monitor', username, _role: 'owner' };
  }

  _csrf(user) {
    if (!user) return '';
    return crypto.createHmac('sha256', this.config.web.sessionSecret).update(`csrf:monitor:${user.username}`).digest('hex');
  }

  _assertCsrf(req, body, user) {
    const expected = this._csrf(user);
    const provided = body._csrf || req.headers['x-csrf-token'];
    if (!expected || !provided || provided !== expected) throw new Error('Güvenlik doğrulaması başarısız.');
  }

  _issueLoginCsrf(res) {
    const nonce = crypto.randomBytes(16).toString('hex');
    // TokenManager.sign kendi 'nonce' alanini ekler; cakismamak icin farkli anahtar kullan.
    const token = this.tokens.sign({ loginNonce: nonce }, LOGIN_TTL);
    const parts = [
      `${LOGIN_CSRF_COOKIE}=${encodeURIComponent(token)}`,
      'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${LOGIN_TTL}`,
    ];
    if (this._secureCookie()) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
    return nonce;
  }

  _loginCsrf(req) {
    const token = this._cookie(req, LOGIN_CSRF_COOKIE);
    return token ? this.tokens.verify(token)?.loginNonce || '' : '';
  }

  _credentialsOk(body) {
    const expectedUser = String(this.config.monitor?.user || this.config.panelUser || '');
    const expectedPass = String(this.config.monitor?.pass || this.config.panelPass || '');
    if (!expectedUser || !expectedPass) {
      this.logger.warn('İzleme paneli girişi için MONITOR_USER/MONITOR_PASS tanımlı değil.');
      return false;
    }
    const actualUser = String(body.kullanici || '');
    const actualPass = String(body.sifre || '');
    const userOk = safeEqual(actualUser, expectedUser);
    const passOk = safeEqual(actualPass, expectedPass);
    return userOk && passOk;
  }

  _allTickets({ status = '', category = '', q = '', limit = 100 } = {}) {
    const where = [];
    const params = [];
    if (status) { where.push('t.status = ?'); params.push(status); }
    if (category) { where.push('t.category_key = ?'); params.push(category); }
    if (q) {
      const pattern = `%${q}%`;
      where.push('(t.number LIKE ? OR t.owner_id LIKE ? OR t.owner_username LIKE ? OR t.description LIKE ?)');
      params.push(pattern, pattern, pattern, pattern);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = this.db.get(`SELECT COUNT(*) AS count FROM tickets t ${clause}`, ...params)?.count || 0;
    const rows = this.db.all(`
      SELECT t.* FROM tickets t ${clause}
      ORDER BY CASE t.status WHEN 'acik' THEN 0 WHEN 'ustlenen' THEN 1 ELSE 2 END,
        t.priority_id DESC, t.created_at DESC
      LIMIT ?
    `, ...params, Math.min(Number(limit) || 100, 200));
    return { items: rows.map((row) => this.tickets.enrichTicket(row)), total };
  }

  _logs({ q = '', limit = 200 } = {}) {
    const where = [];
    const params = [];
    if (q) {
      const pattern = `%${q}%`;
      where.push('(action LIKE ? OR ticket_number LIKE ? OR actor_username LIKE ? OR actor_id LIKE ? OR details LIKE ?)');
      params.push(pattern, pattern, pattern, pattern, pattern);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    return this.db.all(`
      SELECT * FROM audit_logs ${clause}
      ORDER BY created_at DESC, id DESC LIMIT ?
    `, ...params, Math.min(Number(limit) || 200, 500));
  }

  async _handle(req, res) {
    const url = new URL(req.url, this.config.web.publicBaseUrl);
    const pathname = decodeURIComponent(url.pathname);
    const method = req.method.toUpperCase();

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');

    if (method === 'GET' && pathname.startsWith('/assets/')) {
      return this._static(res, pathname);
    }

    if (method === 'GET' && pathname === '/api/saglik') {
      return this._json(res, 200, { ok: true, name: 'ASPHODEL DESTEK', time: now() });
    }

    if (method === 'GET' && pathname === '/giris') {
      const user = this._monitor(req);
      if (user) return this._redirect(res, '/');
      const csrf = this._issueLoginCsrf(res);
      return this._send(res, 200, T.loginPage({ csrf }));
    }

    if (method === 'POST' && pathname === '/giris') {
      const nonce = this._loginCsrf(req);
      let body;
      try { body = await this._body(req); } catch { body = {}; }
      const csrf = this._issueLoginCsrf(res);
      if (!nonce || String(body._csrf || '') !== nonce) {
        return this._send(res, 403, T.loginPage({ csrf, error: 'Güvenlik doğrulaması başarısız. Sayfayı yenileyip tekrar deneyin.' }));
      }
      if (!this._credentialsOk(body)) {
        this.logger.warn(`Başarısız izleme paneli girişi: ${String(body.kullanici || '').slice(0, 80)}`);
        return this._send(res, 401, T.loginPage({ csrf, error: 'Kullanıcı adı veya şifre hatalı.' }));
      }
      this._setMonitorCookie(res, { username: this.config.monitor?.user || this.config.panelUser || 'monitor' });
      return this._redirect(res, '/');
    }

    const user = this._monitor(req);
    if (!user) return this._redirect(res, '/giris');
    const csrf = this._csrf(user);

    if (method === 'POST' && pathname === '/cikis') {
      let body;
      try { body = await this._body(req); } catch { body = {}; }
      try { this._assertCsrf(req, body, user); } catch { /* cikis islemi kritik degil */ }
      this._clearMonitorCookie(res);
      return this._redirect(res, '/giris');
    }

    if (method === 'GET' && (pathname === '/' || pathname === '/talepler')) {
      const filters = {
        q: url.searchParams.get('q') || '',
        status: url.searchParams.get('durum') || '',
        category: url.searchParams.get('kategori') || '',
      };
      const result = this._allTickets(filters);
      return this._send(res, 200, T.monitorPage({
        summary: this.stats.summary(),
        items: result.items,
        total: result.total,
        logs: this._logs({ limit: 12 }),
        categories: this.db.getCategories(true),
        filters,
        user,
        csrf,
      }));
    }

    if (method === 'GET' && pathname === '/loglar') {
      const filters = { q: url.searchParams.get('q') || '' };
      return this._send(res, 200, T.monitorLogsPage({ logs: this._logs(filters), filters, user, csrf }));
    }

    if (method === 'GET' && pathname.startsWith('/talep-detay/')) {
      const number = pathname.slice('/talep-detay/'.length);
      const ticket = this.tickets.getTicket(number);
      if (!ticket) return this._send(res, 404, T.errorPage('Talep bulunamadı.', user, csrf));
      return this._send(res, 200, T.monitorDetailPage({
        ticket,
        logs: this._logs({ q: String(ticket.number), limit: 100 }),
        user,
        csrf,
      }));
    }

    return this._send(res, 404, T.errorPage('Sayfa bulunamadı.', user, csrf));
  }

  _static(res, pathname) {
    const name = path.basename(pathname);
    const allowed = new Set(['style.css', 'asphodel-logo.svg', 'wave.svg']);
    if (!allowed.has(name)) return this._send(res, 404, 'Not found', 'text/plain');
    const file = path.join(this.config.root, 'public', 'assets', name);
    fs.readFile(file, (error, data) => {
      if (error) return this._send(res, 404, 'Not found', 'text/plain');
      const type = file.endsWith('.css') ? 'text/css; charset=utf-8' : 'image/svg+xml';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=3600' });
      res.end(data);
    });
  }
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a ?? ''));
  const right = Buffer.from(String(b ?? ''));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

module.exports = { WebServer };
