/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const config = require('../src/config/settings');
const { Database } = require('../src/db/database');

const db = new Database(config.database.path);
console.log('ASPHODEL DESTEK veritabanı hazır:', config.database.path);
console.log('Kategoriler:', db.getCategories(true).length);
console.log('Öncelikler:', db.getPriorities().length);
console.log('Durumlar:', db.getStatuses().length);
console.log('Ayarlar:', Object.keys(db.getSettings()).length);
db.close();
