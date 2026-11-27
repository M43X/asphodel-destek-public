/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const { CATEGORIES } = require('../config/constants');

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function truncate(value, max = 96) {
  const text = String(value || '').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function fmtDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('tr-TR');
}

function fmtClock() {
  return new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

function initials(value) {
  const text = String(value || '?').trim();
  return text ? text.slice(0, 1).toLocaleUpperCase('tr-TR') : '?';
}

function statusIcon(status) {
  return { acik: '●', ustlenen: '◐', cozuldu: '✓', reddedildi: '✕' }[status] || '•';
}

function statusBadge(ticket) {
  const status = String(ticket.status || '');
  const label = ticket.status_label || status || '—';
  return `<span class="badge badge-${esc(status)}"><i>${statusIcon(status)}</i>${esc(label)}</span>`;
}

function priorityPill(label) {
  const text = String(label || '—');
  const tone = /aci|acil|high|yüksek/i.test(text) ? 'high'
    : /düşük|low/i.test(text) ? 'low' : 'normal';
  return `<span class="priority-pill priority-${tone}">${esc(text)}</span>`;
}

function actionPill(action) {
  const raw = String(action || '—');
  const labels = {
    create: 'create', claim: 'claim', resolve: 'resolve', reject: 'reject',
    message: 'message', notification: 'notification', setup: 'setup', permission: 'permission',
  };
  return `<span class="action-pill action-${esc(raw)}">${esc(labels[raw] || raw)}</span>`;
}

function layout({ title, content, user = null, csrf = '', active = '' }) {
  const navItems = [
    `<a class="nav-link ${active === 'panel' ? 'active' : ''}" href="/"><span class="nav-ico">◈</span>Canlı Panel</a>`,
    `<a class="nav-link ${active === 'logs' ? 'active' : ''}" href="/loglar"><span class="nav-ico">≡</span>Loglar</a>`,
  ];
  const userArea = user
    ? `<div class="user-chip">
         <span class="user-avatar">${esc(initials(user.username))}</span>
         <span class="user-meta"><strong>${esc(user.username || 'monitor')}</strong><small>İzleyici</small></span>
       </div>
       <form method="post" action="/cikis" class="logout-form">
         <input type="hidden" name="_csrf" value="${esc(csrf)}">
         <button class="nav-logout" type="submit" aria-label="Çıkış" title="Çıkış">↪</button>
       </form>`
    : '<a class="btn small ghost" href="/giris">Panel Girişi</a>';

  return `<!doctype html>
<html lang="tr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <meta name="theme-color" content="#0a1014">
  <title>${esc(title)} • ASPHODEL DESTEK</title>
  <link rel="icon" href="/assets/asphodel-logo.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/assets/style.css">
</head>
<body class="page-${esc(active || 'guest')}">
  <div class="ambient" aria-hidden="true"></div>
  <div class="container">
    <header class="topbar">
      <a class="brand" href="/">
        <img src="/assets/asphodel-logo.svg" alt="ASPHODEL">
        <span>ASPHODEL DESTEK<small>İZLEME KONSOLU</small></span>
      </a>
      <nav class="nav">${navItems.join('')}${userArea}</nav>
    </header>
    <main>${content}</main>
    <footer>© ${new Date().getFullYear()} ASPHODEL DESTEK • Salt okunur izleme konsolu • Designed By STA</footer>
  </div>
</body>
</html>`;
}

function loginPage({ error = '', csrf = '' } = {}) {
  const content = `
  <section class="login-shell">
    <div class="login-art">
      <span class="art-badge">ASPHODEL / DESTEK</span>
      <h2>Talepleri tek ekrandan izle.</h2>
      <p>MicUp destek kanalından gelen talepler, durum geçişleri ve tüm işlem kayıtları tek bir konsolda.</p>
      <ul class="feature-list">
        <li><span>◆</span> Gelen talepler anında listelenir</li>
        <li><span>◆</span> Durum ve kategori filtreleri</li>
        <li><span>◆</span> Detaylı işlem ve kanal logları</li>
      </ul>
      <div class="art-orbit" aria-hidden="true"><span></span><span></span><span></span></div>
    </div>
    <section class="card login-card">
      <div class="form-head">
        <span class="form-icon">🔐</span>
        <div><span class="eyebrow">Güvenli erişim</span><h1>İzleme Paneli Girişi</h1></div>
      </div>
      ${error ? `<div class="alert error">${esc(error)}</div>` : ''}
      <p class="muted">Bu panel yalnızca gelen talepleri ve işlem loglarını gösterir. Talep oluşturma web üzerinden kapalıdır.</p>
      <form method="post" action="/giris" class="stack">
        <input type="hidden" name="_csrf" value="${esc(csrf)}">
        <div class="form-group"><label for="kullanici">Kullanıcı</label><input id="kullanici" name="kullanici" autocomplete="username" required></div>
        <div class="form-group"><label for="sifre">Şifre</label><input id="sifre" name="sifre" type="password" autocomplete="current-password" required></div>
        <button class="btn primary block" type="submit">Panele Gir <span>→</span></button>
      </form>
    </section>
  </section>`;
  return layout({ title: 'Panel Girişi', content });
}

function summaryCards(summary = {}) {
  const rows = [
    { label: 'Toplam Talep', value: summary.total || 0, icon: '◇', tone: 'all', foot: 'Tüm kayıtlar' },
    { label: 'Açık', value: summary.open || 0, icon: '●', tone: 'open', foot: 'Bekleyen talepler' },
    { label: 'Üstlenen', value: summary.claimed || 0, icon: '◐', tone: 'claimed', foot: 'İşlemde' },
    { label: 'Çözülen', value: summary.resolved || 0, icon: '✓', tone: 'resolved', foot: 'Tamamlanan' },
    { label: 'Reddedilen', value: summary.rejected || 0, icon: '✕', tone: 'rejected', foot: 'Kapatılan' },
  ];
  return `<div class="stat-grid">${rows.map((row) => `
    <div class="stat-card" data-tone="${row.tone}">
      <div class="stat-top"><span class="stat-icon">${row.icon}</span><span class="stat-spark"></span></div>
      <div class="stat-value">${esc(row.value)}</div>
      <div class="stat-label">${esc(row.label)}</div>
      <div class="stat-foot">${esc(row.foot)}</div>
    </div>`).join('')}</div>`;
}

function ticketTable(items) {
  if (!items.length) {
    return `<div class="empty-state">
      <span class="empty-icon">◇</span>
      <strong>Gelen talep bulunmuyor.</strong>
      <span>MicUp destek kanalından yeni bir talep açıldığında burada görünecek.</span>
    </div>`;
  }
  return `<div class="table-wrap"><table class="data-table">
    <thead><tr>
      <th>Talep No</th><th>Kategori / Açıklama</th><th>Öncelik</th><th>Durum</th>
      <th>Sahip</th><th>Oluşturulma</th><th>Son İşlem</th><th></th>
    </tr></thead>
    <tbody>${items.map((ticket) => `<tr>
      <td class="mono strong">${esc(ticket.number)}</td>
      <td>
        <div class="cell-title">${esc(ticket.category_label)}</div>
        <div class="cell-sub">${esc(truncate(ticket.description))}</div>
      </td>
      <td>${priorityPill(ticket.priority_label)}</td>
      <td>${statusBadge(ticket)}</td>
      <td><div class="user-cell"><span class="mini-avatar">${esc(initials(ticket.owner_username || ticket.owner_id))}</span><span>${esc(ticket.owner_username || ticket.owner_id || '—')}</span></div></td>
      <td class="muted nowrap">${esc(fmtDate(ticket.created_at))}</td>
      <td class="muted nowrap">${esc(fmtDate(ticket.updated_at))}</td>
      <td><a class="row-link" href="/talep-detay/${encodeURIComponent(ticket.number)}">Detay <span>→</span></a></td>
    </tr>`).join('')}</tbody>
  </table></div>`;
}

function logTable(rows, { compact = false } = {}) {
  if (!rows.length) {
    return `<div class="empty-state small-empty"><span class="empty-icon">≡</span><strong>Log kaydı yok.</strong></div>`;
  }
  return `<div class="table-wrap"><table class="data-table">
    <thead><tr>
      <th>Tarih</th><th>İşlem</th><th>Talep</th><th>Yapan</th><th>Önce</th><th>Sonra</th>${compact ? '' : '<th>Detay</th>'}
    </tr></thead>
    <tbody>${rows.map((row) => `<tr>
      <td class="muted nowrap">${esc(fmtDate(row.created_at))}</td>
      <td>${actionPill(row.action)}</td>
      <td class="mono">${row.ticket_number ? `<a class="log-ticket" href="/talep-detay/${encodeURIComponent(row.ticket_number)}">${esc(row.ticket_number)}</a>` : '<span class="muted">—</span>'}</td>
      <td>${esc(row.actor_username || row.actor_id || '—')}</td>
      <td class="muted">${esc(row.previous_value || '—')}</td>
      <td class="muted">${esc(row.new_value || '—')}</td>
      ${compact ? '' : `<td class="detail-cell">${esc(truncate(row.details, 160))}</td>`}
    </tr>`).join('')}</tbody>
  </table></div>`;
}

function sideOverview(summary) {
  const total = Math.max(Number(summary.total) || 0, 1);
  const rows = [
    ['Açık', summary.open || 0, 'open'],
    ['Üstlenen', summary.claimed || 0, 'claimed'],
    ['Çözülen', summary.resolved || 0, 'resolved'],
    ['Reddedilen', summary.rejected || 0, 'rejected'],
  ];
  return `<section class="panel side-card">
    <div class="panel-head"><div><h2>Durum Dağılımı</h2><p class="muted">Talep durumlarının özeti</p></div></div>
    <div class="progress-list">${rows.map(([label, value, tone]) => {
      const percent = Math.round((Number(value) / total) * 100);
      return `<div class="progress-row">
        <span>${esc(label)}</span>
        <span class="progress-track"><span class="progress-fill progress-${tone}" style="width:${percent}%"></span></span>
        <strong>${esc(value)}</strong>
      </div>`;
    }).join('')}</div>
  </section>`;
}

function monitorPage({ summary, items, total, logs, categories, filters, user, csrf }) {
  const statusOptions = ['acik', 'ustlenen', 'cozuldu', 'reddedildi'];
  const labels = { acik: 'Açık', ustlenen: 'Üstlenen', cozuldu: 'Çözüldü', reddedildi: 'Reddedildi' };
  const content = `
  <section class="page-head">
    <div>
      <div class="eyebrow">Salt okunur izleme</div>
      <h1>📡 Canlı Talep Paneli</h1>
      <p>Talepler yalnızca MicUp destek kanalından gelir. Bu ekran salt okunur.</p>
    </div>
    <div class="head-actions">
      <span class="live-pill"><i></i>Canlı</span>
      <span class="refresh-time">Son yenileme ${fmtClock()}</span>
      <a class="btn small ghost" href="">↻ Yenile</a>
    </div>
  </section>

  ${summaryCards(summary)}

  <div class="dashboard">
    <div class="main-col">
      <section class="panel">
        <div class="panel-head">
          <div><h2>Gelen Talepler</h2><p class="muted">Kanal üzerinden açılan tüm talepler</p></div>
          <span class="count-chip">${esc(total)}</span>
        </div>
        <form class="filter-bar" method="get" action="/">
          <label class="search-field"><span>⌕</span><input type="text" name="q" placeholder="Talep no, kullanıcı veya açıklama ara" value="${esc(filters.q || '')}"></label>
          <select name="durum" class="field"><option value="">Tüm durumlar</option>${statusOptions.map((s) => `<option value="${s}" ${filters.status === s ? 'selected' : ''}>${labels[s]}</option>`).join('')}</select>
          <select name="kategori" class="field"><option value="">Tüm kategoriler</option>${categories.map((c) => `<option value="${esc(c.key)}" ${filters.category === c.key ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select>
          <button class="btn small neutral" type="submit">Filtrele</button>
        </form>
        ${ticketTable(items)}
        <div class="panel-foot"><span>${esc(total)} talep bulundu</span><span>En fazla 100 kayıt gösterilir</span></div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div><h2>Son İşlem Logları</h2><p class="muted">Talep hareketlerinin son kayıtları</p></div>
          <a class="text-link" href="/loglar">Tümünü Gör →</a>
        </div>
        ${logTable(logs, { compact: true })}
      </section>
    </div>

    <aside class="side-col">
      ${sideOverview(summary)}
      <section class="panel side-card">
        <div class="panel-head"><div><h2>Kısayollar</h2><p class="muted">Hızlı erişim</p></div></div>
        <div class="quick-links">
          <a class="quick-link" href="/loglar"><span class="quick-ico violet">≡</span><span><strong>Tüm Loglar</strong><small>İşlem geçmişini aç</small></span><b>→</b></a>
          <a class="quick-link" href="/"><span class="quick-ico cyan">◈</span><span><strong>Canlı Panel</strong><small>Gelen taleplere dön</small></span><b>→</b></a>
        </div>
        <div class="note-box"><span>i</span><p>Web üzerinden talep oluşturma kapalı. Talepler yalnızca bot kanalından açılır.</p></div>
      </section>
    </aside>
  </div>`;
  return layout({ title: 'Canlı Panel', content, user, csrf, active: 'panel' });
}

function monitorLogsPage({ logs, filters, user, csrf }) {
  const content = `
  <section class="page-head">
    <div>
      <div class="eyebrow">Denetim kaydı</div>
      <h1>🧾 İşlem Logları</h1>
      <p>Bot ve yetkililerin talep işlemleri.</p>
    </div>
    <div class="head-actions"><span class="live-pill violet"><i></i>${esc(logs.length)} kayıt</span></div>
  </section>

  <section class="panel">
    <div class="panel-head">
      <div><h2>Tüm Hareketler</h2><p class="muted">Yeni işlemler üstte gösterilir</p></div>
    </div>
    <form class="filter-bar" method="get" action="/loglar">
      <label class="search-field"><span>⌕</span><input type="text" name="q" placeholder="İşlem, talep no veya kullanıcı ara" value="${esc(filters.q || '')}"></label>
      <button class="btn small neutral" type="submit">Filtrele</button>
      <a class="btn small ghost" href="/loglar">Temizle</a>
    </form>
    ${logTable(logs)}
    <div class="panel-foot"><span>${esc(logs.length)} kayıt gösteriliyor</span><span>En fazla 200 kayıt</span></div>
  </section>`;
  return layout({ title: 'Loglar', content, user, csrf, active: 'logs' });
}

function infoItem(label, value) {
  return `<div class="info-item"><dt>${esc(label)}</dt><dd>${esc(value || '—')}</dd></div>`;
}

function monitorDetailPage({ ticket, logs, user, csrf }) {
  const history = ticket.history || [];
  const messages = ticket.case_messages || [];
  const content = `
  <section class="page-head">
    <div>
      <div class="eyebrow">Talep detayı</div>
      <h1 class="mono">${esc(ticket.number)}</h1>
      <div class="detail-badges">${statusBadge(ticket)}${priorityPill(ticket.priority_label)}<span class="meta-chip">${esc(ticket.category_label)}</span></div>
    </div>
    <a class="btn small ghost" href="/">← Canlı Panele Dön</a>
  </section>

  <div class="detail-grid">
    <section class="panel">
      <div class="panel-head"><div><h2>Talep Bilgileri</h2><p class="muted">Kayıtlı talep bilgileri</p></div></div>
      <dl class="info-grid">
        ${infoItem('Talep Sahibi', ticket.owner_username || ticket.owner_id)}
        ${infoItem('Üstlenen', ticket.claimed_by_username || ticket.claimed_by)}
        ${infoItem('Son İşlem Yapan', ticket.last_actor_username)}
        ${infoItem('Oluşturulma', fmtDate(ticket.created_at))}
        ${infoItem('Son Güncelleme', fmtDate(ticket.updated_at))}
        ${infoItem('Özel Kanal', ticket.case_channel_id)}
      </dl>
    </section>
    <section class="panel description-panel">
      <div class="panel-head"><div><h2>Açıklama</h2><p class="muted">Kullanıcının ilettiği talep metni</p></div></div>
      <div class="description-box">${esc(ticket.description || '')}</div>
    </section>
  </div>

  <section class="panel mt">
    <div class="panel-head"><div><h2>Talep Geçmişi</h2><p class="muted">Durum ve işlem geçmişi</p></div><span class="count-chip">${history.length}</span></div>
    <ul class="timeline">${history.length ? history.map((item) => `<li>
      <div class="timeline-card">
        <div class="timeline-head"><span class="timeline-action">${esc(item.action)}</span><span class="timeline-actor">${esc(item.actor_username || item.actor_id || 'sistem')}</span></div>
        <div class="timeline-meta">${esc(item.previous_status || '—')} → ${esc(item.new_status || '—')} · ${esc(fmtDate(item.created_at))}</div>
        ${item.details ? `<div class="timeline-detail">${esc(truncate(item.details, 260))}</div>` : ''}
      </div>
    </li>`).join('') : '<li class="muted">Geçmiş kaydı yok.</li>'}</ul>
  </section>

  ${messages.length ? `<section class="panel mt">
    <div class="panel-head"><div><h2>Özel Kanal Sohbeti</h2><p class="muted">Talep kanalındaki mesajlar</p></div><span class="count-chip">${messages.length}</span></div>
    <ul class="timeline">${messages.map((item) => `<li>
      <div class="timeline-card">
        <div class="timeline-head"><span class="timeline-action">${esc(item.author_username || item.author_id || 'sistem')}</span><span class="timeline-meta">${esc(fmtDate(item.created_at))}</span></div>
        <div class="timeline-detail">${esc(item.content || '').replace(/\n/g, '<br>')}</div>
      </div>
    </li>`).join('')}</ul>
  </section>` : ''}

  <section class="panel mt">
    <div class="panel-head"><div><h2>İşlem Logları</h2><p class="muted">Bu talebe ait denetim kayıtları</p></div></div>
    ${logTable(logs)}
  </section>`;
  return layout({ title: ticket.number, content, user, csrf, active: 'panel' });
}

function errorPage(message, user = null, csrf = '') {
  const content = `<section class="card error-card">
    <span class="error-icon">!</span>
    <h1>Bir sorun oluştu</h1>
    <div class="alert error">${esc(message)}</div>
    <a class="btn neutral small mt" href="/">Canlı Panele Dön</a>
  </section>`;
  return layout({ title: 'Hata', content, user, csrf });
}

module.exports = {
  esc, layout, loginPage, monitorPage, monitorLogsPage, monitorDetailPage, errorPage,
};
