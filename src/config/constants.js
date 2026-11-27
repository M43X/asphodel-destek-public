/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const CATEGORIES = Object.freeze([
  { key: 'yetkili-alim', label: '📝 Yetkili Alım Başvuru', emoji: '📝', title: '📝 Yetkili Alım Başvuru Talebi Oluştur', placeholder: 'Başvuru nedenini ve detayları anlat', color: 0x2ECC71 },
  { key: 'sikayet', label: '⚠️ Şikayet', emoji: '⚠️', title: '⚠️ Şikayet Talebi Oluştur', placeholder: 'Şikayetinizi giriniz', color: 0xE74C3C },
  { key: 'soru-destek', label: '🎫 Soru&Destek', emoji: '🎫', title: '🎫 Soru&Destek Talebi Oluştur', placeholder: 'Yaşadığın sorunu detaylıca anlat', color: 0x95A5A6 },
]);

const PRIORITIES = Object.freeze([
  { id: 1, key: 'dusuk', label: '🟢 Düşük Öncelik', plain: 'Düşük Öncelik', rank: 1, color: 0x2ECC71 },
  { id: 2, key: 'orta', label: '🟡 Orta Öncelik', plain: 'Orta Öncelik', rank: 2, color: 0xF1C40F },
  { id: 3, key: 'yuksek', label: '🟠 Yüksek Öncelik', plain: 'Yüksek Öncelik', rank: 3, color: 0xE67E22 },
  { id: 4, key: 'acil', label: '🔴 Acil', plain: 'Acil', rank: 4, color: 0xE74C3C },
]);

const STATUSES = Object.freeze([
  { key: 'acik', label: 'Açık', emoji: '🟢' },
  { key: 'ustlenen', label: 'Üstlenen', emoji: '🔵' },
  { key: 'cozuldu', label: 'Çözüldü', emoji: '✅' },
  { key: 'reddedildi', label: 'Reddedildi', emoji: '🔴' },
]);

const WARNING = '⚠️ Bu form ASPHODEL DESTEK sistemine gönderilecek. Şifrelerini ya da diğer hassas bilgilerini paylaşmadığından emin ol.';
const MAIN_BANNER = 'Aşağıdaki Destek Talebini Oluştur butonuna basarak talebini oluşturabilirsin.';

const DEFAULT_SETTINGS = Object.freeze({
  panel_title: 'ASPHODEL DESTEK',
  banner_text: MAIN_BANNER,
  welcome_text: 'Sorunlarını, şikayetlerini ve yetkili başvurularını güvenle iletebilirsin. Tüm talepler yetkililerimiz tarafından incelenir.',
  logo_url: '',
  banner_url: '',
  primary_color: '#21B573',
  panel_channel_id: '',
  log_channel_id: '',
  complaint_log_channel_id: '',
  archive_category_id: '',
  max_open_tickets: 3,
  cooldown_seconds: 120,
  duplicate_window_seconds: 300,
  min_description_length: 10,
  max_description_length: 4000,
  close_on_resolve: 1,
  case_channel_enabled: 1,
  case_channel_category_id: '',
  close_case_channel: 1,
  close_log_dm_enabled: 1,
  notify_user: 1,
  log_enabled: 1,
  system_enabled: 1,
  setup_guild_id: '',
  setup_created_channel_ids: [],
  setup_at: '',
  setup_by: '',
  'intake_enabled_yetkili-alim': 1,
  'intake_enabled_sikayet': 1,
  'intake_enabled_soru-destek': 1,
});

const ACTION_LABELS = Object.freeze({
  create: 'Talep oluşturuldu',
  claim: 'Talep üstlenildi',
  resolve: 'Talep çözüldü',
  reject: 'Talep reddedildi',
  status: 'Durum güncellendi',
  settings: 'Ayar güncellendi',
  permission: 'Yetki güncellendi',
  category: 'Kategori güncellendi',
  notification: 'Bildirim gönderildi',
  case_channel: 'Özel kanal açıldı',
  channel_close: 'Özel kanal kapatıldı',
});

module.exports = { CATEGORIES, PRIORITIES, STATUSES, WARNING, MAIN_BANNER, DEFAULT_SETTINGS, ACTION_LABELS };
