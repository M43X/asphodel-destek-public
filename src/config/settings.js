/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

function loadEnv() {
  try {
    require('dotenv').config({ path: path.join(ROOT, '.env') });
  } catch {
    // dotenv opsiyonel: ortam degiskenleri dogrudan da verilebilir.
  }
}

loadEnv();

function list(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function integer(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

const config = {
  root: ROOT,
  token: process.env.MICUP_TOKEN || process.env.TOKEN || '',
  guildId: process.env.GUILD_ID || '',
  panelChannelId: process.env.PANEL_CHANNEL_ID || '',
  logChannelId: process.env.LOG_CHANNEL_ID || process.env.SUPPORT_LOG_CHANNEL_ID || '',
  complaintLogChannelId: process.env.COMPLAINT_LOG_CHANNEL_ID || '',
  caseChannelCategoryId: process.env.CASE_CHANNEL_CATEGORY_ID || '',
  ownerIds: list(process.env.OWNER_IDS),
  adminIds: list(process.env.ADMIN_IDS),
  staffIds: list(process.env.STAFF_IDS),
  staffRoleIds: list(process.env.STAFF_ROLE_IDS),
  adminRoleIds: list(process.env.ADMIN_ROLE_IDS),
  web: {
    host: process.env.WEB_HOST || '127.0.0.1',
    port: integer(process.env.WEB_PORT, 3000),
    publicBaseUrl: (process.env.PUBLIC_BASE_URL || `http://127.0.0.1:${integer(process.env.WEB_PORT, 3000)}`).replace(/\/$/, ''),
    sessionSecret: process.env.SESSION_SECRET || '',
    trustProxy: bool(process.env.TRUST_PROXY),
  },
  database: {
    path: path.resolve(ROOT, process.env.DATABASE_PATH || './data/asphodel-destek.db'),
  },
  api: {
    discoveryUrl: process.env.MICUP_DISCOVERY_URL || 'https://micup.gg/.well-known/fluxer',
    restUrl: process.env.MICUP_REST_URL || 'https://micup.gg/api',
    gatewayUrl: process.env.MICUP_GATEWAY_URL || 'wss://micup.gg/gateway',
    mediaUrl: process.env.MICUP_MEDIA_URL || 'https://media.micup.gg',
    oauthBase: process.env.MICUP_OAUTH_URL || 'https://micup.gg/oauth2/authorize',
    tokenUrl: process.env.MICUP_TOKEN_URL || 'https://micup.gg/api/oauth2/token',
    userUrl: process.env.MICUP_USER_URL || 'https://micup.gg/api/users/@me',
  },
  clientId: process.env.MICUP_CLIENT_ID || '',
  clientSecret: process.env.MICUP_CLIENT_SECRET || '',
  monitor: {
    user: process.env.MONITOR_USER || process.env.PANEL_USER || '',
    pass: process.env.MONITOR_PASS || process.env.PANEL_PASS || '',
  },
  logLevel: process.env.LOG_LEVEL || 'info',
  logDir: path.join(ROOT, 'logs'),
  brand: {
    name: 'ASPHODEL DESTEK',
    ticketPrefix: 'ASPHODEL-',
    logoPath: path.join(ROOT, 'assets', 'asphodel-logo.png'),
    bannerPath: path.join(ROOT, 'assets', 'asphodel-banner.png'),
  },
};

if (!config.web.sessionSecret) {
  const secretFile = path.join(ROOT, 'data', '.session-secret');
  fs.mkdirSync(path.dirname(secretFile), { recursive: true });
  if (!fs.existsSync(secretFile)) {
    fs.writeFileSync(secretFile, require('node:crypto').randomBytes(48).toString('hex'), { mode: 0o600 });
  }
  config.web.sessionSecret = fs.readFileSync(secretFile, 'utf8').trim();
  console.warn('[ASPHODEL DESTEK] SESSION_SECRET .env icinde yok; yerel dosyadan uretildi.');
}

module.exports = config;
