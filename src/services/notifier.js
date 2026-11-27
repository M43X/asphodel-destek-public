/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const { ACTION_LABELS } = require('../config/constants');

/**
 * Talep olaylarını kullanıcıya DM ve yalnızca destek-log kanalına bildirir.
 * Panel kanalına işlem logu gönderilmez; orada sadece talep kartları durur.
 */
class Notifier {
  constructor(client, db, config, logger) {
    this.client = client;
    this.db = db;
    this.config = config;
    this.logger = logger;
  }

  _template(kind, ticket, actor) {
    const safeTicket = `<@${ticket.owner_id}> · **${ticket.number}** · ${ticket.category_label || ticket.category_key}`;
    const actorText = actor?.id ? `<@${actor.id}> ${actor.username || ''}` : (actor?.username || 'sistem');
    switch (kind) {
      case 'create':
        return {
          user: `✅ **Talebin başarıyla oluşturuldu!**\n\nASPHODEL DESTEK sistemine talebin iletildi.\n**Talep Numaran: ${ticket.number}**\nYetkililerimiz en kısa sürede talebini inceleyecektir.\n\n${ticket.category_label || ''} · ${ticket.priority_label || ''}`,
          staff: `🆕 **Yeni talep oluşturuldu**\n${safeTicket}\nÖncelik: ${ticket.priority_label || ''}\n\n${String(ticket.description || '').slice(0, 900)}`,
        };
      case 'claim':
        return {
          user: `🔵 **Talebin üstlenildi**\n\n**${ticket.number}** numaralı talebin ${actor?.username || 'bir yetkili'} tarafından üstlenildi.`,
          staff: `🔵 **Talep üstlenildi**\n${safeTicket}\nÜstlenen: ${actorText}\nÖncelik: ${ticket.priority_label || ''}${ticket.case_channel_id ? `\nÖzel görüşme: <#${ticket.case_channel_id}>` : ''}`,
        };
      case 'resolve':
        return {
          user: `✅ **Talebin çözüldü**\n\n**${ticket.number}** numaralı talebin çözüldü. Yardımcı olduysak seviniriz.`,
          staff: `✅ **Talep çözüldü**\n${safeTicket}\nİşlemi yapan: ${actorText}\nÇözüldü: ${ticket.resolved_at || new Date().toISOString()}`,
        };
      case 'reject':
        return {
          user: `🔴 **Talebin reddedildi**\n\n**${ticket.number}** numaralı talebin yetkililer tarafından reddedildi. Detaylar için yetkililerle iletişime geçebilirsin.`,
          staff: `🔴 **Talep reddedildi**\n${safeTicket}\nİşlemi yapan: ${actorText}\nReddedildi: ${ticket.resolved_at || new Date().toISOString()}`,
        };
      default:
        return { user: `${ticket.number} · ${ACTION_LABELS[kind] || kind}`, staff: `${ticket.number} · ${kind}` };
    }
  }

  async notifyTicketEvent(ticket, kind, actor, template = kind) {
    if (!this.client) return;
    const text = this._template(template, ticket, actor);
    const tasks = [];
    if (this.db.getSetting('notify_user', 1)) {
      tasks.push(this.client.notifyUser(ticket, text.user));
    }
    if (kind === 'create' && this.client.routeTicket) {
      tasks.push(this.client.routeTicket(ticket, this.db.getSettings()));
    } else if (['claim', 'resolve', 'reject'].includes(kind) && this.client.deleteTicketMessage) {
      // İşlem yapılan talebin kartı destek kanalında kalmaz; akış özel kanalda/devam eder.
      tasks.push(this.client.deleteTicketMessage(ticket));
    } else if (this.client.updateTicketMessage) {
      tasks.push(this.client.updateTicketMessage(ticket));
    }

    const isComplaint = String(ticket.category_key || '').toLocaleLowerCase('tr-TR') === 'sikayet'
      || /şikayet/i.test(String(ticket.category_label || ''));
    const complaintChannel = this.db.getSetting('complaint_log_channel_id', '') || this.config.complaintLogChannelId || '';
    const logChannel = this.db.getSetting('log_channel_id', '') || this.config.logChannelId || '';
    const targetChannel = isComplaint && complaintChannel ? complaintChannel : logChannel;
    if (targetChannel && this.db.getSetting('log_enabled', 1) && this.client.sendAnnouncement) {
      tasks.push(this.client.sendAnnouncement(targetChannel, {
        title: `📋 ${ACTION_LABELS[kind] || kind}`,
        description: text.staff,
        color: kind === 'reject' ? 0xE74C3C : kind === 'claim' ? 0x3498DB : 0x21B573,
      }));
    }
    await Promise.allSettled(tasks);
  }
}

module.exports = { Notifier };
