/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

/**
 * Sunucuya özel (guild-scoped) yönetici slash komutları.
 * İsimler MicUp'ın küçük harf / rakam / tire kuralına uyar.
 */
const SETUP_COMMANDS = Object.freeze([
  {
    name: 'kurulum',
    type: 1,
    description: 'ASPHODEL DESTEK kanallarını, logları ve paneli bu sunucuda otomatik kurar.',
    default_member_permissions: '8', // Administrator
    dm_permission: false,
  },
  {
    name: 'kurulum-iptal',
    type: 1,
    description: 'ASPHODEL DESTEK kurulumunu iptal eder, oluşturulan kanalları kaldırır.',
    default_member_permissions: '8', // Administrator
    dm_permission: false,
  },
]);

module.exports = { SETUP_COMMANDS };
