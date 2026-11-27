/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Diger ASPHODEL botlarindaki gibi dosya tabanli bakim modu.
 * maintenance.flag dosyasi varsa bot cevrimici kalir, durum mesaji
 * "Bakım modunda ⚙️" olur ve komut/etkilesimler yanit vermez.
 */
const FLAG_PATH = path.resolve(__dirname, '..', '..', 'maintenance.flag');

function isMaintenance() {
  try {
    return fs.existsSync(FLAG_PATH);
  } catch {
    return false;
  }
}

function setMaintenance(active) {
  if (active) fs.writeFileSync(FLAG_PATH, new Date().toISOString(), 'utf8');
  else if (fs.existsSync(FLAG_PATH)) fs.unlinkSync(FLAG_PATH);
  return isMaintenance();
}

module.exports = { isMaintenance, setMaintenance, FLAG_PATH };
