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
const { TicketService, TicketError } = require('../src/services/tickets');
const { CaseChannelService } = require('../src/services/case-channels');
const { Notifier } = require('../src/services/notifier');
const { MicupClient } = require('../src/micup/client');
const { StatsService } = require('../src/services/stats');
const { isMaintenance, setMaintenance } = require('../src/core/maintenance');

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asphodel-test-'));
  const db = new Database(path.join(dir, 'test.db'));
  const config = {
    guildId: '999999999999999999',
    panelChannelId: '888888888888888888',
    ownerIds: ['1'],
    adminIds: ['2'],
    staffIds: ['3'],
    staffRoleIds: ['100'],
    adminRoleIds: ['200'],
    brand: { ticketPrefix: 'ASPHODEL-', name: 'ASPHODEL DESTEK' },
  };
  const permissions = new PermissionService(db, config);
  const tickets = new TicketService(db, config, { permissions });
  const stats = new StatsService(db);
  return { dir, db, config, permissions, tickets, stats };
}

const user = (id, username = `kullanici-${id}`) => ({ id: String(id), username });

test('veritabanı şema ve varsayılanları oluşturuyor', () => {
  const { db } = setup();
  assert.equal(db.getCategories().length, 3);
  assert.equal(db.getPriorities().length, 4);
  assert.equal(db.getPriorities()[0].label, '🟢 Düşük Öncelik');
  assert.equal(db.getSetting('max_open_tickets'), 3);
  assert.equal(db.getSetting('notify_user'), 1);
  db.close();
});

test('talepler benzersiz ve sıralı ASPHODEL numarası alıyor', async () => {
  const { db, tickets } = setup();
  const first = await tickets.createTicket({ user: user(10), categoryKey: 'sikayet', priorityId: 2, description: 'Birinci şikayet detayı' });
  const second = await tickets.createTicket({ user: user(11), categoryKey: 'soru-destek', priorityId: 1, description: 'İkinci sorun detayı' });
  assert.equal(first.number, 'ASPHODEL-0001');
  assert.equal(second.number, 'ASPHODEL-0002');
  assert.equal(first.status, 'acik');
  assert.equal(first.priority_label, '🟡 Orta Öncelik');
  assert.equal(first.history.length, 1);
  assert.equal(first.history[0].action, 'create');
  assert.equal(db.all('SELECT number FROM tickets').length, 2);
  db.close();
});

test('kişi başı açık talep sınırı uygulanıyor', async () => {
  const { db, tickets } = setup();
  db.setSetting('cooldown_seconds', 0);
  db.setSetting('duplicate_window_seconds', 0);
  for (let i = 0; i < 3; i++) {
    await tickets.createTicket({ user: user(20), categoryKey: 'soru-destek', priorityId: 1, description: `Farklı talep ${i + 1}` });
  }
  await assert.rejects(
    tickets.createTicket({ user: user(20), categoryKey: 'soru-destek', priorityId: 1, description: 'Dördüncü talep' }),
    (error) => error instanceof TicketError && error.code === 'MAX_OPEN',
  );
  db.close();
});

test('bekleme süresi ve tekrar eden talep kontrolü çalışıyor', async () => {
  const { db, tickets } = setup();
  db.setSetting('max_open_tickets', 10);
  db.setSetting('cooldown_seconds', 120);
  db.setSetting('duplicate_window_seconds', 300);
  await tickets.createTicket({ user: user(30), categoryKey: 'soru-destek', priorityId: 1, description: 'Aynı sorun tekrarı' });
  await assert.rejects(
    tickets.createTicket({ user: user(30), categoryKey: 'soru-destek', priorityId: 1, description: 'Aynı sorun tekrarı' }),
    (error) => error instanceof TicketError && ['COOLDOWN', 'DUPLICATE'].includes(error.code),
  );
  db.close();
});

test('üstlenme, çözüm ve ret akışı geçmişi ve logları kaydediyor', async () => {
  const { db, tickets, permissions } = setup();
  permissions.setStaffRole('3', 'staff', user(1, 'sahip'));
  permissions.setStaffCategories('3', ['sikayet'], user(1, 'sahip'));
  const ticket = await tickets.createTicket({ user: user(40), categoryKey: 'sikayet', priorityId: 3, description: 'Şikayet detayı burada' });

  await assert.rejects(tickets.resolve(ticket.number, user(3)), (error) => error.code === 'NOT_CLAIMED');
  const claimed = await tickets.claim(ticket.number, user(3));
  assert.equal(claimed.status, 'ustlenen');
  assert.equal(claimed.claimed_by, '3');
  await assert.rejects(tickets.claim(ticket.number, user(3)), (error) => error.code === 'ALREADY_CLAIMED');
  const resolved = await tickets.resolve(ticket.number, user(3), 'Çözüldü.');
  assert.equal(resolved.status, 'cozuldu');
  assert.ok(resolved.resolved_at);
  assert.deepEqual(resolved.history.map((h) => h.action), ['create', 'claim', 'resolve']);
  const logs = db.all('SELECT action FROM audit_logs ORDER BY id ASC').map((row) => row.action);
  assert.deepEqual(logs, ['permission', 'permission', 'create', 'claim', 'resolve']);
  db.close();
});

test('yetkiler sunucu tarafında kategori bazında doğrulanıyor', async () => {
  const { db, tickets, permissions } = setup();
  permissions.setStaffRole('3', 'staff', user(1, 'sahip'));
  permissions.setStaffCategories('3', ['yetkili-alim'], user(1, 'sahip'));
  const complaint = await tickets.createTicket({ user: user(50), categoryKey: 'sikayet', priorityId: 1, description: 'Şikayet yetkisi testi' });
  const application = await tickets.createTicket({ user: user(51), categoryKey: 'yetkili-alim', priorityId: 1, description: 'Başvuru yetkisi testi' });

  assert.equal(permissions.canManageTicket(user(3), complaint), false);
  assert.equal(permissions.canManageTicket(user(3), application), true);
  assert.equal(permissions.canViewTicket(user(50), application), false);
  assert.equal(permissions.canViewTicket(user(2), application), true);
  await assert.rejects(tickets.claim(complaint.number, user(3)), (error) => error.code === 'FORBIDDEN');
  db.close();
});

test('kullanıcılar yalnızca kendi taleplerini listeliyor', async () => {
  const { db, tickets } = setup();
  await tickets.createTicket({ user: user(60), categoryKey: 'soru-destek', priorityId: 1, description: 'Kullanıcı altmışın sorunu' });
  await tickets.createTicket({ user: user(61), categoryKey: 'soru-destek', priorityId: 1, description: 'Kullanıcı altmış birin sorunu' });
  const own = tickets.listTickets({ user: user(60) });
  assert.equal(own.total, 1);
  assert.equal(own.items[0].owner_id, '60');
  assert.equal(tickets.listTickets({ user: user(2) }).total, 2);
  db.close();
});

test('üstlenince özel kanal açılıyor, mesajlar kaydediliyor ve kapanınca siliniyor', async () => {
  const { db, config, tickets } = setup();
  const calls = [];
  const client = {
    botUser: { id: '999' },
    rest: {
      createGuildChannel: async (guildId, body) => {
        calls.push(['create', guildId, body]);
        return { id: '777', name: body.name };
      },
      sendMessage: async (channelId, payload) => {
        calls.push(['message', channelId, payload]);
        return { id: 'msg-1' };
      },
      getChannelMessages: async (channelId, options) => {
        calls.push(['messages', channelId, options]);
        return [
          { id: 'm3', author: { id: '2', username: 'yetkili-2' }, content: 'Devam edelim' },
          { id: 'm4', author: { id: '999', username: 'bot', bot: true }, content: 'Bot mesajı' },
          { id: 'm1', author: { id: '80', username: 'kullanici-80' }, content: 'Merhaba' },
        ];
      },
      deleteChannel: async (channelId) => {
        calls.push(['delete', channelId]);
        return {};
      },
    },
    updateTicketMessage: async () => {},
    notifyUser: async () => {},
  };
  const caseChannels = new CaseChannelService(client, db, config, null);
  db.setSetting('case_channel_category_id', 'kategori-db');
  const ticket = await tickets.claim(
    (await tickets.createTicket({ user: user(80), categoryKey: 'soru-destek', priorityId: 1, description: 'Özel kanal testi' })).number,
    user(2, 'yetkili'),
  );
  const channel = await caseChannels.open(ticket, user(2, 'yetkili'));
  assert.equal(channel.id, '777');
  assert.equal(db.get('SELECT case_channel_id FROM tickets WHERE number = ?', ticket.number).case_channel_id, '777');
  const created = calls.find((call) => call[0] === 'create');
  assert.equal(created[1], config.guildId);
  assert.equal(created[2].name, 'destek-0001');
  assert.equal(created[2].parent_id, 'kategori-db');
  assert.deepEqual(created[2].permission_overwrites[0], { id: config.guildId, type: 0, allow: '0', deny: '1024' });
  assert.ok(created[2].permission_overwrites.some((row) => row.id === '80' && row.type === 1));
  assert.ok(created[2].permission_overwrites.some((row) => row.id === '2' && row.type === 1));

  assert.equal(caseChannels.recordMessage({ id: 'm1', channel_id: '777', author: { id: '80', username: 'kullanici-80' }, content: 'Merhaba' }), true);
  assert.equal(db.all('SELECT content FROM case_messages WHERE ticket_number = ?', ticket.number)[0].content, 'Merhaba');
  assert.equal(caseChannels.recordMessage({ id: 'm2', channel_id: '777', author: { id: '999', username: 'bot', bot: true }, content: 'Bot mesajı' }), false);

  assert.equal(await caseChannels.archiveMessages('777', ticket.number), 1);
  assert.equal(calls.find((call) => call[0] === 'messages')[2].limit, 30);
  assert.deepEqual(db.all('SELECT message_id, content FROM case_messages WHERE ticket_number = ? ORDER BY id', ticket.number)
    .map((row) => [row.message_id, row.content]), [['m1', 'Merhaba'], ['m3', 'Devam edelim']]);

  const closed = await caseChannels.close(ticket, user(2, 'yetkili'), 'resolve');
  assert.equal(closed, '777');
  assert.ok(calls.some((call) => call[0] === 'delete' && call[1] === '777'));
  assert.ok(db.all('SELECT action FROM audit_logs').some((row) => row.action === 'channel_close'));
  db.close();
});

test('islem loglari yalnizca destek-log kanalina gider, talep karti islemde silinir', async () => {
  const { db, config } = setup();
  const sent = [];
  const deleted = [];
  const client = {
    sendAnnouncement: async (channelId, payload) => { sent.push([channelId, payload]); return {}; },
    notifyUser: async () => ({}),
    deleteTicketMessage: async (ticket) => { deleted.push(ticket.number); return ticket.panel_message_id; },
    updateTicketMessage: async () => { throw new Error('Kart guncellenmemeli, silinmeli'); },
    routeTicket: async () => ({}),
  };
  const notifier = new Notifier(client, db, { ...config, logChannelId: '555', complaintLogChannelId: '556' }, null);
  const ticket = {
    number: 'ASPHODEL-0001', owner_id: '80', category_key: 'soru-destek',
    category_label: '🎫 Soru&Destek', priority_label: '🟢 Düşük Öncelik', status: 'ustlenen',
    description: 'Test', panel_message_id: 'msg-1', case_channel_id: '777',
  };
  await notifier.notifyTicketEvent(ticket, 'claim', { id: '2', username: 'yetkili' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], '555');
  assert.notEqual(sent[0][0], config.panelChannelId);
  assert.match(sent[0][1].title, /üstlenildi/i);
  assert.deepEqual(deleted, ['ASPHODEL-0001']);

  await notifier.notifyTicketEvent(
    { ...ticket, category_key: 'sikayet', category_label: '⚠️ Şikayet' },
    'resolve',
    { id: '2', username: 'yetkili' },
  );
  assert.equal(sent.length, 2);
  assert.equal(sent[1][0], '556');
  assert.notEqual(sent[1][0], config.panelChannelId);
  assert.deepEqual(deleted, ['ASPHODEL-0001', 'ASPHODEL-0001']);

  const card = Object.create(MicupClient.prototype);
  card.config = config;
  card.db = db;
  const claimedCard = card.buildTicketMessage({ ...ticket, status: 'ustlenen' }, { staff: true });
  assert.equal(claimedCard.components.length, 0);
  assert.equal(claimedCard.embeds[0].fields.some((field) => /durum/i.test(field.name)), false);
  assert.equal(card.buildTicketMessage({ ...ticket, status: 'cozuldu' }, { staff: true }).components.length, 0);
  assert.equal(card.buildTicketMessage({ ...ticket, status: 'acik', case_channel_id: '' }, { staff: true }).components.length, 1);
  db.close();
});

test('talep karti silindiginde panel mesaj referansi temizlenir', async () => {
  const { db, config } = setup();
  const deleted = [];
  const client = Object.create(MicupClient.prototype);
  client.config = config;
  client.db = db;
  client.logger = { warn: () => {} };
  client.rest = { deleteMessage: async (channelId, messageId) => { deleted.push([channelId, messageId]); return {}; } };
  db.upsertUser(user(80));
  db.run(`INSERT INTO tickets (number, owner_id, category_key, priority_id, status, description, panel_message_id, created_at, updated_at)
          VALUES ('ASPHODEL-0001', '80', 'soru-destek', 1, 'ustlenen', 'test', 'msg-1', datetime('now'), datetime('now'))`);
  assert.equal(await client.deleteTicketMessage({ number: 'ASPHODEL-0001', panel_message_id: 'msg-1' }), 'msg-1');
  assert.deepEqual(deleted, [[config.panelChannelId, 'msg-1']]);
  assert.equal(db.get('SELECT panel_message_id FROM tickets WHERE number = ?', 'ASPHODEL-0001').panel_message_id, '');
  db.close();
});

test('panel mesaji yeniden baslatmada cogalmaz', async () => {
  const { db, config } = setup();
  const calls = [];
  const client = Object.create(MicupClient.prototype);
  client.config = { ...config, api: { mediaUrl: '' } };
  client.db = db;
  client.logger = { warn: () => {} };
  client.rest = {
    getChannelMessages: async () => [
      { id: 'yeni', embeds: [{ title: 'ASPHODEL DESTEK' }], components: [{ type: 1 }] },
      { id: 'eski', embeds: [{ title: 'ASPHODEL DESTEK' }], components: [{ type: 1 }] },
      { id: 'talep', embeds: [{ title: 'ASPHODEL-0001 • test' }], components: [] },
    ],
    editMessage: async (channelId, messageId) => { calls.push(['edit', messageId]); return {}; },
    deleteMessage: async (channelId, messageId) => { calls.push(['delete', messageId]); return {}; },
    sendMessage: async () => { calls.push(['send']); return {}; },
  };
  await client.sendPanel(config.panelChannelId);
  assert.deepEqual(calls, [['delete', 'eski'], ['edit', 'yeni']]);
  db.close();
});

test('prefix * ile yazılan komut panel mesajını gönderir', async () => {
  const { db, config } = setup();
  const calls = [];
  const client = Object.create(MicupClient.prototype);
  client.config = { ...config, api: { mediaUrl: '' } };
  client.db = db;
  client.logger = { warn: () => {}, info: () => {} };
  client.rest = {
    getMessage: async () => { calls.push(['getMessage']); return {}; },
    getChannelMessages: async () => [],
    sendMessage: async () => { calls.push(['send']); return {}; },
  };
  const wasMaintenance = isMaintenance();
  setMaintenance(false);
  try {
    await client._onMessage({ id: 'm1', channel_id: config.panelChannelId, author: { id: '5' }, content: '*destek' });
  } finally {
    if (wasMaintenance) setMaintenance(true);
  }
  assert.deepEqual(calls.map((call) => call[0]), ['send']);
  db.close();
});

test('gateway mesajı boş geldiğinde prefix komutu REST ile okunur', async () => {
  const { db, config } = setup();
  const calls = [];
  const client = Object.create(MicupClient.prototype);
  client.config = { ...config, api: { mediaUrl: '' } };
  client.db = db;
  client.logger = { warn: () => {}, info: () => {} };
  client.rest = {
    getMessage: async (channelId, messageId) => {
      calls.push(['getMessage', channelId, messageId]);
      return { id: messageId, content: '*talep', author: { id: '5' } };
    },
    getChannelMessages: async () => [],
    sendMessage: async () => { calls.push(['send']); return {}; },
  };
  const wasMaintenance = isMaintenance();
  setMaintenance(false);
  try {
    await client._onMessage({ id: 'm2', channel_id: config.panelChannelId, author: { id: '5' }, content: '' });
  } finally {
    if (wasMaintenance) setMaintenance(true);
  }
  assert.deepEqual(calls.map((call) => call[0]), ['getMessage', 'send']);
  assert.deepEqual(calls[0].slice(1), [config.panelChannelId, 'm2']);
  db.close();
});

test('istatistikler özet, dağılım ve ortalama çözüm süresini üretiyor', () => {
  const { db, stats } = setup();
  db.upsertUser(user(70));
  const stamp = new Date(Date.now() - 3600_000).toISOString();
  db.run(`INSERT INTO tickets (number, owner_id, category_key, priority_id, status, description, created_at, updated_at, resolved_at)
          VALUES ('ASPHODEL-0001', '70', 'sikayet', 2, 'cozuldu', 'test', ?, ?, ?)`, stamp, stamp, new Date().toISOString());
  const full = stats.full();
  assert.equal(full.summary.total, 1);
  assert.equal(full.summary.resolved, 1);
  assert.equal(full.averageResolutionSeconds, 3600);
  assert.equal(full.averageResolutionText, '1.0 saat');
  assert.equal(full.categories.find((c) => c.key === 'sikayet').count, 1);
  assert.equal(full.daily.length, 14);
  db.close();
});

test('kapanışta görüşme logu DM ile gönderilir, kilit sonrası mesajlar kapsam dışıdır', async () => {
  const { db, config, tickets } = setup();
  const dms = [];
  const client = {
    botUser: { id: '999' },
    rest: {
      createGuildChannel: async (guildId, body) => ({ id: 'case-1', name: body.name }),
      sendMessage: async () => ({ id: 'msg-1' }),
      getChannelMessages: async () => [
        { id: 'gec', author: { id: '2', username: 'yetkili' }, content: 'kilit sonrası mesaj', created_at: new Date(Date.now() + 60_000).toISOString() },
        { id: 'once', author: { id: '40', username: 'sahip' }, content: 'kilit öncesi mesaj', created_at: new Date(Date.now() - 60_000).toISOString() },
      ],
      deleteChannel: async () => ({}),
    },
    notifyUser: async (ticket, text) => { dms.push(text); return { id: 'dm-1' }; },
  };
  const caseChannels = new CaseChannelService(client, db, config, null);
  const ticket = await tickets.createTicket({ user: user(40), categoryKey: 'soru-destek', priorityId: 1, description: 'Kapanış logu testi' });
  await tickets.claim(ticket.number, user(2, 'yetkili'));
  await caseChannels.open(ticket, user(2, 'yetkili'));
  dms.length = 0; // Kanal açılış DM'ini kapanış logundan ayır.

  const closed = await caseChannels.close(ticket, user(2, 'yetkili'), 'resolve');
  assert.equal(closed, 'case-1');
  assert.equal(dms.length, 1);
  assert.match(dms[0], /Görüşme Logu/);
  assert.match(dms[0], /kilit öncesi mesaj/);
  assert.doesNotMatch(dms[0], /kilit sonrası mesaj/);
  assert.equal(db.get('SELECT COUNT(*) AS count FROM case_messages WHERE content LIKE ?', '%kilit sonrası%').count, 0);
  assert.equal(caseChannels.closeLocks.has('case-1'), false);
  db.close();
});
