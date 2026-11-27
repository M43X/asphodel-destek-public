/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

/**
 * Botun durum (presence) mesajı.
 * Diger ASPHODEL botlarinda oldugu gibi komut/ozellik adlari 30 saniyede
 * bir dondurulur. MicUp gateway'i OP 3 PRESENCE_UPDATE ile guncellenir.
 */
const { isMaintenance } = require('../core/maintenance');

const ACTIVITIES = Object.freeze([
  '🎫 ASPHODEL DESTEK • talep oluştur',
  '📝 Yetkili Alım Başvuru',
  '⚠️ Şikayet',
  '🎫 Soru&Destek',
  '📊 Taleplerini görüntüle',
  '✅ Yetkililer en kısa sürede inceler',
]);

class StatusService {
  constructor(client, logger, { intervalMs = 30_000 } = {}) {
    this.client = client;
    this.logger = logger;
    this.intervalMs = intervalMs;
    this.timer = null;
    this.index = 0;
  }

  start() {
    if (!this.client?.gateway) return;
    this.set();
    this.timer = setInterval(() => this.set(), this.intervalMs);
    this.timer.unref?.();
  }

  set(text = null) {
    if (!this.client?.gateway) return;
    const maintenance = isMaintenance();
    const name = maintenance ? 'Bakım modunda ⚙️' : (text || ACTIVITIES[this.index++ % ACTIVITIES.length]);
    const sent = this.client.gateway.setPresence({
      activities: [{ name, type: maintenance ? 4 : 2 }],
      status: 'online',
      afk: false,
    });
    if (sent) this.logger?.info(`[DURUM] ${name}`);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { StatusService, ACTIVITIES };
