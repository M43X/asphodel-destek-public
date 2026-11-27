/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

/**
 * Canli MicUp yetenek testi.
 * Kullanim: MICUP_TOKEN, GUILD_ID ve PANEL_CHANNEL_ID .env icinde olmali.
 *   npm run probe
 *
 * Bu script Discord.js kullanmaz; dogrudan MicUp REST + Gateway uzerinden
 * buton/modal/interaction destegini dener ve sonucu raporlar.
 */

const config = require('../src/config/settings');
const { Logger } = require('../src/core/logger');
const { Database } = require('../src/db/database');
const { PermissionService } = require('../src/services/permissions');
const { MicupClient } = require('../src/micup/client');

(async () => {
  if (!config.token) {
    console.error('MICUP_TOKEN tanimli degil. .env dosyasina bot tokenini ekleyin.');
    process.exit(1);
  }
  if (!config.panelChannelId) {
    console.error('PANEL_CHANNEL_ID tanimli degil. Test kanalinin ID`sini ekleyin.');
    process.exit(1);
  }

  const logger = new Logger('info');
  const db = new Database(config.database.path, { logger });
  const permissions = new PermissionService(db, config);
  const client = new MicupClient(config, logger, { db, permissions });

  console.log('🧪 ASPHODEL DESTEK canlı yetenek testi başlıyor...');
  const result = await client.runCapabilityProbe({
    guildId: config.guildId,
    channelId: config.panelChannelId,
  });

  console.log('\n=== SONUÇ ===');
  for (const [key, value] of Object.entries(result)) {
    if (key === 'details') continue;
    console.log(`${value ? '✅' : '❌'} ${key}: ${value}`);
  }
  for (const detail of result.details) console.log(`ℹ️ ${detail}`);
  console.log('\nNot: interactionEvents=false ise MicUp bu gateway olayini yayinlamiyor demektir; web panel + bot mesaji mimarisi kullanilir.');
  db.close();
  process.exit(result.components ? 0 : 1);
})().catch((error) => {
  console.error('Probe hatası:', error);
  process.exit(1);
});
