/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

class StatsService {
  constructor(db) {
    this.db = db;
  }

  summary() {
    const rows = this.db.all('SELECT status, COUNT(*) AS count FROM tickets GROUP BY status');
    const byStatus = Object.fromEntries(rows.map((row) => [row.status, row.count]));
    const total = rows.reduce((sum, row) => sum + row.count, 0);
    return {
      total,
      open: byStatus.acik || 0,
      claimed: byStatus.ustlenen || 0,
      resolved: byStatus.cozuldu || 0,
      rejected: byStatus.reddedildi || 0,
      byStatus,
    };
  }

  byStaff() {
    return this.db.all(`
      SELECT claimed_by AS userId, claimed_by_username AS username, COUNT(*) AS resolved
      FROM tickets WHERE status = 'cozuldu' AND claimed_by <> ''
      GROUP BY claimed_by ORDER BY resolved DESC LIMIT 50
    `);
  }

  byCategory() {
    const rows = this.db.all(`
      SELECT c.key, c.label, c.emoji, COUNT(t.id) AS count
      FROM categories c LEFT JOIN tickets t ON t.category_key = c.key
      GROUP BY c.key ORDER BY c.sort_order ASC
    `);
    const max = Math.max(1, ...rows.map((row) => row.count));
    return rows.map((row) => ({ ...row, percent: Math.round((row.count / max) * 100) }));
  }

  byPriority() {
    return this.db.all(`
      SELECT p.id, p.label, p.plain_label, COUNT(t.id) AS count
      FROM priorities p LEFT JOIN tickets t ON t.priority_id = p.id
      GROUP BY p.id ORDER BY p.rank ASC
    `);
  }

  daily(days = 14) {
    const limit = Math.min(Math.max(Number(days) || 14, 1), 90);
    const result = [];
    const rows = this.db.all(`
      SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS count
      FROM tickets WHERE created_at >= date('now', ?) GROUP BY day ORDER BY day ASC
    `, `-${limit} days`);
    const map = Object.fromEntries(rows.map((row) => [row.day, row.count]));
    for (let i = limit - 1; i >= 0; i--) {
      const date = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      result.push({ day: date, count: map[date] || 0 });
    }
    return result;
  }

  weekly(weeks = 8) {
    const daily = this.daily(weeks * 7);
    const result = [];
    for (let i = 0; i < weeks; i++) {
      const chunk = daily.slice(i * 7, i * 7 + 7);
      result.push({
        weekStart: chunk[0]?.day || '',
        weekEnd: chunk[chunk.length - 1]?.day || '',
        count: chunk.reduce((sum, item) => sum + item.count, 0),
      });
    }
    return result.reverse();
  }

  averageResolutionSeconds() {
    const row = this.db.get(`
      SELECT AVG((julianday(resolved_at) - julianday(created_at)) * 86400) AS avg
      FROM tickets WHERE resolved_at IS NOT NULL AND status = 'cozuldu'
    `);
    return Math.round(Number(row?.avg) || 0);
  }

  full() {
    const summary = this.summary();
    const avg = this.averageResolutionSeconds();
    return {
      summary,
      byStaff: this.byStaff(),
      categories: this.byCategory(),
      priorities: this.byPriority(),
      daily: this.daily(),
      weekly: this.weekly(),
      averageResolutionSeconds: avg,
      averageResolutionText: avg >= 3600
        ? `${(avg / 3600).toFixed(1)} saat`
        : avg >= 60 ? `${Math.round(avg / 60)} dakika` : `${avg} saniye`,
      generatedAt: new Date().toISOString(),
    };
  }
}

module.exports = { StatsService };
