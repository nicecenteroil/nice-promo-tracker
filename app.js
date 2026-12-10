import * as db from './db.js';

// ==========================================
// STATE MANAGEMENT & GLOBALS
// ==========================================
let currentTab = 'dashboard';
let currentRole = 'admin'; // 'admin' or 'dsr'
let uploadedReceiptBase64 = '';
let uploadedDeliveryPhotoBase64 = '';
let selectedDsrRate = 3; // default 3%
let selectedDsrId = ''; // selected DSR for DSR tab
let selectedModalDsrRate = 3; // default 3% for modal
let uploadedModalReceiptBase64 = ''; // base64 for modal receipt

// ==========================================
// DOM ELEMENT SELECTORS
// ==========================================
const sidebarNavItems = document.querySelectorAll('.nav-item');
const tabSections = document.querySelectorAll('.tab-content');
const pageTitleEl = document.getElementById('page-title');
const pageSubtitleEl = document.getElementById('page-subtitle');
const themeToggleBtn = document.getElementById('theme-toggle-btn');
const approvalBadge = document.getElementById('approval-badge');
const roleSelect = document.getElementById('role-select');

// ==========================================
// CORE APP INITIALIZATION
// ==========================================
document.addEventListener('DOMContentLoaded', async () => {
  db.initDB();
  db.onSyncStatusChange(updateCloudStatusUI);
  db.onAuthError(msg => showLogin(msg || 'ลิงก์หมดสิทธิ์ กรุณาเปิดจากลิงก์ที่ได้รับใหม่'));
  
  // Load User Theme Preference
  const savedTheme = localStorage.getItem('castrol_theme') || 'dark-theme';
  document.body.className = savedTheme;

  setupLoginListeners();

  // เข้าใช้ด้วยลิงก์รายคน (?k=token): เปิดลิงก์ครั้งแรก เครื่องจะจำไว้ ครั้งต่อไปเปิดเว็บได้เลย
  const freshToken = db.captureTokenFromUrl();
  if (freshToken || (db.getToken() && !db.getAuthRole())) {
    const res = await db.login();
    if (!res.ok) {
      showLogin(res.error);
      return;
    }
  }
  if (!db.getAuthRole()) {
    showLogin('');
    return;
  }
  await startApp();
});

// เริ่มแอปหลังเข้าสู่ระบบแล้ว
//   owner = ภูม/เฟิร์น (โหมดผู้ดูแล), sup = ดู/เบิกได้ทุกเขต, dsr = เฉพาะเขตตัวเอง
let appStarted = false;
async function startApp() {
  const stored = localStorage.getItem('castrol_active_role') || '';
  if (db.isOwner()) {
    currentRole = stored || 'admin';
  } else {
    const user = db.getAuthUser();
    const allowed = db.getAuthRole() === 'dsr' ? (user?.territories || []) : null;
    currentRole = stored && stored !== 'admin' && (!allowed || allowed.includes(stored)) ? stored : (allowed?.[0] || '');
  }
  hideLogin();
  populateRoleSelect();

  if (!appStarted) {
    setupEventListeners();
    appStarted = true;
  }
  applyRolePermissions(currentRole);
  updateApprovalBadgeCount();
  switchTab(currentTab);
  
  // Set default dates to today
  const today = new Date().toISOString().split('T')[0];
  const earnDateInput = document.getElementById('earn-date');
  const claimDateInput = document.getElementById('claim-date');
  if (earnDateInput) earnDateInput.value = today;
  if (claimDateInput) claimDateInput.value = today;

  // Initialize Lucide Icons
  if (window.lucide) {
    window.lucide.createIcons();
  }
  finishBoot();

  // Auto-sync from Google Sheets if Web App URL is configured
  if (db.getGasUrl()) {
    const res = await db.syncFromCloud();
    if (res.ok) {
      populateRoleSelect();
      applyRolePermissions(currentRole);
      refreshAllActiveViews();
    }
  } else {
    updateCloudStatusUI('offline', 'โหมดออฟไลน์ (Local Cache)');
  }
}

// ==========================================
// LOGIN (PIN) & เลือกเขต
// ==========================================
// เอาหน้าจอโหลดออก (หลังจัดเมนู/หน้าแรกตามสิทธิ์เสร็จ หรือเมื่อต้องแสดงหน้าเข้าสู่ระบบ)
function finishBoot() {
  document.documentElement.classList.remove('app-booting');
}

function showLogin(message) {
  finishBoot();
  const overlay = document.getElementById('login-overlay');
  if (!overlay) return;
  overlay.classList.add('active');
  document.getElementById('login-error').innerText = message || '';
}

function hideLogin() {
  document.getElementById('login-overlay')?.classList.remove('active');
}

function setupLoginListeners() {
  // วางลิงก์ที่ได้รับ (กรณีเปิดจากแอปที่ตัด ?k= ทิ้ง)
  document.getElementById('login-link-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('login-error');
    const input = document.getElementById('login-link-input');
    if (!db.setTokenManually(input.value)) {
      errEl.innerText = 'วางลิงก์ที่ได้รับก่อน';
      return;
    }
    input.value = '';
    errEl.innerText = 'กำลังตรวจสอบ...';
    const res = await db.login();
    if (!res.ok) {
      errEl.innerText = res.error;
      return;
    }
    errEl.innerText = '';
    localStorage.removeItem('castrol_active_role');
    await startApp();
  });

  document.getElementById('logout-btn')?.addEventListener('click', () => {
    if (!confirm('ออกจากระบบในเครื่องนี้? ครั้งต่อไปต้องเปิดจากลิงก์ที่ได้รับอีกครั้ง')) return;
    db.logout();
    localStorage.removeItem('castrol_active_role');
    location.reload();
  });
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function escapeAttr(str) {
  return escapeHtml(str);
}

function updateCloudStatusUI(state, message) {
  const dotEl = document.getElementById('cloud-status-dot');
  const textEl = document.getElementById('cloud-status-text');
  const lastSyncEl = document.getElementById('last-sync-info');

  if (textEl && message) {
    textEl.innerText = message;
  }
  if (dotEl) {
    if (state === 'synced') {
      dotEl.style.backgroundColor = 'var(--color-success)';
    } else if (state === 'syncing') {
      dotEl.style.backgroundColor = 'var(--color-warning)';
    } else if (state === 'error') {
      dotEl.style.backgroundColor = 'var(--color-danger)';
    } else {
      dotEl.style.backgroundColor = 'var(--text-muted)';
    }
  }
  if (lastSyncEl) {
    const lastSync = db.getLastSyncTime();
    lastSyncEl.innerText = lastSync
      ? `ซิงค์กับ Google Sheets ล่าสุดเมื่อ: ${new Date(lastSync).toLocaleString('th-TH')}`
      : 'ยังไม่ได้ซิงค์ข้อมูลกับ Google Sheets';
  }
}

// ตารางสรุปการซื้อ & ของแถมรายเดือน แยกกลุ่มสินค้า (ในหน้าสมุดบัญชีร้าน)
// แถว = กลุ่มสินค้า (แบ่งหมวด MCO/PCO/อื่นๆ), คอลัมน์ = เดือน, ช่อง = ซื้อ (ล.) + แถม (สีเขียว) บรรทัดเดียว
const SUMMARY_MCO_KEYS = new Set(['PW1_SUPERBIKE', 'PW1_ULTIMATE', 'PW1_REGULAR', 'ACTIV_REGULAR', 'ACTIV_ESSENTIAL', 'FMT_GO2T', 'FMT_MCO-ANCIL']);
const SUMMARY_PCO_KEYS = new Set(['EDGE', 'MAG_FS', 'MAG_PS', 'GTX_FS', 'GTX_PS', 'ENGINE_SHAMPOO', 'FMT_GTX', 'FMT_CT', 'FMT_VISCO 3000']);
const SUMMARY_SHORT_LABELS = {
  MAG_FS: 'Magnatec สังเคราะห์', MAG_PS: 'Magnatec กึ่งสังเคราะห์',
  SPECIALTY: 'Specialty', FMT_FREE: 'ของแถม/พรีเมียม', 'FMT_MCO-ANCIL': 'MCO อื่นๆ', FMT_GTX: 'GTX ทั่วไป'
};
const shortUnits = txt => String(txt || '')
  .replace(/ ลัง/g, ' ล.').replace(/ แกลลอน/g, ' กล.').replace(/ ถัง 18L/g, ' ถัง');

function renderSalesSummary(customerId) {
  const box = document.getElementById('sales-summary-container');
  if (!box) return;
  const rows = db.getSalesSummary(customerId);
  if (rows.length === 0) {
    box.innerHTML = '<p class="text-muted text-sm" style="padding: 12px;">ยังไม่มีข้อมูลการซื้อตั้งแต่ ต.ค. 69 (กดคำนวณโปรจาก sales_raw เพื่ออัปเดต)</p>';
    return;
  }
  const thMonth = { '01': 'ม.ค.', '02': 'ก.พ.', '03': 'มี.ค.', '04': 'เม.ย.', '05': 'พ.ค.', '06': 'มิ.ย.', '07': 'ก.ค.', '08': 'ส.ค.', '09': 'ก.ย.', '10': 'ต.ค.', '11': 'พ.ย.', '12': 'ธ.ค.' };
  const monthLabel = k => `${thMonth[k.slice(5, 7)] || k} ${String(Number(k.slice(0, 4)) + 543).slice(2)}`;
  const months = [...new Set(rows.map(r => r.periodKey))].sort();
  const groups = new Map();
  rows.forEach(r => {
    if (!groups.has(r.groupKey)) {
      const sec = SUMMARY_MCO_KEYS.has(r.groupKey) ? 'MCO' : SUMMARY_PCO_KEYS.has(r.groupKey) ? 'PCO' : 'อื่นๆ';
      groups.set(r.groupKey, { key: r.groupKey, label: SUMMARY_SHORT_LABELS[r.groupKey] || r.groupLabel, sec, order: Number(r.sortOrder ?? 99), cells: {} });
    }
    groups.get(r.groupKey).cells[r.periodKey] = r;
  });
  const fmtN = n => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
  const cellHtml = c => {
    if (!c) return '<span class="text-muted">·</span>';
    const buyParts = [];
    if (c.buyCases) buyParts.push(`${fmtN(c.buyCases)} ล.`);
    if (c.buyOther) buyParts.push(shortUnits(c.buyOther));
    const buy = buyParts.length ? `<span style="font-weight:600;">${buyParts.join(' + ')}</span>` : '';
    const foc = c.focText ? `<span class="text-success" style="font-size:11px; font-weight:600; margin-left:4px;">+${shortUnits(c.focText)}</span>` : '';
    return buy + foc || '<span class="text-muted">·</span>';
  };
  const td = 'text-align:center; padding:5px 6px; white-space:nowrap;';
  const secOrder = ['MCO', 'PCO', 'อื่นๆ'];
  const body = secOrder.map(sec => {
    const gs = [...groups.values()].filter(g => g.sec === sec)
      .sort((a, b) => a.order - b.order || String(a.label).localeCompare(String(b.label)));
    if (!gs.length) return '';
    return `<tr><td colspan="${months.length + 1}" style="background:var(--color-bg-muted, rgba(0,0,0,0.04)); font-size:11px; font-weight:600; color:var(--color-text-muted, #64748b); padding:3px 6px;">${sec}</td></tr>`
      + gs.map(g => `<tr>
          <td style="padding:5px 6px; white-space:nowrap;">${escapeHtml(g.label)}</td>
          ${months.map(m => `<td style="${td}">${cellHtml(g.cells[m])}</td>`).join('')}
        </tr>`).join('');
  }).join('');
  const monthCases = months.map(m => rows.filter(r => r.periodKey === m).reduce((s, r) => s + Number(r.buyCases || 0), 0));
  const monthTotals = months.map(m => rows.filter(r => r.periodKey === m).reduce((s, r) => s + Number(r.buyAmount || 0), 0));
  box.innerHTML = `
    <div style="display:flex; gap:14px; flex-wrap:wrap; font-size:12px; color:var(--color-text-muted, #64748b); margin-bottom:6px;">
      <span><b style="color:inherit;">3 ล.</b> = ซื้อ</span>
      <span class="text-success" style="font-weight:600;">+2 กป. = แถมไปแล้ว</span>
      <span>· = ไม่ได้ซื้อ</span>
    </div>
    <table class="data-table" style="font-size:13px;">
      <thead>
        <tr>
          <th style="padding:6px;">กลุ่มสินค้า</th>
          ${months.map(m => `<th style="text-align:center; padding:6px;">${monthLabel(m)}</th>`).join('')}
        </tr>
      </thead>
      <tbody>
        ${body}
        <tr>
          <td style="font-weight:700; padding:5px 6px;">รวมลัง</td>
          ${monthCases.map(t => `<td style="${td} font-weight:700;">${t ? fmtN(t) + ' ล.' : '·'}</td>`).join('')}
        </tr>
        <tr>
          <td style="font-weight:700; padding:5px 6px;">ยอดซื้อรวม</td>
          ${monthTotals.map(t => `<td style="${td} font-weight:700;">${fmtN(Math.round(t))} ฿</td>`).join('')}
        </tr>
      </tbody>
    </table>`;
}

// ==========================================
// ร้านสะสมของฉัน (ทีมขาย) — เลือกร้านที่จะใช้เงินสะสมซื้อของให้ลูกค้า
// การเลือกร้านไม่มีผลต่อการคำนวณเงินสะสม (คำนวณให้ทุกร้านอยู่แล้ว) มีผลแค่การแสดงผลและปุ่มเบิก
// ==========================================
function enrollBadge(c) {
  const en = db.getActiveEnrollment(c.id);
  if (!en) return '';
  const who = db.getDSRs().find(d => String(d.id) === String(en.dsrId))?.name || en.dsrId || '';
  const wish = en.wishItem ? ` • ${escapeHtml(en.wishItem)}${en.targetAmount ? ` ${Number(en.targetAmount).toLocaleString('th-TH')} ฿` : ''}` : '';
  return ` <span class="status-tag approved" title="เลือกสะสมโดย ${escapeAttr(who)}" style="font-size: 10px; padding: 1px 4px; margin-left: 4px;">สะสม${wish}</span>`;
}

function renderMyShops() {
  const listEl = document.getElementById('my-shops-list');
  const summaryEl = document.getElementById('my-shops-summary');
  if (!listEl) return;
  const q = (document.getElementById('my-shops-search-input')?.value || '').trim().toLowerCase();
  const customers = new Map(db.getCustomers().map(c => [String(c.id), c]));
  const mine = db.getEnrollments()
    .map(en => ({ en, c: customers.get(String(en.customerId)) }))
    .filter(x => x.c && String(x.c.dsrId) === String(currentRole))
    .filter(x => !q || x.c.name.toLowerCase().includes(q) || String(x.c.id).toLowerCase().includes(q));

  let totalBalance = 0;
  let totalPending = 0;
  const cards = mine.map(({ en, c }) => {
    const st = db.getCustomerStats(c.id);
    totalBalance += st.remaining;
    totalPending += st.pendingClaim;
    const target = Number(en.targetAmount || 0);
    const pct = target > 0 ? Math.max(0, Math.min(100, Math.round(st.availableToClaim / target * 100))) : 0;
    const balClass = st.availableToClaim < 0 ? 'text-danger' : 'text-primary';
    const open = expandedShopId === String(c.id);
    return `
      <div class="shop-row${open ? ' is-open' : ''}">
        <button type="button" class="shop-row-head" onclick="toggleShopRow('${escapeAttr(c.id)}')">
          <span class="shop-row-main">
            <span class="shop-name">${escapeHtml(c.name)}${goDeepBadge(c)}</span>
            <span class="text-muted text-xs">${escapeHtml(c.id)} • ${escapeHtml(c.province || '')}${en.wishItem ? ` • 🎯 ${escapeHtml(en.wishItem)}` : ''}</span>
          </span>
          <span class="shop-row-amt ${balClass}">${st.availableToClaim.toLocaleString('th-TH')} ฿</span>
        </button>
        ${open ? `
        <div class="shop-row-body">
          <div class="shop-kv"><span>ยอดที่ยังเบิกได้</span><b class="${balClass}">${st.availableToClaim.toLocaleString('th-TH')} ฿</b></div>
          ${st.pendingClaim ? `<div class="shop-kv"><span>รออนุมัติ</span><span class="text-warning">${st.pendingClaim.toLocaleString('th-TH')} ฿</span></div>` : ''}
          ${st.projected ? `<div class="shop-kv"><span>คาดการณ์ Q4 (ยังเบิกไม่ได้)</span><span>${st.projected.toLocaleString('th-TH')} ฿</span></div>` : ''}
          ${en.wishItem || target ? `
            <div class="shop-kv"><span>🎯 ${escapeHtml(en.wishItem || 'เป้าหมาย')}</span><span>${target ? `${target.toLocaleString('th-TH')} ฿ (${pct}%)` : ''}</span></div>
            ${target ? `<div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>` : ''}` : ''}
          <div class="card-actions">
            <button class="btn btn-sm btn-primary" style="background-color: var(--color-info); border-color: var(--color-info);" onclick="openClaimModal('${escapeAttr(c.id)}')">
              <i data-lucide="gift" style="width:12px;height:12px;"></i> เบิกของแถม
            </button>
            <button class="btn btn-sm btn-secondary" onclick="openLedger('${escapeAttr(c.id)}')">
              <i data-lucide="book-open" style="width:12px;height:12px;"></i> สมุดบัญชี
            </button>
            <button class="btn btn-sm btn-secondary" onclick="openEnrollModal('${escapeAttr(en.id)}')">
              <i data-lucide="pencil" style="width:12px;height:12px;"></i> แก้ไข
            </button>
          </div>
        </div>` : ''}
      </div>`;
  });

  listEl.innerHTML = cards.length
    ? cards.join('')
    : `<div class="empty-my-shops">${q ? 'ไม่พบร้านที่ค้นหา' : 'ยังไม่มีร้านสะสม<br>กด <b>เพิ่มร้านสะสม</b> แล้วพิมพ์รหัสหรือชื่อร้านในเขตของคุณ'}</div>`;

  if (summaryEl) {
    summaryEl.innerHTML = `
      <div class="summary-chip"><span class="lbl">ร้านสะสม</span><span class="val">${mine.length} ร้าน</span></div>
      <div class="summary-chip"><span class="lbl">ยอดคงเหลือรวม</span><span class="val">${Math.round(totalBalance).toLocaleString('th-TH')} ฿</span></div>
      <div class="summary-chip"><span class="lbl">รออนุมัติ</span><span class="val text-warning">${Math.round(totalPending).toLocaleString('th-TH')} ฿</span></div>`;
  }

  if (window.lucide) window.lucide.createIcons();
}


// ร้านที่กางรายละเอียดอยู่ในหน้าร้านสะสม (กางได้ทีละร้าน)
let expandedShopId = '';

window.toggleShopRow = function(customerId) {
  expandedShopId = expandedShopId === String(customerId) ? '' : String(customerId);
  renderMyShops();
};

// ของแถมที่ต้องส่งมอบ (เขตนี้): รอส่งมอบ + ที่ส่งมอบแล้วภายใน N วัน
function renderMyDeliveries() {
  const pendingEl = document.getElementById('my-shops-pending-deliveries');
  if (!pendingEl) return;
  const customers = new Map(db.getCustomers().map(c => [String(c.id), c]));
  const mineClaim = t => t.type === 'claim' && String(customers.get(String(t.customerId))?.dsrId) === String(currentRole);
  const all = db.getTransactions().filter(mineClaim);
  const pend = all.filter(t => t.status === 'approved_delivery')
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const cutoff = new Date(Date.now() - DELIVERED_VISIBLE_DAYS * 86400000).toISOString().slice(0, 10);
  const done = all.filter(t => t.status === 'delivered' && String(t.deliveryDate || '') >= cutoff)
    .sort((a, b) => String(b.deliveryDate).localeCompare(String(a.deliveryDate)));

  const line = (t, right) => `
    <div class="delivery-row">
      <div><strong>${escapeHtml(customers.get(String(t.customerId))?.name || t.customerId)}</strong><br>
        <span class="text-muted text-xs">${escapeHtml(t.description || '')} • ${Number(t.promoVal || 0).toLocaleString('th-TH')} ฿</span></div>
      ${right}
    </div>`;

  let html = pend.length
    ? pend.map(t => line(t, `<button class="btn btn-sm btn-success" onclick="openDeliveryModal('${escapeAttr(t.id)}')"><i data-lucide="camera" style="width:12px;height:12px;"></i> รอส่งมอบ</button>`)).join('')
    : '<p class="text-muted text-sm">ไม่มีของรอส่งมอบ</p>';

  if (done.length) {
    html += `<div class="delivery-divider">ส่งมอบแล้ว (${DELIVERED_VISIBLE_DAYS} วันล่าสุด)</div>`
      + done.map(t => line(t, `<div class="delivery-done">${deliveredTag(t)}${t.deliveryDate ? `<span class="text-muted text-xs">${formatThaiDate(t.deliveryDate)}</span>` : ''}</div>`)).join('');
  }
  pendingEl.innerHTML = html;
  if (window.lucide) window.lucide.createIcons();
}

function myPendingDeliveryCount() {
  const customers = new Map(db.getCustomers().map(c => [String(c.id), c]));
  return db.getTransactions().filter(t => t.type === 'claim' && t.status === 'approved_delivery'
    && String(customers.get(String(t.customerId))?.dsrId) === String(currentRole)).length;
}

function updateDeliveriesBadgeCount() {
  const badge = document.getElementById('deliveries-badge');
  if (!badge) return;
  const n = myPendingDeliveryCount();
  badge.style.display = n > 0 ? 'inline-block' : 'none';
  badge.innerText = n;
}

window.openEnrollModal = function(editId) {
  const form = document.getElementById('enroll-form');
  form.reset();
  document.getElementById('enroll-edit-id').value = editId || '';
  document.getElementById('enroll-customer-id').value = '';
  document.getElementById('enroll-search-results').innerHTML = '';
  const info = document.getElementById('enroll-selected-info');
  info.style.display = 'none';
  const searchGroup = document.getElementById('enroll-search-group');
  if (editId) {
    const en = db.getEnrollments().find(e => e.id === editId);
    if (!en) return;
    document.getElementById('enroll-modal-title').innerText = 'แก้ไขร้านสะสม';
    document.getElementById('enroll-modal-sub').innerText = 'แก้ของที่ลูกค้าอยากได้ และราคาโดยประมาณ';
    searchGroup.style.display = 'none';
    selectEnrollCustomer(en.customerId);
    document.getElementById('enroll-wish-input').value = en.wishItem || '';
    document.getElementById('enroll-target-input').value = en.targetAmount || '';
  } else {
    document.getElementById('enroll-modal-title').innerText = 'เพิ่มร้านสะสม';
    document.getElementById('enroll-modal-sub').innerText = 'ค้นหาร้านในเขตของคุณ ด้วยรหัสหรือชื่อร้าน';
    searchGroup.style.display = 'block';
  }
  openModal('enroll-modal');
  if (!editId) setTimeout(() => document.getElementById('enroll-search-input')?.focus(), 50);
};

function renderEnrollSearch() {
  const q = (document.getElementById('enroll-search-input')?.value || '').trim().toLowerCase();
  const box = document.getElementById('enroll-search-results');
  if (!q) {
    box.innerHTML = '';
    return;
  }
  const enrolled = new Set(db.getEnrollments().map(e => String(e.customerId)));
  const results = db.getCustomers()
    .filter(c => String(c.dsrId) === String(currentRole))
    .filter(c => c.name.toLowerCase().includes(q) || String(c.id).toLowerCase().includes(q))
    .slice(0, 15);
  box.innerHTML = results.length
    ? results.map(c => {
        const st = db.getCustomerStats(c.id);
        const already = enrolled.has(String(c.id));
        return `<button type="button" class="enroll-result" ${already ? 'disabled style="opacity:0.5;cursor:not-allowed;"' : ''} onclick="selectEnrollCustomer('${escapeAttr(c.id)}')">
          <span><strong>${escapeHtml(c.name)}</strong><br><span class="text-muted text-xs">${escapeHtml(c.id)} • ${escapeHtml(c.province || '')}${already ? ' • อยู่ในรายการแล้ว' : ''}</span></span>
          <span class="${st.remaining < 0 ? 'text-danger' : 'text-primary'}" style="font-weight:700; white-space:nowrap;">${st.remaining.toLocaleString('th-TH')} ฿</span>
        </button>`;
      }).join('')
    : '<p class="text-muted text-sm">ไม่พบร้านในเขตนี้</p>';
}

window.selectEnrollCustomer = function(customerId) {
  const c = db.getCustomers().find(x => String(x.id) === String(customerId));
  if (!c) return;
  const st = db.getCustomerStats(c.id);
  document.getElementById('enroll-customer-id').value = c.id;
  document.getElementById('enroll-search-results').innerHTML = '';
  const info = document.getElementById('enroll-selected-info');
  info.style.display = 'block';
  info.innerHTML = `<strong>${escapeHtml(c.name)}</strong> <span class="text-muted">(${escapeHtml(c.id)})</span><br>
    ยอดคงเหลือตอนนี้ <strong class="${st.remaining < 0 ? 'text-danger' : 'text-primary'}">${st.remaining.toLocaleString('th-TH')} ฿</strong>${st.projected ? ` • คาดการณ์ Q4 ${st.projected.toLocaleString('th-TH')} ฿` : ''}`;
};

function handleEnrollSubmit(e) {
  e.preventDefault();
  const editId = document.getElementById('enroll-edit-id').value;
  const customerId = document.getElementById('enroll-customer-id').value;
  const wishItem = document.getElementById('enroll-wish-input').value.trim();
  const targetAmount = Number(document.getElementById('enroll-target-input').value || 0);
  if (!customerId) {
    showToast('ยังไม่ได้เลือกร้าน', 'พิมพ์รหัสหรือชื่อร้าน แล้วกดเลือกจากรายการ', 'error');
    return;
  }
  if (editId) {
    db.updateEnrollment(editId, { wishItem, targetAmount });
    showToast('บันทึกแล้ว', 'แก้ไขร้านสะสมเรียบร้อย', 'success');
  } else {
    const c = db.getCustomers().find(x => String(x.id) === String(customerId));
    db.addEnrollment({ customerId, dsrId: c?.dsrId || currentRole, wishItem, targetAmount });
    showToast('เพิ่มร้านสะสมแล้ว', c?.name || customerId, 'success');
  }
  closeModal('enroll-modal');
  renderMyShops();
}

window.removeEnrollmentFromUI = function(id, name) {
  if (!confirm(`เอา "${name}" ออกจากร้านสะสม?\n(ร้านไม่ได้ถูกลบ เงินสะสมยังคำนวณต่อ เพิ่มกลับได้ภายหลัง)`)) return;
  db.removeEnrollment(id);
  showToast('เอาออกแล้ว', name, 'info');
  renderMyShops();
};

// ใส่จำนวนร้านในตัวเลือก ทุกร้าน / GO DEEP / ร้านปกติ
function updateProgramFilterCounts(selectEl, custs) {
  if (!selectEl) return;
  const godeep = custs.filter(c => c.program === 'GODEEP').length;
  const labels = { '': `ทุกร้าน (${custs.length})`, GODEEP: `GO DEEP (${godeep})`, REGULAR: `ร้านปกติ (${custs.length - godeep})` };
  [...selectEl.options].forEach(o => {
    if (labels[o.value] !== undefined) o.textContent = labels[o.value];
  });
}

// ป้ายร้าน GO DEEP (ร้านใหม่ / ไม่ซื้อเกิน 3 เดือน) — AUTO = ระบบตรวจจากประวัติซื้อ, กำหนดเอง = คอลัมน์ goDeepOverride ในชีต Customers
function goDeepBadge(c) {
  if (c.program !== 'GODEEP') return '';
  const src = c.programSource === 'MANUAL' ? 'กำหนดเอง' : 'ระบบตรวจพบ';
  return ` <span class="status-tag pending" title="GO DEEP (${src})" style="font-size: 10px; padding: 1px 4px; margin-left: 4px;">GO DEEP</span>`;
}

// เติมรายชื่อ DSR ในตัวเลือกสิทธิ์ผู้ใช้จากข้อมูลขายจริง
function populateRoleSelect() {
  if (!roleSelect) return;
  const dsrs = db.getDSRs();
  if (currentRole !== 'admin' && dsrs.length > 0 && !dsrs.some(d => String(d.id) === currentRole)) {
    currentRole = db.isOwner() ? 'admin' : String(dsrs[0].id);
    localStorage.setItem('castrol_active_role', currentRole);
  }
  if (currentRole === 'admin' && !db.isOwner()) {
    currentRole = dsrs.length ? String(dsrs[0].id) : '';
  }
  const isAdminAuth = db.isOwner();
  roleSelect.innerHTML = (isAdminAuth ? '<option value="admin">ผู้ดูแลระบบ (Admin)</option>' : '') +
    dsrs.map(d => `<option value="${String(d.id).replace(/"/g, '&quot;')}">${isAdminAuth ? 'ดูแบบเซลล์: ' : ''}${d.name}</option>`).join('');
  const roleLabel = document.querySelector('label[for="role-select"]');
  if (roleLabel) roleLabel.innerHTML = `<i data-lucide="${isAdminAuth ? 'shield' : 'map-pin'}"></i> ${isAdminAuth ? 'สิทธิ์ผู้ใช้งาน:' : 'เขตของฉัน:'}`;
  roleSelect.value = currentRole;
  // dsr มีเขตเดียว ไม่ต้องให้เลือก
  roleSelect.disabled = !isAdminAuth && dsrs.length <= 1;
}

function refreshAllActiveViews() {
  populateRoleSelect();
  if (currentTab === 'my-shops') renderMyShops();
  updateApprovalBadgeCount();
  updateDeliveriesBadgeCount();
  switchTab(currentTab);
}

// ==========================================
// ROLE PERMISSIONS CONTROL
// ==========================================
function applyRolePermissions(role) {
  currentRole = role;
  localStorage.setItem('castrol_active_role', role);

  const userAvatarChar = document.getElementById('user-avatar-char');
  const userDisplayName = document.getElementById('user-display-name');
  const userDisplayRole = document.getElementById('user-display-role');
  
  const navDashboard = document.getElementById('nav-dashboard');
  const navDsrs = document.getElementById('nav-dsrs');
  const navApproval = document.getElementById('nav-approval');
  const navSettings = document.getElementById('nav-settings');
  const navCustomers = document.getElementById('nav-customers');
  const navPromoCalc = document.getElementById('nav-promo-calc');
  const navMyShops = document.getElementById('nav-my-shops');
  const navDeliveries = document.getElementById('nav-deliveries');
  const dashToApprovalBtn = document.getElementById('dashboard-to-approval-btn');

  // ทีมขายเข้าได้แค่มุมมองเซลล์ (Apps Script ตรวจสิทธิ์ซ้ำอีกชั้น)
  if (!db.isOwner() && role === 'admin') {
    role = db.getDSRs()[0]?.id || '';
    currentRole = role;
  }
  const isDsr = role !== 'admin';
  if (navMyShops) navMyShops.style.display = isDsr ? 'flex' : 'none';
  if (navDeliveries) navDeliveries.style.display = isDsr ? 'flex' : 'none';
  if (isDsr) updateDeliveriesBadgeCount();
  if (navCustomers) navCustomers.style.display = isDsr ? 'none' : 'flex';
  if (navPromoCalc) navPromoCalc.style.display = isDsr ? 'none' : 'flex';
  
  if (isDsr) {
    const dsrs = db.getDSRs();
    const dsrObj = dsrs.find(d => d.id === role);
    
    const authUser = db.getAuthUser();
    const personName = authUser?.name || (dsrObj ? dsrObj.name : 'พนักงานขาย DSR');
    if (userAvatarChar) userAvatarChar.innerText = personName[0] || 'ส';
    if (userDisplayName) userDisplayName.innerText = personName;
    if (userDisplayRole) userDisplayRole.innerText = db.isOwner()
      ? `ดูแบบเซลล์: ${dsrObj ? dsrObj.name : role}`
      : (db.getAuthRole() === 'sup' ? 'SUP / ดูได้ทุกเขต' : 'พนักงานขาย / เซลล์ DSR');

    if (navDashboard) navDashboard.style.display = 'none';
    if (navDsrs) navDsrs.style.display = 'none';
    if (navApproval) navApproval.style.display = 'none';
    if (navSettings) navSettings.style.display = 'none';
    if (dashToApprovalBtn) dashToApprovalBtn.style.display = 'none';

    // เซลล์เห็นเฉพาะหน้าร้านสะสมของเขตตัวเอง
    switchTab('my-shops');
  } else {
    const ownerName = db.getAuthUser()?.name || 'ผู้ดูแล';
    if (userAvatarChar) userAvatarChar.innerText = ownerName[0] || 'ภ';
    if (userDisplayName) userDisplayName.innerText = ownerName;
    if (userDisplayRole) userDisplayRole.innerText = 'ผู้ดูแลระบบ / แอดมิน';

    if (navDashboard) navDashboard.style.display = 'flex';
    if (navDsrs) navDsrs.style.display = 'flex';
    if (navApproval) navApproval.style.display = 'flex';
    if (navSettings) navSettings.style.display = 'flex';
    if (dashToApprovalBtn) dashToApprovalBtn.style.display = 'inline-flex';
    if (currentTab === 'my-shops' || currentTab === 'deliveries') switchTab('dashboard');
  }
}

// ==========================================
// IMAGE COMPRESSION UTILITY (HTML5 CANVAS)
// ==========================================
function compressImage(base64Str, maxWidth = 800, quality = 0.6) {
  return new Promise((resolve) => {
    const img = new Image();
    img.src = base64Str;
    img.onload = () => {
      let width = img.width;
      let height = img.height;
      
      if (width > maxWidth) {
        height = (height * maxWidth) / width;
        width = maxWidth;
      }
      
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      
      const compressedDataUrl = canvas.toDataURL('image/jpeg', quality);
      resolve(compressedDataUrl);
    };
  });
}

// ==========================================
// EVENT LISTENERS REGISTER
// ==========================================
function setupEventListeners() {
  if (roleSelect) {
    roleSelect.addEventListener('change', (e) => {
      applyRolePermissions(e.target.value);
      const label = e.target.value === 'admin' ? 'แอดมิน' : (db.getDSRs().find(d => String(d.id) === e.target.value)?.name || e.target.value);
      showToast(db.isOwner() ? 'สลับมุมมอง' : 'เปลี่ยนเขต', `ตอนนี้แสดงข้อมูล: ${label}`, 'info');
    });
  }

  const dashToApprovalBtn = document.getElementById('dashboard-to-approval-btn');
  if (dashToApprovalBtn) {
    dashToApprovalBtn.addEventListener('click', () => switchTab('approval'));
  }

  // Tab Navigation Click Handlers
  sidebarNavItems.forEach(item => {
    item.addEventListener('click', () => {
      const tabId = item.getAttribute('data-tab');
      if (!tabId) return;
      switchTab(tabId);
      closeMobileSheet();
    });
  });
  setupMobileNav();

  // Theme Toggle Handler
  themeToggleBtn.addEventListener('click', toggleTheme);

  // Customer Tab Search and Filter
  document.getElementById('customer-search-input').addEventListener('input', renderCustomers);
  document.getElementById('filter-province').addEventListener('change', renderCustomers);
  document.getElementById('filter-segment').addEventListener('change', renderCustomers);
  document.getElementById('filter-dsr')?.addEventListener('change', renderCustomers);
  document.getElementById('filter-budget')?.addEventListener('change', renderCustomers);
  document.getElementById('filter-program')?.addEventListener('change', renderCustomers);
  document.getElementById('filter-enroll')?.addEventListener('change', renderCustomers);

  // ร้านสะสมของฉัน (ทีมขาย)
  document.getElementById('open-enroll-modal-btn')?.addEventListener('click', () => openEnrollModal());
  document.getElementById('my-shops-search-input')?.addEventListener('input', renderMyShops);
  document.getElementById('enroll-search-input')?.addEventListener('input', renderEnrollSearch);
  document.getElementById('enroll-form')?.addEventListener('submit', handleEnrollSubmit);
  document.getElementById('hide-zero-budget-checkbox').addEventListener('change', renderCustomers);

  // DSR Overview Search
  const dsrSearchInput = document.getElementById('dsr-customer-search-input');
  if (dsrSearchInput) {
    dsrSearchInput.addEventListener('input', renderDsrDetails);
  }

  // Quick search and DSR scoping for Earn & Claim
  setupEarnCustomerFilter();
  setupClaimCustomerFilter();

  // Open Add Customer Modal
  document.getElementById('open-add-customer-modal-btn')?.addEventListener('click', () => {
    openModal('add-customer-modal');
    populateDsrDropdown('new-cust-dsr');
  });

  // Modal Closures
  document.getElementById('btn-close-add-customer').addEventListener('click', () => closeModal('add-customer-modal'));
  document.getElementById('btn-cancel-customer').addEventListener('click', () => closeModal('add-customer-modal'));
  document.getElementById('btn-close-ledger').addEventListener('click', () => closeModal('ledger-modal'));
  document.getElementById('btn-close-reject').addEventListener('click', () => closeModal('reject-modal'));
  document.getElementById('btn-cancel-reject').addEventListener('click', () => closeModal('reject-modal'));
  document.getElementById('btn-close-lightbox').addEventListener('click', () => closeModal('receipt-lightbox'));
  document.getElementById('btn-close-delivery-modal').addEventListener('click', () => closeModal('delivery-upload-modal'));
  document.getElementById('btn-cancel-delivery').addEventListener('click', () => closeModal('delivery-upload-modal'));

  // Add Customer Form Submit
  document.getElementById('add-customer-form').addEventListener('submit', handleAddCustomerSubmit);

  // Earn Form: Rate Selector buttons
  const rateBtns = document.querySelectorAll('.btn-rate');
  const customRateInput = document.getElementById('earn-custom-rate');
  const earnAmountInput = document.getElementById('earn-amount');

  rateBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      rateBtns.forEach(b => b.classList.remove('active'));
      e.target.classList.add('active');
      selectedDsrRate = parseFloat(e.target.getAttribute('data-rate'));
      customRateInput.value = '';
      calculateEarnPromoValue();
    });
  });

  customRateInput.addEventListener('input', () => {
    rateBtns.forEach(b => b.classList.remove('active'));
    selectedDsrRate = parseFloat(customRateInput.value) || 0;
    calculateEarnPromoValue();
  });

  earnAmountInput.addEventListener('input', calculateEarnPromoValue);

  // Earn Form Submit
  document.getElementById('earn-form').addEventListener('submit', handleEarnFormSubmit);

  // Claim Form: Customer selection change (shows available budget)
  document.getElementById('claim-customer-select').addEventListener('change', handleClaimCustomerChange);

  // Claim Form: Check budget on input
  document.getElementById('claim-amount').addEventListener('input', validateClaimAmountLimit);

  // Claim Receipt Image Handling
  const receiptDropZone = document.getElementById('receipt-drop-zone');
  const receiptFileInput = document.getElementById('claim-receipt-input');
  
  receiptDropZone.addEventListener('click', () => receiptFileInput.click());
  receiptFileInput.addEventListener('change', handleReceiptFileSelect);

  receiptDropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    receiptDropZone.classList.add('dragover');
  });

  ['dragleave', 'drop'].forEach(eventName => {
    receiptDropZone.addEventListener(eventName, () => receiptDropZone.classList.remove('dragover'));
  });

  receiptDropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.dataTransfer.files.length) {
      processReceiptFile(e.dataTransfer.files[0]);
    }
  });

  // Remove Receipt Image
  document.getElementById('btn-remove-receipt').addEventListener('click', (e) => {
    e.stopPropagation();
    resetReceiptUpload();
  });

  // Delivery Photo Upload triggers
  const deliveryDropZone = document.getElementById('delivery-drop-zone');
  const deliveryFileInput = document.getElementById('delivery-photo-input');
  
  deliveryDropZone.addEventListener('click', () => deliveryFileInput.click());
  deliveryFileInput.addEventListener('change', handleDeliveryPhotoSelect);

  deliveryDropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    deliveryDropZone.classList.add('dragover');
  });

  ['dragleave', 'drop'].forEach(eventName => {
    deliveryDropZone.addEventListener(eventName, () => deliveryDropZone.classList.remove('dragover'));
  });

  deliveryDropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.dataTransfer.files.length) {
      processDeliveryPhoto(e.dataTransfer.files[0]);
    }
  });

  document.getElementById('btn-remove-delivery-photo').addEventListener('click', (e) => {
    e.stopPropagation();
    resetDeliveryPhotoUpload();
  });

  // Claim Form Submit
  document.getElementById('claim-form').addEventListener('submit', handleClaimFormSubmit);

  // Delivery Form Submit
  document.getElementById('delivery-upload-form').addEventListener('submit', handleDeliveryFormSubmit);

  // Reject Form Submit
  document.getElementById('reject-form').addEventListener('submit', handleRejectFormSubmit);

  // Database Management Handlers (Settings Tab)
  document.getElementById('btn-export-db').addEventListener('click', handleDatabaseExport);
  document.getElementById('btn-reset-db').addEventListener('click', handleDatabaseReset);

  // ตั้งต้นยอดยกมา & ปิดงวด (Settings Tab)
  document.getElementById('btn-download-opening-template').addEventListener('click', handleDownloadOpeningTemplate);
  document.getElementById('btn-trigger-opening-import').addEventListener('click', () => {
    document.getElementById('opening-csv-input').click();
  });
  document.getElementById('opening-csv-input').addEventListener('change', handleOpeningImport);

  // Google Sheets Cloud Sync Handlers
  const headerSyncBtn = document.getElementById('btn-header-sync');
  if (headerSyncBtn) {
    headerSyncBtn.addEventListener('click', handleManualSyncFromCloud);
  }
  const saveGasUrlBtn = document.getElementById('btn-save-gas-url');
  if (saveGasUrlBtn) {
    saveGasUrlBtn.addEventListener('click', handleSaveGasUrl);
  }
  const pullCloudBtn = document.getElementById('btn-pull-cloud');
  if (pullCloudBtn) {
    pullCloudBtn.addEventListener('click', handleManualSyncFromCloud);
  }

  // ==========================================
  // NEW MODALS EVENT LISTENERS
  // ==========================================
  // Close buttons
  document.getElementById('btn-close-earn-modal').addEventListener('click', () => closeModal('earn-modal'));
  document.getElementById('btn-cancel-earn-modal').addEventListener('click', () => closeModal('earn-modal'));
  document.getElementById('btn-close-claim-modal').addEventListener('click', () => closeModal('claim-modal'));
  document.getElementById('btn-cancel-claim-modal').addEventListener('click', () => closeModal('claim-modal'));

  // Earn Modal Form Inputs
  const modalRateBtns = document.querySelectorAll('#earn-modal-form .btn-rate');
  const modalCustomRateInput = document.getElementById('earn-modal-custom-rate');
  const modalEarnAmountInput = document.getElementById('earn-modal-amount');

  modalRateBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      modalRateBtns.forEach(b => b.classList.remove('active'));
      e.target.classList.add('active');
      selectedModalDsrRate = parseFloat(e.target.getAttribute('data-rate'));
      modalCustomRateInput.value = '';
      calculateEarnModalPromoValue();
    });
  });

  modalCustomRateInput.addEventListener('input', () => {
    modalRateBtns.forEach(b => b.classList.remove('active'));
    selectedModalDsrRate = parseFloat(modalCustomRateInput.value) || 0;
    calculateEarnModalPromoValue();
  });

  modalEarnAmountInput.addEventListener('input', calculateEarnModalPromoValue);

  // Claim Modal Form Inputs
  document.getElementById('claim-modal-amount').addEventListener('input', validateModalClaimAmountLimit);

  // Modal Upload Zone Listeners
  const receiptModalDropZone = document.getElementById('receipt-modal-drop-zone');
  const receiptModalFileInput = document.getElementById('claim-modal-receipt-input');

  receiptModalDropZone.addEventListener('click', () => receiptModalFileInput.click());
  receiptModalFileInput.addEventListener('change', handleModalReceiptFileSelect);

  receiptModalDropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    receiptModalDropZone.classList.add('dragover');
  });

  ['dragleave', 'drop'].forEach(eventName => {
    receiptModalDropZone.addEventListener(eventName, () => receiptModalDropZone.classList.remove('dragover'));
  });

  receiptModalDropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.dataTransfer.files.length) {
      processModalReceiptFile(e.dataTransfer.files[0]);
    }
  });

  document.getElementById('btn-remove-modal-receipt').addEventListener('click', (e) => {
    e.stopPropagation();
    resetModalReceiptUpload();
  });

  // Modal Forms Submit
  document.getElementById('earn-modal-form').addEventListener('submit', handleEarnModalFormSubmit);
  document.getElementById('claim-modal-form').addEventListener('submit', handleClaimModalFormSubmit);

  // Promo Calc & sales_raw Sync Listeners
  const btnSyncSalesRaw = document.getElementById('btn-sync-sales-raw');
  if (btnSyncSalesRaw) {
    btnSyncSalesRaw.addEventListener('click', handleSyncSalesRawClick);
  }
  const btnUploadSalesRawCsv = document.getElementById('btn-upload-sales-raw-csv');
  const salesRawCsvInput = document.getElementById('sales-raw-csv-input');
  if (btnUploadSalesRawCsv && salesRawCsvInput) {
    btnUploadSalesRawCsv.addEventListener('click', () => salesRawCsvInput.click());
    salesRawCsvInput.addEventListener('change', handleSalesRawCsvUpload);
  }

  ['audit-search-input', 'audit-filter-period', 'audit-filter-promo', 'audit-filter-program', 'audit-only-unclaimed-checkbox'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', renderPromoAuditTab);
      el.addEventListener('change', renderPromoAuditTab);
    }
  });
}

// Switch tabs and trigger refresh of active views
window.switchTab = function(tabId) {
  currentTab = tabId;
  
  sidebarNavItems.forEach(item => {
    if (item.getAttribute('data-tab') === tabId) {
      item.classList.add('active');
    } else {
      item.classList.remove('active');
    }
  });

  tabSections.forEach(section => {
    if (section.id === `${tabId}-tab`) {
      section.classList.add('active');
    } else {
      section.classList.remove('active');
    }
  });

  switch (tabId) {
    case 'dashboard':
      pageTitleEl.innerText = 'แผงควบคุม (Dashboard)';
      pageSubtitleEl.innerText = 'ภาพรวมงบสะสมและการแลกเปลี่ยนของแถมคาสตรอล';
      renderDashboard();
      break;
    case 'my-shops':
      pageTitleEl.innerText = 'ร้านสะสมของฉัน';
      pageSubtitleEl.innerText = 'ร้านที่เลือกใช้เงินสะสม (ค้างแถม) แลกซื้อของให้ลูกค้า';
      renderMyShops();
      break;
    case 'deliveries':
      pageTitleEl.innerText = 'ของแถมที่ต้องส่งมอบ';
      pageSubtitleEl.innerText = 'ของที่อนุมัติแล้ว รอนำไปส่งมอบให้ลูกค้า';
      renderMyDeliveries();
      break;
    case 'customers':
      pageTitleEl.innerText = 'ภาพรวมร้านค้า & สมุดบัญชี';
      pageSubtitleEl.innerText = 'จัดการประวัติงบสะสมรายร้านค้า (Customer Ledgers)';
      renderCustomers();
      renderPendingDeliveries();
      break;
    case 'dsrs':
      pageTitleEl.innerText = 'ข้อมูลแยกตามราย DSR';
      pageSubtitleEl.innerText = 'สถิติงบประมาณสะสมและการเคลมแยกตามพนักงานขาย DSR';
      renderDsrTab();
      break;
    case 'promo-calc':
      pageTitleEl.innerText = 'คำนวณโปรโมชั่น & ยอดสะสม (sales_raw)';
      pageSubtitleEl.innerText = 'ตรวจสอบสิทธิ์ของแถมและคำนวณยอดค้างแถมเป็นเงินสะสมอัตโนมัติ (เริ่มเดือน 10)';
      renderPromoAuditTab();
      break;
    case 'earn':
      pageTitleEl.innerText = 'สะสมงบประมาณใหม่';
      pageSubtitleEl.innerText = 'คำนวณและสะสมงบประมาณส่งเสริมการขายจากบิลคาสตรอล';
      populateEarnDropdowns();
      break;
    case 'claim':
      pageTitleEl.innerText = 'แลกของแถมและประวัติการนำส่ง';
      pageSubtitleEl.innerText = 'แจ้งความต้องการนำงบไปซื้อของแถม และยืนยันส่งมอบของให้ลูกค้า';
      populateClaimDropdowns();
      renderPendingDeliveries();
      break;
    case 'approval':
      pageTitleEl.innerText = 'ตรวจสอบ & อนุมัติบิล';
      pageSubtitleEl.innerText = 'ตรวจสอบหลักฐานใบเสร็จของแถมจากเซลล์เพื่อตัดงบประมาณ';
      renderApproval();
      break;
    case 'settings':
      pageTitleEl.innerText = 'ตั้งค่าระบบฐานข้อมูล';
      pageSubtitleEl.innerText = 'เชื่อมต่อ Google Sheets ออนไลน์และจัดการข้อมูลสำรอง';
      renderSettingsTab();
      break;
  }

  if (window.lucide) {
    window.lucide.createIcons();
  }
};

// ==========================================
// RENDERERS
// ==========================================

// 1. Dashboard Renderer
function renderDashboard() {
  const stats = db.getGlobalStats();
  
  document.getElementById('stat-total-accumulated').innerHTML = `${stats.totalAccumulated.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} <span class="currency">฿</span>`;
  document.getElementById('stat-total-claimed').innerHTML = `${stats.totalClaimed.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} <span class="currency">฿</span>`;
  document.getElementById('stat-total-pending').innerHTML = `${stats.totalPending.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} <span class="currency">฿</span>`;
  document.getElementById('stat-total-remaining').innerHTML = `${stats.totalRemaining.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} <span class="currency">฿</span>`;

  // Render Province Bars
  const provinceListEl = document.getElementById('province-list');
  provinceListEl.innerHTML = '';
  
  const sortedProvinces = [...stats.provinces].sort((a, b) => b.accumulated - a.accumulated);
  const maxAccumulated = sortedProvinces.length > 0 ? Math.max(...sortedProvinces.map(p => p.accumulated), 1) : 1;

  if (sortedProvinces.length === 0) {
    provinceListEl.innerHTML = '<p class="text-muted text-center py-4">ไม่มีข้อมูลยอดขายในพื้นที่</p>';
  }

  sortedProvinces.forEach(p => {
    const percentage = (p.accumulated / maxAccumulated) * 100;
    const barHtml = `
      <div class="province-bar-item">
        <div class="province-bar-info">
          <span>${p.province}</span>
          <span class="font-semibold text-success">${p.remaining.toLocaleString('th-TH')} ฿ คงเหลือ</span>
        </div>
        <div class="province-progress-track">
          <div class="province-progress-fill" style="width: ${percentage}%"></div>
        </div>
        <div class="province-bar-stats">
          <span>สะสม: ${p.accumulated.toLocaleString('th-TH')} ฿</span>
          <span>•</span>
          <span>เคลมแล้ว: ${p.claimed.toLocaleString('th-TH')} ฿</span>
        </div>
      </div>
    `;
    provinceListEl.insertAdjacentHTML('beforeend', barHtml);
  });

  // Render Recent Pending Approvals (Max 3)
  const recentPendingEl = document.getElementById('recent-pending-claims');
  recentPendingEl.innerHTML = '';
  
  const pendingTxns = db.getTransactions()
    .filter(t => t.type === 'claim' && t.status === 'pending')
    .slice(0, 3);
  
  const customers = db.getCustomers();
  
  if (pendingTxns.length === 0) {
    recentPendingEl.innerHTML = `
      <div class="text-center py-8 text-muted">
        <i data-lucide="check-circle" style="width:32px;height:32px;color:var(--color-success);margin: 0 auto 8px;"></i>
        <p>ไม่มีคำขอเบิกของแถมค้างตรวจสอบ</p>
      </div>
    `;
  } else {
    pendingTxns.forEach(t => {
      const custName = customers.find(c => c.id === t.customerId)?.name || 'ไม่พบชื่อร้าน';
      const actionBtn = currentRole === 'admin' 
        ? `<button class="btn btn-sm btn-secondary" onclick="switchTab('approval')">ตรวจบิล</button>` 
        : `<span class="status-tag pending">รอตรวจบิล</span>`;
      
      const itemHtml = `
        <div class="claim-strip-item">
          <div class="claim-strip-left">
            <span class="claim-strip-title">${custName}</span>
            <span class="claim-strip-subtitle">
              <span>แลก: ${t.description}</span>
              <span>•</span>
              <span>${formatThaiDate(t.date)}</span>
            </span>
          </div>
          <div class="claim-strip-right">
            <span class="claim-strip-val">-${t.promoVal.toLocaleString('th-TH')} ฿</span>
            ${actionBtn}
          </div>
        </div>
      `;
      recentPendingEl.insertAdjacentHTML('beforeend', itemHtml);
    });
  }

  if (window.lucide) {
    window.lucide.createIcons();
  }
}

function populateCustomerDsrFilter() {
  const select = document.getElementById('filter-dsr');
  if (!select) return;
  const currentVal = select.value;
  select.innerHTML = '<option value="">ทั้งหมด</option>';
  db.getDSRs().forEach(d => {
    select.insertAdjacentHTML('beforeend', `<option value="${d.id}">${d.name}</option>`);
  });
  if (currentVal && [...select.options].some(o => o.value === currentVal)) {
    select.value = currentVal;
  }
}

// กลุ่มลูกค้าจาก LastGroupCode: MCO = MCO/BIKEPOINT, PCO = PCO/AUTOSERVIC, อื่นๆ = WHOLESALE/SPARE/OTHER
const MCO_GROUP_CODES = new Set(['MCO', 'BIKEPOINT']);
const PCO_GROUP_CODES = new Set(['PCO', 'AUTOSERVIC']);
function customerGroupType(c) {
  const g = String(c.groupCode || '').trim().toUpperCase();
  if (MCO_GROUP_CODES.has(g)) return 'MCO';
  if (PCO_GROUP_CODES.has(g)) return 'PCO';
  return g ? 'OTHER' : '';
}
function customerGroupBadge(c, br) {
  const t = customerGroupType(c);
  const g = String(c.groupCode || '').trim().toUpperCase();
  if (!t) return '';
  const pre = br ? '<br>' : '';
  const cls = br ? 'status-tag mt-1' : 'status-tag';
  if (t === 'PCO') return `${pre}<span class="${cls} info" style="font-size: 10px; padding: 1px 4px; background-color: rgba(14, 165, 233, 0.08); color: var(--color-info); border: 1px solid rgba(14, 165, 233, 0.15)">PCO · ${g}</span>`;
  if (t === 'MCO') return `${pre}<span class="${cls} warning" style="font-size: 10px; padding: 1px 4px; background-color: rgba(245, 158, 11, 0.08); color: var(--color-warning); border: 1px solid rgba(245, 158, 11, 0.15)">MCO · ${g}</span>`;
  return `${pre}<span class="${cls}" style="font-size: 10px; padding: 1px 4px;">${g}</span>`;
}

// 2. Customer List Renderer with Segment, DSR & Budget Filters
function renderCustomers() {
  populateCustomerDsrFilter();

  const searchQuery = document.getElementById('customer-search-input').value.toLowerCase();
  const filterProvince = document.getElementById('filter-province').value;
  const filterSegment = document.getElementById('filter-segment').value;
  const filterDsrEl = document.getElementById('filter-dsr');
  const filterDsrGroup = document.getElementById('filter-dsr-group');
  const filterDsr = filterDsrEl ? filterDsrEl.value : '';
  const filterBudget = document.getElementById('filter-budget')?.value || '';
  const filterProgram = document.getElementById('filter-program')?.value || '';
  const filterEnroll = document.getElementById('filter-enroll')?.value || '';
  const enrolledSet = new Set(db.getEnrollments().map(e => String(e.customerId)));
  const hideZeroBudget = document.getElementById('hide-zero-budget-checkbox').checked;
  
  const customers = db.getCustomers();
  const dsrs = db.getDSRs();
  const tbody = document.getElementById('customers-list-tbody');
  tbody.innerHTML = '';

  const isDsr = currentRole !== 'admin';
  if (filterDsrGroup) {
    filterDsrGroup.style.display = isDsr ? 'none' : 'flex';
  }

  const statsMap = new Map();

  // จำนวนร้านแต่ละกลุ่ม (ตามเขต DSR ที่เลือก) แสดงในตัวเลือกโปร GO DEEP
  updateProgramFilterCounts(
    document.getElementById('filter-program'),
    customers.filter(c => (isDsr ? c.dsrId === currentRole : (!filterDsr || c.dsrId === filterDsr)))
  );

  const filtered = customers.filter(c => {
    // DSR-specific customer view scoping
    if (isDsr && c.dsrId !== currentRole) {
      return false;
    }
    if (!isDsr && filterDsr && c.dsrId !== filterDsr) {
      return false;
    }
    if (filterProgram && (c.program || 'REGULAR') !== filterProgram) {
      return false;
    }
    if (filterEnroll === 'enrolled' && !enrolledSet.has(String(c.id))) return false;
    if (filterEnroll === 'not_enrolled' && enrolledSet.has(String(c.id))) return false;

    const dsrName = dsrs.find(d => d.id === c.dsrId)?.name || '';
    const stats = db.getCustomerStats(c.id);
    statsMap.set(c.id, stats);

    // Filter Search
    const matchesSearch = c.name.toLowerCase().includes(searchQuery) || 
                          c.id.toLowerCase().includes(searchQuery) ||
                          c.province.toLowerCase().includes(searchQuery) ||
                          dsrName.toLowerCase().includes(searchQuery);
    
    // Filter Province
    const matchesProvince = filterProvince === '' || c.province === filterProvince;
    
    // Filter Product Segment (PCO/MCO)
    const matchesSegment = filterSegment === '' || customerGroupType(c) === filterSegment;

    // Filter Zero Accumulated Budget
    let matchesZeroBudget = true;
    if (hideZeroBudget) {
      matchesZeroBudget = stats.accumulated !== 0 || stats.remaining !== 0;
    }

    // Filter Budget / Amount
    let matchesBudget = true;
    if (filterBudget === 'has_remaining') {
      matchesBudget = stats.remaining > 0;
    } else if (filterBudget === 'gte_1000') {
      matchesBudget = stats.remaining >= 1000;
    } else if (filterBudget === 'gte_3000') {
      matchesBudget = stats.remaining >= 3000;
    } else if (filterBudget === 'gte_5000') {
      matchesBudget = stats.remaining >= 5000;
    } else if (filterBudget === 'negative') {
      matchesBudget = stats.remaining < 0;
    }

    return matchesSearch && matchesProvince && matchesSegment && matchesZeroBudget && matchesBudget;
  });

  if (filterBudget === 'desc_remaining') {
    filtered.sort((a, b) => statsMap.get(b.id).remaining - statsMap.get(a.id).remaining);
  } else if (filterBudget === 'asc_remaining') {
    filtered.sort((a, b) => statsMap.get(a.id).remaining - statsMap.get(b.id).remaining);
  } else if (filterBudget === 'desc_accumulated') {
    filtered.sort((a, b) => statsMap.get(b.id).accumulated - statsMap.get(a.id).accumulated);
  }

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" class="text-center text-muted py-8">
          ไม่พบข้อมูลร้านค้าตามเงื่อนไขที่เลือก
        </td>
      </tr>
    `;
    return;
  }

  filtered.forEach(c => {
    const dsrName = dsrs.find(d => d.id === c.dsrId)?.name || 'ไม่มีผู้ดูแล';
    const stats = statsMap.get(c.id) || db.getCustomerStats(c.id);
    
    const remainingClass = stats.remaining < 0 ? 'text-danger' : 'text-primary';

    // Check for pending deliveries
    const txns = db.getTransactions();
    const hasPendingDelivery = txns.some(t => t.customerId === c.id && t.type === 'claim' && t.status === 'approved_delivery');
    const deliveryBadge = (hasPendingDelivery ? ` <span class="status-tag approved_delivery" style="font-size: 10px; padding: 1px 4px; margin-left: 4px;">รอส่งมอบ</span>` : '') + goDeepBadge(c) + enrollBadge(c);

    // Badge styling for customer segment
    let segmentBadge = '';
    segmentBadge = customerGroupBadge(c, true);

    const row = document.createElement('tr');
    row.className = 'cust-row';
    const fmtB = n => Math.round(n).toLocaleString('th-TH');
    row.innerHTML = `
      <td class="c-id"><strong>${c.id}</strong></td>
      <td class="c-name"><span class="m-only text-muted text-xs">${c.id}</span><span class="font-semibold">${c.name}</span>${deliveryBadge}<br class="d-only"><span class="text-muted text-xs d-only">${c.address || ''}</span></td>
      <td class="c-prov"><span class="tag-province">${c.province}</span>${segmentBadge}</td>
      <td>${dsrName}</td>
      <td style="font-weight:600;">${Math.round(stats.accumulated).toLocaleString('th-TH')} ฿</td>
      <td class="text-success" style="font-weight:600;">${Math.round(stats.claimed).toLocaleString('th-TH')} ฿</td>
      <td class="${remainingClass}" style="font-weight:700;">${Math.round(stats.remaining).toLocaleString('th-TH')} ฿</td>
      <td class="c-money m-only">
        <div class="m-money"><span>สะสม</span><span>${fmtB(stats.accumulated)}</span></div>
        <div class="m-money"><span>ใช้ไป</span><span class="text-success">${fmtB(stats.claimed)}</span></div>
        <div class="m-money"><span>คงเหลือ</span><span class="${remainingClass}" style="font-weight:700;">${fmtB(stats.remaining)}</span></div>
      </td>
      <td class="c-act">
        <div class="action-btn-group">
          <button class="btn btn-sm btn-secondary" onclick="event.stopPropagation(); openLedger('${c.id}')">
            <i data-lucide="book-open" style="width:12px;height:12px;"></i> สมุดบัญชี
          </button>
        </div>
      </td>
    `;
    // มือถือ: กดทั้งแถวเพื่อเปิดสมุดบัญชี
    row.addEventListener('click', () => {
      if (window.matchMedia('(max-width: 768px)').matches) openLedger(c.id);
    });
    tbody.appendChild(row);
  });

  if (window.lucide) {
    window.lucide.createIcons();
  }
}

// ==========================================
// LEDGER DETAIL MODAL & STATEMENT
// ==========================================
function formatLedgerDescription(rawDesc) {
  let text = String(rawDesc || '').trim();
  // ลบ prefix เก่า "[ค้างแถม (คำนวณอัตโนมัติ)]" ออก
  text = text.replace(/^\[ค้างแถม \(คำนวณอัตโนมัติ\)\]\s*/i, '');

  // ถ้าเป็นรูปแบบใหม่ (มีขึ้นบรรทัดใหม่ \n อยู่แล้ว) ใช้ได้เลย
  if (text.includes('\n')) return text;

  // แปลงข้อความรูปแบบเก่า "[คำนวณอัตโนมัติ ...] ชื่อโปร • ซื้อ X ลัง (ครบ ...) • สิทธิ์แถม: ... | แถมจริง: ... | ..."
  const m = text.match(/^\[คำนวณอัตโนมัติ\s+([^\]]+)\]\s*(.+?)\s*•\s*ซื้อ\s+([\d.,]+)\s*ลัง\s*(?:\(([^)]*(?:\([^)]*\)[^)]*)*)\))?\s*•\s*สิทธิ์แถม:\s*([^|]+)\|\s*แถมจริง:\s*([^|]+)\|\s*(.+)$/);
  if (m) {
    const period = m[1].trim();
    const promoName = m[2].trim();
    const boughtCases = m[3].trim();
    let tierRaw = (m[4] || '').trim();
    const entitled = m[5].trim().replace(/กระป๋อง/g, 'กป.');
    const actual = m[6].trim().replace(/กระป๋อง/g, 'กป.');
    let unclaimed = m[7].trim().replace(/^ค้างแถมสะสม:\s*/, '').replace(/กระป๋อง/g, 'กป.');

    if (tierRaw) {
      tierRaw = tierRaw.replace(/ครบ\s*(\d+)\s*ลัง\s*×(\d+)\s*\((\d+)\s*([^)]+)\)/g, (_, minC, times, totalQty, unit) => {
        const t = Number(times) || 1;
        const perSet = Number(totalQty) / t;
        const u = unit.trim() === 'กระป๋อง' ? 'กป.' : unit.trim();
        return `โปรซื้อ ${minC} ลัง แถม ${perSet} ${u} จำนวน ${t} ชุด`;
      });
    } else {
      tierRaw = `ซื้อ ${boughtCases} ลัง`;
    }

    const focLine = actual.startsWith('ไม่ได้แถม')
      ? `ได้สิทธิ์ ${entitled} • ยังไม่ได้แถมในบิล → ค้างแถม ${unclaimed}`
      : `ได้สิทธิ์ ${entitled} • แถมในบิลแล้ว ${actual} → ค้างแถม ${unclaimed}`;

    return `${promoName} (${period})\n${tierRaw} (ยอดซื้อ ${boughtCases} ลัง)\n${focLine}`;
  }

  return text;
}

window.openLedger = function(customerId) {
  const customer = db.getCustomers().find(c => c.id === customerId);
  const dsrs = db.getDSRs();
  
  if (!customer) return;

  const dsrName = dsrs.find(d => d.id === customer.dsrId)?.name || 'ไม่มี';
  const stats = db.getCustomerStats(customerId);

  // Set Modal Info Headers
  document.getElementById('modal-cust-name').innerText = customer.name;
  document.getElementById('modal-cust-province').innerText = `${customer.province} | กลุ่มสินค้า: ${customer.segment}`;
  document.getElementById('modal-cust-address').innerText = customer.address || '';
  document.getElementById('modal-cust-dsr').innerText = dsrName;

  // Set Modal Summary Cards
  document.getElementById('modal-stat-accumulated').innerText = `${stats.accumulated.toLocaleString('th-TH')} ฿`;
  document.getElementById('modal-stat-claimed').innerText = `${stats.claimed.toLocaleString('th-TH')} ฿`;
  
  const pendingEl = document.getElementById('modal-stat-pending');
  pendingEl.innerText = `${stats.pendingClaim.toLocaleString('th-TH')} ฿`;
  
  const availableEl = document.getElementById('modal-stat-available');
  availableEl.innerText = `${stats.availableToClaim.toLocaleString('th-TH')} ฿`;
  if (stats.availableToClaim < 0) {
    availableEl.className = 'val text-danger';
  } else {
    availableEl.className = 'val text-info';
  }

  const projectedEl = document.getElementById('modal-stat-projected');
  if (projectedEl) {
    projectedEl.style.display = stats.projected > 0 ? 'block' : 'none';
    projectedEl.innerText = `คาดการณ์โปรรายไตรมาส (ยังเบิกไม่ได้ จะลงบัญชีตอนปิดไตรมาส): ${stats.projected.toLocaleString('th-TH')} ฿`;
  }

  // Render Ledger History Table (Simplified - No Qty/DSR/Invoice clutter per row)
  const txns = db.getTransactions()
    .filter(t => t.customerId === customerId)
    .sort((a, b) => new Date(b.date) - new Date(a.date));

  renderSalesSummary(customerId);

  const ledgerTbody = document.getElementById('ledger-history-tbody');
  ledgerTbody.innerHTML = '';

  if (txns.length === 0) {
    ledgerTbody.innerHTML = `
      <tr>
        <td colspan="6" class="c-desc text-center text-muted py-6">ไม่มีรายการความเคลื่อนไหวบัญชี</td>
      </tr>
    `;
  } else {
    txns.forEach(t => {
      let earnCol = '-';
      let claimCol = '-';
      let statusHtml = '';

      if (t.type === 'earn') {
        earnCol = `<span class="${t.promoVal >= 0 ? 'text-success' : 'text-danger'} font-semibold">${t.promoVal >= 0 ? '+' : ''}${t.promoVal.toLocaleString('th-TH')} ฿</span>`;
        statusHtml = `<span class="status-tag approved">สะสมสำเร็จ</span>`;
      } else if (t.type === 'claim') {
        let receiptLink = '';
        if (t.receiptUrl) {
          receiptLink = `<button class="btn btn-sm btn-text p-0 text-info font-semibold" style="font-size:11px;" onclick="openLightbox('${t.receiptUrl}', 'ใบเสร็จจัดซื้อ: ${t.description}')">🔎 ดูบิลซื้อ</button>`;
        }
        
        let deliveryLink = '';
        if (t.deliveryPhotoUrl) {
          deliveryLink = `<button class="btn btn-sm btn-text p-0 text-success font-semibold ml-2" style="font-size:11px;" onclick="openLightbox('${t.deliveryPhotoUrl}', 'ภาพส่งมอบของแถม: ${t.description}')">📸 ดูรูปส่งมอบ</button>`;
        }
        
        claimCol = t.status === 'voided'
          ? `<span class="text-muted" style="text-decoration: line-through;">-${t.promoVal.toLocaleString('th-TH')} ฿</span><br><div class="flex-align gap-2 mt-1">${receiptLink}</div>`
          : `<span class="text-warning font-semibold">-${t.promoVal.toLocaleString('th-TH')} ฿</span><br><div class="flex-align gap-2 mt-1">${receiptLink} ${deliveryLink}</div>`;
        
        if (t.status === 'voided') {
          statusHtml = `<span class="status-tag rejected">ลบแล้ว</span>`;
        } else if (t.status === 'approved_delivery') {
          statusHtml = photoTag('approved_delivery', 'อนุมัติแล้ว/รอส่งมอบ', t.receiptUrl, `ใบเสร็จจัดซื้อ: ${t.description}`);
        } else if (t.status === 'delivered') {
          statusHtml = deliveredTag(t);
        } else if (t.status === 'pending') {
          statusHtml = `<span class="status-tag pending">รอตรวจบิล</span>`;
        } else if (t.status === 'rejected') {
          statusHtml = `<span class="status-tag rejected" title="เหตุผล: ${t.rejectReason || ''}">ปฏิเสธบิล ⚠️</span>`;
        }
        // ภูม/เฟิร์น: แก้ไข / ลบ ใบเบิกที่อนุมัติแล้ว
        if (db.isOwner() && (t.status === 'approved_delivery' || t.status === 'delivered')) {
          statusHtml += `<div class="claim-admin-actions">
              <button type="button" class="btn btn-sm btn-secondary" title="แก้ไขใบเบิก" onclick="event.stopPropagation(); openClaimAdminModal('${t.id}', 'edit')"><i data-lucide="pencil" style="width:12px;height:12px;"></i> แก้ไข</button>
              <button type="button" class="btn btn-sm btn-secondary text-danger" title="ลบใบเบิก" onclick="event.stopPropagation(); openClaimAdminModal('${t.id}', 'void')"><i data-lucide="trash-2" style="width:12px;height:12px;"></i> ลบ</button>
            </div>`;
        }
      }

      let clickAttr = '';
      let cursorClass = '';
      if (t.type === 'claim' && (t.receiptUrl || t.deliveryPhotoUrl)) {
        const previewUrl = t.deliveryPhotoUrl || t.receiptUrl;
        const previewTitle = t.deliveryPhotoUrl ? `ภาพส่งมอบของแถม: ${t.description}` : `ใบเสร็จจัดซื้อ: ${t.description}`;
        clickAttr = `onclick="openLightbox('${previewUrl}', '${previewTitle}')"`;
        cursorClass = 'clickable-ledger-item';
      }

      let formattedDesc = formatLedgerDescription(t.description);
      if (t.type === 'claim' && t.status === 'voided') {
        formattedDesc += `\nลบโดย ${t.voidedBy || '-'}: ${t.voidReason || ''}`;
      }
      if (t.type === 'claim' && t.adminNote) {
        formattedDesc += `\nแก้ไข: ${t.adminNote.split('\n').join(' / ')}`;
      }
      const descLines = formattedDesc.split('\n').filter(Boolean);
      const descHtml = descLines.length > 1
        ? `<div class="font-semibold text-xs ${cursorClass}" ${clickAttr}>${descLines[0]}</div>
           <div class="text-muted text-xs" style="margin-top: 3px; line-height: 1.45;">${descLines.slice(1).join('<br>')}</div>`
        : `<span class="font-semibold text-xs ${cursorClass}" ${clickAttr}>${formattedDesc}</span>`;

      const row = document.createElement('tr');
      row.innerHTML = `
        <td class="c-date" style="vertical-align:top;">${formatThaiDate(t.date)}</td>
        <td class="c-desc" style="vertical-align:top;">
          ${descHtml}
        </td>
        <td class="c-qty" style="text-align: center; vertical-align:top; font-weight: 500;">
          ${t.qty || '-'}
        </td>
        <td class="c-earn${earnCol === '-' ? ' is-empty' : ''}" style="text-align: right; vertical-align:top;">${earnCol}</td>
        <td class="c-claim${claimCol === '-' ? ' is-empty' : ''}" style="text-align: right; vertical-align:top;">${claimCol}</td>
        <td class="c-status" style="text-align: center; vertical-align:top;">${statusHtml}</td>
      `;
      ledgerTbody.appendChild(row);
    });
  }

  if (window.lucide) window.lucide.createIcons();

  // แท็บ: เปิดมาที่ประวัติบัญชีเสมอ พร้อมจำนวนรายการ
  const monthlyGroups = new Set(db.getSalesSummary(customerId).map(r => r.groupKey)).size;
  document.getElementById('ledger-tab-history').innerHTML = `ประวัติบัญชี<span class="count">${txns.length}</span>`;
  document.getElementById('ledger-tab-monthly').innerHTML = `การซื้อ & ของแถมรายเดือน<span class="count">${monthlyGroups} กลุ่ม</span>`;
  switchLedgerTab('history');

  openModal('ledger-modal');
  const scroller = document.getElementById('ledger-scroll');
  if (scroller) scroller.scrollTop = 0;
  updateLedgerStickyHeight();
};

function switchLedgerTab(tab) {
  document.querySelectorAll('#ledger-modal .ledger-tab').forEach(b => b.classList.toggle('active', b.dataset.ledgerTab === tab));
  document.getElementById('ledger-panel-history')?.classList.toggle('active', tab === 'history');
  document.getElementById('ledger-panel-monthly')?.classList.toggle('active', tab === 'monthly');
  const scroller = document.getElementById('ledger-scroll');
  if (scroller) scroller.scrollTop = 0;
}

// ความสูงส่วนหัวที่ตรึงไว้ ใช้วางหัวตารางให้ค้างอยู่ใต้ส่วนหัวพอดี
function updateLedgerStickyHeight() {
  const sticky = document.getElementById('ledger-sticky');
  const modal = document.getElementById('ledger-modal');
  if (!sticky || !modal) return;
  requestAnimationFrame(() => {
    modal.style.setProperty('--ledger-sticky-h', `${sticky.offsetHeight}px`);
  });
}

document.addEventListener('click', (e) => {
  const tabBtn = e.target.closest && e.target.closest('#ledger-modal .ledger-tab');
  if (tabBtn) switchLedgerTab(tabBtn.dataset.ledgerTab);
});
window.addEventListener('resize', updateLedgerStickyHeight);

// ==========================================
// DROPDOWNS POPULATE & QUICK SEARCH
// ==========================================
function populateDsrDropdown(elementId) {
  const select = document.getElementById(elementId);
  if (!select) return;
  select.innerHTML = '<option value="">-- เลือก DSR --</option>';
  db.getDSRs().forEach(d => {
    select.insertAdjacentHTML('beforeend', `<option value="${d.id}">${d.name} (${d.id})</option>`);
  });
}

function populateFilteredCustomerDropdown(elementId, dsrId, searchQuery = '') {
  const select = document.getElementById(elementId);
  if (!select) return;
  select.innerHTML = '<option value="">-- เลือกร้านค้า --</option>';
  
  const customers = db.getCustomers();
  const dsrs = db.getDSRs();
  const query = searchQuery.toLowerCase().trim();
  
  const sorted = [...customers].sort((a, b) => a.name.localeCompare(b.name, 'th'));
  
  const filtered = sorted.filter(c => {
    // Filter by DSR
    const matchesDsr = !dsrId || c.dsrId === dsrId;
    
    // Filter by Search Query (code, name, province, or dsr name)
    let matchesSearch = true;
    if (query) {
      const dsrName = dsrs.find(d => d.id === c.dsrId)?.name || '';
      matchesSearch = c.name.toLowerCase().includes(query) || 
                      c.id.toLowerCase().includes(query) || 
                      c.province.toLowerCase().includes(query) || 
                      dsrName.toLowerCase().includes(query);
    }
    
    return matchesDsr && matchesSearch;
  });
  
  filtered.forEach(c => {
    select.insertAdjacentHTML('beforeend', `<option value="${c.id}">${c.name} (${c.id} - ${c.province})</option>`);
  });
}

function setupEarnCustomerFilter() {
  const dsrSelect = document.getElementById('earn-dsr-select');
  const searchInput = document.getElementById('earn-customer-search');
  const customerSelect = document.getElementById('earn-customer-select');
  
  const filterHandler = () => {
    const dsrId = dsrSelect.value;
    const query = searchInput.value;
    populateFilteredCustomerDropdown('earn-customer-select', dsrId, query);
  };
  
  dsrSelect.addEventListener('change', filterHandler);
  searchInput.addEventListener('input', filterHandler);
  
  customerSelect.addEventListener('change', (e) => {
    const custId = e.target.value;
    const cust = db.getCustomers().find(c => c.id === custId);
    if (cust && cust.dsrId && !dsrSelect.value) {
      dsrSelect.value = cust.dsrId;
    }
    handleEarnCustomerSegmentChange(custId);
  });
}

function setupClaimCustomerFilter() {
  const dsrSelect = document.getElementById('claim-dsr-select');
  const searchInput = document.getElementById('claim-customer-search');
  const customerSelect = document.getElementById('claim-customer-select');
  
  const filterHandler = () => {
    const dsrId = dsrSelect.value;
    const query = searchInput.value;
    populateFilteredCustomerDropdown('claim-customer-select', dsrId, query);
  };
  
  dsrSelect.addEventListener('change', filterHandler);
  searchInput.addEventListener('input', filterHandler);
  
  customerSelect.addEventListener('change', (e) => {
    const custId = e.target.value;
    const cust = db.getCustomers().find(c => c.id === custId);
    if (cust && cust.dsrId && !dsrSelect.value) {
      dsrSelect.value = cust.dsrId;
    }
    handleClaimCustomerChange(e);
  });
}

function handleEarnCustomerSegmentChange(custId) {
  const rateBtns = document.querySelectorAll('#earn-form .btn-rate');
  const customRateInput = document.getElementById('earn-custom-rate');
  
  if (!custId) {
    rateBtns.forEach(btn => btn.removeAttribute('disabled'));
    return;
  }
  
  const cust = db.getCustomers().find(c => c.id === custId);
  if (!cust) return;
  
  const segment = cust.segment; // "PCO (รถยนต์)", "MCO (มอเตอร์ไซค์)", "ทั้งคู่"
  let validSegment = '';
  if (segment === 'PCO (รถยนต์)') {
    validSegment = 'PCO';
  } else if (segment === 'MCO (มอเตอร์ไซค์)') {
    validSegment = 'MCO';
  }
  
  let currentActiveBtn = document.querySelector('#earn-form .btn-rate.active');
  let isCurrentActiveValid = true;

  rateBtns.forEach(btn => {
    const btnSegment = btn.getAttribute('data-segment');
    if (validSegment && btnSegment && btnSegment !== validSegment) {
      btn.setAttribute('disabled', 'true');
      btn.classList.remove('active');
      if (btn === currentActiveBtn) {
        isCurrentActiveValid = false;
      }
    } else {
      btn.removeAttribute('disabled');
    }
  });
  
  if (!isCurrentActiveValid) {
    const firstEnabled = document.querySelector('#earn-form .btn-rate:not([disabled])');
    if (firstEnabled) {
      firstEnabled.classList.add('active');
      selectedDsrRate = parseFloat(firstEnabled.getAttribute('data-rate'));
      customRateInput.value = '';
    }
  }
  
  calculateEarnPromoValue();
}

function populateEarnDropdowns() {
  populateDsrDropdown('earn-dsr-select');
  const searchInput = document.getElementById('earn-customer-search');
  if (searchInput) searchInput.value = '';
  populateFilteredCustomerDropdown('earn-customer-select', '', '');
  handleEarnCustomerSegmentChange('');
}

function populateClaimDropdowns() {
  populateDsrDropdown('claim-dsr-select');
  const searchInput = document.getElementById('claim-customer-search');
  if (searchInput) searchInput.value = '';
  populateFilteredCustomerDropdown('claim-customer-select', '', '');
}

// ==========================================
// FORMS LOGIC & CALCULATIONS
// ==========================================
function calculateEarnPromoValue() {
  const amount = parseFloat(document.getElementById('earn-amount').value) || 0;
  const promoVal = Math.round((amount * selectedDsrRate) / 100);
  document.getElementById('earn-calculated-val').innerText = `${promoVal.toLocaleString('th-TH')} บาท`;
}

// Add New Customer Form handler
function handleAddCustomerSubmit(e) {
  e.preventDefault();
  const name = document.getElementById('new-cust-name').value.trim();
  const province = document.getElementById('new-cust-province').value;
  const dsrId = document.getElementById('new-cust-dsr').value;
  const address = document.getElementById('new-cust-address').value.trim();

  if (!name || !province || !dsrId) {
    showToast('ข้อมูลไม่ครบ', 'กรุณากรอกข้อมูลที่จำเป็นให้ครบถ้วน', 'warning');
    return;
  }

  db.addCustomer({ name, province, dsrId, address, segment: 'PCO (รถยนต์)' });
  showToast('สำเร็จ', `เพิ่มร้านค้า "${name}" สำเร็จแล้ว`, 'success');
  closeModal('add-customer-modal');
  
  e.target.reset();
  renderCustomers();
}

// Add Sales Earn budget submit handler
function handleEarnFormSubmit(e) {
  e.preventDefault();
  const customerId = document.getElementById('earn-customer-select').value;
  const dsrId = document.getElementById('earn-dsr-select').value;
  const date = document.getElementById('earn-date').value;
  const amount = parseFloat(document.getElementById('earn-amount').value) || 0;
  const description = document.getElementById('earn-desc').value.trim() || 'สะสมงบยอดซื้อน้ำมันเครื่อง';

  if (!customerId || !dsrId || !date || amount <= 0) {
    showToast('ข้อมูลไม่ถูกต้อง', 'กรุณากรอกข้อมูลที่มีเครื่องหมายดาว (*) ให้ครบถ้วน', 'warning');
    return;
  }

  const promoVal = (amount * selectedDsrRate) / 100;

  db.addTransaction({
    customerId,
    dsrId,
    date,
    type: 'earn',
    amount,
    rate: selectedDsrRate,
    promoVal,
    description,
    status: 'approved',
    receiptUrl: ''
  });

  showToast('สะสมงบประมาณสำเร็จ', `เพิ่มงบให้ลูกค้า ${promoVal.toLocaleString('th-TH')} บาท เรียบร้อยแล้ว`, 'success');
  e.target.reset();
  
  document.getElementById('earn-date').value = new Date().toISOString().split('T')[0];
  selectedDsrRate = 3;
  document.querySelectorAll('.btn-rate').forEach(b => {
    b.classList.remove('active');
    if (b.getAttribute('data-rate') === '3') b.classList.add('active');
  });
  document.getElementById('earn-calculated-val').innerText = '0.00 บาท';
  
  switchTab('dashboard');
}

// When claim customer select changes, show current budget
function handleClaimCustomerChange(e) {
  const customerId = e.target.value;
  const budgetInfoBox = document.getElementById('claim-budget-info');

  if (!customerId) {
    budgetInfoBox.style.display = 'none';
    return;
  }

  const stats = db.getCustomerStats(customerId);
  document.getElementById('claim-info-accumulated').innerText = `${stats.accumulated.toLocaleString('th-TH')} ฿`;
  document.getElementById('claim-info-claimed').innerText = `${stats.claimed.toLocaleString('th-TH')} ฿`;
  document.getElementById('claim-info-pending').innerText = `${stats.pendingClaim.toLocaleString('th-TH')} ฿`;
  
  const availableEl = document.getElementById('claim-info-available');
  availableEl.innerText = `${stats.availableToClaim.toLocaleString('th-TH')} ฿`;
  if (stats.availableToClaim < 0) {
    availableEl.className = 'val text-danger';
  } else {
    availableEl.className = 'val text-info';
  }

  budgetInfoBox.style.display = 'block';
  validateClaimAmountLimit();
}

// Check budget limit in real-time (Warning only - do NOT lock button)
function validateClaimAmountLimit() {
  const customerId = document.getElementById('claim-customer-select').value;
  const amount = parseFloat(document.getElementById('claim-amount').value) || 0;
  const warningEl = document.getElementById('claim-amount-warning');

  if (!customerId) return;

  const stats = db.getCustomerStats(customerId);
  
  if (amount > stats.availableToClaim) {
    warningEl.style.display = 'block';
    warningEl.innerHTML = `⚠️ ยอดเบิกของแถม (${amount.toLocaleString('th-TH')} ฿) เกินงบคงเหลือที่มี (${stats.availableToClaim.toLocaleString('th-TH')} ฿) ยอดคงเหลือจะติดลบ และจะหักล้างภายหลัง`;
  } else {
    warningEl.style.display = 'none';
  }
}

// ==========================================
// RECEIPT UPLOAD & COMPRESSION LOGIC
// ==========================================
// สถานะบนรูป: วงกลมหมุนระหว่างบีบอัด -> ติ๊กถูกเมื่อเสร็จ (แทนกล่องแจ้งเตือน)
function setUploadStatus(previewContainerId, state, base64, submitBtnId) {
  const box = document.getElementById(previewContainerId);
  if (!box) return;
  let badge = box.querySelector('.upload-status');
  if (!badge) {
    badge = document.createElement('span');
    box.appendChild(badge);
  }
  let size = box.querySelector('.upload-size');
  if (!size) {
    size = document.createElement('span');
    size.className = 'upload-size';
    box.appendChild(size);
  }
  box.classList.toggle('is-compressing', state === 'loading');
  if (state === 'loading') {
    badge.className = 'upload-status loading';
    badge.innerHTML = '<span class="upload-spinner"></span>';
    size.textContent = '';
  } else if (state === 'done') {
    badge.className = 'upload-status done';
    badge.innerHTML = '<i data-lucide="check"></i>';
    size.textContent = base64 ? `${Math.round(base64.length * 0.75 / 1024)} KB` : '';
    if (window.lucide) lucide.createIcons();
  } else {
    badge.remove();
    size.remove();
  }
  const btn = submitBtnId ? document.getElementById(submitBtnId) : null;
  if (btn) btn.disabled = state === 'loading';
}
function handleReceiptFileSelect(e) {
  if (e.target.files.length) {
    processReceiptFile(e.target.files[0]);
  }
}

function processReceiptFile(file) {
  if (!file.type.match('image.*')) {
    showToast('ไฟล์ไม่รองรับ', 'กรุณาอัปโหลดเฉพาะไฟล์รูปภาพ (JPG, PNG)', 'warning');
    return;
  }

  const reader = new FileReader();
  reader.onload = async (e) => {
    const rawBase64 = e.target.result;
    
    document.getElementById('upload-prompt').style.display = 'none';
    const previewContainer = document.getElementById('receipt-preview-container');
    previewContainer.style.display = 'block';
    document.getElementById('receipt-preview-img').src = rawBase64;
    setUploadStatus('receipt-preview-container', 'loading', '');

    uploadedReceiptBase64 = await compressImage(rawBase64, 800, 0.6);
    document.getElementById('receipt-preview-img').src = uploadedReceiptBase64;
    document.getElementById('claim-receipt-input').removeAttribute('required');
    setUploadStatus('receipt-preview-container', 'done', uploadedReceiptBase64);
  };
  reader.readAsDataURL(file);
}

function resetReceiptUpload() {
  uploadedReceiptBase64 = '';
  document.getElementById('claim-receipt-input').value = '';
  document.getElementById('claim-receipt-input').setAttribute('required', 'true');
  document.getElementById('upload-prompt').style.display = 'flex';
  document.getElementById('receipt-preview-container').style.display = 'none';
  document.getElementById('receipt-preview-img').src = '';
  setUploadStatus('receipt-preview-container', 'clear', '');
}

// Claim form submit
function handleClaimFormSubmit(e) {
  e.preventDefault();
  const customerId = document.getElementById('claim-customer-select').value;
  const dsrId = document.getElementById('claim-dsr-select').value;
  const date = document.getElementById('claim-date').value;
  const amount = parseFloat(document.getElementById('claim-amount').value) || 0;
  const description = document.getElementById('claim-desc').value.trim();

  if (!customerId || !dsrId || !date || amount <= 0 || !description) {
    showToast('กรอกข้อมูลไม่ครบ', 'กรุณาระบุข้อมูลทุกช่องที่มีเครื่องหมายดาว (*)', 'warning');
    return;
  }

  if (!uploadedReceiptBase64) {
    showToast('ขาดหลักฐานบิล', 'กรุณาอัปโหลดรูปภาพบิลหรือใบเสร็จรับเงินด้วยค่ะ', 'warning');
    return;
  }

  db.addTransaction({
    customerId,
    dsrId,
    date,
    type: 'claim',
    amount: 0,
    rate: 0,
    promoVal: amount, // Claimed Value
    description,
    receiptUrl: uploadedReceiptBase64
  });

  showToast('ยื่นเรื่องคำขอเบิกแล้ว', 'คำขอถูกบันทึกและส่งไปยังขั้นตอนรอการอนุมัติบิล', 'success');
  
  e.target.reset();
  document.getElementById('claim-date').value = new Date().toISOString().split('T')[0];
  document.getElementById('claim-budget-info').style.display = 'none';
  resetReceiptUpload();
  updateApprovalBadgeCount();

  switchTab('dashboard');
}

// ==========================================
// DELIVERY FLOW & PHOTO UPLOAD LOGIC
// ==========================================
function renderPendingDeliveries() {
  const isDsr = currentRole !== 'admin';
  const txns = db.getTransactions().filter(t => t.type === 'claim' && t.status === 'approved_delivery');
  const customers = db.getCustomers();
  const dsrs = db.getDSRs();
  
  // 1. Render in the claim tab if exists (admin view)
  const tbodyClaim = document.getElementById('delivery-pending-tbody');
  if (tbodyClaim) {
    tbodyClaim.innerHTML = '';
    if (txns.length === 0) {
      tbodyClaim.innerHTML = `
        <tr>
          <td colspan="5" class="text-center text-muted py-6">
            🎉 ไม่มีของแถมที่รอนำส่งมอบแก่ลูกค้า (ทุกรายการส่งของและถ่ายรูปครบถ้วนแล้ว)
          </td>
        </tr>
      `;
    } else {
      txns.forEach(t => {
        const cust = customers.find(c => c.id === t.customerId);
        const dsr = dsrs.find(d => d.id === t.dsrId);
        const row = document.createElement('tr');
        row.innerHTML = `
          <td><strong>${cust?.name || 'ไม่พบร้าน'}</strong><br><span class="text-muted text-xs">${cust?.province || ''}</span></td>
          <td>${t.description}</td>
          <td style="font-weight:600;">${Math.round(t.promoVal).toLocaleString('th-TH')} ฿</td>
          <td>${dsr?.name || 'ไม่มี'}</td>
          <td style="text-align: center;">
            <button class="btn btn-sm btn-success" onclick="openDeliveryModal('${t.id}')">
              <i data-lucide="camera" style="width:12px;height:12px;"></i> ยืนยันส่งมอบของ
            </button>
          </td>
        `;
        tbodyClaim.appendChild(row);
      });
    }
  }

  // 2. Render in the customers tab if DSR is logged in
  const tbodyCustTab = document.getElementById('customers-delivery-pending-tbody');
  const dsrDeliveriesPanel = document.getElementById('customers-delivery-tracking-panel');
  if (tbodyCustTab && dsrDeliveriesPanel) {
    if (isDsr) {
      dsrDeliveriesPanel.style.display = 'block';
      const dsrTxns = txns.filter(t => t.dsrId === currentRole);
      tbodyCustTab.innerHTML = '';
      if (dsrTxns.length === 0) {
        tbodyCustTab.innerHTML = `
          <tr>
            <td colspan="4" class="text-center text-muted py-6">
              🎉 ไม่มีของแถมที่รอนำส่งมอบ (ทุกรายการส่งของครบถ้วนแล้ว)
            </td>
          </tr>
        `;
      } else {
        dsrTxns.forEach(t => {
          const cust = customers.find(c => c.id === t.customerId);
          const row = document.createElement('tr');
          row.innerHTML = `
            <td><strong>${cust?.name || 'ไม่พบร้าน'}</strong><br><span class="text-muted text-xs">${cust?.province || ''}</span></td>
            <td>${t.description}</td>
            <td style="font-weight:600;">${Math.round(t.promoVal).toLocaleString('th-TH')} ฿</td>
            <td style="text-align: center;">
              <button class="btn btn-sm btn-success" onclick="openDeliveryModal('${t.id}')">
                <i data-lucide="camera" style="width:12px;height:12px;"></i> ยืนยันส่งมอบของ
              </button>
            </td>
          `;
          tbodyCustTab.appendChild(row);
        });
      }
    } else {
      dsrDeliveriesPanel.style.display = 'none';
    }
  }

  if (window.lucide) {
    window.lucide.createIcons();
  }
}

// จำนวนวันที่ให้รายการ "ส่งมอบแล้ว" ค้างอยู่ในหน้าร้านสะสมของเซลล์
const DELIVERED_VISIBLE_DAYS = 30;

// ป้ายสถานะที่กดดูรูปได้ (ถ้าไม่มีรูปก็เป็นป้ายธรรมดา)
function photoTag(cls, label, url, title) {
  if (!url) return `<span class="status-tag ${cls}">${label}</span>`;
  return `<button type="button" class="status-tag ${cls} status-tag-photo" title="กดดูรูป" onclick="event.stopPropagation(); openLightbox('${escapeAttr(url)}', '${escapeAttr(title)}')">${label} <i data-lucide="image" style="width:11px;height:11px;"></i></button>`;
}

function deliveredTag(t) {
  return photoTag('delivered', 'ส่งมอบแล้ว', t.deliveryPhotoUrl, `ภาพส่งมอบของแถม: ${t.description}`);
}

window.openDeliveryModal = function(txnId) {
  const txn = db.getTransactions().find(t => t.id === txnId);
  const custName = db.getCustomers().find(c => c.id === txn?.customerId)?.name || '';
  
  document.getElementById('delivery-txn-id').value = txnId;
  document.getElementById('delivery-modal-subtitle').innerText = `ร้านค้า: ${custName} | ของแถม: ${txn?.description}`;
  
  resetDeliveryPhotoUpload();
  openModal('delivery-upload-modal');
};

function handleDeliveryPhotoSelect(e) {
  if (e.target.files.length) {
    processDeliveryPhoto(e.target.files[0]);
  }
}

function processDeliveryPhoto(file) {
  if (!file.type.match('image.*')) {
    showToast('ไฟล์ไม่รองรับ', 'กรุณาอัปโหลดเฉพาะไฟล์รูปภาพ (JPG, PNG)', 'warning');
    return;
  }

  const reader = new FileReader();
  reader.onload = async (e) => {
    const rawBase64 = e.target.result;
    
    document.getElementById('delivery-upload-prompt').style.display = 'none';
    const previewContainer = document.getElementById('delivery-preview-container');
    previewContainer.style.display = 'block';
    document.getElementById('delivery-preview-img').src = rawBase64;
    setUploadStatus('delivery-preview-container', 'loading', '');

    uploadedDeliveryPhotoBase64 = await compressImage(rawBase64, 800, 0.6);
    document.getElementById('delivery-preview-img').src = uploadedDeliveryPhotoBase64;
    document.getElementById('delivery-photo-input').removeAttribute('required');
    setUploadStatus('delivery-preview-container', 'done', uploadedDeliveryPhotoBase64);
  };
  reader.readAsDataURL(file);
}

function resetDeliveryPhotoUpload() {
  uploadedDeliveryPhotoBase64 = '';
  document.getElementById('delivery-photo-input').value = '';
  document.getElementById('delivery-photo-input').setAttribute('required', 'true');
  document.getElementById('delivery-upload-prompt').style.display = 'flex';
  document.getElementById('delivery-preview-container').style.display = 'none';
  document.getElementById('delivery-preview-img').src = '';
  setUploadStatus('delivery-preview-container', 'clear', '');
}

function handleDeliveryFormSubmit(e) {
  e.preventDefault();
  const txnId = document.getElementById('delivery-txn-id').value;

  if (!txnId) {
    showToast('ข้อผิดพลาด', 'ไม่พบรหัสธุรกรรม', 'error');
    return;
  }

  if (!uploadedDeliveryPhotoBase64) {
    showToast('ขาดรูปภาพ', 'กรุณาแนบรูปภาพถ่ายยืนยันการส่งมอบด้วยค่ะ', 'warning');
    return;
  }

  const success = db.deliverClaim(txnId, uploadedDeliveryPhotoBase64);
  if (success) {
    showToast('ยืนยันสำเร็จ', 'บันทึกภาพถ่ายการส่งมอบของแถมสมบูรณ์ ปิดจบรายการเรียบร้อย', 'success');
    closeModal('delivery-upload-modal');
    renderPendingDeliveries();
    renderMyDeliveries();
    refreshAllActiveViews();
  } else {
    showToast('เกิดข้อผิดพลาด', 'ไม่สามารถบันทึกการส่งมอบได้', 'error');
  }
}

// ==========================================
// APPROVAL & AUDIT BOARD
// ==========================================
function renderApproval() {
  const txns = db.getTransactions().filter(t => t.type === 'claim' && t.status === 'pending');
  const customers = db.getCustomers();
  const dsrs = db.getDSRs();
  const container = document.getElementById('audit-claims-list');
  
  container.innerHTML = '';
  document.getElementById('approval-count-badge').innerText = `${txns.length} รายการรอดำเนินการ`;

  if (txns.length === 0) {
    container.innerHTML = `
      <div class="text-center py-12 text-muted">
        <i data-lucide="check-circle" style="width:48px;height:48px;color:var(--color-success);margin:0 auto 16px;"></i>
        <h3>ไม่มีรายการค้างอนุมัติ</h3>
        <p class="text-sm mt-2">DSR ได้ส่งใบเบิกครบถ้วนและได้รับอนุมัติเรียบร้อยทั้งหมดแล้ว</p>
      </div>
    `;
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  txns.forEach(t => {
    const cust = customers.find(c => c.id === t.customerId);
    const dsr = dsrs.find(d => d.id === t.dsrId);
    const stats = db.getCustomerStats(t.customerId);
    
    const remainingAfter = stats.remaining - t.promoVal;
    const remainingAfterClass = remainingAfter < 0 ? 'text-danger' : 'text-primary';

    const auditCard = `
      <div class="audit-card" id="audit-card-${t.id}">
        <div class="audit-card-body">
          <!-- Left: Receipt Image Preview -->
          <div class="audit-receipt-wrapper" onclick="openLightbox('${t.receiptUrl}', 'หลักฐานเคลม: ${t.description}')">
            <img src="${t.receiptUrl}" alt="Receipt Document">
            <div class="audit-receipt-overlay">
              <i data-lucide="maximize-2" style="width:16px;height:16px;margin-right:6px;"></i> ขยายรูป
            </div>
          </div>
          
          <!-- Right: Audit details -->
          <div class="audit-info-panel">
            <div>
              <div class="flex-between" style="border-bottom: 1px solid var(--border-color); padding-bottom:8px; margin-bottom:12px;">
                <h3 class="font-semibold text-primary" style="font-size:15px;">${cust?.name || 'ร้านค้า'}</h3>
                <span class="tag-province">${cust?.province || 'ไม่ระบุ'}</span>
              </div>

              <div class="audit-row-grid">
                <div>
                  <span class="audit-item-lbl">รายละเอียดของแถม</span>
                  <div class="audit-item-val">${t.description}</div>
                </div>
                <div>
                  <span class="audit-item-lbl">ยอดเบิกของแถม</span>
                  <div class="audit-item-val text-warning" style="font-size:16px;font-weight:700;">${t.promoVal.toLocaleString('th-TH')} ฿</div>
                </div>
                <div>
                  <span class="audit-item-lbl">ผู้ยื่นคำขอ (DSR)</span>
                  <div class="audit-item-val">${dsr?.name || 'ไม่พบชื่อ'} (DSR: ${t.dsrId})</div>
                </div>
                <div>
                  <span class="audit-item-lbl">วันที่แจ้งซื้อ</span>
                  <div class="audit-item-val">${formatThaiDate(t.date)}</div>
                </div>
                <div>
                  <span class="audit-item-lbl">งบคงเหลือก่อนหน้า</span>
                  <div class="audit-item-val text-success">${stats.remaining.toLocaleString('th-TH')} ฿</div>
                </div>
                <div>
                  <span class="audit-item-lbl">งบเหลือคาดการณ์หลังอนุมัติ</span>
                  <div class="audit-item-val ${remainingAfterClass}">${remainingAfter.toLocaleString('th-TH')} ฿</div>
                </div>
              </div>
            </div>

            <div class="audit-actions">
              <button class="btn btn-secondary text-danger" onclick="triggerRejectClaim('${t.id}')">
                <i data-lucide="x-circle"></i> ปฏิเสธบิล
              </button>
              <button class="btn btn-success" onclick="approveClaim('${t.id}', '${cust?.name || ''}')">
                <i data-lucide="check-circle-2"></i> อนุมัติและรอส่งมอบ
              </button>
            </div>
          </div>
        </div>
      </div>
    `;
    container.insertAdjacentHTML('beforeend', auditCard);
  });

  if (window.lucide) {
    window.lucide.createIcons();
  }
}

// Approve claim
window.approveClaim = function(txnId, customerName) {
  const overflow = db.getClaimOverflow(txnId);
  if (overflow > 0 && !confirm(`ใบเบิกนี้เกินยอดคงเหลือของร้าน ${overflow.toLocaleString('th-TH')} ฿\nถ้าอนุมัติ ยอดร้านจะติดลบ และหักจากยอดที่ร้านได้งวดถัดไป\n\nยืนยันอนุมัติ?`)) {
    return;
  }
  const success = db.approveClaim(txnId);
  if (success) {
    showToast('อนุมัติบิลสำเร็จ', `อนุมัติของแถมของร้าน "${customerName}" เรียบร้อยแล้ว (สถานะรอนำส่งของ)`, 'success');
    renderApproval();
    updateApprovalBadgeCount();
  } else {
    showToast('เกิดข้อผิดพลาด', 'ไม่สามารถอนุมัติรายการนี้ได้', 'error');
  }
};

// Open reject dialog
window.triggerRejectClaim = function(txnId) {
  document.getElementById('reject-txn-id').value = txnId;
  document.getElementById('reject-reason-input').value = '';
  openModal('reject-modal');
};

function handleRejectFormSubmit(e) {
  e.preventDefault();
  const txnId = document.getElementById('reject-txn-id').value;
  const reason = document.getElementById('reject-reason-input').value.trim();

  if (!txnId || !reason) {
    showToast('ข้อมูลไม่ครบ', 'กรุณากรอกเหตุผลที่ปฏิเสธ', 'warning');
    return;
  }

  const success = db.rejectClaim(txnId, reason);
  if (success) {
    showToast('ปฏิเสธคำขอสำเร็จ', 'ระบบส่งคืนเรื่องกลับไปยังเซลล์ DSR พร้อมเหตุผลเรียบร้อย', 'info');
    closeModal('reject-modal');
    renderApproval();
    updateApprovalBadgeCount();
  } else {
    showToast('เกิดข้อผิดพลาด', 'ไม่สามารถดำเนินการปฏิเสธบิลนี้ได้', 'error');
  }
}

function updateApprovalBadgeCount() {
  const pendingCount = db.getTransactions().filter(t => t.type === 'claim' && t.status === 'pending').length;
  if (pendingCount > 0) {
    approvalBadge.style.display = 'inline-block';
    approvalBadge.innerText = pendingCount;
  } else {
    approvalBadge.style.display = 'none';
  }
}

// ==========================================
// DATA BACKUP & GOOGLE SHEETS SETTINGS
// ==========================================
function renderSettingsTab() {
  const urlInput = document.getElementById('gas-webapp-url-input');
  if (urlInput) {
    urlInput.value = db.getGasUrl();
  }
  const lastSyncEl = document.getElementById('last-sync-info');
  if (lastSyncEl) {
    const lastSync = db.getLastSyncTime();
    lastSyncEl.innerText = lastSync
      ? `ซิงค์กับ Google Sheets ล่าสุดเมื่อ: ${new Date(lastSync).toLocaleString('th-TH')}`
      : 'ยังไม่ได้ซิงค์ข้อมูลกับ Google Sheets';
  }
  renderPeriodsList();
}

async function handleSaveGasUrl() {
  const urlInput = document.getElementById('gas-webapp-url-input');
  const url = urlInput ? urlInput.value.trim() : '';

  if (!url) {
    db.setGasUrl('');
    updateCloudStatusUI('offline', 'โหมดออฟไลน์ (Local Cache)');
    showToast('บันทึกสำเร็จ', 'ยกเลิกการเชื่อมต่อ Google Sheets แล้ว (ทำงานโหมดออฟไลน์)', 'info');
    return;
  }

  if (!url.startsWith('https://script.google.com/')) {
    showToast('URL ไม่ถูกต้อง', 'กรุณาวางลิงก์ Web App URL จาก Google Apps Script ที่ขึ้นต้นด้วย https://script.google.com/...', 'warning');
    return;
  }

  db.setGasUrl(url);
  showToast('กำลังเชื่อมต่อ...', 'กำลังซิงค์ข้อมูลกับ Google Sheets ของคุณ...', 'info');

  const res = await db.syncFromCloud({ autoSeedIfEmpty: true });
  if (res.ok) {
    showToast('เชื่อมต่อสำเร็จ!', 'ซิงค์ฐานข้อมูลกับ Google Sheets เรียบร้อยแล้ว', 'success');
    refreshAllActiveViews();
  } else {
    showToast('เชื่อมต่อไม่สำเร็จ', `ไม่สามารถติดต่อ Apps Script ได้ กรุณาตรวจสอบว่าตั้งค่าสิทธิ์เป็น "ทุกคน (Anyone)" แล้ว`, 'error');
  }
}

async function handleManualSyncFromCloud() {
  if (!db.getGasUrl()) {
    showToast('ยังไม่ได้เชื่อมต่อ', 'กรุณาใส่ลิงก์ Web App URL ในเมนู "ตั้งค่าระบบ" ก่อนซิงค์ข้อมูล', 'warning');
    if (currentRole === 'admin') {
      switchTab('settings');
    }
    return;
  }

  showToast('กำลังซิงค์ข้อมูล...', 'กำลังดึงข้อมูลล่าสุดจาก Google Sheets...', 'info');
  const res = await db.syncFromCloud({ autoSeedIfEmpty: true });
  if (res.ok) {
    showToast('ซิงค์ข้อมูลสำเร็จ', 'อัปเดตข้อมูลล่าสุดจาก Google Sheets เรียบร้อยแล้ว', 'success');
    refreshAllActiveViews();
  } else {
    showToast('ซิงค์ล้มเหลว', 'ไม่สามารถดึงข้อมูลจาก Google Sheets ได้ในขณะนี้', 'error');
  }
}

function handleDatabaseExport() {
  const jsonStr = db.exportData();
  const dataUri = 'data:application/json;charset=utf-8,'+ encodeURIComponent(jsonStr);
  const exportFileDefaultName = `castrol_promo_backup_${new Date().toISOString().split('T')[0]}.json`;
  
  const linkElement = document.createElement('a');
  linkElement.setAttribute('href', dataUri);
  linkElement.setAttribute('download', exportFileDefaultName);
  linkElement.click();

  showToast('ส่งออกสำเร็จ', 'ไฟล์ฐานข้อมูลถูกดาวน์โหลดเก็บไว้ที่เครื่องของคุณเรียบร้อย', 'success');
}

function handleDatabaseReset() {
  if (confirm('ล้างข้อมูลที่เก็บไว้ในเบราว์เซอร์เครื่องนี้ แล้วดึงใหม่จาก Google Sheets ใช่หรือไม่? (ข้อมูลบนชีตไม่ถูกลบ)')) {
    db.clearLocalCache();
    showToast('ล้างแคชแล้ว', 'กำลังโหลดข้อมูลใหม่จาก Google Sheets...', 'info');
    setTimeout(() => {
      location.reload();
    }, 800);
  }
}

// ==========================================
// OPENING BALANCE & PERIOD CLOSE (Settings Tab)
// ==========================================
function handleDownloadOpeningTemplate() {
  const dsrs = db.getDSRs();
  const csvCell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['customerId', 'amount', 'note', 'customerName', 'dsr']];
  db.getCustomers()
    .slice()
    .sort((a, b) => String(a.dsrId).localeCompare(String(b.dsrId)) || String(a.name).localeCompare(String(b.name)))
    .forEach(c => {
      rows.push([c.id, '', '', c.name, dsrs.find(d => d.id === c.dsrId)?.name || c.dsrId || '']);
    });
  const csv = '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  link.download = 'opening_balance_template_2569-09-30.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function handleOpeningImport(e) {
  const file = e.target.files[0];
  if (!file) return;
  const resultEl = document.getElementById('opening-import-result');
  const reader = new FileReader();
  reader.onload = async (evt) => {
    const res = await db.importOpeningBalances(evt.target.result);
    const parts = [`นำเข้า ${res.added} ร้าน${res.total !== undefined ? ` (รวม ${Math.round(res.total).toLocaleString('th-TH')} ฿)` : ''}`];
    if (res.skipped?.length) parts.push(`ข้าม ${res.skipped.length} ร้าน (มียอดยกมาแล้ว)`);
    if (res.unknown?.length) parts.push(`ไม่พบรหัสร้าน: ${res.unknown.slice(0, 10).join(', ')}${res.unknown.length > 10 ? '…' : ''}`);
    if (res.invalid?.length) parts.push(`แถวรูปแบบผิด ${res.invalid.length} แถว`);
    if (resultEl) resultEl.innerText = parts.join(' • ');
    if (res.ok) {
      showToast('นำเข้ายอดยกมาแล้ว', parts[0], 'success');
    } else {
      showToast('บันทึกลง Google Sheets ไม่สำเร็จ', res.error || 'กรุณาลองซิงค์ใหม่', 'error');
    }
    e.target.value = '';
    refreshAllActiveViews();
  };
  reader.readAsText(file, 'utf-8');
}

function renderPeriodsList() {
  const el = document.getElementById('periods-list');
  if (!el) return;
  const periods = db.getPeriods();
  if (periods.length === 0) {
    el.innerHTML = '<p class="text-muted text-sm">ยังไม่มีข้อมูลงวด (เชื่อมต่อ Google Sheets แล้วกดดึงข้อมูล)</p>';
    return;
  }
  const firstOpen = periods.find(p => p.status !== 'closed');
  const closedList = periods.filter(p => p.status === 'closed');
  const lastClosed = closedList[closedList.length - 1];
  const thDate = iso => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
  };
  el.innerHTML = periods.map(p => {
    const closed = p.status === 'closed';
    const closedInfo = closed && p.closedAt ? ` • ปิดเมื่อ ${new Date(p.closedAt).toLocaleString('th-TH')} โดย ${escapeHtml(p.closedBy || '-')}` : '';
    const lockInfo = !closed ? ` • ล็อกอัตโนมัติเมื่อกดคำนวณตั้งแต่ ${thDate(db.autoLockDateOf(p.periodKey))}` : '';
    const noteInfo = p.note ? ` • ${escapeHtml(p.note)}` : '';
    let btn = '';
    if (!closed && firstOpen && firstOpen.periodKey === p.periodKey) {
      btn = `<button class="btn btn-sm btn-primary" onclick="closePeriodFromUI('${p.periodKey}')">ปิดงวดนี้</button>`;
    } else if (closed && lastClosed && lastClosed.periodKey === p.periodKey) {
      btn = `<button class="btn btn-sm btn-secondary" onclick="reopenPeriodFromUI('${p.periodKey}')">เปิดงวดใหม่</button>`;
    }
    return `<div class="flex-between" style="padding: 6px 0; border-bottom: 1px solid var(--border-color, rgba(128,128,128,0.2)); gap: 8px;">
      <div><strong>${p.periodKey}</strong> <span class="status-tag ${closed ? 'approved' : 'pending'}">${closed ? 'ปิดแล้ว' : 'เปิดอยู่'}</span><span class="text-muted text-xs">${closedInfo}${lockInfo}${noteInfo}</span></div>
      ${btn}
    </div>`;
  }).join('');
}

window.reopenPeriodFromUI = async function(periodKey) {
  if (!confirm(`เปิดงวด ${periodKey} ใหม่?\n\nใช้เมื่อมีการแก้บิลย้อนหลังเท่านั้น หลังเปิดให้กดคำนวณโปร ระบบจะคำนวณเดือนนี้ใหม่ และถ้าเลยวันที่ 10 ของเดือนถัดไปแล้วจะล็อกกลับเองในรอบนั้น`)) return;
  const res = await db.reopenPeriod(periodKey);
  if (res.ok) {
    showToast('เปิดงวดใหม่แล้ว', `งวด ${periodKey} — กดคำนวณโปรเพื่ออัปเดตยอด`, 'success');
  } else {
    showToast('เปิดงวดไม่สำเร็จ', res.error || '', 'error');
  }
  refreshAllActiveViews();
};

window.closePeriodFromUI = async function(periodKey) {
  if (!confirm(`ปิดงวด ${periodKey}?\n\nระบบจะคำนวณโปรจาก sales_raw ล่าสุดก่อน แล้วล็อกยอดค้างแถมของงวดนี้ (แก้ภายหลังได้ด้วยรายการปรับยอดเท่านั้น)`)) return;
  showToast('กำลังปิดงวด...', 'คำนวณโปรล่าสุดก่อนล็อกยอด', 'info');
  const calc = await db.syncPromosFromSalesRaw({ startMonth: 10 });
  if (!calc.ok) {
    showToast('ปิดงวดไม่สำเร็จ', `คำนวณโปรไม่สำเร็จ: ${calc.error || ''}`, 'error');
    return;
  }
  const res = await db.closePeriod(periodKey);
  if (res.ok) {
    const q = res.postedQuarterEntries ? ` • ลงยอดโปรรายไตรมาส ${res.postedQuarterEntries} รายการ` : '';
    showToast('ปิดงวดแล้ว', `งวด ${periodKey} ถูกล็อกแล้ว${q}`, 'success');
  } else {
    showToast('ปิดงวดไม่สำเร็จ', res.error || '', 'error');
  }
  refreshAllActiveViews();
};

// ==========================================
// UTILITY FUNCTIONS
// ==========================================

// Theme Toggler
function toggleTheme() {
  if (document.body.classList.contains('dark-theme')) {
    document.body.classList.remove('dark-theme');
    document.body.classList.add('light-theme');
    localStorage.setItem('castrol_theme', 'light-theme');
  } else {
    document.body.classList.remove('light-theme');
    document.body.classList.add('dark-theme');
    localStorage.setItem('castrol_theme', 'dark-theme');
  }
}

// Modal Control
window.openModal = function(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) modal.classList.add('active');
};

window.closeModal = function(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) modal.classList.remove('active');
};

// Lightbox preview for receipts & photos
window.openLightbox = function(imgSrc, title) {
  const lightbox = document.getElementById('receipt-lightbox');
  const img = document.getElementById('lightbox-img');
  const titleEl = document.getElementById('lightbox-title');
  
  if (lightbox && img) {
    img.src = imgSrc;
    if (titleEl) titleEl.innerText = title || 'หลักฐานเอกสาร/ภาพส่งมอบ';
    lightbox.classList.add('active');
  }
};

// Format Date to Thai locale readable layout
function formatThaiDate(dateString) {
  if (!dateString) return '';
  const date = new Date(dateString);
  const months = [
    'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
    'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
  ];
  const day = date.getDate();
  const month = months[date.getMonth()];
  const year = date.getFullYear() + 543; // Buddhist Era
  return `${day} ${month} ${year}`;
}

// Toast Notifications System
function showToast(title, message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toastId = 'toast-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  
  let iconName = 'info';
  if (type === 'success') iconName = 'check-circle';
  if (type === 'warning') iconName = 'alert-triangle';
  if (type === 'error') iconName = 'x-circle';

  const toastHtml = `
    <div class="toast ${type}" id="${toastId}">
      <div class="toast-icon">
        <i data-lucide="${iconName}"></i>
      </div>
      <div class="toast-content">
        <div class="toast-title">${title}</div>
        <div class="toast-message">${message}</div>
      </div>
      <button class="toast-close" onclick="document.getElementById('${toastId}').remove()">
        <i data-lucide="x" style="width:14px;height:14px;"></i>
      </button>
    </div>
  `;

  container.insertAdjacentHTML('beforeend', toastHtml);
  
  if (window.lucide) {
    window.lucide.createIcons();
  }

  // แสดงไม่เกิน 3 กล่องพร้อมกัน (เอากล่องเก่าสุดออก)
  while (container.children.length > 3) container.firstElementChild.remove();

  // หายเองหลัง 5 วินาที (ไม่พึ่ง animationend ซึ่ง Safari บางครั้งไม่ส่ง ทำให้กล่องค้าง)
  setTimeout(() => {
    const el = document.getElementById(toastId);
    if (!el) return;
    el.classList.add('toast-hide');
    setTimeout(() => el.remove(), 350);
  }, 5000);
}

// ==========================================
// PHASE 3: DSR OVERVIEW RENDERING FUNCTIONS
// ==========================================
function renderDsrTab() {
  const dsrs = db.getDSRs();
  const customers = db.getCustomers();
  const txns = db.getTransactions();
  
  if (dsrs.length === 0) return;
  if (!selectedDsrId) selectedDsrId = dsrs[0].id;
  
  // Update titles
  const selectedDsr = dsrs.find(d => d.id === selectedDsrId);
  if (selectedDsr) {
    document.getElementById('dsr-selected-title').innerHTML = `<i data-lucide="users"></i> ร้านค้าในการดูแลของ ${selectedDsr.name}`;
    document.getElementById('dsr-delivery-title').innerHTML = `<i data-lucide="truck"></i> งานส่งมอบที่ค้างของ ${selectedDsr.name}`;
  }

  // Render cards
  const cardsContainer = document.getElementById('dsr-cards-container');
  cardsContainer.innerHTML = '';
  
  dsrs.forEach(d => {
    const dsrCusts = customers.filter(c => c.dsrId === d.id);
    let dsrAccumulated = 0;
    let dsrClaimed = 0;
    let dsrRemaining = 0;
    let dsrPendingDeliveries = 0;
    
    dsrCusts.forEach(c => {
      const stats = db.getCustomerStats(c.id);
      dsrAccumulated += stats.accumulated;
      dsrClaimed += stats.claimed;
      dsrRemaining += stats.remaining;
    });
    
    const pendingTxns = txns.filter(t => t.dsrId === d.id && t.type === 'claim' && t.status === 'approved_delivery');
    dsrPendingDeliveries = pendingTxns.length;
    
    const isActive = d.id === selectedDsrId ? 'active' : '';
    const badgeHtml = dsrPendingDeliveries > 0 ? `<span class="dsr-card-badge">รอส่งมอบ ${dsrPendingDeliveries}</span>` : '';
    
    const cardHtml = `
      <div class="dsr-card ${isActive}" data-dsr-id="${d.id}">
        ${badgeHtml}
        <div class="dsr-card-header">
          <span class="dsr-card-name">${d.name}</span>
          <span class="dsr-card-phone">${d.phone || ''}</span>
        </div>
        <div class="dsr-card-stats">
          <div class="dsr-card-stat">
            <span class="lbl">ร้านค้า</span>
            <span class="val">${dsrCusts.length} แห่ง</span>
          </div>
          <div class="dsr-card-stat">
            <span class="lbl">งบสะสม</span>
            <span class="val text-success">${dsrAccumulated.toLocaleString('th-TH')} ฿</span>
          </div>
          <div class="dsr-card-stat">
            <span class="lbl">เบิกแล้ว</span>
            <span class="val text-warning">${dsrClaimed.toLocaleString('th-TH')} ฿</span>
          </div>
          <div class="dsr-card-stat">
            <span class="lbl">คงเหลือ</span>
            <span class="val text-primary" style="font-weight:700;">${dsrRemaining.toLocaleString('th-TH')} ฿</span>
          </div>
        </div>
      </div>
    `;
    cardsContainer.insertAdjacentHTML('beforeend', cardHtml);
  });
  
  // Bind Card Click Events
  document.querySelectorAll('.dsr-card').forEach(card => {
    card.addEventListener('click', () => {
      selectedDsrId = card.getAttribute('data-dsr-id');
      renderDsrTab();
    });
  });

  // Render Details
  renderDsrDetails();
}

function renderDsrDetails() {
  const searchQueryEl = document.getElementById('dsr-customer-search-input');
  const searchQuery = searchQueryEl ? searchQueryEl.value.toLowerCase().trim() : '';
  const customers = db.getCustomers();
  const txns = db.getTransactions();
  
  const dsrCusts = customers.filter(c => c.dsrId === selectedDsrId && 
    (c.name.toLowerCase().includes(searchQuery) || c.id.toLowerCase().includes(searchQuery) || c.province.toLowerCase().includes(searchQuery))
  );
  
  // Table Tbody
  const tbody = document.getElementById('dsr-customers-tbody');
  if (tbody) {
    tbody.innerHTML = '';
    
    if (dsrCusts.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-center text-muted py-6">ไม่พบร้านค้าในเขตนี้</td></tr>`;
    } else {
      dsrCusts.forEach(c => {
        const stats = db.getCustomerStats(c.id);
        const remainingClass = stats.remaining < 0 ? 'text-danger' : 'text-primary';
        
        // Check for pending deliveries
        const hasPendingDelivery = txns.some(t => t.customerId === c.id && t.type === 'claim' && t.status === 'approved_delivery');
        const deliveryBadge = (hasPendingDelivery ? ` <span class="status-tag approved_delivery" style="font-size: 10px; padding: 1px 4px; margin-left:4px;">รอส่งมอบ</span>` : '') + goDeepBadge(c);
        
        let segmentBadge = '';
        segmentBadge = customerGroupBadge(c, false);

        const row = document.createElement('tr');
        row.innerHTML = `
          <td><strong>${c.id}</strong></td>
          <td><span class="font-semibold">${c.name}</span>${deliveryBadge}</td>
          <td><span class="tag-province">${c.province}</span><br>${segmentBadge}</td>
          <td style="font-weight:600;">${Math.round(stats.accumulated).toLocaleString('th-TH')} ฿</td>
          <td class="text-success" style="font-weight:600;">${Math.round(stats.claimed).toLocaleString('th-TH')} ฿</td>
          <td class="${remainingClass}" style="font-weight:700;">${Math.round(stats.remaining).toLocaleString('th-TH')} ฿</td>
          <td>
            <div class="action-btn-group">
              <button class="btn btn-sm btn-secondary" onclick="openLedger('${c.id}')">
                <i data-lucide="book-open" style="width:12px;height:12px;"></i> สมุดบัญชี
              </button>
            </div>
          </td>
        `;
        tbody.appendChild(row);
      });
    }
  }

  // Render DSR Pending Deliveries
  const pendingListEl = document.getElementById('dsr-pending-deliveries-list');
  if (pendingListEl) {
    pendingListEl.innerHTML = '';
    
    const pendingTxns = txns.filter(t => t.dsrId === selectedDsrId && t.type === 'claim' && t.status === 'approved_delivery');
    
    if (pendingTxns.length === 0) {
      pendingListEl.innerHTML = `
        <div class="text-center py-8 text-muted">
          <i data-lucide="check-circle" style="width:32px;height:32px;color:var(--color-success);margin: 0 auto 8px;"></i>
          <p>ไม่มีงานค้างส่งมอบของ DSR นี้</p>
        </div>
      `;
    } else {
      pendingTxns.forEach(t => {
        const custName = customers.find(c => c.id === t.customerId)?.name || 'ไม่พบชื่อร้าน';
        
        const itemHtml = `
          <div class="claim-strip-item">
            <div class="claim-strip-left">
              <span class="claim-strip-title">${custName}</span>
              <span class="claim-strip-subtitle">
                <span>ของแถม: ${t.description}</span>
                <span>•</span>
                <span>มูลค่า: ${t.promoVal.toLocaleString('th-TH')} ฿</span>
              </span>
            </div>
            <div class="claim-strip-right">
              <button class="btn btn-sm btn-success" onclick="openDeliveryModal('${t.id}')">
                <i data-lucide="camera" style="width:10px;height:10px;"></i> นำส่งของ
              </button>
            </div>
          </div>
        `;
        pendingListEl.insertAdjacentHTML('beforeend', itemHtml);
      });
    }
  }
  
  if (window.lucide) {
    window.lucide.createIcons();
  }
}

// ==========================================
// ROW ACTIONS: EARN AND CLAIM MODALS LOGIC
// ==========================================

function handleEarnModalCustomerSegmentChange(custId) {
  const rateBtns = document.querySelectorAll('#earn-modal-form .btn-rate');
  const customRateInput = document.getElementById('earn-modal-custom-rate');
  
  if (!custId) {
    rateBtns.forEach(btn => btn.removeAttribute('disabled'));
    return;
  }
  
  const cust = db.getCustomers().find(c => c.id === custId);
  if (!cust) return;
  
  const segment = cust.segment;
  let validSegment = '';
  if (segment === 'PCO (รถยนต์)') {
    validSegment = 'PCO';
  } else if (segment === 'MCO (มอเตอร์ไซค์)') {
    validSegment = 'MCO';
  }
  
  let currentActiveBtn = document.querySelector('#earn-modal-form .btn-rate.active');
  let isCurrentActiveValid = true;

  rateBtns.forEach(btn => {
    const btnSegment = btn.getAttribute('data-segment');
    if (validSegment && btnSegment && btnSegment !== validSegment) {
      btn.setAttribute('disabled', 'true');
      btn.classList.remove('active');
      if (btn === currentActiveBtn) {
        isCurrentActiveValid = false;
      }
    } else {
      btn.removeAttribute('disabled');
    }
  });
  
  if (!isCurrentActiveValid) {
    const firstEnabled = document.querySelector('#earn-modal-form .btn-rate:not([disabled])');
    if (firstEnabled) {
      firstEnabled.classList.add('active');
      selectedModalDsrRate = parseFloat(firstEnabled.getAttribute('data-rate'));
      customRateInput.value = '';
    }
  } else if (currentActiveBtn) {
    selectedModalDsrRate = parseFloat(currentActiveBtn.getAttribute('data-rate'));
  }
  
  calculateEarnModalPromoValue();
}

function calculateEarnModalPromoValue() {
  const amount = parseFloat(document.getElementById('earn-modal-amount').value) || 0;
  const promoVal = Math.round((amount * selectedModalDsrRate) / 100);
  document.getElementById('earn-modal-calculated-val').innerText = `${promoVal.toLocaleString('th-TH')} ฿`;
}

window.openEarnModal = function(customerId) {
  const customer = db.getCustomers().find(c => c.id === customerId);
  const dsrs = db.getDSRs();
  
  if (!customer) return;
  
  const dsrObj = dsrs.find(d => d.id === customer.dsrId);
  const dsrName = dsrObj ? dsrObj.name : customer.dsrId;
  
  document.getElementById('earn-modal-cust-id').value = customerId;
  document.getElementById('earn-modal-cust-name').innerText = `${customer.name} (${customer.id})`;
  
  document.getElementById('earn-modal-dsr-id').value = customer.dsrId;
  document.getElementById('earn-modal-dsr-name').innerText = dsrName;
  
  const today = new Date().toISOString().split('T')[0];
  document.getElementById('earn-modal-date').value = today;
  document.getElementById('earn-modal-qty').value = 1;
  document.getElementById('earn-modal-amount').value = '';
  document.getElementById('earn-modal-desc').value = '';
  
  const rateBtns = document.querySelectorAll('#earn-modal-form .btn-rate');
  rateBtns.forEach(b => b.classList.remove('active'));
  
  const segment = customer.segment;
  let defaultRate = '3';
  if (segment === 'MCO (มอเตอร์ไซค์)') {
    defaultRate = '1.5';
  }
  
  const defaultBtn = Array.from(rateBtns).find(b => b.getAttribute('data-rate') === defaultRate);
  if (defaultBtn) {
    defaultBtn.classList.add('active');
    selectedModalDsrRate = parseFloat(defaultRate);
  }
  
  document.getElementById('earn-modal-custom-rate').value = '';
  
  handleEarnModalCustomerSegmentChange(customerId);
  calculateEarnModalPromoValue();
  
  openModal('earn-modal');
  
  if (window.lucide) {
    window.lucide.createIcons();
  }
};

window.openClaimModal = function(customerId) {
  const customer = db.getCustomers().find(c => c.id === customerId);
  const dsrs = db.getDSRs();
  
  if (!customer) return;
  
  const dsrObj = dsrs.find(d => d.id === customer.dsrId);
  const dsrName = dsrObj ? dsrObj.name : customer.dsrId;
  
  document.getElementById('claim-modal-cust-id').value = customerId;
  document.getElementById('claim-modal-cust-name').innerText = `${customer.name} (${customer.id})`;
  
  document.getElementById('claim-modal-dsr-id').value = customer.dsrId;
  document.getElementById('claim-modal-dsr-name').innerText = dsrName;
  
  const today = new Date().toISOString().split('T')[0];
  document.getElementById('claim-modal-date').value = today;
  document.getElementById('claim-modal-amount').value = '';
  document.getElementById('claim-modal-desc').value = '';
  document.getElementById('claim-modal-amount-warning').style.display = 'none';
  
  resetModalReceiptUpload();
  
  const stats = db.getCustomerStats(customerId);
  document.getElementById('claim-modal-info-accumulated').innerText = `${Math.round(stats.accumulated).toLocaleString('th-TH')} ฿`;
  document.getElementById('claim-modal-info-claimed').innerText = `${Math.round(stats.claimed).toLocaleString('th-TH')} ฿`;
  document.getElementById('claim-modal-info-pending').innerText = `${Math.round(stats.pendingClaim).toLocaleString('th-TH')} ฿`;
  
  const availableEl = document.getElementById('claim-modal-info-available');
  availableEl.innerText = `${Math.round(stats.availableToClaim).toLocaleString('th-TH')} ฿`;
  if (stats.availableToClaim < 0) {
    availableEl.className = 'val text-danger';
  } else {
    availableEl.className = 'val text-info';
  }
  
  openModal('claim-modal');
  
  if (window.lucide) {
    window.lucide.createIcons();
  }
};

function resetModalReceiptUpload() {
  uploadedModalReceiptBase64 = '';
  document.getElementById('claim-modal-receipt-input').value = '';
  document.getElementById('claim-modal-receipt-input').setAttribute('required', 'true');
  document.getElementById('receipt-modal-upload-prompt').style.display = 'flex';
  document.getElementById('receipt-modal-preview-container').style.display = 'none';
  document.getElementById('receipt-modal-preview-img').src = '';
  setUploadStatus('receipt-modal-preview-container', 'clear', '', 'claim-modal-submit-btn');
}

function handleModalReceiptFileSelect(e) {
  if (e.target.files.length) {
    processModalReceiptFile(e.target.files[0]);
  }
}

function processModalReceiptFile(file) {
  if (!file.type.match('image.*')) {
    showToast('ไฟล์ไม่รองรับ', 'กรุณาอัปโหลดเฉพาะไฟล์รูปภาพ (JPG, PNG)', 'warning');
    return;
  }

  const reader = new FileReader();
  reader.onload = async (e) => {
    const rawBase64 = e.target.result;
    
    document.getElementById('receipt-modal-upload-prompt').style.display = 'none';
    const previewContainer = document.getElementById('receipt-modal-preview-container');
    previewContainer.style.display = 'block';
    document.getElementById('receipt-modal-preview-img').src = rawBase64;
    setUploadStatus('receipt-modal-preview-container', 'loading', '', 'claim-modal-submit-btn');

    uploadedModalReceiptBase64 = await compressImage(rawBase64, 800, 0.6);
    document.getElementById('receipt-modal-preview-img').src = uploadedModalReceiptBase64;
    document.getElementById('claim-modal-receipt-input').removeAttribute('required');
    setUploadStatus('receipt-modal-preview-container', 'done', uploadedModalReceiptBase64, 'claim-modal-submit-btn');
  };
  reader.readAsDataURL(file);
}

function validateModalClaimAmountLimit() {
  const customerId = document.getElementById('claim-modal-cust-id').value;
  const amount = parseFloat(document.getElementById('claim-modal-amount').value) || 0;
  const warningEl = document.getElementById('claim-modal-amount-warning');

  if (!customerId) return;

  const stats = db.getCustomerStats(customerId);
  
  if (amount > stats.availableToClaim) {
    warningEl.style.display = 'block';
    warningEl.innerHTML = `⚠️ ยอดเบิกของแถม (${Math.round(amount).toLocaleString('th-TH')} ฿) เกินงบคงเหลือที่มี (${Math.round(stats.availableToClaim).toLocaleString('th-TH')} ฿) ยอดคงเหลือจะติดลบ`;
  } else {
    warningEl.style.display = 'none';
  }
}

function handleEarnModalFormSubmit(e) {
  e.preventDefault();
  const customerId = document.getElementById('earn-modal-cust-id').value;
  const dsrId = document.getElementById('earn-modal-dsr-id').value;
  const date = document.getElementById('earn-modal-date').value;
  const qty = parseInt(document.getElementById('earn-modal-qty').value) || 1;
  const amount = parseFloat(document.getElementById('earn-modal-amount').value) || 0;
  const description = document.getElementById('earn-modal-desc').value.trim() || 'สะสมงบยอดซื้อน้ำมันเครื่อง';

  if (!customerId || !dsrId || !date || amount <= 0) {
    showToast('ข้อมูลไม่ถูกต้อง', 'กรุณากรอกข้อมูลที่จำเป็นให้ครบถ้วน', 'warning');
    return;
  }

  const promoVal = Math.round((amount * selectedModalDsrRate) / 100);

  db.addTransaction({
    customerId,
    dsrId,
    date,
    type: 'earn',
    amount,
    qty,
    rate: selectedModalDsrRate,
    promoVal,
    description: `${description} (จำนวน ${qty} ลัง)`,
    status: 'approved',
    receiptUrl: ''
  });

  showToast('สะสมงบประมาณสำเร็จ', `เพิ่มงบให้ลูกค้า ${Math.round(promoVal).toLocaleString('th-TH')} บาท เรียบร้อยแล้ว`, 'success');
  closeModal('earn-modal');
  renderCustomers();
  renderDashboard();
  renderPendingDeliveries();
}

function handleClaimModalFormSubmit(e) {
  e.preventDefault();
  const customerId = document.getElementById('claim-modal-cust-id').value;
  const dsrId = document.getElementById('claim-modal-dsr-id').value;
  const date = document.getElementById('claim-modal-date').value;
  const amount = parseFloat(document.getElementById('claim-modal-amount').value) || 0;
  const description = document.getElementById('claim-modal-desc').value.trim();

  if (!customerId || !dsrId || !date || amount <= 0 || !description) {
    showToast('กรอกข้อมูลไม่ครบ', 'กรุณาระบุข้อมูลให้ครบถ้วน', 'warning');
    return;
  }

  if (!uploadedModalReceiptBase64) {
    showToast('ขาดหลักฐานบิล', 'กรุณาอัปโหลดรูปภาพบิลหรือใบเสร็จรับเงินด้วยค่ะ', 'warning');
    return;
  }

  db.addTransaction({
    customerId,
    dsrId,
    date,
    type: 'claim',
    amount: 0,
    qty: 0,
    rate: 0,
    promoVal: amount,
    description,
    receiptUrl: uploadedModalReceiptBase64
  });

  showToast('ยื่นเรื่องคำขอเบิกแล้ว', 'คำขอถูกส่งไปยังขั้นตอนรอการอนุมัติบิล', 'success');
  closeModal('claim-modal');
  updateApprovalBadgeCount();
  renderCustomers();
  renderDashboard();
  renderPendingDeliveries();
}

// ==========================================
// PROMO CALCULATION & SALES_RAW AUDIT HANDLERS
// ==========================================
async function handleSyncSalesRawClick() {
  const btn = document.getElementById('btn-sync-sales-raw');
  if (btn) btn.disabled = true;

  showToast('กำลังคำนวณโปรโมชั่น', 'กำลังดึงข้อมูล sales_raw (ตั้งแต่เดือน 10) และเทียบเงื่อนไขโปรโมชั่น...', 'info');
  const res = await db.syncPromosFromSalesRaw({ startMonth: 10 });

  if (btn) btn.disabled = false;

  if (res.ok) {
    showToast(
      'คำนวณยอดสะสมสำเร็จ!',
      `ประมวลผล ${res.processedRowsCount.toLocaleString('th-TH')} แถว • พบรายการเข้าเกณฑ์โปรฯ ${res.auditRecords.length} รายการ (สร้างยอดสะสม ${res.autoTransactions.length} รายการ)`,
      'success'
    );
    if (res.autoClosed && res.autoClosed.length > 0) {
      showToast('ล็อกงวดอัตโนมัติ', `งวด ${res.autoClosed.map(x => x.periodKey).join(', ')} เลยวันที่ 10 ของเดือนถัดไปแล้ว ล็อกยอดด้วยผลคำนวณรอบนี้`, 'info');
    }
    renderPromoAuditTab();
    renderDashboard();
    renderCustomers();
  } else {
    showToast('ดึงข้อมูลไม่สำเร็จ', res.error || 'กรุณาตรวจสอบการตั้งค่า Web App URL หรืออัปโหลดไฟล์ sales_raw.csv', 'warning');
  }
}

function handleSalesRawCsvUpload(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (evt) => {
    // ไฟล์ export จาก Access เป็นภาษาไทยแบบ Windows-874 ถ้าอ่านแบบ UTF-8 แล้วเพี้ยนให้ถอดใหม่
    const buf = evt.target.result;
    let csvText = new TextDecoder('utf-8').decode(buf);
    if (csvText.includes('\uFFFD')) {
      csvText = new TextDecoder('windows-874').decode(buf);
    }
    showToast('กำลังประมวลผลไฟล์ CSV', `กำลังคำนวณโปรโมชั่นจากไฟล์ ${file.name}...`, 'info');
    const res = await db.syncPromosFromSalesRaw({ csvText, startMonth: 10 });
    if (res.ok) {
      showToast(
        'คำนวณจากไฟล์ CSV สำเร็จ!',
        `ประมวลผล ${res.processedRowsCount.toLocaleString('th-TH')} แถว (ตั้งแต่เดือน 10) • สร้างยอดสะสม ${res.autoTransactions.length} รายการ`,
        'success'
      );
      renderPromoAuditTab();
      renderDashboard();
      renderCustomers();
    } else {
      showToast('เกิดข้อผิดพลาด', res.error || 'ไม่สามารถอ่านไฟล์ CSV ได้', 'warning');
    }
    e.target.value = '';
  };
  reader.readAsArrayBuffer(file);
}

function renderPromoAuditTab() {
  const programVal = document.getElementById('audit-filter-program')?.value || '';
  const programById = new Map(db.getCustomers().map(c => [String(c.id), c.program || 'REGULAR']));
  updateProgramFilterCounts(document.getElementById('audit-filter-program'), db.getCustomers());
  // ตัวกรอง GO DEEP มีผลกับทั้งการ์ดสรุปและตาราง
  const allAudit = (db.getPromoAudit() || []).filter(a => !programVal || (programById.get(String(a.customerId)) || 'REGULAR') === programVal);
  const searchVal = (document.getElementById('audit-search-input')?.value || '').trim().toLowerCase();
  const periodVal = document.getElementById('audit-filter-period')?.value || '';
  const promoVal = document.getElementById('audit-filter-promo')?.value || '';
  const onlyUnclaimed = document.getElementById('audit-only-unclaimed-checkbox')?.checked;

  // คำนวณยอดรวมทั้งหมด
  let totalEntitled = 0;
  let totalFoc = 0;
  let totalNet = 0;
  let totalOver = 0;
  let overCount = 0;

  allAudit.forEach(a => {
    totalEntitled += Number(a.entitledValue || 0);
    totalFoc += Number(a.actualFocValue || 0);
    totalNet += Number(a.netAccumulatedValue || 0);
    if (Number(a.netAccumulatedValue || 0) < 0) {
      totalOver += Number(a.netAccumulatedValue || 0);
      overCount += 1;
    }
  });

  const statCountEl = document.getElementById('audit-stat-count');
  const statEntitledEl = document.getElementById('audit-stat-entitled');
  const statFocEl = document.getElementById('audit-stat-foc');
  const statNetEl = document.getElementById('audit-stat-net');

  if (statCountEl) statCountEl.innerHTML = `${allAudit.length.toLocaleString('th-TH')} <span class="currency">รายการ</span>`;
  if (statEntitledEl) statEntitledEl.innerHTML = `${Math.round(totalEntitled).toLocaleString('th-TH')} <span class="currency">฿</span>`;
  if (statFocEl) statFocEl.innerHTML = `${Math.round(totalFoc).toLocaleString('th-TH')} <span class="currency">฿</span>`;
  if (statNetEl) {
    statNetEl.innerHTML = `${Math.round(totalNet).toLocaleString('th-TH')} <span class="currency">฿</span>` +
      (overCount > 0 ? `<div class="text-danger text-xs" style="font-weight:600;">รวมแถมเกิน ${overCount} รายการ ${Math.round(totalOver).toLocaleString('th-TH')} ฿</div>` : '');
  }

  // กรองรายการตามตัวกรอง
  const filtered = allAudit.filter(a => {
    if (onlyUnclaimed && Number(a.netAccumulatedValue || 0) === 0) return false;
    if (periodVal && a.periodKey !== periodVal) return false;
    if (promoVal) {
      if (promoVal === 'MCO') {
        if (!String(a.promoId || '').startsWith('MCO_')) return false;
      } else if (a.promoId !== promoVal) {
        return false;
      }
    }
    if (searchVal) {
      const hay = `${a.customerId} ${a.customerName} ${a.promoName} ${a.segCode} ${a.dsrId}`.toLowerCase();
      if (!hay.includes(searchVal)) return false;
    }
    return true;
  });

  // เรียงลำดับจากยอดเงินสะสมมากไปน้อย
  filtered.sort((a, b) => Number(b.netAccumulatedValue || 0) - Number(a.netAccumulatedValue || 0));

  const tbody = document.getElementById('promo-audit-tbody');
  if (!tbody) return;

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="10" class="text-center text-muted" style="padding: 28px;">
          ${allAudit.length === 0
            ? 'ยังไม่มีข้อมูลการคำนวณ กดปุ่ม <strong>"ดึงข้อมูล sales_raw & คำนวณยอดสะสม"</strong> ด้านบนเพื่อเริ่มประมวลผลตั้งแต่เดือน 10'
            : 'ไม่พบรายการที่ตรงกับเงื่อนไขการค้นหา'}
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map(a => {
    const netVal = Number(a.netAccumulatedValue || 0);
    return `
      <tr>
        <td><span class="badge" style="background: rgba(255,255,255,0.08);">${a.periodLabel || a.periodKey}</span></td>
        <td>
          <div style="font-weight: 600;">${a.customerName}</div>
          <div class="text-muted text-xs">รหัส: ${a.customerId} • DSR: ${a.dsrId}</div>
        </td>
        <td><span class="tag-province">${a.segCode || a.channel}</span></td>
        <td><div style="font-weight: 500;">${a.promoName}</div></td>
        <td style="text-align:right; font-weight: 600;">${Number(a.qualifyingCases || 0).toLocaleString('th-TH')} ลัง</td>
        <td class="text-sm">${a.tierBreakdownText || '-'}</td>
        <td class="text-sm">
          <div>${a.entitledText}</div>
          <div class="text-muted text-xs">(มูลค่า ${Number(a.entitledValue || 0).toLocaleString('th-TH')} ฿)</div>
        </td>
        <td class="text-sm">
          <div>${a.actualText}</div>
          ${Number(a.actualFocValue || 0) > 0 ? `<div class="text-muted text-xs">(-${Number(a.actualFocValue || 0).toLocaleString('th-TH')} ฿)</div>` : ''}
        </td>
        <td class="text-sm" style="color: ${netVal > 0 ? 'var(--color-warning)' : (netVal < 0 ? 'var(--color-danger)' : 'var(--text-muted)')}; font-weight: 500;">
          ${a.unclaimedText}
        </td>
        <td style="text-align:right; font-weight: 700; font-size: 15px; color: ${netVal > 0 ? 'var(--color-success)' : (netVal < 0 ? 'var(--color-danger)' : 'var(--text-muted)')};">
          ${netVal > 0 ? `+${netVal.toLocaleString('th-TH')} ฿` : (netVal < 0 ? `${netVal.toLocaleString('th-TH')} ฿` : '0 ฿')}
        </td>
      </tr>
    `;
  }).join('');
}


// ==========================================
// มือถือ: แถบเมนูล่างจอ + แผงเมนูเลื่อนขึ้น + พับตัวกรอง
// ==========================================
function closeMobileSheet() {
  document.body.classList.remove('mobile-sheet-open');
}

function setupMobileNav() {
  document.getElementById('nav-more')?.addEventListener('click', () => {
    document.body.classList.toggle('mobile-sheet-open');
  });
  document.getElementById('mobile-sheet-backdrop')?.addEventListener('click', closeMobileSheet);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMobileSheet(); });
  document.getElementById('btn-mobile-filters')?.addEventListener('click', () => {
    document.querySelector('#customers-tab .filter-bar-custom')?.classList.toggle('filters-open');
  });
  window.addEventListener('resize', () => { if (window.innerWidth > 768) closeMobileSheet(); });
}


// ==========================================
// แก้ไข / ลบ ใบเบิกที่อนุมัติแล้ว (เฉพาะภูม/เฟิร์น)
// ==========================================
let claimAdminCustomerId = '';

window.openClaimAdminModal = function(claimId, mode) {
  if (!db.isOwner()) return;
  const claim = db.getClaims().find(c => c.id === claimId);
  if (!claim) return;
  claimAdminCustomerId = claim.customerId;
  const isVoid = mode === 'void';
  document.getElementById('claim-admin-id').value = claimId;
  document.getElementById('claim-admin-mode').value = mode;
  document.getElementById('claim-admin-title').innerText = isVoid ? 'ลบใบเบิกของแถม' : 'แก้ไขใบเบิกของแถม';
  document.getElementById('claim-admin-sub').innerText = `${claim.description} · ${Math.round(Number(claim.amount || 0)).toLocaleString('th-TH')} ฿ · ${formatThaiDate(claim.date)}`;
  document.getElementById('claim-admin-edit-fields').style.display = isVoid ? 'none' : 'block';
  document.getElementById('claim-admin-date').value = claim.date || '';
  document.getElementById('claim-admin-amount').value = Math.round(Number(claim.amount || 0));
  document.getElementById('claim-admin-desc').value = claim.description || '';
  const noteEl = document.getElementById('claim-admin-note');
  noteEl.value = '';
  noteEl.required = isVoid;
  noteEl.placeholder = isVoid ? 'เช่น เซลล์เบิกซ้ำ / ลูกค้ายกเลิกของ' : 'ไม่บังคับ เช่น แก้ยอดตามบิลจริง';
  document.getElementById('claim-admin-note-label').innerHTML = isVoid ? 'หมายเหตุการลบ <span class="required">*</span>' : 'หมายเหตุ';
  document.getElementById('claim-admin-void-hint').style.display = isVoid ? 'block' : 'none';
  document.getElementById('claim-admin-error').innerText = '';
  const submitBtn = document.getElementById('claim-admin-submit');
  submitBtn.className = isVoid ? 'btn btn-danger' : 'btn btn-success';
  submitBtn.innerText = isVoid ? 'ลบใบเบิก' : 'บันทึกการแก้ไข';
  openModal('claim-admin-modal');
};

function handleClaimAdminSubmit(e) {
  e.preventDefault();
  const claimId = document.getElementById('claim-admin-id').value;
  const mode = document.getElementById('claim-admin-mode').value;
  const note = document.getElementById('claim-admin-note').value.trim();
  const errEl = document.getElementById('claim-admin-error');
  let res;
  if (mode === 'void') {
    if (!note) { errEl.innerText = 'ใส่หมายเหตุการลบก่อน'; return; }
    res = db.voidClaim(claimId, note);
  } else {
    res = db.editApprovedClaim(claimId, {
      date: document.getElementById('claim-admin-date').value,
      amount: document.getElementById('claim-admin-amount').value,
      description: document.getElementById('claim-admin-desc').value
    }, note);
  }
  if (!res.ok) { errEl.innerText = res.error || 'บันทึกไม่สำเร็จ'; return; }
  closeModal('claim-admin-modal');
  showToast(mode === 'void' ? 'ลบใบเบิกแล้ว' : 'แก้ไขใบเบิกแล้ว', mode === 'void' ? 'คืนยอดเข้าเงินสะสมของร้านแล้ว' : 'ปรับยอดในสมุดบัญชีแล้ว', 'success');
  refreshAllActiveViews();
  if (claimAdminCustomerId) openLedger(claimAdminCustomerId);
}

document.getElementById('claim-admin-form')?.addEventListener('submit', handleClaimAdminSubmit);
