/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const { setMaintenance, isMaintenance, FLAG_PATH } = require('../src/core/maintenance');

const arg = process.argv[2];
if (arg === 'on' || arg === 'ac') {
  setMaintenance(true);
  console.log(`Bakım modu AÇIK. Dosya: ${FLAG_PATH}`);
} else if (arg === 'off' || arg === 'kapat') {
  setMaintenance(false);
  console.log('Bakım modu KAPALI.');
} else {
  console.log(isMaintenance() ? 'Bakım modu: AÇIK' : 'Bakım modu: KAPALI');
  console.log(`Kullanim: node scripts/maintenance.js on|off`);
}
