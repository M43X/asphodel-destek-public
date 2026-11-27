/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

/**
 * Canli etkilesim gozlemcisi.
 * Panel kanalina bir test butonu gonderir ve gateway'de gelen tum olaylari
 * 60 saniye boyunca kaydeder. Kullanici butona bastiginda hangi olayin
 * tetiklendigini gosterir.
 */

const config = require('../src/config/settings');
const { Logger } = require('../src/core/logger');
const { Database } = require('../src/db/database');
const { PermissionService } = require('../src/services/permissions');
const { MicupClient } = require('../src/micup/client');

(async () => {
  if (!config.token || !config.panelChannelId) {
    console.error('MICUP_TOKEN ve PANEL_CHANNEL_ID gerekli.');
    process.exit(1);
  }
  const logger = new Logger('info');
  const db = new Database(config.database.path, { logger });
  const permissions = new PermissionService(db, config);
  const client = new MicupClient(config, logger, { db, permissions });
  await client.init();
  await client.start();

  const events = [];
  const interactions = [];
  client.gateway.on('event', (type, data) => {
    events.push(type);
    const customId = data?.data?.custom_id;
    if (customId) {
      interactions.push({ type, custom_id: customId, user: data?.member?.user?.id || data?.user?.id || '' });
      logger.info(`ETKİLEŞİM ALINDI: ${type} / ${customId}`);
      client._respond(data, '✅ ASPHODEL DESTEK etkileşim testi başarılı.').catch(() => {});
    }
  });

  const message = await client.rest.sendMessage(config.panelChannelId, {
    content: '🧪 **ASPHODEL DESTEK etkileşim testi** — Lütfen aşağıdaki butona basın (60 saniye).',
    components: [{
      type: 1,
      components: [
        { type: 2, style: 3, label: '✅ Test Et', custom_id: 'asphodel_watch:1' },
        { type: 2, style: 2, label: 'Modal Testi', custom_id: 'asphodel_watch_modal' },
      ],
    }],
    allowed_mentions: { parse: [] },
  });
  console.log(`TEST_MESAJI=${message?.id || 'bilinmiyor'}`);
  console.log('Butona basmanı bekliyorum...');

  await new Promise((resolve) => setTimeout(resolve, 60000));

  console.log('\n=== GATEWAY OLAYLARI ===');
  console.log(JSON.stringify([...new Set(events)]));
  console.log('=== ETKİLEŞİMLER ===');
  console.log(JSON.stringify(interactions, null, 2));
  if (message?.id) await client.rest.deleteMessage(config.panelChannelId, message.id).catch(() => {});
  client.stop();
  db.close();
  process.exit(interactions.length ? 0 : 1);
})().catch((error) => {
  console.error('HATA:', error.message);
  process.exit(1);
});
