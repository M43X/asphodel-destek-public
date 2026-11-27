/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const { now } = require('../db/database');

const HIERARCHY = { user: 0, staff: 1, admin: 2, owner: 3 };

/**
 * Yetkilendirme servisi.
 *
 * Kural:
 * - owner/admin: tum talepleri gorur ve yonetir, ayarlar/loglar/istatistikler/roler erisir.
 * - staff: yalnizca kendisine atanan kategorilerdeki talepleri gorur ve yonetir.
 * - user: yalnizca kendi taleplerini gorur.
 *
 * Yonetici kimlikleri .env'den, DB staff tablosundan ve (gateway ile senkronize edilen)
 * kullanici rolleri uzerinden dogrulanir; istemci tarafi veri asla guvenilir kabul edilmez.
 */
class PermissionService {
  constructor(db, config) {
    this.db = db;
    this.config = config;
    // MicUp istemcisi baglandiktan sonra sunucu sahibini REST'ten okumak icin
    // enjekte edilir. Slash/prefix komutlari bu kontrolu kullanir.
    this.guildOwnerResolver = null;
  }

  levelOf(user) {
    return HIERARCHY[this.roleOf(user)] || 0;
  }

  roleOf(user) {
    if (!user || !user.id) return 'user';
    const id = String(user.id);
    if (this.config.ownerIds.map(String).includes(id)) return 'owner';
    if (this.config.adminIds.map(String).includes(id)) return 'admin';

    const staffRow = this.db.get('SELECT role FROM staff WHERE user_id = ?', id);
    if (staffRow?.role === 'admin') return 'admin';
    if (staffRow?.role === 'staff') return 'staff';

    const roleIds = this.db.getUserRoles(id, this.config.guildId || '').concat(
      this.db.getUserRoles(id, ''),
    );
    const uniqueRoles = [...new Set(roleIds)];
    if (uniqueRoles.some((role) => this.config.adminRoleIds.map(String).includes(role))) return 'admin';
    if (uniqueRoles.some((role) => this.config.staffRoleIds.map(String).includes(role))) return 'staff';
    if (this.config.staffIds.map(String).includes(id)) return 'staff';
    return 'user';
  }

  isAdmin(user) {
    return this.levelOf(user) >= HIERARCHY.admin;
  }

  /** .env yoneticileri + komutun kullanildigi sunucunun sahibi. */
  async isGuildAdmin(user, guildId = '') {
    if (this.isAdmin(user)) return true;
    if (!user?.id || !guildId) return false;
    const ownerId = String(await this.guildOwnerResolver?.(guildId) || '');
    return Boolean(ownerId && ownerId === String(user.id));
  }

  isStaff(user) {
    return this.levelOf(user) >= HIERARCHY.staff;
  }

  getStaffCategories(userId) {
    const rows = this.db.all('SELECT category_key FROM staff_categories WHERE user_id = ?', String(userId));
    return rows.map((row) => row.category_key);
  }

  canManageCategory(user, categoryKey) {
    if (this.isAdmin(user)) return true;
    if (!this.isStaff(user)) return false;
    const assigned = this.getStaffCategories(user.id);
    if (!assigned.length) return false;
    return assigned.includes('*') || assigned.includes(String(categoryKey));
  }

  canViewTicket(user, ticket) {
    if (!user || !ticket) return false;
    if (this.isAdmin(user)) return true;
    if (String(ticket.owner_id) === String(user.id)) return true;
    return this.isStaff(user) && this.canManageCategory(user, ticket.category_key);
  }

  canManageTicket(user, ticket) {
    if (!user || !ticket) return false;
    if (this.isAdmin(user)) return true;
    return this.isStaff(user) && this.canManageCategory(user, ticket.category_key);
  }

  canAccessAdmin(user) {
    return this.isAdmin(user);
  }

  canAccessStaffPanel(user) {
    return this.isStaff(user);
  }

  setStaffRole(userId, role, actor) {
    if (!['admin', 'staff'].includes(role)) throw new Error('Geçersiz yetki rolü.');
    const stamp = now();
    this.db.run(`
      INSERT INTO staff (user_id, role, permissions, guild_id, added_by, created_at, updated_at)
      VALUES (?, ?, '[]', ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET role = excluded.role, guild_id = excluded.guild_id,
        added_by = excluded.added_by, updated_at = excluded.updated_at
    `, String(userId), role, String(this.config.guildId || ''), String(actor?.id || ''), stamp, stamp);
    this.db.addAudit({
      action: 'permission',
      actor,
      target: { id: String(userId) },
      previousValue: this.roleOf({ id: userId }),
      newValue: role,
      details: `Yetki rolü ${role} olarak ayarlandı.`,
    });
  }

  removeStaff(userId, actor) {
    const previous = this.roleOf({ id: userId });
    this.db.withTransaction(() => {
      this.db.run('DELETE FROM staff WHERE user_id = ?', String(userId));
      this.db.run('DELETE FROM staff_categories WHERE user_id = ?', String(userId));
    });
    this.db.addAudit({
      action: 'permission',
      actor,
      target: { id: String(userId) },
      previousValue: previous,
      newValue: 'user',
      details: 'Yetki kaldırıldı.',
    });
  }

  setStaffCategories(userId, categories, actor) {
    const clean = [...new Set((categories || []).map(String).filter(Boolean))];
    const validKeys = new Set(this.db.getCategories(true).map((row) => row.key));
    if (clean.some((key) => key !== '*' && !validKeys.has(key))) {
      throw new Error('Geçersiz kategori seçildi.');
    }
    const stamp = now();
    this.db.withTransaction(() => {
      this.db.run('DELETE FROM staff_categories WHERE user_id = ?', String(userId));
      const insert = this.db.prepare('INSERT INTO staff_categories (user_id, category_key, updated_at) VALUES (?, ?, ?)');
      for (const key of clean) insert.run(String(userId), key, stamp);
    });
    this.db.addAudit({
      action: 'permission',
      actor,
      target: { id: String(userId) },
      newValue: clean.join(',') || '(yok)',
      details: 'Yetkili kategori atamaları güncellendi.',
    });
  }

  listStaff() {
    const rows = this.db.all(`
      SELECT s.*, u.username, u.display_name FROM staff s
      LEFT JOIN users u ON u.id = s.user_id
      ORDER BY CASE s.role WHEN 'admin' THEN 0 ELSE 1 END, u.display_name, s.user_id
    `);
    return rows.map((row) => ({ ...row, categories: this.getStaffCategories(row.user_id) }));
  }
}

module.exports = { PermissionService, HIERARCHY };
