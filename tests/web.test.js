/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Database } = require('../src/db/database');
const { PermissionService } = require('../src/services/permissions');
const { TicketService } = require('../src/services/tickets');
const { StatsService } = require('../src/services/stats');
const { Notifier } = require('../src/services/notifier');
const { WebServer } = require('../src/web/server');
const { Logger } = require('../src/core/logger');

const secret = 'test-gizli-anahtar-12345678901234567890';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asphodel-web-test-'));
  const db = new Database(path.join(dir, 'test.db'));
  const config = {
    root: path.join(__dirname, '..'),
    token: '',
    guildId: '999999999999999999',
    panelChannelId: '',
    ownerIds: ['1'],
    adminIds: [],
    staffIds: [],
    staffRoleIds: [],
    adminRoleIds: [],
    clientId: '',
    clientSecret: '',
    monitor: { user: 'izleyici', pass: 'test-sifresi-123456' },
    web: { host: '127.0.0.1', port: 0, publicBaseUrl: 'http://127.0.0.1', sessionSecret: secret, trustProxy: false },
    api: {
      oauthBase: 'https://micup.gg/oauth2/authorize',
      tokenUrl: 'https://micup.gg/api/oauth2/token',
      userUrl: 'https://micup.gg/api/users/@me',
    },
    logLevel: 'error',
    logDir: path.join(dir, 'logs'),
  };
  const permissions = new PermissionService(db, config);
  const notifier = new Notifier(null, db, config, new Logger('error'));
  const tickets = new TicketService(db, config, { permissions, notifier, logger: new Logger('error') });
  const stats = new StatsService(db);
  const server = new WebServer({ config, db, permissions, tickets, stats, notifier, client: null, logger: new Logger('error') });
  return { dir, db, config, tickets, server };
}

async function login(base) {
  const start = await fetch(`${base}/giris`);
  const html = await start.text();
  assert.equal(start.status, 200);
  assert.match(html, /İzleme Paneli Girişi/);
  assert.doesNotMatch(html, /Yeni Talep|Talep Oluştur/);
  const cookie = start.headers.get('set-cookie').split(';')[0];
  const csrf = html.match(/name="_csrf" value="([^"]+)"/)[1];
  const body = new URLSearchParams({ _csrf: csrf, kullanici: 'izleyici', sifre: 'test-sifresi-123456' });
  const response = await fetch(`${base}/giris`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    redirect: 'manual',
  });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/');
  return response.headers.get('set-cookie').split(';')[0];
}

test('köşe dizini girişe yönlendirir ve oluşturma formu sunmaz', { timeout: 20000 }, async () => {
  const { db, server } = setup();
  try {
    await server.listen();
    const base = `http://127.0.0.1:${server.server.address().port}`;
    const response = await fetch(`${base}/`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/giris');
    const loginPage = await (await fetch(`${base}/giris`)).text();
    assert.doesNotMatch(loginPage, /Aşağıdaki Destek Talebini Oluştur/);
    assert.doesNotMatch(loginPage, /Yetkili Alım Başvuru/);
  } finally {
    await server.close();
    db.close();
  }
});

test('giriş sonrası gelen talepler ve loglar salt okunur görünür', { timeout: 20000 }, async () => {
  const { db, server, tickets } = setup();
  try {
    await tickets.createTicket({
      user: { id: '111222333', username: 'talep-sahibi' },
      categoryKey: 'soru-destek',
      priorityId: 2,
      description: 'Bot kanalindan gelen test talebi aciklamasi',
    });
    await server.listen();
    const base = `http://127.0.0.1:${server.server.address().port}`;
    const cookie = await login(base);

    const page = await (await fetch(`${base}/`, { headers: { Cookie: cookie } })).text();
    assert.match(page, /Canlı Talep Paneli/);
    assert.match(page, /ASPHODEL-0001/);
    assert.match(page, /talep-sahibi/);
    assert.match(page, /Son İşlem Logları/);
    assert.match(page, /create/);
    assert.doesNotMatch(page, /Yeni Talep|Talep Oluştur|\/talep\?kategori/);

    const detail = await (await fetch(`${base}/talep-detay/ASPHODEL-0001`, { headers: { Cookie: cookie } })).text();
    assert.match(detail, /Bot kanalindan gelen test talebi aciklamasi/);
    assert.match(detail, /Talep Geçmişi/);
    assert.doesNotMatch(detail, /Talebi Üstlen|Çözüldü|Reddet/);

    const logs = await (await fetch(`${base}/loglar`, { headers: { Cookie: cookie } })).text();
    assert.match(logs, /İşlem Logları/);
    assert.match(logs, /ASPHODEL-0001/);
  } finally {
    await server.close();
    db.close();
  }
});

test('web talep oluşturma ve kullanıcı görüntüleme uçları kapalı', { timeout: 20000 }, async () => {
  const { db, server, tickets } = setup();
  try {
    await server.listen();
    const base = `http://127.0.0.1:${server.server.address().port}`;
    const cookie = await login(base);

    const create = await fetch(`${base}/api/talepler`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ kategori: 'sikayet', oncelik: '1', aciklama: 'Web denemesi' }),
    });
    assert.equal(create.status, 404);
    const form = await fetch(`${base}/talep?kategori=sikayet`, { headers: { Cookie: cookie } });
    assert.equal(form.status, 404);
    const mine = await fetch(`${base}/taleplerim`, { headers: { Cookie: cookie } });
    assert.equal(mine.status, 404);
    assert.equal(db.get('SELECT COUNT(*) AS count FROM tickets')?.count || 0, 0);
    assert.equal(tickets.listTickets({}).total, 0);
  } finally {
    await server.close();
    db.close();
  }
});

test('yanlış şifre reddedilir', { timeout: 20000 }, async () => {
  const { db, server } = setup();
  try {
    await server.listen();
    const base = `http://127.0.0.1:${server.server.address().port}`;
    const start = await fetch(`${base}/giris`);
    const html = await start.text();
    const cookie = start.headers.get('set-cookie').split(';')[0];
    const csrf = html.match(/name="_csrf" value="([^"]+)"/)[1];
    const response = await fetch(`${base}/giris`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: csrf, kullanici: 'izleyici', sifre: 'yanlis' }),
    });
    assert.equal(response.status, 401);
    assert.match(await response.text(), /Kullanıcı adı veya şifre hatalı/);
  } finally {
    await server.close();
    db.close();
  }
});
