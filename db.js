// ============================================================================
// nice-promo-tracker — db.js (Data layer: Ledger / Claims / Periods)
// ----------------------------------------------------------------------------
// แนวคิด: สมุดบัญชีต่อร้าน (Ledger) เขียนเพิ่มอย่างเดียว
//   ยอดคงเหลือ      = SUM(Ledger.amount)
//   ยอดที่ยังเบิกได้ = ยอดคงเหลือ − ยอดใบเบิกที่รออนุมัติ (Claims.status = pending)
// entryType: OPENING | EARN_FOC | EARN_DISCOUNT | SPEND | ADJUST | REVERSAL
// ห้ามแก้/ลบแถว Ledger — ถ้าผิดให้ลง REVERSAL แล้วลงแถวใหม่
// getTransactions() เป็น "มุมมองแบบเก่า" (earn/claim) ให้ app.js เดิมใช้งานต่อได้
// ============================================================================
import { evaluatePromotionsFromSalesRaw, parseCsvToObjects, SALES_RAW_SHEET_ID } from './promoEngine.js';

// Keys for localStorage (Local Cache + Config)
const KEY_DSRS = 'castrol_promo_dsrs';
const KEY_CUSTOMERS = 'castrol_promo_customers';
const KEY_LEDGER = 'castrol_promo_ledger';
const KEY_CLAIMS = 'castrol_promo_claims';
const KEY_PERIODS = 'castrol_promo_periods';
const KEY_PROMO_AUDIT = 'castrol_promo_audit';
const KEY_SALES_SUMMARY = 'castrol_promo_sales_summary';
const KEY_ENROLLMENTS = 'castrol_promo_enrollments';
const KEY_AUTH_TOKEN = 'castrol_promo_token';
const KEY_AUTH_ROLE = 'castrol_promo_auth_role'; // 'owner' | 'sup' | 'dsr'
const KEY_AUTH_USER = 'castrol_promo_auth_user'; // { name, email, role, territories }
const KEY_GAS_URL = 'castrol_promo_gas_url';
const KEY_LAST_SYNC = 'castrol_promo_last_sync';
const DB_VERSION = 'v4-ledger';

export const GOOGLE_SHEET_ID = '1RJUff_c7NA8tt64nybrloH83KgYypmtzBr4PhIRSUmE';
export const GOOGLE_SHEET_URL = `https://docs.google.com/spreadsheets/d/${GOOGLE_SHEET_ID}/edit`;
export const SALES_RAW_SHEET_URL = `https://docs.google.com/spreadsheets/d/${SALES_RAW_SHEET_ID}/edit#gid=0`;

export const OPENING_DATE = '2026-09-30';
export const OPENING_PERIOD = '2026-09';
// เงินสะสมเกิดจากโปรที่มีของแถมแล้วไม่ได้แถมเท่านั้น (EARN_FOC อัตโนมัติ) — คีย์มือได้แค่ยอดยกมา/ปรับยอด/กลับรายการ
const MANUAL_ENTRY_TYPES = ['OPENING', 'ADJUST', 'REVERSAL'];

// ข้อมูลขายที่ใช้: ทุกร้านของ DSR + ร้านในชื่อ SUP เฉพาะรหัสที่ระบุ
const ALLOWED_SUP_CUSTOMERS = ['112-317']; // หจก. ธิติบริการลพบุรี

export function filterSalesRows(rows) {
  return (rows || []).filter(r => {
    const sale = String(r['เซล'] || '').trim();
    if (!sale.toUpperCase().startsWith('SUP')) return true;
    const custId = String(r['รหัสหลัก'] || r.customerId || '').trim();
    return ALLOWED_SUP_CUSTOMERS.includes(custId);
  });
}
const SPENT_STATUSES = ['approved', 'approved_delivery', 'delivered'];

export const ENTRY_TYPE_LABELS = {
  OPENING: 'ยอดยกมา',
  EARN_FOC: 'ค้างแถม (คำนวณอัตโนมัติ)',
  EARN_DISCOUNT: 'ส่วนลดค้างให้ (เลิกใช้)',
  SPEND: 'ซื้อของให้ลูกค้า',
  ADJUST: 'ปรับยอด',
  REVERSAL: 'กลับรายการ'
};

// Default Web App URL (สามารถตั้งค่าผ่านหน้าเว็บ หรือใส่ค่าเริ่มต้นที่นี่ได้เมื่อ Deploy แล้ว)
const DEFAULT_GAS_WEB_APP_URL = 'https://script.google.com/macros/s/AKfycbyWPEo6i-G2gLbtjgZSBcxqmimGns74k-uTQYi1uynuyk5FWzPjrYaUnOcS66OshY0K4w/exec';

// ==========================================
// เข้าใช้งานด้วยลิงก์รายคน (?k=<token> จากชีต Tokens) — Apps Script เป็นคนตรวจ
// ==========================================
let authErrorListener = null;

export function onAuthError(callback) {
  authErrorListener = callback;
}

// 'owner' | 'sup' | 'dsr' | ''
export function getAuthRole() {
  return localStorage.getItem(KEY_AUTH_ROLE) || '';
}

export function isOwner() {
  return getAuthRole() === 'owner';
}

export function getAuthUser() {
  return readJson(KEY_AUTH_USER, null);
}

export function getToken() {
  return localStorage.getItem(KEY_AUTH_TOKEN) || '';
}

/**
 * อ่าน token จากลิงก์ (?k=...) เก็บไว้ในเครื่อง แล้วลบออกจากแถบที่อยู่ (กันติดไปกับภาพแคปหน้าจอ)
 * คืนค่า token ใหม่ ถ้ามีในลิงก์
 */
export function captureTokenFromUrl() {
  try {
    const url = new URL(window.location.href);
    const k = (url.searchParams.get('k') || '').trim();
    if (!k) return '';
    if (k !== getToken()) {
      // เปลี่ยนคน: ล้างสิทธิ์ มุมมอง และข้อมูลของคนก่อนในเครื่องนี้
      localStorage.removeItem(KEY_AUTH_ROLE);
      localStorage.removeItem(KEY_AUTH_USER);
      localStorage.removeItem('castrol_active_role');
      clearLocalCache();
    }
    localStorage.setItem(KEY_AUTH_TOKEN, k);
    url.searchParams.delete('k');
    window.history.replaceState({}, document.title, url.pathname + (url.search || '') + url.hash);
    return k;
  } catch (err) {
    return '';
  }
}

export function logout() {
  localStorage.removeItem(KEY_AUTH_TOKEN);
  localStorage.removeItem(KEY_AUTH_ROLE);
  localStorage.removeItem(KEY_AUTH_USER);
  clearLocalCache();
}

/**
 * ส่งคำสั่งไป Apps Script พร้อม token (POST text/plain ไม่ติด CORS preflight)
 */
async function gasRequest(payload) {
  const gasUrl = getGasUrl();
  if (!gasUrl) return null;
  const res = await fetch(gasUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...payload, token: getToken() }),
    redirect: 'follow'
  });
  const data = await res.json();
  if (data && data.authError && payload.action !== 'login' && typeof authErrorListener === 'function') {
    authErrorListener(data.error);
  }
  return data;
}

/**
 * ตรวจ token ที่เก็บไว้กับ Apps Script -> { ok, role, user }
 */
export async function login() {
  if (!getGasUrl()) return { ok: false, error: 'ยังไม่ได้ตั้งค่า URL ของ Apps Script' };
  if (!getToken()) return { ok: false, error: 'กรุณาเปิดจากลิงก์ที่ได้รับ' };
  try {
    const data = await gasRequest({ action: 'login' });
    if (!data || !data.ok) {
      localStorage.removeItem(KEY_AUTH_ROLE);
      localStorage.removeItem(KEY_AUTH_USER);
      return { ok: false, error: data?.error || 'เข้าสู่ระบบไม่สำเร็จ' };
    }
    localStorage.setItem(KEY_AUTH_ROLE, data.role);
    writeJson(KEY_AUTH_USER, data.user || null);
    return { ok: true, role: data.role, user: data.user };
  } catch (err) {
    return { ok: false, error: 'เชื่อมต่อ Apps Script ไม่ได้ ตรวจสอบอินเทอร์เน็ต' };
  }
}

/**
 * ใช้ลิงก์/token ที่วางเอง (กรณีเปิดลิงก์แล้ว token ไม่ติดมา เช่น เปิดจากแอปที่ตัด URL)
 */
export function setTokenManually(linkOrToken) {
  const str = String(linkOrToken || '').trim();
  const m = str.match(/[?&]k=([^&#\s]+)/);
  const k = m ? decodeURIComponent(m[1]) : str;
  if (!k) return false;
  localStorage.setItem(KEY_AUTH_TOKEN, k);
  localStorage.removeItem(KEY_AUTH_ROLE);
  localStorage.removeItem(KEY_AUTH_USER);
  localStorage.removeItem('castrol_active_role');
  clearLocalCache();
  return true;
}

// Callback แจ้งสถานะการซิงค์ให้ UI ทราบ ('offline' | 'syncing' | 'synced' | 'error')
let syncStatusListener = null;

export function onSyncStatusChange(callback) {
  syncStatusListener = callback;
}

function notifySyncStatus(state, message = '') {
  if (typeof syncStatusListener === 'function') {
    syncStatusListener(state, message);
  }
}

export function getGasUrl() {
  return (localStorage.getItem(KEY_GAS_URL) || DEFAULT_GAS_WEB_APP_URL || '').trim();
}

export function setGasUrl(url) {
  const cleanUrl = (url || '').trim();
  if (cleanUrl) {
    localStorage.setItem(KEY_GAS_URL, cleanUrl);
  } else {
    localStorage.removeItem(KEY_GAS_URL);
  }
}

export function getLastSyncTime() {
  return localStorage.getItem(KEY_LAST_SYNC) || '';
}

// ==========================================
// HELPERS
// ==========================================
function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    return fallback;
  }
}

function writeJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function nowIso() {
  return new Date().toISOString();
}

function periodKeyFromDate(dateStr) {
  return String(dateStr || '').slice(0, 7);
}

// '2026-Q4' -> '2026-12' (งวดที่ใช้ลง Ledger), '2026-10' -> '2026-10'
export function ledgerPeriodOf(key) {
  const m = String(key || '').match(/^(\d{4})-Q([1-4])$/);
  if (m) return `${m[1]}-${String(Number(m[2]) * 3).padStart(2, '0')}`;
  return String(key || '');
}

function isQuarterKey(key) {
  return /^\d{4}-Q[1-4]$/.test(String(key || ''));
}

function getClosedPeriodSet() {
  return new Set(getPeriods().filter(p => p.status === 'closed').map(p => String(p.periodKey)));
}

function currentUserLabel() {
  const u = getAuthUser();
  return (u && (u.name || u.email)) || getAuthRole() || 'unknown';
}

// ล้างแคชเวอร์ชันเก่า (Transactions แบบเดิม + mock data)
export function initDB() {
  if (localStorage.getItem('castrol_db_version') !== DB_VERSION) {
    ['castrol_promo_transactions', KEY_DSRS, KEY_CUSTOMERS, KEY_LEDGER, KEY_CLAIMS, KEY_PERIODS, KEY_PROMO_AUDIT, KEY_SALES_SUMMARY, KEY_ENROLLMENTS]
      .forEach(k => localStorage.removeItem(k));
    localStorage.setItem('castrol_db_version', DB_VERSION);
  }
}

export function clearLocalCache() {
  [KEY_DSRS, KEY_CUSTOMERS, KEY_LEDGER, KEY_CLAIMS, KEY_PERIODS, KEY_PROMO_AUDIT, KEY_SALES_SUMMARY, KEY_ENROLLMENTS, KEY_LAST_SYNC]
    .forEach(k => localStorage.removeItem(k));
}

// ==========================================
// GOOGLE SHEETS CLOUD SYNC API
// ==========================================

/**
 * ดึงข้อมูลล่าสุดจาก Google Sheets (ข้อมูลหลัก) มาเก็บเป็นแคชในเครื่อง
 * ไม่มีการอัปโหลดข้อมูลตั้งต้นจากเครื่องขึ้นชีตอัตโนมัติอีกต่อไป
 */
export async function syncFromCloud() {
  initDB();
  const gasUrl = getGasUrl();
  if (!gasUrl) {
    notifySyncStatus('offline', 'โหมดออฟไลน์ (ยังไม่ได้ตั้งค่า Web App URL)');
    return { ok: false, reason: 'no_url' };
  }

  notifySyncStatus('syncing', 'กำลังซิงค์ข้อมูลกับ Google Sheets...');
  try {
    const data = await gasRequest({ action: 'getAll' });

    if (!data || !data.ok) {
      throw new Error(data?.error || 'Invalid response from Google Sheets');
    }
    if (!Array.isArray(data.ledger)) {
      throw new Error('Apps Script ยังเป็นเวอร์ชันเก่า (ไม่มีชีต Ledger) กรุณาอัปเดตโค้ดและ Deploy เป็น New version');
    }

    saveDSRs(data.dsrs || []);
    // groupCode (LastGroupCode) มาจากการคำนวณโปรในเบราว์เซอร์ — ถ้าชีตยังไม่มีคอลัมน์นี้ ให้เก็บค่าเดิมในเครื่องไว้
    const localGroup = new Map(getCustomers().map(c => [String(c.id), c.groupCode]));
    saveCustomers((data.customers || []).map(c => (c.groupCode ? c : { ...c, groupCode: localGroup.get(String(c.id)) || '' })));
    saveLedger(data.ledger || []);
    saveClaims(data.claims || []);
    savePeriods(data.periods || []);
    savePromoAudit(data.promoAudit || []);
    saveSalesSummary(data.salesSummary || []);
    saveEnrollments(data.enrollments || []);

    localStorage.setItem(KEY_LAST_SYNC, nowIso());
    notifySyncStatus('synced', 'เชื่อมต่อ Google Sheets ออนไลน์');
    return { ok: true, data };
  } catch (err) {
    console.error('Google Sheets Sync Error:', err);
    notifySyncStatus('error', 'ซิงค์ Google Sheets ไม่สำเร็จ (ใช้ข้อมูลในเครื่องชั่วคราว)');
    return { ok: false, error: err.message };
  }
}

/**
 * ส่งคำสั่ง POST ไปยัง Google Apps Script (ใช้ text/plain เพื่อไม่ให้ติด CORS Preflight)
 */
async function postToCloud(payload) {
  const gasUrl = getGasUrl();
  if (!gasUrl) return null;

  notifySyncStatus('syncing', 'กำลังบันทึกลง Google Sheets...');
  try {
    const data = await gasRequest(payload);
    if (!data || !data.ok) {
      throw new Error(data?.error || 'Apps Script returned an error');
    }
    localStorage.setItem(KEY_LAST_SYNC, nowIso());
    notifySyncStatus('synced', 'บันทึกลง Google Sheets แล้ว');
    return data;
  } catch (err) {
    console.error('postToCloud error:', payload.action, err);
    notifySyncStatus('error', `บันทึกลง Google Sheets ไม่สำเร็จ (${payload.action})`);
    return { ok: false, error: err.message };
  }
}

// ==========================================
// GETTERS / SETTERS (Local Cache)
// ==========================================
export function getDSRs() { return readJson(KEY_DSRS, []); }
export function getCustomers() { return readJson(KEY_CUSTOMERS, []); }
export function getLedger() { return readJson(KEY_LEDGER, []); }
export function getClaims() { return readJson(KEY_CLAIMS, []); }
export function getPeriods() { return readJson(KEY_PERIODS, []); }
export function getPromoAudit() { return readJson(KEY_PROMO_AUDIT, []); }
export function getSalesSummary(customerId) {
  const all = readJson(KEY_SALES_SUMMARY, []);
  return customerId == null ? all : all.filter(s => String(s.customerId) === String(customerId));
}

export function saveDSRs(dsrs) { writeJson(KEY_DSRS, dsrs); }
export function saveCustomers(customers) { writeJson(KEY_CUSTOMERS, customers); }
export function saveLedger(rows) {
  writeJson(KEY_LEDGER, (rows || []).map(r => ({ ...r, amount: Number(r.amount || 0) })));
}
export function saveClaims(rows) {
  writeJson(KEY_CLAIMS, (rows || []).map(r => ({
    ...r,
    amount: Number(r.amount || 0),
    overflowAmount: Number(r.overflowAmount || 0)
  })));
}
export function savePeriods(rows) { writeJson(KEY_PERIODS, rows || []); }
export function savePromoAudit(rows) { writeJson(KEY_PROMO_AUDIT, rows || []); }
export function saveSalesSummary(rows) { writeJson(KEY_SALES_SUMMARY, rows || []); }
export function saveEnrollments(rows) {
  writeJson(KEY_ENROLLMENTS, (rows || []).map(r => ({ ...r, customerId: String(r.customerId), targetAmount: Number(r.targetAmount || 0) })));
}

// ==========================================
// ร้านสะสม (DSR เลือกร้านที่จะใช้เงินสะสมซื้อของให้) — ไม่มีผลต่อการคำนวณเงินสะสม
// ==========================================
export function getEnrollments({ activeOnly = true } = {}) {
  const all = readJson(KEY_ENROLLMENTS, []);
  return activeOnly ? all.filter(e => e.status === 'active') : all;
}

export function getActiveEnrollment(customerId) {
  return getEnrollments().find(e => String(e.customerId) === String(customerId)) || null;
}

export function addEnrollment({ customerId, dsrId, wishItem = '', targetAmount = 0 }) {
  const all = readJson(KEY_ENROLLMENTS, []);
  const now = nowIso();
  const existing = all.find(e => String(e.customerId) === String(customerId) && e.status === 'active');
  let enrollment;
  if (existing) {
    Object.assign(existing, { dsrId: dsrId || existing.dsrId, wishItem, targetAmount: Number(targetAmount || 0), updatedAt: now });
    enrollment = existing;
  } else {
    enrollment = {
      id: `ENR-${customerId}-${Date.now()}`,
      customerId: String(customerId),
      dsrId: dsrId || '',
      wishItem,
      targetAmount: Number(targetAmount || 0),
      status: 'active',
      enrolledAt: now,
      enrolledBy: currentUserLabel(),
      updatedAt: now
    };
    all.push(enrollment);
  }
  writeJson(KEY_ENROLLMENTS, all);
  postToCloud({ action: 'addEnrollment', enrollment });
  return enrollment;
}

export function updateEnrollment(id, { wishItem = '', targetAmount = 0 }) {
  const all = readJson(KEY_ENROLLMENTS, []);
  const e = all.find(x => x.id === id);
  if (!e) return false;
  Object.assign(e, { wishItem, targetAmount: Number(targetAmount || 0), updatedAt: nowIso() });
  writeJson(KEY_ENROLLMENTS, all);
  postToCloud({ action: 'updateEnrollment', id, updates: { wishItem, targetAmount } });
  return true;
}

export function removeEnrollment(id) {
  const all = readJson(KEY_ENROLLMENTS, []);
  const e = all.find(x => x.id === id);
  if (!e) return false;
  e.status = 'removed';
  e.updatedAt = nowIso();
  writeJson(KEY_ENROLLMENTS, all);
  postToCloud({ action: 'removeEnrollment', id });
  return true;
}

/**
 * มุมมองแบบเก่า (type: earn / claim) สำหรับหน้าจอเดิม
 * - แถว Ledger ทุกแบบยกเว้น SPEND -> earn (promoVal = amount, ติดลบได้กรณี ADJUST/REVERSAL)
 * - Claims -> claim (promoVal = ยอดตามใบเสร็จ)
 */
export function getTransactions() {
  const earnRows = getLedger()
    // รายการกลับบัญชีจากการแก้/ยกเลิกใบเบิก แสดงที่แถวใบเบิกแทน
    .filter(r => r.entryType !== 'SPEND' && r.source !== 'CLAIM_EDIT' && r.source !== 'CLAIM_VOID')
    .map(r => ({
      id: r.id,
      customerId: r.customerId,
      dsrId: r.dsrId,
      date: r.date,
      type: 'earn',
      entryType: r.entryType,
      amount: 0,
      qty: 0,
      rate: 0,
      promoVal: Math.round(Number(r.amount || 0)),
      description: r.entryType === 'EARN_FOC' && r.note
        ? r.note
        : `[${ENTRY_TYPE_LABELS[r.entryType] || r.entryType}] ${r.note || ''}`.trim(),
      status: 'approved',
      receiptUrl: ''
    }));

  const claimRows = getClaims().map(c => ({
    id: c.id,
    customerId: c.customerId,
    dsrId: c.dsrId,
    date: c.date,
    type: 'claim',
    amount: 0,
    qty: 0,
    rate: 0,
    promoVal: Math.round(Number(c.amount || 0)),
    description: c.description,
    status: c.status,
    receiptUrl: c.receiptUrl,
    deliveryPhotoUrl: c.deliveryPhotoUrl,
    deliveryDate: c.deliveryDate,
    rejectReason: c.rejectReason,
    adminNote: c.adminNote || '',
    voidReason: c.voidReason || '',
    voidedBy: c.voidedBy || '',
    overflowAmount: Number(c.overflowAmount || 0)
  }));

  return earnRows.concat(claimRows);
}

// ==========================================
// PROMO CALCULATION (sales_raw -> EARN_FOC)
// ==========================================

/**
 * ดึง sales_raw มาคำนวณโปร แล้วแทนที่แถว EARN_FOC อัตโนมัติ "เฉพาะงวดที่ยังเปิด"
 * - งวดที่ปิดแล้วจะไม่ถูกแตะ (ยอดล็อก)
 * - โปรรายไตรมาส (เช่น 2026-Q4) ยังไม่ลง Ledger จะเก็บไว้ใน PromoAudit เป็น "คาดการณ์"
 *   และลง Ledger ตอนปิดงวดเดือนสุดท้ายของไตรมาส (closePeriod)
 */
export async function syncPromosFromSalesRaw({ csvText = null, startMonth = 10 } = {}) {
  initDB();
  // ดึง/คำนวณเฉพาะช่วงที่ยังเปิด: เริ่มจากต้นไตรมาสของงวดที่เปิดเก่าสุด (โปรรายไตรมาสต้องใช้ยอดทั้งไตรมาส)
  startMonth = effectiveStartMonth(startMonth);
  notifySyncStatus('syncing', 'กำลังดึงข้อมูล sales_raw และคำนวณโปรโมชั่น (เริ่มเดือน 10)...');

  try {
    let rawRows = [];

    if (csvText) {
      rawRows = parseCsvToObjects(csvText);
    } else {
      const gasUrl = getGasUrl();
      let fetchedViaGas = false;

      if (gasUrl) {
        try {
          // ดึงย้อนหลัง 3 เดือนก่อน startMonth เพื่อใช้ตรวจร้าน GO DEEP (ไม่ซื้อเกิน 3 เดือน)
          const historyStart = Math.max(1, startMonth - 3);
          const data = await gasRequest({ action: 'fetchSalesRaw', startMonth: historyStart });
          if (data && data.ok && Array.isArray(data.rows)) {
            rawRows = data.rows;
            fetchedViaGas = true;
          }
        } catch (gasErr) {
          console.warn('Apps Script fetchSalesRaw fallback to CSV export:', gasErr);
        }
      }

      if (!fetchedViaGas) {
        const exportUrl = `https://docs.google.com/spreadsheets/d/${SALES_RAW_SHEET_ID}/export?format=csv&gid=0`;
        const res = await fetch(exportUrl);
        if (!res.ok) {
          throw new Error('ไม่สามารถดึงข้อมูลจาก Google Sheet sales_raw ได้ กรุณาเชื่อมต่อ Web App URL หรืออัปโหลดไฟล์ sales_raw.csv');
        }
        const text = await res.text();
        rawRows = parseCsvToObjects(text);
      }
    }

    const salesRows = filterSalesRows(rawRows);
    // goDeepOverride ในชีต Customers: GODEEP / REGULAR (ว่าง = ให้ระบบตรวจจากประวัติซื้อ)
    const goDeepOverrides = {};
    getCustomers().forEach(c => {
      if (c.goDeepOverride) goDeepOverrides[String(c.id)] = c.goDeepOverride;
    });
    const evalResult = evaluatePromotionsFromSalesRaw(salesRows, { startMonth, year: 2026, goDeepOverrides });
    const closedSet = getClosedPeriodSet();

    // 1. DSRs = ตามที่พบใน sales_raw เท่านั้น (เก็บ phone/pin เดิมไว้)
    const oldDsrs = new Map(getDSRs().map(d => [String(d.id), d]));
    saveDSRs(evalResult.discoveredDSRs.map(d => ({ ...d, ...(oldDsrs.get(String(d.id)) || {}), name: d.name })));

    // 2. ร้านค้า = ตามที่พบใน sales_raw เท่านั้น (อัปเดต DSR/จังหวัด/segment ล่าสุด เก็บที่อยู่เดิมไว้)
    const oldCusts = new Map(getCustomers().map(c => [String(c.id), c]));
    saveCustomers(evalResult.discoveredCustomers.map(c => {
      const cur = oldCusts.get(String(c.id)) || {};
      return { ...cur, ...c, address: cur.address || c.address };
    }));

    // 3. แปลงรายการสะสมอัตโนมัติเป็นแถว Ledger (เฉพาะโปรรายเดือนของงวดที่ยังเปิด)
    const auditPeriodById = new Map(evalResult.auditRecords.map(a => [String(a.id), String(a.periodKey || '')]));
    const autoLedgerEntries = evalResult.autoTransactions
      .map(t => {
        const auditKey = auditPeriodById.get(String(t.id)) || periodKeyFromDate(t.date);
        return { t, auditKey };
      })
      .filter(({ auditKey }) => !isQuarterKey(auditKey) && !closedSet.has(auditKey))
      .map(({ t, auditKey }) => ({
        id: t.id,
        customerId: t.customerId,
        dsrId: t.dsrId,
        periodKey: auditKey,
        date: t.date,
        entryType: 'EARN_FOC',
        amount: Math.round(Number(t.promoVal || 0)),
        refId: t.id,
        source: 'AUTO',
        note: t.description,
        createdBy: 'system',
        createdAt: nowIso()
      }));

    const keptLedger = getLedger().filter(r => !(r.source === 'AUTO' && r.entryType === 'EARN_FOC' && !closedSet.has(String(r.periodKey))));
    saveLedger(keptLedger.concat(autoLedgerEntries));

    // 4. PromoAudit: เก็บของงวดที่ปิดแล้วไว้ แทนที่เฉพาะงวดที่ยังเปิด
    const keptAudit = getPromoAudit().filter(a => closedSet.has(ledgerPeriodOf(a.periodKey)));
    const newAudit = evalResult.auditRecords.filter(a => !closedSet.has(ledgerPeriodOf(a.periodKey)));
    savePromoAudit(keptAudit.concat(newAudit));

    // 4.1 สรุปการซื้อ/ของแถมรายเดือนแยกกลุ่มสินค้า (ข้อมูลจริงจาก sales_raw แทนที่ทั้งชุด)
    const closedMonths = closedSet;
    saveSalesSummary(getSalesSummary().filter(x => closedMonths.has(String(x.periodKey)))
      .concat((evalResult.salesSummary || []).filter(x => !closedMonths.has(String(x.periodKey)))));

    // 5. บันทึกขึ้น Google Sheets (ฝั่งเซิร์ฟเวอร์ตรวจงวดที่ปิดซ้ำอีกชั้น)
    const cloudRes = await postToCloud({
      action: 'syncAutoPromos',
      discoveredDSRs: evalResult.discoveredDSRs,
      discoveredCustomers: evalResult.discoveredCustomers,
      autoLedgerEntries,
      auditRecords: newAudit,
      salesSummary: evalResult.salesSummary || []
    });
    if (cloudRes && cloudRes.ok === false) {
      throw new Error(cloudRes.error || 'บันทึกผลคำนวณลง Google Sheets ไม่สำเร็จ');
    }
    // งวดที่เลยวันที่ 10 ของเดือนถัดไป ถูกล็อกอัตโนมัติด้วยผลรอบนี้ -> ดึงสถานะงวด/ยอดล่าสุดกลับมา
    const autoClosed = (cloudRes && cloudRes.autoClosed) || [];
    if (autoClosed.length > 0) await syncFromCloud();

    const projectedCount = newAudit.filter(a => isQuarterKey(a.periodKey) && Number(a.netAccumulatedValue) !== 0).length;
    notifySyncStatus('synced', `คำนวณโปรโมชั่นสำเร็จ (ลงบัญชี ${autoLedgerEntries.length} รายการ, คาดการณ์รายไตรมาส ${projectedCount} รายการ)`);
    return {
      ok: true,
      ...evalResult,
      processedRowsCount: evalResult.processedRowsCount,
      excludedRowsCount: rawRows.length - salesRows.length,
      postedCount: autoLedgerEntries.length,
      projectedCount,
      autoClosed
    };
  } catch (err) {
    console.error('syncPromosFromSalesRaw error:', err);
    notifySyncStatus('error', err.message || 'คำนวณโปรโมชั่นไม่สำเร็จ');
    return {
      ok: false,
      error: err.message
    };
  }
}

// ==========================================
// BUSINESS CALCULATIONS
// ==========================================
function summarizeLedger(rows) {
  const byId = new Map(rows.map(r => [String(r.id), r]));
  let balance = 0;
  let spent = 0;
  let opening = 0;
  rows.forEach(r => {
    const amt = Number(r.amount || 0);
    balance += amt;
    if (r.entryType === 'SPEND') {
      spent += -amt;
    } else if (r.entryType === 'REVERSAL') {
      const ref = byId.get(String(r.refId));
      if (ref && ref.entryType === 'SPEND') spent += -amt;
    } else if (r.entryType === 'OPENING') {
      opening += amt;
    }
  });
  return { balance, spent, opening };
}

function projectedQuarterValue(customerId, closedSet) {
  return getPromoAudit()
    .filter(a => (customerId == null || String(a.customerId) === String(customerId))
      && isQuarterKey(a.periodKey)
      && !closedSet.has(ledgerPeriodOf(a.periodKey)))
    .reduce((sum, a) => sum + Number(a.netAccumulatedValue || 0), 0);
}

export function getCustomerStats(customerId) {
  const rows = getLedger().filter(r => String(r.customerId) === String(customerId));
  const { balance, spent, opening } = summarizeLedger(rows);
  const pendingClaim = getClaims()
    .filter(c => String(c.customerId) === String(customerId) && c.status === 'pending')
    .reduce((sum, c) => sum + Number(c.amount || 0), 0);
  const projected = projectedQuarterValue(customerId, getClosedPeriodSet());

  return {
    accumulated: Math.round(balance + spent),
    claimed: Math.round(spent),
    pendingClaim: Math.round(pendingClaim),
    remaining: Math.round(balance),
    availableToClaim: Math.round(balance - pendingClaim),
    opening: Math.round(opening),
    projected: Math.round(projected)
  };
}

export function getGlobalStats() {
  const customers = getCustomers();
  const ledger = getLedger();
  const { balance, spent } = summarizeLedger(ledger);
  const totalPending = getClaims()
    .filter(c => c.status === 'pending')
    .reduce((sum, c) => sum + Number(c.amount || 0), 0);

  const provinceStats = {};
  customers.forEach(c => {
    const stats = getCustomerStats(c.id);
    if (!provinceStats[c.province]) {
      provinceStats[c.province] = { province: c.province, accumulated: 0, claimed: 0, remaining: 0 };
    }
    provinceStats[c.province].accumulated += stats.accumulated;
    provinceStats[c.province].claimed += stats.claimed;
    provinceStats[c.province].remaining += stats.remaining;
  });

  return {
    totalAccumulated: Math.round(balance + spent),
    totalClaimed: Math.round(spent),
    totalPending: Math.round(totalPending),
    totalRemaining: Math.round(balance),
    totalProjected: Math.round(projectedQuarterValue(null, getClosedPeriodSet())),
    provinces: Object.values(provinceStats)
  };
}

// ==========================================
// MUTATIONS — MASTER DATA
// ==========================================
export function addCustomer(customer) {
  const customers = getCustomers();
  if (!customer.id) {
    customer.id = 'CUST-' + Date.now().toString().slice(-6);
  }
  customers.push(customer);
  saveCustomers(customers);

  postToCloud({ action: 'addCustomer', customer });
  return customer;
}

export function addDSR(dsr) {
  const dsrs = getDSRs();
  if (!dsr.id) {
    dsr.id = 'DSR-' + Date.now().toString().slice(-4);
  }
  dsrs.push(dsr);
  saveDSRs(dsrs);

  postToCloud({ action: 'addDSR', dsr });
  return dsr;
}

// ==========================================
// MUTATIONS — LEDGER (เขียนเพิ่มอย่างเดียว)
// ==========================================
function buildManualEntry({ customerId, dsrId, date, entryType, amount, refId = '', note = '' }) {
  if (!MANUAL_ENTRY_TYPES.includes(entryType)) {
    throw new Error(`ไม่อนุญาตให้คีย์ entryType ${entryType} ด้วยมือ`);
  }
  const d = date || new Date().toISOString().split('T')[0];
  return {
    id: `MAN_${entryType}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    customerId: String(customerId),
    dsrId: dsrId || '',
    periodKey: periodKeyFromDate(d),
    date: d,
    entryType,
    amount: Math.round(Number(amount || 0)),
    refId,
    source: 'MANUAL',
    note,
    createdBy: currentUserLabel(),
    createdAt: nowIso()
  };
}

export function addLedgerEntry(input) {
  const entry = buildManualEntry(input);
  saveLedger(getLedger().concat([entry]));
  postToCloud({ action: 'appendLedger', entries: [entry] });
  return entry;
}

/**
 * กลับรายการแถว Ledger (ไม่ลบแถวเดิม)
 */
export function reverseLedgerEntry(entryId, reason) {
  const target = getLedger().find(r => String(r.id) === String(entryId));
  if (!target) return null;
  return addLedgerEntry({
    customerId: target.customerId,
    dsrId: target.dsrId,
    entryType: 'REVERSAL',
    amount: -Number(target.amount || 0),
    refId: target.id,
    note: `กลับรายการ ${target.id}: ${reason || ''}`.trim()
  });
}

/**
 * นำเข้ายอดยกมา ณ 30 ก.ย. 2569 จาก CSV: customerId,amount,note (คอลัมน์ถัดไปไม่ถูกใช้)
 * - ร้านละ 1 แถว (id = OPEN_{customerId}) ร้านที่มียอดยกมาแล้วจะถูกข้าม
 * - amount ติดลบได้ (ร้านที่เคยซื้อของเกินยอดมาก่อน)
 */
export async function importOpeningBalances(csvText) {
  const knownCustomers = new Set(getCustomers().map(c => String(c.id)));
  const existingIds = new Set(getLedger().map(r => String(r.id)));
  const custDsr = new Map(getCustomers().map(c => [String(c.id), c.dsrId]));

  const lines = String(csvText || '').replace(/^﻿/, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const added = [];
  const skipped = [];
  const unknown = [];
  const invalid = [];

  lines.forEach((line, idx) => {
    const cols = line.split(',').map(s => s.trim().replace(/^"|"$/g, ''));
    const customerId = cols[0];
    const amountStr = (cols[1] || '').replace(/[฿\s]/g, '');
    if (idx === 0 && isNaN(Number(amountStr))) return; // แถวหัวตาราง
    const amount = Number(amountStr);
    if (!customerId || amountStr === '' || isNaN(amount)) {
      invalid.push(line);
      return;
    }
    if (!knownCustomers.has(customerId)) {
      unknown.push(customerId);
      return;
    }
    const id = `OPEN_${customerId}`;
    if (existingIds.has(id)) {
      skipped.push(customerId);
      return;
    }
    existingIds.add(id);
    added.push({
      id,
      customerId,
      dsrId: custDsr.get(customerId) || '',
      periodKey: OPENING_PERIOD,
      date: OPENING_DATE,
      entryType: 'OPENING',
      amount: Math.round(amount),
      refId: '',
      source: 'IMPORT',
      note: cols[2] || 'ยอดยกมา ณ 30 ก.ย. 2569',
      createdBy: currentUserLabel(),
      createdAt: nowIso()
    });
  });

  if (added.length > 0) {
    saveLedger(getLedger().concat(added));
    const res = await postToCloud({ action: 'appendLedger', entries: added });
    if (res && res.ok === false) {
      return { ok: false, error: res.error, added: added.length, skipped, unknown, invalid };
    }
  }
  return { ok: true, added: added.length, total: added.reduce((s, r) => s + r.amount, 0), skipped, unknown, invalid };
}

// ==========================================
// MUTATIONS — CLAIMS (ซื้อของให้ลูกค้า)
// ==========================================
export function createClaim({ customerId, dsrId, date, amount, description, receiptUrl }) {
  const claim = {
    id: `CLM-${Date.now()}`,
    customerId: String(customerId),
    dsrId: dsrId || '',
    date,
    description: description || '',
    amount: Math.round(Number(amount || 0)),
    receiptUrl: receiptUrl || '',
    status: 'pending',
    approvedAt: '',
    approvedBy: '',
    overflowAmount: 0,
    overflowPolicy: '',
    deliveryPhotoUrl: '',
    deliveryDate: '',
    rejectReason: '',
    createdAt: nowIso()
  };
  saveClaims(getClaims().concat([claim]));

  postToCloud({ action: 'createClaim', claim }).then(res => {
    if (res && res.claim && res.claim.receiptUrl && res.claim.receiptUrl !== claim.receiptUrl) {
      const latest = getClaims();
      const idx = latest.findIndex(c => c.id === claim.id);
      if (idx !== -1) {
        latest[idx].receiptUrl = res.claim.receiptUrl;
        saveClaims(latest);
      }
    }
  });
  return claim;
}

/**
 * ส่วนที่จะเกินยอดถ้าอนุมัติใบนี้ (คิดจากยอดคงเหลือ − ใบรออนุมัติอื่นของร้านเดียวกัน)
 */
export function getClaimOverflow(claimId) {
  const claim = getClaims().find(c => c.id === claimId);
  if (!claim) return 0;
  const stats = getCustomerStats(claim.customerId);
  const availableExcludingSelf = stats.remaining - (stats.pendingClaim - Number(claim.amount || 0));
  return Math.max(0, Math.round(Number(claim.amount || 0) - availableExcludingSelf));
}

/**
 * อนุมัติใบเบิก -> ลง SPEND ใน Ledger ด้วยยอดตามใบเสร็จ
 * ส่วนเกิน (ถ้ามี) ให้ยอดคงเหลือติดลบ แล้วหักจากยอดที่ร้านได้งวดถัดไป (overflowPolicy = CARRY)
 * ถ้าบริษัทรับส่วนเกินเอง ให้ลง ADJUST บวกกลับพร้อมเหตุผลภายหลัง
 */
export function approveClaim(claimId) {
  const claims = getClaims();
  const idx = claims.findIndex(c => c.id === claimId);
  if (idx === -1 || claims[idx].status !== 'pending') return false;

  const claim = claims[idx];
  const overflowAmount = getClaimOverflow(claimId);
  const approvedAt = nowIso();
  const approvedBy = currentUserLabel();
  const updates = {
    status: 'approved_delivery',
    approvedAt,
    approvedBy,
    overflowAmount,
    overflowPolicy: overflowAmount > 0 ? 'CARRY' : ''
  };
  claims[idx] = { ...claim, ...updates };
  saveClaims(claims);

  const spendEntry = {
    id: `SPEND_${claim.id}`,
    customerId: claim.customerId,
    dsrId: claim.dsrId,
    periodKey: periodKeyFromDate(claim.date),
    date: claim.date,
    entryType: 'SPEND',
    amount: -Math.round(Number(claim.amount || 0)),
    refId: claim.id,
    source: 'CLAIM',
    note: claim.description + (overflowAmount > 0 ? ` (เกินยอด ${overflowAmount} ฿ — หักงวดถัดไป)` : ''),
    createdBy: approvedBy,
    createdAt: approvedAt
  };
  const ledger = getLedger();
  if (!ledger.some(r => r.id === spendEntry.id)) {
    saveLedger(ledger.concat([spendEntry]));
  }

  postToCloud({ action: 'approveClaim', id: claim.id, updates, spendEntry });
  return true;
}

// ---- แก้ไข / ยกเลิกใบเบิกที่อนุมัติแล้ว (ภูม/เฟิร์น) ----
// ไม่ลบแถวบัญชี: กลับรายการ SPEND เดิม (REVERSAL) แล้วลง SPEND ใหม่ถ้ายอด/วันที่เปลี่ยน
function activeSpendsOf(ledger, claimId) {
  const reversed = new Set(ledger.filter(r => r.entryType === 'REVERSAL').map(r => String(r.refId)));
  return ledger.filter(r => r.entryType === 'SPEND' && String(r.refId) === String(claimId) && !reversed.has(String(r.id)));
}

function reversalRows(spends, source, note, by, at) {
  return spends.map(s => ({
    id: `REV_${s.id}`,
    customerId: s.customerId,
    dsrId: s.dsrId,
    periodKey: s.periodKey,
    date: s.date,
    entryType: 'REVERSAL',
    amount: -Number(s.amount || 0),
    refId: s.id,
    source,
    note,
    createdBy: by,
    createdAt: at
  }));
}

const EDITABLE_CLAIM_STATUSES = ['approved_delivery', 'delivered'];

export function editApprovedClaim(claimId, changes, note) {
  const claims = getClaims();
  const idx = claims.findIndex(c => c.id === claimId);
  if (idx === -1 || !EDITABLE_CLAIM_STATUSES.includes(claims[idx].status)) return { ok: false, error: 'แก้ไขได้เฉพาะใบเบิกที่อนุมัติแล้ว' };
  const claim = claims[idx];
  const newAmount = Math.round(Number(changes.amount || 0));
  if (!(newAmount > 0)) return { ok: false, error: 'มูลค่าต้องมากกว่า 0' };

  const by = currentUserLabel();
  const at = nowIso();
  const newDate = changes.date || claim.date;
  const description = String(changes.description || claim.description).trim();
  const oldAmount = Math.round(Number(claim.amount || 0));
  const parts = [];
  if (newAmount !== oldAmount) parts.push(`ยอด ${oldAmount.toLocaleString('th-TH')} → ${newAmount.toLocaleString('th-TH')} ฿`);
  if (newDate !== claim.date) parts.push(`วันที่ ${claim.date} → ${newDate}`);
  if (description !== claim.description) parts.push('แก้รายละเอียด');
  if (!parts.length && !String(note || '').trim()) return { ok: false, error: 'ไม่มีอะไรเปลี่ยน' };
  const line = `${at.slice(0, 10)} ${by}: ${parts.join(', ') || 'แก้ไข'}${note ? ` (${String(note).trim()})` : ''}`;
  const adminNote = claim.adminNote ? `${claim.adminNote}\n${line}` : line;

  const updates = { date: newDate, description, amount: newAmount, adminNote };
  let newSpendId = '';
  const entries = [];
  if (newAmount !== oldAmount || newDate !== claim.date) {
    const ledger = getLedger();
    entries.push(...reversalRows(activeSpendsOf(ledger, claimId), 'CLAIM_EDIT', 'แก้ไขใบเบิก', by, at));
    newSpendId = `SPEND_${claim.id}_${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    entries.push({
      id: newSpendId,
      customerId: claim.customerId,
      dsrId: claim.dsrId,
      periodKey: periodKeyFromDate(newDate),
      date: newDate,
      entryType: 'SPEND',
      amount: -newAmount,
      refId: claim.id,
      source: 'CLAIM',
      note: description,
      createdBy: by,
      createdAt: at
    });
    saveLedger(ledger.concat(entries));
  }
  claims[idx] = { ...claim, ...updates };
  saveClaims(claims);

  postToCloud({ action: 'editApprovedClaim', id: claimId, updates, newSpendId });
  return { ok: true };
}

export function voidClaim(claimId, reason) {
  const voidReason = String(reason || '').trim();
  if (!voidReason) return { ok: false, error: 'ต้องใส่หมายเหตุการลบ' };
  const claims = getClaims();
  const idx = claims.findIndex(c => c.id === claimId);
  if (idx === -1 || !EDITABLE_CLAIM_STATUSES.includes(claims[idx].status)) return { ok: false, error: 'ลบได้เฉพาะใบเบิกที่อนุมัติแล้ว' };

  const by = currentUserLabel();
  const at = nowIso();
  const ledger = getLedger();
  const entries = reversalRows(activeSpendsOf(ledger, claimId), 'CLAIM_VOID', `ยกเลิกใบเบิก: ${voidReason}`, by, at);
  saveLedger(ledger.concat(entries));

  const updates = { status: 'voided', voidReason, voidedAt: at, voidedBy: by };
  claims[idx] = { ...claims[idx], ...updates };
  saveClaims(claims);

  postToCloud({ action: 'voidClaim', id: claimId, updates });
  return { ok: true };
}

export function rejectClaim(claimId, reason) {
  const claims = getClaims();
  const idx = claims.findIndex(c => c.id === claimId);
  if (idx === -1 || claims[idx].status !== 'pending') return false;

  const rejectReason = reason || 'ข้อมูลหลักฐานไม่ครบถ้วน';
  claims[idx] = { ...claims[idx], status: 'rejected', rejectReason };
  saveClaims(claims);

  postToCloud({ action: 'updateClaim', id: claimId, updates: { status: 'rejected', rejectReason } });
  return true;
}

export function deliverClaim(claimId, deliveryPhotoUrl) {
  const claims = getClaims();
  const idx = claims.findIndex(c => c.id === claimId);
  if (idx === -1 || claims[idx].status !== 'approved_delivery') return false;

  const deliveryDate = new Date().toISOString().split('T')[0];
  claims[idx] = { ...claims[idx], status: 'delivered', deliveryPhotoUrl, deliveryDate };
  saveClaims(claims);

  postToCloud({
    action: 'updateClaim',
    id: claimId,
    updates: { status: 'delivered', deliveryPhotoUrl, deliveryDate }
  }).then(res => {
    if (res && res.updates && res.updates.deliveryPhotoUrl && res.updates.deliveryPhotoUrl !== deliveryPhotoUrl) {
      const latest = getClaims();
      const i = latest.findIndex(c => c.id === claimId);
      if (i !== -1) {
        latest[i].deliveryPhotoUrl = res.updates.deliveryPhotoUrl;
        saveClaims(latest);
      }
    }
  });
  return true;
}

/**
 * ตัวแปลงจาก API เดิมของหน้าจอ (claim) ไปเป็น Claims
 * - earn คีย์มือไม่รองรับแล้ว (เงินสะสมมาจากค้างแถมอัตโนมัติเท่านั้น)
 * - claim -> ใบเบิกรออนุมัติ
 */
export function addTransaction(txn) {
  if (txn.type === 'claim') {
    const claim = createClaim({
      customerId: txn.customerId,
      dsrId: txn.dsrId,
      date: txn.date,
      amount: txn.promoVal,
      description: txn.description,
      receiptUrl: txn.receiptUrl
    });
    return { ...txn, id: claim.id, status: 'pending' };
  }
  throw new Error('ไม่รองรับการคีย์เงินสะสมด้วยมือ — เงินสะสมคำนวณจากโปรที่ไม่ได้แถมเท่านั้น');
}

// ==========================================
// PERIODS (ปิดงวด)
// ==========================================
/**
 * ปิดงวด: ล็อกยอด EARN_FOC ของเดือนนั้น และถ้าเป็นเดือนสุดท้ายของไตรมาส
 * จะลงยอดโปรรายไตรมาสจาก PromoAudit เข้า Ledger ก่อนล็อก (ทำฝั่งเซิร์ฟเวอร์ทั้งหมด)
 * ควรกดคำนวณโปรล่าสุดก่อนปิดงวด
 */
// วันที่ล็อกอัตโนมัติ = วันที่ 11 ของเดือนถัดไป (เช่น 2026-10 -> 2026-11-11)
export function autoLockDateOf(periodKey) {
  const [y, m] = String(periodKey).split('-').map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return `${ny}-${String(nm).padStart(2, '0')}-11`;
}

// เดือนเริ่มคำนวณ = ต้นไตรมาสของงวดที่ยังเปิดเก่าสุด (ไม่ต่ำกว่า startMonth)
function effectiveStartMonth(startMonth) {
  const firstOpen = getPeriods().find(p => p.status !== 'closed');
  if (!firstOpen) return startMonth;
  const m = Number(String(firstOpen.periodKey).split('-')[1] || startMonth);
  const quarterStart = Math.floor((m - 1) / 3) * 3 + 1;
  return Math.max(startMonth, quarterStart);
}

/**
 * เปิดงวดที่ปิดล่าสุดใหม่ (กรณีแก้บิลย้อนหลัง) แล้วคำนวณใหม่
 * ถ้าเลยวันที่ล็อกแล้ว ระบบจะล็อกกลับเองตอนคำนวณรอบนั้น
 */
export async function reopenPeriod(periodKey) {
  const res = await postToCloud({ action: 'reopenPeriod', periodKey });
  if (!res || res.ok === false) return { ok: false, error: res?.error || 'เปิดงวดใหม่ไม่สำเร็จ' };
  await syncFromCloud();
  return res;
}

export async function closePeriod(periodKey) {
  if (!getGasUrl()) {
    return { ok: false, error: 'ต้องเชื่อมต่อ Google Sheets ก่อนปิดงวด' };
  }
  const res = await postToCloud({ action: 'closePeriod', periodKey, closedBy: currentUserLabel() });
  if (!res || res.ok === false) {
    return { ok: false, error: res?.error || 'ปิดงวดไม่สำเร็จ' };
  }
  await syncFromCloud();
  return res;
}

// ==========================================
// EXPORT (สำรองข้อมูล — อ่านอย่างเดียว)
// ==========================================
export function exportData() {
  const data = {
    version: DB_VERSION,
    exportedAt: nowIso(),
    dsrs: getDSRs(),
    customers: getCustomers(),
    ledger: getLedger(),
    claims: getClaims(),
    periods: getPeriods(),
    promoAudit: getPromoAudit()
  };
  return JSON.stringify(data, null, 2);
}
