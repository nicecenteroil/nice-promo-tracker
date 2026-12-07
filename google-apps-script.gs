/**
 * ============================================================================
 * CASTROL PROMO TRACKER - GOOGLE APPS SCRIPT BACKEND (Google Sheets + Drive)
 * GAS project: nice-promo-tracker (ผูกกับ Spreadsheet 1RJUff…)
 * v4-ledger: ข้อมูลหลักอยู่ที่ชีต Ledger / Claims / Periods (ชีต Transactions เดิมเก็บไว้อ่านอย่างเดียว)
 * v5-pin: ทุกคำสั่งต้องแนบ PIN (ตั้งด้วย setupPins) ร้านสะสมของ DSR อยู่ที่ชีต Enrollments
 * ============================================================================
 * ไฟล์ Google Sheets: https://docs.google.com/spreadsheets/d/1RJUff_c7NA8tt64nybrloH83KgYypmtzBr4PhIRSUmE/edit
 *
 * วิธีติดตั้ง (ใช้เวลา 1 นาที):
 * 1. เปิดลิงก์ Google Sheets ด้านบน
 * 2. ไปที่เมนูด้านบน "ส่วนขยาย (Extensions)" > "Apps Script"
 * 3. ลบโค้ดเก่าในไฟล์ Code.gs ออกทั้งหมด แล้ววางโค้ดในไฟล์นี้ลงไปแทน จากนั้นกดปุ่ม Save (รูปแผ่นดิสก์)
 * 4. Deploy ครั้งแรก: "การทำให้ใช้งานได้ (Deploy)" > "New deployment"
 *    อัปเดตครั้งถัดไป: Deploy > Manage deployments > แก้ deployment เดิม > Version: New version (ห้ามสร้าง deployment ใหม่ URL จะเปลี่ยน)
 * 5. คลิกไอคอนรูปเฟือง (เลือกประเภท) > เลือก "เว็บแอป (Web app)"
 *    - ดำเนินการในฐานะ (Execute as): เลือก "ฉัน (Me)"
 *    - ผู้ที่มีสิทธิ์เข้าถึง (Who has access): เลือก "ทุกคน (Anyone)"
 * 6. กด "การทำให้ใช้งานได้ (Deploy)" > กดอนุญาตสิทธิ์ (Authorize access -> Advanced -> Go to ... unsafe -> Allow)
 * 7. คัดลอก "URL ของเว็บแอป (Web app URL)" ที่ลงท้ายด้วย /exec ไปวางในหน้าใส่ PIN ของเว็บ (ลิงก์ "ตั้งค่าการเชื่อมต่อ")
 * 8. ตั้ง PIN ครั้งแรก: แก้ค่าในฟังก์ชัน setupPins (PIN ภูม/เฟิร์น และ PIN ทีมขาย ตัวเลข 4–8 หลัก) แล้วเลือก setupPins กด Run
 * ============================================================================
 */

const SPREADSHEET_ID = '1RJUff_c7NA8tt64nybrloH83KgYypmtzBr4PhIRSUmE';
const SALES_RAW_SPREADSHEET_ID = '1j969ymKjtLWQAgRf_kSEaQQLrpHvDfk1KBswquw4WDI';
const SALES_RAW_SHEET_NAME = 'sales_raw';
const DRIVE_FOLDER_NAME = 'Castrol_Promo_Uploads';

const SHEET_HEADERS = {
  DSRs: ['id', 'name', 'phone', 'pin'],
  Customers: ['id', 'name', 'province', 'dsrId', 'address', 'segment', 'program', 'programSource', 'goDeepOverride'],
  // ---- v4-ledger ----
  Periods: ['periodKey', 'status', 'closedAt', 'closedBy', 'note'],
  Ledger: [
    'id',
    'customerId',
    'dsrId',
    'periodKey',
    'date',
    'entryType',
    'amount',
    'refId',
    'source',
    'note',
    'createdBy',
    'createdAt'
  ],
  Claims: [
    'id',
    'customerId',
    'dsrId',
    'date',
    'description',
    'amount',
    'receiptUrl',
    'status',
    'approvedAt',
    'approvedBy',
    'overflowAmount',
    'overflowPolicy',
    'deliveryPhotoUrl',
    'deliveryDate',
    'rejectReason',
    'createdAt'
  ],
  Enrollments: ['id', 'customerId', 'dsrId', 'wishItem', 'targetAmount', 'status', 'enrolledAt', 'enrolledBy', 'updatedAt'],
  SalesSummary: ['id', 'customerId', 'periodKey', 'groupKey', 'groupLabel', 'sortOrder', 'buyCases', 'buyOther', 'buyAmount', 'focText'],
  PromoAudit: [
    'id',
    'periodKey',
    'periodLabel',
    'customerId',
    'customerName',
    'segCode',
    'channel',
    'dsrId',
    'promoId',
    'promoName',
    'qualifyingCases',
    'purchaseAmount',
    'tierBreakdownText',
    'entitledText',
    'entitledValue',
    'actualText',
    'actualFocValue',
    'unclaimedText',
    'netAccumulatedValue'
  ]
};

// ชีตเดิม (ก่อน v4) — ใช้เฉพาะตอนย้ายข้อมูลครั้งเดียวด้วย migrateLegacyTransactions()
const LEGACY_TRANSACTION_HEADERS = [
  'id', 'customerId', 'dsrId', 'date', 'type', 'amount', 'qty', 'rate', 'promoVal',
  'description', 'status', 'receiptUrl', 'deliveryPhotoUrl', 'deliveryDate', 'rejectReason'
];

// งวดตั้งต้น (เปิดทั้งหมด) — ยอดยกมาลงที่งวด 2026-09
const DEFAULT_PERIODS = ['2026-10', '2026-11', '2026-12'];
// เงินสะสมมาจาก EARN_FOC อัตโนมัติเท่านั้น — คีย์มือได้แค่ยอดยกมา/ปรับยอด/กลับรายการ
const MANUAL_ENTRY_TYPES = ['OPENING', 'ADJUST', 'REVERSAL'];

/**
 * ฟังก์ชันเตรียมโครงสร้างตาราง (รันอัตโนมัติเมื่อเชื่อมต่อ หรือกดรันเองใน Apps Script ก็ได้)
 */
function setupSheets() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);

  Object.keys(SHEET_HEADERS).forEach(sheetName => {
    let sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
    }
    const headers = SHEET_HEADERS[sheetName];
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.getRange(1, 1, 1, headers.length)
        .setFontWeight('bold')
        .setBackground('#127c36')
        .setFontColor('#ffffff');
      sheet.setFrozenRows(1);
    }
  });

  // คอลัมน์รหัส/งวดต้องเป็นข้อความ ไม่ให้ Sheets แปลง '2026-10' หรือรหัสร้านเป็นวันที่/ตัวเลข
  ['Ledger', 'Claims', 'Periods', 'PromoAudit', 'SalesSummary', 'Enrollments'].forEach(name => {
    const sheet = ss.getSheetByName(name);
    if (!sheet) return;
    ['id', 'customerId', 'periodKey', 'refId'].forEach(colName => {
      const col = SHEET_HEADERS[name].indexOf(colName) + 1;
      if (col > 0) sheet.getRange(1, col, sheet.getMaxRows(), 1).setNumberFormat('@');
    });
  });

  const periodSheet = ss.getSheetByName('Periods');
  if (periodSheet.getLastRow() <= 1) {
    DEFAULT_PERIODS.forEach(key => {
      appendObjectToSheet(periodSheet, SHEET_HEADERS.Periods, { periodKey: key, status: 'open', closedAt: '', closedBy: '', note: '' });
    });
  }

  return { status: 'ok', message: 'Sheets initialized successfully' };
}

// ==========================================
// PIN 2 ระดับ (เก็บใน Script Properties — ไม่อยู่ในชีต)
//   ADMIN_PIN = ภูม/เฟิร์น: เห็นทุกอย่าง อนุมัติ ปิดงวด คำนวณโปร ตั้งค่า
//   TEAM_PIN  = ทีมขาย (รหัสเดียวกันทุกคน): ดูร้าน เพิ่ม/เอาร้านสะสมออก เบิกของ บันทึกส่งของ
// ==========================================
// ตั้งครั้งแรก: แก้ 2 บรรทัดด้านล่าง แล้วเลือกฟังก์ชัน setupPins กด Run (เปลี่ยนภายหลังได้จากหน้าตั้งค่าในเว็บ)
function setupPins() {
  const ADMIN = 'ใส่PINภูม-เฟิร์น';
  const TEAM = 'ใส่PINทีมขาย';
  validateNewPins(ADMIN, TEAM);
  PropertiesService.getScriptProperties().setProperties({ ADMIN_PIN: ADMIN, TEAM_PIN: TEAM });
  console.log('ตั้ง PIN เรียบร้อย');
}

function validateNewPins(adminPin, teamPin) {
  const a = String(adminPin || '').trim();
  const t = String(teamPin || '').trim();
  if (!/^\d{4,8}$/.test(a) || !/^\d{4,8}$/.test(t)) throw new Error('PIN ต้องเป็นตัวเลข 4–8 หลัก');
  if (a === t) throw new Error('PIN ผู้ดูแลกับ PIN ทีมขายต้องไม่ซ้ำกัน');
}

// action ที่ PIN ทีมขายทำได้ (ที่เหลือต้องใช้ PIN ผู้ดูแล)
const TEAM_ACTIONS = ['login', 'getAll', 'createClaim', 'updateClaim', 'addEnrollment', 'updateEnrollment', 'removeEnrollment'];
// action อ่านอย่างเดียว ไม่ต้องล็อก
const READ_ACTIONS = ['login', 'getAll', 'fetchSalesRaw'];

/**
 * ตรวจ PIN -> 'admin' | 'team' | null
 * กันเดารหัส: ผิดเกิน 20 ครั้งใน 10 นาที ปิดการเข้าสู่ระบบ 10 นาที
 */
function authenticate(pin) {
  const props = PropertiesService.getScriptProperties();
  const adminPin = props.getProperty('ADMIN_PIN');
  const teamPin = props.getProperty('TEAM_PIN');
  if (!adminPin || !teamPin) {
    throw new Error('ยังไม่ได้ตั้ง PIN — เปิด Apps Script แล้วรันฟังก์ชัน setupPins ก่อน');
  }
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('pin_fail') || 0);
  if (fails >= 20) throw new Error('ใส่ PIN ผิดหลายครั้งเกินไป กรุณารอ 10 นาที');
  const p = String(pin || '').trim();
  if (p && p === adminPin) return 'admin';
  if (p && p === teamPin) return 'team';
  cache.put('pin_fail', String(fails + 1), 600);
  return null;
}

/**
 * GET: ใช้ทดสอบการเชื่อมต่อเท่านั้น (ข้อมูลทั้งหมดต้องขอผ่าน POST พร้อม PIN)
 */
function doGet(e) {
  return jsonResponse({ ok: true, message: 'Connected to Castrol Promo Google Sheets', version: 'v5-pin' });
}

/**
 * ข้อมูลทั้งหมดสำหรับหน้าเว็บ (ทีมขายไม่ได้รับ PromoAudit)
 */
function buildAllData(ss, role) {
  const data = {
    ok: true,
    version: 'v5-pin',
    role: role,
    dsrs: readSheetAsObjects(ss.getSheetByName('DSRs'), SHEET_HEADERS.DSRs).map(d => ({ id: d.id, name: d.name, phone: d.phone })),
    customers: readSheetAsObjects(ss.getSheetByName('Customers'), SHEET_HEADERS.Customers),
    periods: readPeriods(ss),
    ledger: readLedger(ss),
    claims: readClaims(ss),
    enrollments: readEnrollments(ss),
    salesSummary: readSheetAsObjects(ss.getSheetByName('SalesSummary'), SHEET_HEADERS.SalesSummary).map(s => ({
      ...s,
      customerId: String(s.customerId),
      periodKey: normalizePeriodKey(s.periodKey),
      sortOrder: Number(s.sortOrder || 0),
      buyCases: Number(s.buyCases || 0),
      buyAmount: Number(s.buyAmount || 0)
    })),
    updatedAt: new Date().toISOString()
  };
  const audit = readSheetAsObjects(ss.getSheetByName('PromoAudit'), SHEET_HEADERS.PromoAudit).map(a => ({
    ...a,
    periodKey: String(a.periodKey),
    netAccumulatedValue: Number(a.netAccumulatedValue || 0)
  }));
  // ทีมขายได้แค่ยอดคาดการณ์รายไตรมาสต่อร้าน (ไว้แสดง "คาดการณ์ Q4") ไม่ได้รายละเอียดทั้งหมด
  data.promoAudit = role === 'admin'
    ? audit
    : audit.filter(a => /-Q\d$/.test(a.periodKey)).map(a => ({ id: a.id, customerId: String(a.customerId), periodKey: a.periodKey, netAccumulatedValue: a.netAccumulatedValue }));
  return data;
}

function fetchSalesRawRows(startMonth) {
  const salesSs = SpreadsheetApp.openById(SALES_RAW_SPREADSHEET_ID);
  const salesSheet = salesSs.getSheetByName(SALES_RAW_SHEET_NAME) || salesSs.getSheets()[0];
  if (!salesSheet || salesSheet.getLastRow() <= 1) {
    return { ok: true, rows: [], totalRows: 0 };
  }
  const allValues = salesSheet.getDataRange().getValues();
  const rawHeaders = allValues[0].map(h => String(h || '').trim());
  const monthIdx = rawHeaders.indexOf('เดือน');
  const rows = [];
  for (let r = 1; r < allValues.length; r++) {
    const rowArr = allValues[r];
    const m = monthIdx !== -1 ? Number(rowArr[monthIdx] || 0) : 10;
    if (m >= startMonth) {
      const obj = {};
      rawHeaders.forEach((h, idx) => {
        if (h) obj[h] = rowArr[idx] !== undefined && rowArr[idx] !== null ? rowArr[idx] : '';
      });
      rows.push(obj);
    }
  }
  return { ok: true, rows: rows, totalRows: rows.length, sourceSheet: SALES_RAW_SPREADSHEET_ID };
}

/**
 * POST Endpoint: ทุกคำสั่งต้องแนบ pin
 * Ledger = เขียนเพิ่มอย่างเดียว ยกเว้นแถว EARN_FOC อัตโนมัติของงวดที่ยังเปิด (แทนที่ได้ตอนคำนวณใหม่)
 */
function doPost(e) {
  let payload;
  try {
    payload = JSON.parse(e.postData.contents);
  } catch (err) {
    return jsonResponse({ ok: false, error: 'Bad request' });
  }
  const action = payload.action;

  // ---- ตรวจ PIN และสิทธิ์ ----
  let role;
  try {
    role = authenticate(payload.pin);
  } catch (err) {
    return jsonResponse({ ok: false, authError: true, error: err.message });
  }
  if (!role) return jsonResponse({ ok: false, authError: true, error: 'PIN ไม่ถูกต้อง' });
  if (role !== 'admin' && !TEAM_ACTIONS.includes(action)) {
    return jsonResponse({ ok: false, authError: true, error: 'ต้องใช้ PIN ผู้ดูแลสำหรับคำสั่งนี้' });
  }
  if (role === 'team' && action === 'updateClaim' && (!payload.updates || payload.updates.status !== 'delivered')) {
    return jsonResponse({ ok: false, authError: true, error: 'ทีมขายบันทึกได้เฉพาะการส่งมอบของ' });
  }

  // ---- คำสั่งอ่าน (ไม่ต้องล็อก) ----
  if (READ_ACTIONS.includes(action)) {
    try {
      if (action === 'login') return jsonResponse({ ok: true, role: role });
      const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
      setupSheets();
      if (action === 'getAll') return jsonResponse(buildAllData(ss, role));
      return jsonResponse(fetchSalesRawRows(Number(payload.startMonth || 10)));
    } catch (err) {
      return jsonResponse({ ok: false, error: err.toString() });
    }
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    setupSheets();

    // ---- ร้านสะสม (DSR เลือกเอง ไม่ต้องอนุมัติ) ----
    if (action === 'addEnrollment') {
      const sheet = ss.getSheetByName('Enrollments');
      const en = payload.enrollment || {};
      const custId = String(en.customerId || '').trim();
      if (!custId) return jsonResponse({ ok: false, error: 'ไม่มีรหัสร้าน' });
      const now = new Date().toISOString();
      const active = readEnrollments(ss).find(x => x.customerId === custId && x.status === 'active');
      if (active) {
        const updates = { dsrId: en.dsrId || active.dsrId, wishItem: en.wishItem || '', targetAmount: Number(en.targetAmount || 0), updatedAt: now };
        updateRowById(sheet, SHEET_HEADERS.Enrollments, active.id, updates);
        return jsonResponse({ ok: true, enrollment: Object.assign({}, active, updates) });
      }
      const row = {
        id: en.id || ('ENR-' + custId + '-' + Date.now()),
        customerId: custId,
        dsrId: en.dsrId || '',
        wishItem: en.wishItem || '',
        targetAmount: Number(en.targetAmount || 0),
        status: 'active',
        enrolledAt: now,
        enrolledBy: en.enrolledBy || role,
        updatedAt: now
      };
      appendObjectToSheet(sheet, SHEET_HEADERS.Enrollments, row);
      return jsonResponse({ ok: true, enrollment: row });
    }

    if (action === 'updateEnrollment') {
      const u = payload.updates || {};
      const updates = { wishItem: u.wishItem || '', targetAmount: Number(u.targetAmount || 0), updatedAt: new Date().toISOString() };
      const ok = updateRowById(ss.getSheetByName('Enrollments'), SHEET_HEADERS.Enrollments, payload.id, updates);
      return jsonResponse({ ok: ok, updates: updates });
    }

    if (action === 'removeEnrollment') {
      const ok = updateRowById(ss.getSheetByName('Enrollments'), SHEET_HEADERS.Enrollments, payload.id, { status: 'removed', updatedAt: new Date().toISOString() });
      return jsonResponse({ ok: ok });
    }

    // ---- เปลี่ยน PIN (ผู้ดูแลเท่านั้น) ----
    if (action === 'changePins') {
      const props = PropertiesService.getScriptProperties();
      const newAdmin = String(payload.adminPin || props.getProperty('ADMIN_PIN')).trim();
      const newTeam = String(payload.teamPin || props.getProperty('TEAM_PIN')).trim();
      validateNewPins(newAdmin, newTeam);
      props.setProperties({ ADMIN_PIN: newAdmin, TEAM_PIN: newTeam });
      return jsonResponse({ ok: true });
    }

    if (action === 'addCustomer') {
      const cust = payload.customer;
      appendObjectToSheet(ss.getSheetByName('Customers'), SHEET_HEADERS.Customers, cust);
      return jsonResponse({ ok: true, customer: cust });
    }

    if (action === 'addDSR') {
      const dsr = payload.dsr;
      appendObjectToSheet(ss.getSheetByName('DSRs'), SHEET_HEADERS.DSRs, dsr);
      return jsonResponse({ ok: true, dsr: dsr });
    }

    // ---- Ledger: ลงแถวคีย์มือ / ยอดยกมา (ข้าม id ที่มีอยู่แล้ว) ----
    if (action === 'appendLedger') {
      const sheet = ss.getSheetByName('Ledger');
      const existingIds = new Set(readLedger(ss).map(r => String(r.id)));
      const added = [];
      const skipped = [];
      (payload.entries || []).forEach(entry => {
        if (!MANUAL_ENTRY_TYPES.includes(entry.entryType)) {
          skipped.push({ id: entry.id, reason: 'entryType not allowed: ' + entry.entryType });
          return;
        }
        if (existingIds.has(String(entry.id))) {
          skipped.push({ id: entry.id, reason: 'duplicate id' });
          return;
        }
        existingIds.add(String(entry.id));
        added.push(entry);
      });
      appendObjectsToSheet(sheet, SHEET_HEADERS.Ledger, added);
      return jsonResponse({ ok: true, added: added.length, skipped: skipped });
    }

    // ---- Claims ----
    if (action === 'createClaim') {
      const claim = Object.assign({}, payload.claim);
      if (claim.receiptUrl && String(claim.receiptUrl).startsWith('data:image/')) {
        claim.receiptUrl = saveBase64ToDrive(claim.receiptUrl, 'receipt_' + claim.id);
      }
      appendObjectToSheet(ss.getSheetByName('Claims'), SHEET_HEADERS.Claims, claim);
      return jsonResponse({ ok: true, claim: claim });
    }

    if (action === 'approveClaim') {
      const claimsSheet = ss.getSheetByName('Claims');
      const current = readClaims(ss).find(c => String(c.id) === String(payload.id));
      if (!current) return jsonResponse({ ok: false, error: 'ไม่พบใบเบิก ' + payload.id });
      if (current.status !== 'pending') {
        return jsonResponse({ ok: false, error: 'ใบเบิกนี้ไม่ได้อยู่ในสถานะรออนุมัติ (' + current.status + ')' });
      }
      const updates = Object.assign({}, payload.updates, { status: 'approved_delivery' });
      updateRowById(claimsSheet, SHEET_HEADERS.Claims, payload.id, updates);

      const spend = Object.assign({}, payload.spendEntry, {
        id: 'SPEND_' + current.id,
        customerId: current.customerId,
        entryType: 'SPEND',
        amount: -Math.round(Number(current.amount || 0)),
        refId: current.id,
        source: 'CLAIM'
      });
      const ledgerIds = new Set(readLedger(ss).map(r => String(r.id)));
      if (!ledgerIds.has(spend.id)) {
        appendObjectToSheet(ss.getSheetByName('Ledger'), SHEET_HEADERS.Ledger, spend);
      }
      return jsonResponse({ ok: true, updates: updates, spendEntry: spend });
    }

    if (action === 'updateClaim') {
      // ใช้สำหรับ ปฏิเสธ / บันทึกการส่งมอบ เท่านั้น (การอนุมัติต้องผ่าน approveClaim)
      const updates = Object.assign({}, payload.updates);
      if (!['rejected', 'delivered'].includes(updates.status)) {
        return jsonResponse({ ok: false, error: 'updateClaim รองรับเฉพาะสถานะ rejected / delivered' });
      }
      if (updates.deliveryPhotoUrl && String(updates.deliveryPhotoUrl).startsWith('data:image/')) {
        updates.deliveryPhotoUrl = saveBase64ToDrive(updates.deliveryPhotoUrl, 'delivery_' + payload.id);
      }
      const updated = updateRowById(ss.getSheetByName('Claims'), SHEET_HEADERS.Claims, payload.id, updates);
      return jsonResponse({ ok: updated, updates: updates });
    }

    // ---- คำนวณโปรอัตโนมัติ: แทนที่ EARN_FOC เฉพาะงวดที่ยังเปิด ----
    if (action === 'syncAutoPromos') {
      const closedSet = getClosedPeriodSet(ss);

      // 1. DSRs = ตามที่พบใน sales_raw เท่านั้น (เก็บ phone/pin เดิมไว้)
      const oldDsrs = {};
      readSheetAsObjects(ss.getSheetByName('DSRs'), SHEET_HEADERS.DSRs).forEach(d => { oldDsrs[String(d.id)] = d; });
      const dsrs = (payload.discoveredDSRs || []).map(d => Object.assign({}, d, oldDsrs[String(d.id)] || {}, { name: d.name }));
      writeObjectsToSheet(ss.getSheetByName('DSRs'), SHEET_HEADERS.DSRs, dsrs);

      // 2. Customers = ตามที่พบใน sales_raw เท่านั้น (อัปเดต DSR/จังหวัด/segment เก็บที่อยู่เดิมไว้)
      const oldCusts = {};
      readSheetAsObjects(ss.getSheetByName('Customers'), SHEET_HEADERS.Customers).forEach(c => { oldCusts[String(c.id)] = c; });
      const custs = (payload.discoveredCustomers || []).map(c => {
        const cur = oldCusts[String(c.id)] || {};
        return Object.assign({}, cur, c, { address: cur.address || c.address });
      });
      writeObjectsToSheet(ss.getSheetByName('Customers'), SHEET_HEADERS.Customers, custs);

      // 3. Ledger: เก็บทุกแถว ยกเว้น EARN_FOC อัตโนมัติของงวดที่ยังเปิด แล้วใส่ชุดใหม่ (กรองงวดปิดซ้ำอีกชั้น)
      const ledger = readLedger(ss);
      const kept = ledger.filter(r => !(r.source === 'AUTO' && r.entryType === 'EARN_FOC' && !closedSet.has(String(r.periodKey))));
      const incoming = (payload.autoLedgerEntries || []).filter(r =>
        r.entryType === 'EARN_FOC' && r.source === 'AUTO' && !closedSet.has(String(r.periodKey)) && !/-Q\d$/.test(String(r.periodKey))
      );
      writeObjectsToSheet(ss.getSheetByName('Ledger'), SHEET_HEADERS.Ledger, kept.concat(incoming));

      // 4. PromoAudit: เก็บของงวดที่ปิดแล้ว แทนที่ของงวดที่เปิด
      const auditSheet = ss.getSheetByName('PromoAudit');
      const keptAudit = readSheetAsObjects(auditSheet, SHEET_HEADERS.PromoAudit)
        .filter(a => closedSet.has(ledgerPeriodOf(a.periodKey)));
      const newAudit = (payload.auditRecords || []).filter(a => !closedSet.has(ledgerPeriodOf(a.periodKey)));
      writeObjectsToSheet(auditSheet, SHEET_HEADERS.PromoAudit, keptAudit.concat(newAudit));

      // 5. สรุปการซื้อ/ของแถมรายเดือนแยกกลุ่มสินค้า (แทนที่ทั้งชุดจาก sales_raw ล่าสุด)
      if (Array.isArray(payload.salesSummary)) {
        writeObjectsToSheet(ss.getSheetByName('SalesSummary'), SHEET_HEADERS.SalesSummary, payload.salesSummary);
      }

      return jsonResponse({
        ok: true,
        message: 'Synced auto promotions to Ledger (open periods only)',
        postedEntries: incoming.length,
        totalAuditRecords: keptAudit.length + newAudit.length
      });
    }

    // ---- ปิดงวด: ลงยอดโปรรายไตรมาส (ถ้าเป็นเดือนสุดท้ายของไตรมาส) แล้วล็อก ----
    if (action === 'closePeriod') {
      const periodKey = String(payload.periodKey || '');
      const periods = readPeriods(ss);
      const target = periods.find(p => p.periodKey === periodKey);
      if (!target) return jsonResponse({ ok: false, error: 'ไม่พบงวด ' + periodKey });
      if (target.status === 'closed') return jsonResponse({ ok: false, error: 'งวด ' + periodKey + ' ปิดไปแล้ว' });
      const earlierOpen = periods.filter(p => p.periodKey < periodKey && p.status !== 'closed');
      if (earlierOpen.length > 0) {
        return jsonResponse({ ok: false, error: 'ต้องปิดงวดก่อนหน้าก่อน: ' + earlierOpen.map(p => p.periodKey).join(', ') });
      }

      // ลงยอดโปรรายไตรมาสที่จบในงวดนี้ จาก PromoAudit (id เดียวกับแถว audit)
      const ledgerIds = new Set(readLedger(ss).map(r => String(r.id)));
      const quarterEntries = readSheetAsObjects(ss.getSheetByName('PromoAudit'), SHEET_HEADERS.PromoAudit)
        .filter(a => /-Q\d$/.test(String(a.periodKey)) && ledgerPeriodOf(a.periodKey) === periodKey && Number(a.netAccumulatedValue || 0) !== 0)
        .filter(a => !ledgerIds.has(String(a.id)))
        .map(a => ({
          id: a.id,
          customerId: a.customerId,
          dsrId: a.dsrId,
          periodKey: periodKey,
          date: periodKey + '-' + lastDayOfMonth(periodKey),
          entryType: 'EARN_FOC',
          amount: Math.round(Number(a.netAccumulatedValue || 0)),
          refId: a.id,
          source: 'AUTO',
          note: '[ปิดไตรมาส ' + a.periodKey + '] ' + a.promoName + ' • สิทธิ์แถม: ' + a.entitledText + ' | แถมจริง: ' + a.actualText + ' | ค้างแถม: ' + a.unclaimedText,
          createdBy: payload.closedBy || 'admin',
          createdAt: new Date().toISOString()
        }));
      appendObjectsToSheet(ss.getSheetByName('Ledger'), SHEET_HEADERS.Ledger, quarterEntries);

      updateRowById(ss.getSheetByName('Periods'), SHEET_HEADERS.Periods, periodKey, {
        status: 'closed',
        closedAt: new Date().toISOString(),
        closedBy: payload.closedBy || 'admin'
      });

      // เปิดงวดถัดไปอัตโนมัติถ้ายังไม่มี
      const nextKey = nextPeriodKey(periodKey);
      if (!periods.some(p => p.periodKey === nextKey)) {
        appendObjectToSheet(ss.getSheetByName('Periods'), SHEET_HEADERS.Periods, { periodKey: nextKey, status: 'open', closedAt: '', closedBy: '', note: '' });
      }

      return jsonResponse({ ok: true, periodKey: periodKey, postedQuarterEntries: quarterEntries.length, nextPeriod: nextKey });
    }

    return jsonResponse({ ok: false, error: 'Unknown action: ' + action + ' (เว็บอาจเป็นเวอร์ชันเก่า กรุณารีเฟรชหน้าเว็บ)' });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.toString() });
  } finally {
    lock.releaseLock();
  }
}

/**
 * รันครั้งเดียวจากหน้า Apps Script Editor: ย้ายรายการคีย์มือ/ใบเบิกจากชีต Transactions เดิมเข้า Ledger + Claims
 * - earn ที่คีย์มือ: ไม่ย้าย (เลิกใช้)
 * - claim -> Claims (สถานะเดิม) และถ้าอนุมัติแล้ว -> Ledger SPEND
 * - รายการ AUTO_ ไม่ย้าย (กดคำนวณโปรใหม่ในเว็บแทน)
 * รันซ้ำได้ ระบบข้าม id ที่ย้ายไปแล้ว
 */
function migrateLegacyTransactions() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  setupSheets();
  const legacySheet = ss.getSheetByName('Transactions');
  if (!legacySheet) {
    console.log('ไม่พบชีต Transactions — ไม่มีอะไรต้องย้าย');
    return;
  }
  const legacy = readSheetAsObjects(legacySheet, LEGACY_TRANSACTION_HEADERS);
  const ledgerIds = new Set(readLedger(ss).map(r => String(r.id)));
  const claimIds = new Set(readClaims(ss).map(c => String(c.id)));
  const newLedger = [];
  const newClaims = [];
  const nowIso = new Date().toISOString();

  legacy.forEach(t => {
    const id = String(t.id || '');
    if (!id || id.startsWith('AUTO_')) return;
    const date = formatDateStr(t.date);
    const amount = Math.round(Number(t.promoVal || 0));

    if (t.type === 'earn') {
      // ไม่ย้าย: เงินสะสมคีย์มือเลิกใช้แล้ว (เงินสะสมมาจากค้างแถมอัตโนมัติเท่านั้น)
      return;
    } else if (t.type === 'claim') {
      if (!claimIds.has(id)) {
        newClaims.push({
          id: id, customerId: t.customerId, dsrId: t.dsrId, date: date, description: t.description,
          amount: amount, receiptUrl: t.receiptUrl, status: t.status, approvedAt: '', approvedBy: 'migration',
          overflowAmount: 0, overflowPolicy: '', deliveryPhotoUrl: t.deliveryPhotoUrl,
          deliveryDate: formatDateStr(t.deliveryDate), rejectReason: t.rejectReason, createdAt: nowIso
        });
      }
      const sid = 'SPEND_' + id;
      if (['approved', 'approved_delivery', 'delivered'].includes(t.status) && !ledgerIds.has(sid)) {
        newLedger.push({
          id: sid, customerId: t.customerId, dsrId: t.dsrId, periodKey: date.slice(0, 7), date: date,
          entryType: 'SPEND', amount: -amount, refId: id, source: 'LEGACY',
          note: t.description, createdBy: 'migration', createdAt: nowIso
        });
      }
    }
  });

  appendObjectsToSheet(ss.getSheetByName('Ledger'), SHEET_HEADERS.Ledger, newLedger);
  appendObjectsToSheet(ss.getSheetByName('Claims'), SHEET_HEADERS.Claims, newClaims);
  console.log('migrateLegacyTransactions: Ledger +' + newLedger.length + ', Claims +' + newClaims.length);
}

// ==========================================
// v4 Readers & period helpers
// ==========================================
function readLedger(ss) {
  return readSheetAsObjects(ss.getSheetByName('Ledger'), SHEET_HEADERS.Ledger).map(r => ({
    ...r,
    id: String(r.id),
    customerId: String(r.customerId),
    periodKey: normalizePeriodKey(r.periodKey),
    date: formatDateStr(r.date),
    amount: Number(r.amount || 0)
  }));
}

function readEnrollments(ss) {
  return readSheetAsObjects(ss.getSheetByName('Enrollments'), SHEET_HEADERS.Enrollments).map(x => ({
    ...x,
    id: String(x.id),
    customerId: String(x.customerId),
    targetAmount: Number(x.targetAmount || 0)
  }));
}

function readClaims(ss) {
  return readSheetAsObjects(ss.getSheetByName('Claims'), SHEET_HEADERS.Claims).map(c => ({
    ...c,
    id: String(c.id),
    customerId: String(c.customerId),
    date: formatDateStr(c.date),
    deliveryDate: formatDateStr(c.deliveryDate),
    amount: Number(c.amount || 0),
    overflowAmount: Number(c.overflowAmount || 0)
  }));
}

function readPeriods(ss) {
  return readSheetAsObjects(ss.getSheetByName('Periods'), SHEET_HEADERS.Periods)
    .map(p => ({ ...p, periodKey: normalizePeriodKey(p.periodKey) }))
    .sort((a, b) => (a.periodKey < b.periodKey ? -1 : 1));
}

function getClosedPeriodSet(ss) {
  return new Set(readPeriods(ss).filter(p => p.status === 'closed').map(p => p.periodKey));
}

// กันกรณี Sheets แปลง '2026-10' เป็นวันที่
function normalizePeriodKey(val) {
  if (Object.prototype.toString.call(val) === '[object Date]') {
    return Utilities.formatDate(val, 'Asia/Bangkok', 'yyyy-MM');
  }
  return String(val || '');
}

// '2026-Q4' -> '2026-12'
function ledgerPeriodOf(key) {
  const m = String(key || '').match(/^(\d{4})-Q([1-4])$/);
  if (m) return m[1] + '-' + String(Number(m[2]) * 3).padStart(2, '0');
  return normalizePeriodKey(key);
}

function nextPeriodKey(key) {
  const parts = String(key).split('-');
  let y = Number(parts[0]);
  let m = Number(parts[1]) + 1;
  if (m > 12) { m = 1; y += 1; }
  return y + '-' + String(m).padStart(2, '0');
}

function lastDayOfMonth(key) {
  const parts = String(key).split('-');
  return String(new Date(Number(parts[0]), Number(parts[1]), 0).getDate()).padStart(2, '0');
}

/**
 * Helper: อ่านข้อมูลจากชีตแปลงเป็น Array of Objects
 */
function readSheetAsObjects(sheet, headers) {
  if (!sheet || sheet.getLastRow() <= 1) return [];
  const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues();
  return data
    .filter(row => row[0] !== '' && row[0] !== null)
    .map(row => {
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = row[idx] !== undefined && row[idx] !== null ? row[idx] : '';
      });
      return obj;
    });
}

/**
 * Helper: เขียนทับข้อมูลทั้งหมดในชีต (ใช้ตอน Seed / Import)
 */
function writeObjectsToSheet(sheet, headers, objects) {
  sheet.clearContents();
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  if (!objects || objects.length === 0) return;

  const rows = objects.map(obj => headers.map(h => (obj[h] !== undefined && obj[h] !== null ? obj[h] : '')));
  sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
}

/**
 * Helper: เพิ่มแถวใหม่ต่อท้ายชีต
 */
function appendObjectToSheet(sheet, headers, obj) {
  const row = headers.map(h => (obj[h] !== undefined && obj[h] !== null ? obj[h] : ''));
  sheet.appendRow(row);
}

/**
 * Helper: เพิ่มหลายแถวต่อท้ายชีตในครั้งเดียว
 */
function appendObjectsToSheet(sheet, headers, objects) {
  if (!objects || objects.length === 0) return;
  const rows = objects.map(obj => headers.map(h => (obj[h] !== undefined && obj[h] !== null ? obj[h] : '')));
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, headers.length).setValues(rows);
}

/**
 * Helper: อัปเดตแถวตามรหัส ID (คอลัมน์ที่ 1)
 */
function updateRowById(sheet, headers, id, updates) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return false;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) {
      const rowIndex = i + 2;
      const currentRow = sheet.getRange(rowIndex, 1, 1, headers.length).getValues()[0];
      headers.forEach((h, colIdx) => {
        if (updates[h] !== undefined) {
          currentRow[colIdx] = updates[h];
        }
      });
      sheet.getRange(rowIndex, 1, 1, headers.length).setValues([currentRow]);
      return true;
    }
  }
  return false;
}

/**
 * Helper: บันทึกรูปภาพ Base64 เป็นไฟล์ใน Google Drive และคืนค่าลิงก์รูปภาพโดยตรง
 */
function saveBase64ToDrive(base64DataUrl, filePrefix) {
  try {
    // หากเป็น SVG mock สั้นๆ เก็บเป็น data URL เดิมได้
    if (base64DataUrl.startsWith('data:image/svg+xml')) {
      return base64DataUrl;
    }
    const parts = base64DataUrl.split(',');
    if (parts.length < 2) return base64DataUrl;

    const meta = parts[0];
    const base64Data = parts[1];
    const contentTypeMatch = meta.match(/data:(.*?);base64/);
    const contentType = contentTypeMatch ? contentTypeMatch[1] : 'image/jpeg';
    const ext = contentType.indexOf('png') !== -1 ? 'png' : 'jpg';

    const folder = getOrCreateUploadFolder();
    const decoded = Utilities.base64Decode(base64Data);
    const fileName = `${filePrefix}_${new Date().getTime()}.${ext}`;
    const blob = Utilities.newBlob(decoded, contentType, fileName);
    const file = folder.createFile(blob);

    // ตั้งค่าให้ทุกคนที่มีลิงก์ดูรูปได้
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

    // คืนค่าลิงก์แสดงผลรูปภาพขนาดใหญ่จาก Google Drive
    return `https://lh3.googleusercontent.com/d/${file.getId()}=w1200`;
  } catch (e) {
    // กรณีไม่ได้เปิดสิทธิ์ Drive ให้เก็บเป็น Base64 แทน (ถ้ายาวไม่เกินลิมิตของเซลล์)
    if (base64DataUrl.length < 48000) {
      return base64DataUrl;
    }
    return '';
  }
}

function getOrCreateUploadFolder() {
  const folders = DriveApp.getFoldersByName(DRIVE_FOLDER_NAME);
  if (folders.hasNext()) {
    return folders.next();
  }
  return DriveApp.createFolder(DRIVE_FOLDER_NAME);
}

function formatDateStr(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]') {
    return Utilities.formatDate(val, 'Asia/Bangkok', 'yyyy-MM-dd');
  }
  const str = String(val);
  if (str.includes('T')) {
    return str.split('T')[0];
  }
  return str;
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
