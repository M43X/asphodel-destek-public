/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const config = require('./config/settings');
const { CATEGORIES } = require('./config/constants');
const { SETUP_COMMANDS } = require('./config/commands');
const { Logger } = require('./core/logger');
const { Database } = require('./db/database');
const { PermissionService } = require('./services/permissions');
const { TicketService } = require('./services/tickets');
const { StatsService } = require('./services/stats');
const { Notifier } = require('./services/notifier');
const { CaseChannelService } = require('./services/case-channels');
const { SetupService } = require('./services/setup');
const { StatusService } = require('./services/status');
const { MicupClient } = require('./micup/client');
const { WebServer } = require('./web/server');

async function main() {
  const logger = new Logger(config.logLevel, config.logDir);
  logger.info('ASPHODEL DESTEK başlatılıyor...');

  const db = new Database(config.database.path, { logger });
  const permissions = new PermissionService(db, config);

  let client = config.token ? new MicupClient(config, logger, { db, permissions }) : null;
  const notifier = new Notifier(client, db, config, logger);
  const tickets = new TicketService(db, config, { permissions, notifier, logger });
  const caseChannels = new CaseChannelService(client, db, config, logger);
  const setup = new SetupService(client, db, config, logger);
  const stats = new StatsService(db);

  if (client) {
    client.caseChannels = caseChannels;
    try {
      await client.init();
      await client.start();
      logger.info('MicUp bağlantısı kuruldu.');
    } catch (error) {
      logger.error(`MicUp bağlantısı kurulamadı: ${error.message}`);
      logger.warn('Web panel çevrimdışı modda çalışacak; talep oluşturma ve DM bildirimleri MicUp bağlantısı olmadan da DBye kaydedilir.');
      client.caseChannels = null;
      caseChannels.client = null;
      notifier.client = null;
      client = null;
    }
  } else {
    logger.warn('MICUP_TOKEN tanımlı değil. MicUp bağlantısı olmadan, yalnızca web panel modunda başlatılıyor.');
  }

  if (client) {
    // Yönetici slash komutlari: /kurulum ve /kurulum-iptal.
    // .env'deki ID'ler disinda, komutun kullanildigi sunucunun sahibi de admin sayilir.
    permissions.guildOwnerResolver = (guildId) => client.getGuildOwnerId(guildId);
    client.registerHandler('command:kurulum', async (interaction, user) => {
      if (!await permissions.isGuildAdmin(user, interaction.guild_id || config.guildId)) {
        await client._respond(interaction, '⛔ Bu komut yalnızca sunucu yöneticileri tarafından kullanılabilir.');
        return;
      }
      try {
        const message = await setup.setup(user, interaction.guild_id || config.guildId);
        await client._respond(interaction, message);
      } catch (error) {
        logger.error(`/kurulum başarısız: ${error.message}`);
        const hint = /permission/i.test(error.message || '')
          ? ' Botun bu sunucuda **Kanalları Yönet** yetkisi olmalı; davet linkini bu yetkiyle yeniden kullanın.'
          : '';
        await client._respond(interaction, `⚠️ Kurulum tamamlanamadı: ${error.message}${hint}`);
      }
    });
    client.registerHandler('command:kurulum-iptal', async (interaction, user) => {
      if (!await permissions.isGuildAdmin(user, interaction.guild_id || config.guildId)) {
        await client._respond(interaction, '⛔ Bu komut yalnızca sunucu yöneticileri tarafından kullanılabilir.');
        return;
      }
      try {
        const message = await setup.cancel(user, interaction.guild_id || config.guildId);
        await client._respond(interaction, message);
      } catch (error) {
        logger.error(`/kurulum-iptal başarısız: ${error.message}`);
        await client._respond(interaction, `⚠️ İptal tamamlanamadı: ${error.message}`);
      }
    });

    // Slash komutlarini her acilista senkronize et (isim degisse bile guncellenir).
    try {
      await client.syncSetupCommands(SETUP_COMMANDS);
    } catch (error) {
      logger.warn(`Slash komutlari senkronize edilemedi: ${error.message}`);
    }

    // Butona basinca kanal icinde popup form acilir (web linki yok).
    client.registerHandler('asphodel_open:yetkili-alim', async (interaction, user) => {
      await client._showModal(interaction, client.buildTicketModal(CATEGORIES[0]));
    });
    client.registerHandler('asphodel_open:sikayet', async (interaction, user) => {
      await client._showModal(interaction, client.buildTicketModal(CATEGORIES[1]));
    });
    client.registerHandler('asphodel_open:soru-destek', async (interaction, user) => {
      await client._showModal(interaction, client.buildTicketModal(CATEGORIES[2]));
    });

    // ModalSubmit: popup formdaki verilerle talebi olustur, kanalda paylas.
    client.registerHandler('ticket:create', async (interaction, user, { categoryKey, description, priorityId }) => {
      try {
        const ticket = await tickets.createTicket({
          user, categoryKey, priorityId, description,
          channelId: interaction.channel_id || config.panelChannelId || '',
        });
        logger.info(`Modal ile talep olusturuldu: ${ticket.number} (${categoryKey})`);
        await client._respond(interaction,
          `✅ **Talebin Başarıyla Oluşturuldu!**\n\nASPHODEL DESTEK sistemine talebin başarıyla iletildi.\n**Talep Numaran: ${ticket.number}**\nYetkililerimiz en kısa sürede talebini inceleyecektir.`,
        );
      } catch (error) {
        logger.error('Modal talep olusturulamadi:', error.message);
        await client._respond(interaction, `⚠️ ${error.message}`);
      }
    });

    // Talep yonetim butonlari (kanal icinde).
    const manageTicket = async (action) => {
      client.registerHandler(`ticket:${action}`, async (interaction, user, number) => {
        try {
          const ticket = await tickets[action](number, user);
          const labels = {
            claim: '✅ Talebi üstlendin.',
            resolve: '✅ Talep çözüldü olarak işaretlendi.',
            reject: '🔴 Talep reddedildi.',
          };
          let note = '';
          if (action === 'claim') {
            const channel = await caseChannels.open(ticket, user);
            note = channel
              ? `\n💬 Özel görüşme kanalı açıldı: <#${channel.id}>`
              : '\n⚠️ Özel kanal açılamadı; işlem yine kaydedildi.';
          } else {
            note = '\n🔒 Özel görüşme kanalı kapatılıyor.';
          }
          logger.info(`Talep islemi: ${action} ${ticket.number} / ${user.id}`);
          // Etkileşim özel kanalda oluştuğu için yanıtı kanal silinmeden önce gönder.
          await client._respond(interaction, `${labels[action]}${note}\n**${ticket.number}** · ${ticket.status_label || ticket.status}`);
          if (action !== 'claim') {
            const closed = await caseChannels.close(ticket, user, action);
            if (closed) logger.info(`Özel görüşme kanalı kapatıldı: ${ticket.number} / ${closed}`);
          }
        } catch (error) {
          logger.warn(`Talep islemi reddedildi: ${action} ${number} / ${user.id} / ${error.message}`);
          await client._respond(interaction, `⚠️ ${error.message}`);
        }
      });
    };
    manageTicket('claim');
    manageTicket('resolve');
    manageTicket('reject');
  }

  const status = new StatusService(client, logger);
  status.start();

  const runtimePanelChannel = db.getSetting('panel_channel_id', '') || config.panelChannelId;
  if (client && runtimePanelChannel && Number(db.getSetting('system_enabled', 1)) !== 0) {
    try {
      await client.sendPanel(runtimePanelChannel);
      logger.info('Destek paneli mesajı MicUp kanalına gönderildi.');
    } catch (error) {
      logger.warn(`Panel mesajı gönderilemedi: ${error.message}`);
    }
  }

  const web = new WebServer({ config, db, permissions, tickets, stats, notifier, caseChannels, client, logger });
  await web.listen();

  const shutdown = async (signal) => {
    logger.info(`${signal} alındı, kapanıyor...`);
    status.stop();
    client?.stop();
    await web.close();
    db.close();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error('[FATAL]', error);
  process.exit(1);
});
