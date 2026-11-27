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
const { SetupService } = require('../src/services/setup');
const { MicupClient } = require('../src/micup/client');
const { RestClient } = require('../src/micup/rest');
const { SETUP_COMMANDS } = require('../src/config/commands');
const { isMaintenance, setMaintenance } = require('../src/core/maintenance');

const actor = { id: '1', username: 'yonetici' };

function newDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asphodel-setup-'));
  return { db: new Database(path.join(dir, 'test.db')), dir };
}

function fakeClient({ existing = {}, panelMessages = [] } = {}) {
  const calls = [];
  let nextId = 0;
  return {
    calls,
    botUser: { id: 'bot-1' },
    rest: {
      getChannel: async (channelId) => {
        if (!existing[channelId]) {
          const error = new Error('Kanal bulunamadı');
          error.status = 404;
          throw error;
        }
        return { id: channelId, name: existing[channelId] };
      },
      createGuildChannel: async (guildId, body) => {
        nextId += 1;
        const id = `yeni-${nextId}`;
        calls.push(['create', body.name]);
        return { id, name: body.name };
      },
      deleteChannel: async (channelId) => { calls.push(['delete', channelId]); return {}; },
      getChannelMessages: async () => panelMessages,
      deleteMessage: async (channelId, messageId) => { calls.push(['deleteMessage', messageId]); return {}; },
      sendMessage: async () => ({ id: 'panel-mesaji' }),
    },
    sendPanel: async (channelId) => { calls.push(['panel', channelId]); return {}; },
    deletePanel: async (channelId) => { calls.push(['deletePanel', channelId]); return panelMessages.length; },
  };
}

function baseConfig(overrides = {}) {
  return {
    guildId: 'sunucu-1',
    panelChannelId: '',
    logChannelId: '',
    complaintLogChannelId: '',
    caseChannelCategoryId: '',
    ...overrides,
  };
}

test('/kurulum eksik kanalları oluşturur, ayarları ve paneli yazar', async () => {
  const { db } = newDb();
  const client = fakeClient();
  const config = baseConfig();
  const service = new SetupService(client, db, config, null);
  const reply = await service.setup(actor);

  assert.match(reply, /kurulumu tamamlandı/);
  assert.deepEqual(client.calls.filter((call) => call[0] === 'create').map((call) => call[1]), [
    '🎫 ASPHODEL DESTEK', 'destek', 'talep-logu', 'sikayet-logu',
  ]);
  assert.equal(db.getSetting('panel_channel_id'), 'yeni-2');
  assert.equal(db.getSetting('log_channel_id'), 'yeni-3');
  assert.equal(db.getSetting('complaint_log_channel_id'), 'yeni-4');
  assert.equal(db.getSetting('case_channel_category_id'), 'yeni-1');
  assert.deepEqual(db.getSetting('setup_created_channel_ids'), ['yeni-1', 'yeni-2', 'yeni-3', 'yeni-4']);
  assert.equal(db.getSetting('system_enabled'), 1);
  assert.deepEqual(client.calls.filter((call) => call[0] === 'panel').map((call) => call[1]), ['yeni-2']);
  assert.equal(db.all('SELECT action FROM audit_logs WHERE details LIKE ?', '%kurulumu tamamlandı%').length, 1);
  db.close();
});

test('/kurulum mevcut kanalları yeniden kullanır, yeni kanal açmaz', async () => {
  const { db } = newDb();
  const config = baseConfig({
    panelChannelId: 'eski-panel',
    logChannelId: 'eski-log',
    complaintLogChannelId: 'eski-sikayet',
    caseChannelCategoryId: 'eski-kategori',
  });
  const client = fakeClient({
    existing: {
      'eski-panel': 'destek', 'eski-log': 'talep-logu',
      'eski-sikayet': 'sikayet-logu', 'eski-kategori': 'destek-kategori',
    },
  });
  const service = new SetupService(client, db, config, null);
  await service.setup(actor);

  assert.equal(client.calls.filter((call) => call[0] === 'create').length, 0);
  assert.equal(db.getSetting('panel_channel_id'), 'eski-panel');
  assert.deepEqual(db.getSetting('setup_created_channel_ids'), []);
  db.close();
});

test('/kurulum farklı sunucuda .env kanal IDlerini kullanmaz, yeni kanal açar', async () => {
  const { db } = newDb();
  const config = baseConfig({
    guildId: 'ana-sunucu',
    panelChannelId: 'ana-panel',
    logChannelId: 'ana-log',
    complaintLogChannelId: 'ana-sikayet',
    caseChannelCategoryId: 'ana-kategori',
  });
  const client = fakeClient({
    existing: {
      'ana-panel': 'destek', 'ana-log': 'talep-logu',
      'ana-sikayet': 'sikayet-logu', 'ana-kategori': 'destek-kategori',
    },
  });
  const service = new SetupService(client, db, config, null);
  await service.setup(actor, 'test-sunucu');

  assert.equal(client.calls.filter((call) => call[0] === 'create').length, 4);
  assert.equal(db.getSetting('panel_channel_id'), 'yeni-2');
  assert.equal(db.getSetting('setup_guild_id'), 'test-sunucu');
  db.close();
});

test('/kurulum-iptal yalnızca kurulumun açtığı kanalları siler ve sistemi kapatır', async () => {
  const { db } = newDb();
  const client = fakeClient({ panelMessages: [{ id: 'panel-1' }] });
  const service = new SetupService(client, db, baseConfig(), null);
  await service.setup(actor);
  client.calls.length = 0;

  const reply = await service.cancel(actor);
  assert.match(reply, /kurulumu iptal edildi/);
  assert.deepEqual(client.calls.filter((call) => call[0] === 'delete').map((call) => call[1]), [
    'yeni-1', 'yeni-2', 'yeni-3', 'yeni-4',
  ]);
  assert.deepEqual(client.calls.filter((call) => call[0] === 'deletePanel').map((call) => call[1]), ['yeni-2']);
  assert.equal(db.getSetting('system_enabled'), 0);
  assert.equal(db.getSetting('intake_enabled_sikayet'), 0);
  assert.equal(db.getSetting('panel_channel_id'), '');
  assert.deepEqual(db.getSetting('setup_created_channel_ids'), []);
  db.close();
});

test('sistem kapatıldığında yeni talep oluşturulamaz', async () => {
  const { db } = newDb();
  const config = baseConfig();
  const permissions = new PermissionService(db, config);
  const tickets = new TicketService(db, config, { permissions });
  db.setSetting('system_enabled', 0);
  await assert.rejects(
    tickets.createTicket({ user: actor, categoryKey: 'soru-destek', priorityId: 1, description: 'Kapalıyken talep denemesi' }),
    (error) => error instanceof TicketError && error.code === 'SYSTEM_DISABLED',
  );
  db.close();
});

test('slash komutu type=2 olarak komut handlerına yönlenir', async () => {
  const { db } = newDb();
  const config = { ...baseConfig(), token: 'test-token', web: { sessionSecret: 'test-secret' }, api: {} };
  const client = new MicupClient(config, null, { db });
  const responses = [];
  client.rest.createInteractionResponse = async (interactionId, token, payload) => {
    responses.push({ interactionId, token, payload });
    return {};
  };
  const seen = [];
  client.registerHandler('command:kurulum', async (interaction, user) => {
    seen.push(user.id);
    await client._respond(interaction, 'kurulum çağrıldı');
  });
  const wasMaintenance = isMaintenance();
  setMaintenance(false);
  try {
    await client._onInteraction({
      id: 'etkilesim-1', token: 'jeton-1', type: 2,
      data: { name: 'kurulum', options: [] }, guild_id: 'sunucu-1',
      member: { user: { id: '1', username: 'yonetici' } },
    });
  } finally {
    if (wasMaintenance) setMaintenance(true);
  }

  assert.deepEqual(seen, ['1']);
  assert.equal(responses.length, 1);
  assert.equal(responses[0].payload.type, 4);
  assert.equal(responses[0].payload.data.content, 'kurulum çağrıldı');
  assert.equal(responses[0].payload.data.flags, 64);
  db.close();
});

test('*kurulum prefix komutu kurulum handlerına yönlenir ve yanıtı kanala yazar', async () => {
  const { db } = newDb();
  const config = { ...baseConfig(), token: 'test-token', web: { sessionSecret: 'test-secret' }, api: {} };
  const client = new MicupClient(config, null, { db });
  const sent = [];
  client.rest.sendMessage = async (channelId, payload) => {
    sent.push({ channelId, payload });
    return {};
  };
  client.registerHandler('command:kurulum', async (interaction) => {
    await client._respond(interaction, 'kurulum çalıştı');
  });

  const wasMaintenance = isMaintenance();
  setMaintenance(false);
  try {
    await client._onMessage({
      id: 'mesaj-1', channel_id: 'kanal-1', guild_id: 'sunucu-1',
      author: { id: '1', username: 'yonetici' }, content: '*kurulum',
    });
  } finally {
    if (wasMaintenance) setMaintenance(true);
  }

  assert.equal(sent.length, 1);
  assert.equal(sent[0].channelId, 'kanal-1');
  assert.match(sent[0].payload.content, /kurulum çalıştı/);
  db.close();
});

test('sunucu sahibi .env admin listesinde yoksa da kurulum yapabilir', async () => {
  const { db } = newDb();
  const permissions = new PermissionService(db, {
    guildId: 'sunucu-1', ownerIds: [], adminIds: ['ana-admin'],
    staffIds: [], staffRoleIds: [], adminRoleIds: [],
  });
  const lookedUp = [];
  permissions.guildOwnerResolver = async (guildId) => { lookedUp.push(guildId); return 'test-sahibi'; };

  assert.equal(await permissions.isGuildAdmin({ id: 'test-sahibi' }, 'test-sunucu'), true);
  assert.equal(await permissions.isGuildAdmin({ id: 'biri' }, 'test-sunucu'), false);
  assert.equal(await permissions.isGuildAdmin({ id: 'ana-admin' }, 'baska-sunucu'), true);
  assert.deepEqual(lookedUp, ['test-sunucu', 'test-sunucu']);
  db.close();
});

test('sunucu sahibi REST ile okunup önbelleğe alınır', async () => {
  const { db } = newDb();
  const config = { ...baseConfig(), token: 'test-token', web: { sessionSecret: 'test-secret' }, api: {} };
  const client = new MicupClient(config, null, { db });
  let calls = 0;
  client.rest.get = async (route) => { calls += 1; return { id: 'g-1', owner_id: 'sahip-1' }; };

  assert.equal(await client.getGuildOwnerId('g-1'), 'sahip-1');
  assert.equal(await client.getGuildOwnerId('g-1'), 'sahip-1');
  assert.equal(calls, 1);
  db.close();
});

test('slash komut tanımları MicUp kuralına uygun ve senkronize ediliyor', async () => {
  assert.deepEqual(SETUP_COMMANDS.map((command) => command.name), ['kurulum', 'kurulum-iptal']);
  for (const command of SETUP_COMMANDS) {
    assert.match(command.name, /^[a-z0-9_-]{1,32}$/);
    assert.ok(command.description.length > 0 && command.description.length <= 100);
    assert.equal(command.default_member_permissions, '8');
    assert.equal(command.dm_permission, false);
  }

  const calls = [];
  const response = (data, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    statusText: 'OK',
    headers: { get: () => null },
    text: async () => JSON.stringify(data),
  });
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
    const pathname = new URL(url).pathname;
    if (init.method === 'GET' && pathname.endsWith('/commands')) {
      return response([
        { id: 'c1', name: 'kurulum' },
        { id: 'c2', name: 'kurulum-iptal' },
        { id: 'c3', name: 'baska-bot-komutu' },
      ]);
    }
    return response({ id: 'guncellenen' });
  };
  const rest = new RestClient({ token: 'test-token', logger: null, fetchImpl, fallbackRest: 'https://api.test' });
  rest.discovery = {};
  rest.applicationId = 'uygulama-1';

  const synced = await rest.syncGuildCommands('sunucu-1', SETUP_COMMANDS);
  assert.equal(synced.length, 2);
  assert.deepEqual(calls.map((call) => call.method), ['GET', 'PATCH', 'PATCH']);
  assert.ok(calls.every((call) => call.url.includes('/v1/applications/uygulama-1/guilds/sunucu-1/commands')));
  assert.equal(calls[1].body.default_member_permissions, '8');
  assert.equal(calls[2].body.name, 'kurulum-iptal');
});
