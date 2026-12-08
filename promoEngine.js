/**
 * ============================================================================
 * CASTROL PROMO TRACKER - PROMOTION CALCULATION ENGINE (เริ่มเดือน 10 / ต.ค. 2569)
 * ============================================================================
 * อ้างอิงข้อมูลจาก:
 * - \\OneDrive\ADMIN\4.Promotion\DSR-OCT-2569.xlsx
 * - \\OneDrive\ADMIN\4.Promotion\Q4\10-OCT\แผนงานขายเดือนตุลาคม 2569.pdf
 * - \\OneDrive\ADMIN\4.Promotion\Q4\11-NOV\แผนงานขายเดือนพฤศจิกายน 2569.pdf
 * - Google Sheet (sales_raw): 1j969ymKjtLWQAgRf_kSEaQQLrpHvDfk1KBswquw4WDI
 *
 * หลักการคำนวณมูลค่าสะสม (แบบที่ 2):
 * 1. ส่วนลด Trade ต่อลัง = ราคาก่อน VAT × %Trade (PCO = 3%, MCO Power1/Activ = 1.5%)
 * 2. ราคาหลังลด Trade ต่อลัง = ROUND(ราคารวม VAT - ส่วนลด Trade ต่อลัง, 0)
 * 3. ราคาหลังลด Trade ต่อหน่วย (แกลลอน/กระป๋อง) = ราคาหลังลด Trade ต่อลัง ÷ จำนวนบรรจุต่อลัง (Pack)
 * 4. ตัดขั้นโปรโมชั่นจากขั้นสูงสุดที่ทำได้ก่อน แล้วทอนลงตามเศษที่เหลือ (Greedy Tier Breakdown)
 * 5. หักของแถมที่ได้รับจริงในบิล (FOC = 'Y' หรือ ราคา 0 บาท) ออก
 * 6. มูลค่าสะสมสุทธิ = มูลค่าสิทธิ์แถม − มูลค่าของแถมที่ให้จริง (ติดลบ = แถมเกิน หักจากยอดสะสมของร้าน)
 */

const SALES_RAW_SHEET_ID = '1j969ymKjtLWQAgRf_kSEaQQLrpHvDfk1KBswquw4WDI';
const SALES_RAW_GID = '0';

/**
 * 1. ตารางราคาสินค้าตัวแถม (อ้างอิง DSR-OCT-2569.xlsx และใบราคา พ.ย. 2569)
 * คำนวณราคาหลังลด Trade: ROUND(ราคารวม VAT - (ราคาก่อน VAT * %Trade), 0)
 */
const FREE_ITEM_PRICING = {
  // --- กลุ่มรถยนต์ (PCO) ใช้ตัวขายดีตระกูล PU ---
  EDGE_BOTTLE_1L: {
    code: '3442580',
    name: 'EDGE PICK-UP 5W-30 (1L)',
    pack: 12,
    incVat: 4680,
    exVat: 4370,
    tradePct: 0.03,
    casePostTrade: 4549, // ROUND(4680 - (4370 * 0.03), 0) = 4549
    unitPostTrade: 4549 / 12, // 379.0833 บาท/กระป๋อง
    unitName: 'กระป๋อง'
  },
  EDGE_BOX_VP: {
    code: '3442579',
    name: 'EDGE PICK-UP 5W-30 (6+1L)',
    pack: 1,
    incVat: 2167,
    exVat: 2025,
    tradePct: 0.03,
    casePostTrade: 2106, // ROUND(2167 - (2025 * 0.03), 0) = 2106
    unitPostTrade: 2106, // 2,106 บาท/กล่อง
    unitName: 'กล่อง'
  },
  MAG_FS_BOTTLE_1L: {
    code: '3443916',
    name: 'MAG PU 5W-30 FS 1L (ACEA C3)',
    pack: 12,
    incVat: 3408,
    exVat: 3180,
    tradePct: 0.03,
    casePostTrade: 3313, // ROUND(3408 - (3180 * 0.03), 0) = 3313
    unitPostTrade: 3313 / 12, // 276.0833 บาท/กระป๋อง
    unitName: 'กระป๋อง'
  },
  MAG_FS_GALLON: {
    code: '3443917',
    name: 'MAG PU 5W-30 FS 6+1L (ACEA C3)',
    pack: 3,
    incVat: 4521,
    exVat: 4225,
    tradePct: 0.03,
    casePostTrade: 4394, // ROUND(4521 - (4225 * 0.03), 0) = 4394 บาท/ลัง (3 แกลลอน)
    unitPostTrade: 4394 / 3, // 1,464.67 บาท/แกลลอน
    unitName: 'แกลลอน'
  },
  MAG_PS_BOTTLE_1L: {
    code: '3435551',
    name: 'MAG PU 10W-30 PS (1L)',
    pack: 12,
    incVat: 3168,
    exVat: 2965,
    tradePct: 0.03,
    casePostTrade: 3079, // ROUND(3168 - (2965 * 0.03), 0) = 3079
    unitPostTrade: 3079 / 12, // 256.5833 บาท/กระป๋อง
    unitName: 'กระป๋อง'
  },
  MAG_PS_GALLON: {
    code: '3439595',
    name: 'MAG PU 10W-30 PS (6+1L)',
    pack: 3,
    incVat: 3840,
    exVat: 3590,
    tradePct: 0.03,
    casePostTrade: 3732, // ROUND(3840 - (3590 * 0.03), 0) = 3732 บาท/ลัง (3 แกลลอน)
    unitPostTrade: 3732 / 3, // 1,244 บาท/แกลลอน (ลงตัว)
    unitName: 'แกลลอน'
  },
  GTX_PS_BOTTLE_1L: {
    code: '3440857',
    name: 'GTX DS 10W-30 PS (1L)',
    pack: 12,
    incVat: 1788,
    exVat: 1670,
    tradePct: 0.03,
    casePostTrade: 1738, // ROUND(1788 - (1670 * 0.03), 0) = 1738
    unitPostTrade: 1738 / 12, // 144.8333 บาท/กระป๋อง
    unitName: 'กระป๋อง'
  },
  GTX_PS_GALLON: {
    code: '3440858',
    name: 'GTX DS 10W-30 PS (6+1L)',
    pack: 3,
    incVat: 2706,
    exVat: 2530,
    tradePct: 0.03,
    casePostTrade: 2630, // ROUND(2706 - (2530 * 0.03), 0) = 2630 บาท/ลัง (3 แกลลอน)
    unitPostTrade: 2630 / 3, // 876.6667 บาท/แกลลอน
    unitName: 'แกลลอน'
  },
  TRANSMAX_1L: {
    code: '3435956',
    name: 'Transmax ATF D/M M (1L)',
    pack: 12,
    incVat: 2472,
    exVat: 2310,
    tradePct: 0,
    casePostTrade: 2472,
    unitPostTrade: 2472 / 12, // 206 บาท/กระป๋อง
    unitName: 'กระป๋อง'
  },
  ENGINE_SHAMPOO: {
    code: '3436205',
    name: 'Engine Shampoo (0.3L)',
    pack: 6,
    incVat: 1800,
    exVat: 1682,
    tradePct: 0,
    casePostTrade: 1800,
    unitPostTrade: 1800 / 6, // 300 บาท/ขวด
    unitName: 'ขวด'
  },

  // --- กลุ่มรถจักรยานยนต์ (MCO) ---
  PW1_SUPERBIKE_1L: {
    code: '3442255',
    name: 'Power 1 Ult Superbike 10W-50 (1L)',
    pack: 6,
    incVat: 3900,
    exVat: 3645,
    tradePct: 0,
    casePostTrade: 3900,
    unitPostTrade: 3900 / 6, // 650 บาท/กระป๋อง
    unitName: 'กระป๋อง'
  },
  PW1_ULTIMATE_1L: {
    code: '3440367',
    name: 'Power 1 Ultimate (1L)',
    pack: 12,
    incVat: 3552,
    exVat: 3315,
    tradePct: 0,
    casePostTrade: 3552,
    unitPostTrade: 3552 / 12, // 296 บาท/กระป๋อง
    unitName: 'กระป๋อง'
  },
  ACTIV_ESSENTIAL_08L: {
    code: '3446465',
    name: 'Activ Essential 4T 0.8L',
    pack: 12,
    incVat: 1188,
    exVat: 1115,
    tradePct: 0,
    casePostTrade: 1188,
    unitPostTrade: 1188 / 12, // 99 บาท/กระป๋อง
    unitName: 'กระป๋อง'
  },
  PW1_4T_10W30_08L: {
    code: '3439376',
    name: 'Power 1 4T 10W-30 (0.8L)',
    pack: 12,
    incVat: 1680,
    exVat: 1575,
    tradePct: 0.015,
    casePostTrade: 1656, // ROUND(1680 - (1575 * 0.015), 0) = 1656
    unitPostTrade: 1656 / 12, // 138 บาท/กระป๋อง (ลงตัว)
    unitName: 'กระป๋อง'
  },
  ACTIV_4T_20W40_08L: {
    code: '3442858',
    name: 'Activ 4T 20W-40 (0.8L)',
    pack: 12,
    incVat: 1320,
    exVat: 1230,
    tradePct: 0.015,
    casePostTrade: 1302, // ROUND(1320 - (1230 * 0.015), 0) = 1302
    unitPostTrade: 1302 / 12, // 108.50 บาท/กระป๋อง
    unitName: 'กระป๋อง'
  }
};

/**
 * 2. รหัสสินค้ากลุ่มพิเศษ และรหัสสินค้าที่ไม่นับรวมในโปรโมชั่น
 */
// รหัสสินค้ารุ่นแถมเสื้อ (PRO2) ที่ห้ามนำมานับยอดโปรโมชั่น
const SHIRT_PROMO_CODES = new Set([
  '3443087', '3443670', '3442582', '3442497', '3443618', // EDGE PRO2
  '3443919', '3442677', '3442680', // MAG FS PRO2
  '3446583', '3446537', // MAG PS PRO2
  '3444620', '3444621', '3441679', '3441680' // Power 1 รุ่นแถมเสื้อ
]);

// รหัสสินค้าขนาด 1 ลิตร (12x1L) ของกลุ่มรถยนต์ (EDGE, MAG, GTX) ที่ไม่นับร่วมในโปรซื้อลังแถมน้ำมัน
const PCO_1L_PACK_CODES = new Set([
  '3443089', '3436182', '3443673', '3442580', '3442498', // EDGE 12x1L
  '3440399', '3443916', '3440026', '3435675', '3428994', // MAG FS 12x1L
  '3442487', '3446257', '3439619', '3435551', '3435938', // MAG PS 12x1L
  '3442544', // GTX FS 12x1L
  '3440857', '3440547', '3440066', '3439373', '3446294', '3438813', '3436260', '3435735', '3439368' // GTX PS/Diesel 12x1L
]);

// รหัสสินค้า MAG FS ที่ซื้อ 3 กล่อง (Value Pack) นับเป็น 1 ลัง
const MAG_FS_3_FOR_1_CODES = new Set([
  '3435674', '3430907', // MAG SUV 5W30 1X4LF1
  '3440397', '3440398'  // MAG 0W20 1x3.5L / 1x3.5P1L (รุ่นเก่า 1 แกลลอนต่อกล่อง)
]);

// รหัสสินค้า MCO แพ็คคู่ 6x0.92L ที่ต้องซื้อ 2 ลัง นับเป็น 1 ลัง
const MCO_2_FOR_1_CODES = new Set([
  '3442330' // POWER1 AT 10W30+SGO 6X0.92L N
]);

// รหัสสินค้า Engine Shampoo
const ENGINE_SHAMPOO_CODES = new Set(['3436205', '3436204']);

// รหัสสินค้า Power 1 Ultimate Superbike 10W-50
const PW1_SUPERBIKE_CODES = new Set(['3442255']);

// รหัสสินค้า Power 1 Ultimate
const PW1_ULTIMATE_CODES = new Set(['3440370', '3440367', '3440258', '3440472']);

// รหัสสินค้า Activ Essential
const ACTIV_ESSENTIAL_CODES = new Set(['3435677', '3435676', '3435678', '3446464', '3446465', '3446463']);

/**
 * แปลงรหัส Segment ของร้านค้าให้เป็น Channel ตามเกณฑ์โปรโมชั่น
 */
function getCustomerChannel(segmentStr) {
  const seg = String(segmentStr || '').trim();
  const segCode = seg.split(':')[0].trim().toUpperCase();

  if (['4A-P', '4A-N', '4A-S'].includes(segCode)) return 'CAS_T1';
  if (['4A-E', '4B'].includes(segCode)) return 'CAS_T2';
  if (segCode === '4I') return '4IWS_T3';
  if (['4S', '4H', '4O'].includes(segCode)) return 'PCO_WS_SPARE';
  if (['2B-1', '2B-2', '2B-P'].includes(segCode)) return 'BIKEPOINT';
  if (segCode === '2I') return '2IWS';
  if (['2H', '2S'].includes(segCode)) return 'MCO_WS_SPARE';

  // Fallback text matching
  if (seg.includes('CAS Premium') || seg.includes('CAS Network') || seg.includes('CAS Silver')) return 'CAS_T1';
  if (seg.includes('CAS Express') || seg.includes('BP WorkShop')) return 'CAS_T2';
  if (seg.includes('อู่ซ่อมรถยนต์')) return '4IWS_T3';
  if (seg.includes('BikePoint')) return 'BIKEPOINT';
  if (seg.includes('ซ่อมมอเตอร์ไซ')) return '2IWS';
  if (seg.includes('2W') || seg.includes('มอเตอร์ไซ')) return 'MCO_WS_SPARE';
  return 'PCO_WS_SPARE';
}

function getSegCode(segmentStr) {
  const seg = String(segmentStr || '').trim();
  return seg.split(':')[0].trim() || 'ทั่วไป';
}

/**
 * ตรวจสอบว่าสินค้ารายการนี้เป็นขนาด 1 ลิตร (12x1L) หรือไม่
 */
function is1LiterPack(code, name) {
  if (PCO_1L_PACK_CODES.has(code)) return true;
  const n = String(name || '').toUpperCase().replace(/\s+/g, '');
  if (n.includes('12X1L') || n.includes('12X1.0L')) return true;
  return false;
}

/**
 * ตรวจสอบว่าสินค้ารายการนี้เป็นรุ่นแถมเสื้อ (PRO2) หรือไม่
 */
function isShirtPromoPack(code, name) {
  if (SHIRT_PROMO_CODES.has(code)) return true;
  const n = String(name || '').toUpperCase();
  if (n.includes('PRO2') || n.includes('แถมเสื้อ')) return true;
  return false;
}

/**
 * จำแนกหมวดหมู่สินค้าจาก Code, formatcode, groupcode, Name1
 */
function classifyProduct(row) {
  const code = String(row.Code || '').trim();
  const name = String(row.Name1 || '').trim();
  const nameUpper = name.toUpperCase();
  const fmt = String(row.formatcode || '').trim().toUpperCase();
  const grp = String(row.groupcode || '').trim().toUpperCase();
  const cat = String(row.categorycode || '').trim().toUpperCase();

  // 1. Engine Shampoo
  if (ENGINE_SHAMPOO_CODES.has(code) || nameUpper.includes('ENGINE SHAMPOO')) {
    return 'ENGINE_SHAMPOO';
  }

  // 2. Specialty (Transmax, Brake Fluid, Radicool, Grease)
  if (
    cat === 'SPECIAL' && (
      fmt === 'TRANS' || fmt === 'BRAKES' || fmt === 'COOLANTS' || fmt === 'GREASES'
    )
  ) {
    return 'SPECIALTY';
  }
  if (
    nameUpper.includes('TRANSMAX') ||
    nameUpper.includes('BRAKE FLUID') ||
    nameUpper.includes('RADICOOL') ||
    nameUpper.includes('SPHEEROL') ||
    nameUpper.includes('GREASE')
  ) {
    return 'SPECIALTY';
  }

  // 3. MCO Groups
  if (PW1_SUPERBIKE_CODES.has(code) || nameUpper.includes('SPRBIKE') || nameUpper.includes('SUPERBIKE')) {
    return 'PW1_SUPERBIKE';
  }
  if (
    PW1_ULTIMATE_CODES.has(code) ||
    grp === '4T-PW RAC' ||
    nameUpper.includes('POWER1 UL') ||
    nameUpper.includes('POWER1 ULT') ||
    nameUpper.includes('PW1 ULT')
  ) {
    return 'PW1_ULTIMATE';
  }
  if (
    ACTIV_ESSENTIAL_CODES.has(code) ||
    grp === 'ACTIV ESS' ||
    nameUpper.includes('ACTIV ES') ||
    nameUpper.includes('ACTIV ESSENTIAL')
  ) {
    return 'ACTIV_ESSENTIAL';
  }
  if (fmt === 'POWER1 4T' || nameUpper.includes('POWER1') || nameUpper.includes('POWER 1')) {
    return 'PW1_REGULAR';
  }
  if (fmt === 'ACTIV 4T' || nameUpper.includes('ACTIV 4T') || nameUpper.includes('ACTIV AT') || nameUpper.includes('ACTIV AUTO')) {
    return 'ACTIV_REGULAR';
  }

  // 4. PCO Groups
  if (fmt === 'EDGE' || nameUpper.includes('EDGE')) {
    return 'EDGE';
  }
  if (
    fmt === 'MAG FS' ||
    ['3444288', '3444289', '3435674', '3440309', '3442229', '3440122', '3441464', '3443917', '3443916', '3440027', '3440026', '3440397', '3440398', '3440399'].includes(code) ||
    nameUpper.includes('MAG 0W20') ||
    nameUpper.includes('MAGNATEC 0W20') ||
    nameUpper.includes('MAG SUV') ||
    nameUpper.includes('MAGNATEC SUV') ||
    nameUpper.includes('MAG 5W30') ||
    nameUpper.includes('MAGNATEC 5W30') ||
    nameUpper.includes('MAG 5W-30') ||
    nameUpper.includes('MAGNATEC 5W-30') ||
    nameUpper.includes('MAG 5W40') ||
    nameUpper.includes('MAGNATEC 5W40') ||
    nameUpper.includes('MAG 5W-40') ||
    nameUpper.includes('MAG PU 5W-30') ||
    nameUpper.includes('MAG PU 5W30')
  ) {
    return 'MAG_FS';
  }
  if (
    fmt === 'MAG' ||
    nameUpper.includes('MAG 10W') ||
    nameUpper.includes('MAGNATEC 10W') ||
    nameUpper.includes('MAG PU 10W') ||
    nameUpper.includes('MAGNATEC PU 10W') ||
    nameUpper.includes('MAG PU 15W') ||
    nameUpper.includes('MAGNATEC PU 15W')
  ) {
    return 'MAG_PS';
  }
  if (
    fmt === 'GTX FS' ||
    ['3442545', '3442544', '3441513'].includes(code) ||
    (nameUpper.includes('GTX') && (nameUpper.includes('FS') || nameUpper.includes('0W20') || nameUpper.includes('0W-20')))
  ) {
    return 'GTX_FS';
  }
  if (
    fmt === 'GTX PS' ||
    ['3440858', '3440857', '3440548', '3440547', '3440067', '3440066'].includes(code) ||
    (nameUpper.includes('GTX') && nameUpper.includes('PS'))
  ) {
    return 'GTX_PS';
  }

  return 'OTHER';
}

/**
 * แปลงค่าตัวเลขจากสตริง เช่น "$1,280.00" -> 1280
 */
function parseNum(val) {
  if (typeof val === 'number') return val;
  if (!val) return 0;
  const cleaned = String(val).replace(/[$,\s฿]/g, '');
  const num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
}

/**
 * คำนวณจำนวนลังที่นับโปรโมชั่น (Qualifying Cases) สำหรับแถวการซื้อ (ไม่ใช่ของแถม)
 */
function getQualifyingCases(row, productClass, promoId) {
  const code = String(row.Code || '').trim();
  const name = String(row.Name1 || '').trim();
  const unit = String(row.UnitCode || '').trim();
  const grp = String(row.groupcode || '').trim().toUpperCase();
  const qty = parseNum(row['จำนวน'] !== undefined ? row['จำนวน'] : row.qty);

  if (qty <= 0) return 0;

  // นับเฉพาะหน่วยที่เป็นลัง ('ล') หรือถัง 18L/200L สำหรับ Specialty
  const isCaseUnit = unit === 'ล' || (promoId === 'SPECIALTY_Q4' && (unit.startsWith('ถ') || unit.startsWith('กก')));
  if (!isCaseUnit) return 0;

  // ตรวจสอบเงื่อนไขยกเว้นของกลุ่มรถยนต์ (EDGE, MAG FS, MAG PS & GTX FS, GTX PS)
  if (['EDGE_OCT', 'MAG_FS_OCT', 'MAG_PS_GTX_FS_Q4', 'GTX_PS_Q4'].includes(promoId)) {
    // 1. ไม่นับขนาด 1 ลิตร (12x1L)
    if (is1LiterPack(code, name)) return 0;
    // 2. ไม่นับรุ่นแถมเสื้อ (PRO2)
    if (isShirtPromoPack(code, name)) return 0;
  }

  // เงื่อนไขพิเศษ MAG FS: รุ่น 0W20 (1x3.5L) และ SUV (1x4F1L) ซื้อ 3 กล่อง นับเป็น 1 ลัง
  if (promoId === 'MAG_FS_OCT') {
    if (MAG_FS_3_FOR_1_CODES.has(code) || grp === 'MAG-3นับ1') {
      return qty / 3;
    }
  }

  // เงื่อนไขพิเศษ MCO: รุ่น 6x0.92L (3442330) ซื้อ 2 ลัง นับเป็น 1 ลัง
  // รุ่นแถมเสื้อ (เช่น PW1 4T 10W-30 12x1L เสื้อ) นับยอดซื้อได้ — แผนงานขาย MCO ห้ามแค่ "ใช้รุ่นแถมเสื้อเป็นของแถม"
  // ยกเว้น GO DEEP ที่ระบุ "ไม่นับรวมรุ่นแถมเสื้อ"
  if (promoId.startsWith('MCO_')) {
    if (promoId === 'MCO_GODEEP_BIKE' && isShirtPromoPack(code, name)) return 0;
    if (MCO_2_FOR_1_CODES.has(code) || name.toUpperCase().includes('6X0.92L')) {
      return qty / 2;
    }
  }

  return qty;
}

/**
 * แปลงของแถมที่ได้รับจริงในบิล (FOC) ให้เป็นหน่วยเดียวกับของแถมในโปรโมชั่นและคิดมูลค่าหลังลด Trade
 */
function getActualFocValueAndUnits(focRows, promoType) {
  let totalGallons = 0;
  let totalBottles = 0;
  let totalBoxes = 0;

  focRows.forEach(r => {
    const qty = parseNum(r['จำนวน'] !== undefined ? r['จำนวน'] : r.qty);
    const unit = String(r.UnitCode || '').trim();
    const code = String(r.Code || '').trim();
    const name = String(r.Name1 || '').toUpperCase();

    if (qty <= 0) return;

    if (promoType === 'EDGE') {
      if (unit === 'กป' || is1LiterPack(code, name)) {
        totalBottles += unit === 'ล' ? qty * 12 : qty;
      } else {
        totalBoxes += qty;
      }
    } else if (promoType === 'PCO_GALLON_AND_BOTTLE') {
      // แยกแกลลอน vs กระป๋อง 1 ลิตร
      if (unit === 'กป' || is1LiterPack(code, name)) {
        totalBottles += unit === 'ล' ? qty * 12 : qty;
      } else if (unit === 'กล') {
        totalGallons += qty;
      } else if (unit === 'ล') {
        totalGallons += qty * 3; // 1 ลัง = 3 แกลลอน
      }
    } else if (promoType === 'ENGINE_SHAMPOO') {
      totalBottles += unit === 'ล' ? qty * 6 : qty;
    } else if (promoType === 'PW1_SUPERBIKE') {
      totalBottles += unit === 'ล' ? qty * 6 : qty;
    } else {
      // MCO / Specialty (1 ลัง = 12 กระป๋อง)
      totalBottles += unit === 'ล' ? qty * 12 : qty;
    }
  });

  return { totalGallons, totalBottles, totalBoxes };
}

/**
 * 3. รายการโปรโมชั่นทั้งหมดตั้งแต่เดือน 10 (ต.ค. 2569) เป็นต้นไป
 * - โปร EDGE และ MAG FS: มีเฉพาะเดือนตุลาคม (เดือน 10) เท่านั้น ตัดจบในเดือนตุลาคม
 * - โปร MAG PS & GTX FS, GTX PS, Specialty: สะสมต่อเนื่อง 3 เดือน (Q4: ต.ค. - ธ.ค. 2569)
 * - โปร MCO และ Engine Shampoo: คิดยอดสะสมรายเดือน (ตัดจบภายในเดือน)
 */
const PROMO_DEFINITIONS = [
  // =========================================================================
  // 1. EDGE Program (เฉพาะเดือน ต.ค. 2569 เท่านั้น - ตัดจบในเดือน 10)
  // =========================================================================
  {
    id: 'EDGE_OCT',
    name: 'รายการ EDGE (Value Pack)',
    category: 'PCO',
    periodType: 'OCT_ONLY', // มีแค่เดือน 10 เดือนเดียว
    channels: ['CAS_T1', 'CAS_T2'],
    eligibleClasses: ['EDGE'],
    focType: 'EDGE',
    ruleNote: 'ไม่นับขนาด 12x1L (มีเฉพาะเดือน ต.ค. 69)',
    tiers: [
      { minCases: 20, rewardType: 'BOX', qty: 1, pricing: FREE_ITEM_PRICING.EDGE_BOX_VP, label: 'ครบ 20 กล่อง แถม EDGE 6+1L 1 กล่อง' },
      { minCases: 5, rewardType: 'BOTTLE', qty: 1, pricing: FREE_ITEM_PRICING.EDGE_BOTTLE_1L, label: 'ครบ 5 กล่อง แถม EDGE PU 1L 1 กป.' }
    ]
  },

  // =========================================================================
  // 2. Magnatec Full Syn (MAG FS) (เฉพาะเดือน ต.ค. 2569 เท่านั้น - ตัดจบในเดือน 10)
  // =========================================================================
  {
    id: 'MAG_FS_OCT',
    name: 'รายการ Magnatec สังเคราะห์ 100% (MAG FS)',
    category: 'PCO',
    periodType: 'OCT_ONLY', // มีแค่เดือน 10 เดือนเดียว
    channels: ['CAS_T1', 'CAS_T2', '4IWS_T3'],
    eligibleClasses: ['MAG_FS'],
    focType: 'PCO_GALLON_AND_BOTTLE',
    ruleNote: 'ไม่นับขนาด 12x1L และรุ่นแถมเสื้อ (รุ่น 0W20 1x3.5L / SUV 1x4F1L 3 กล่อง = 1 ลัง) • ตัดจบเดือน ต.ค. 69',
    tiers: [
      { minCases: 18, rewardType: 'GALLON', qty: 3, pricing: FREE_ITEM_PRICING.MAG_FS_GALLON, label: 'ครบ 18 ลัง แถม MAG PU FS 3 แกลลอน (1 ลัง)' },
      { minCases: 7, rewardType: 'GALLON', qty: 1, pricing: FREE_ITEM_PRICING.MAG_FS_GALLON, label: 'ครบ 7 ลัง แถม MAG PU FS 1 แกลลอน' },
      { minCases: 2, rewardType: 'BOTTLE', qty: 1, pricing: FREE_ITEM_PRICING.MAG_FS_BOTTLE_1L, label: 'ครบ 2 ลัง แถม MAG PU FS 1L 1 กป.' }
    ]
  },

  // =========================================================================
  // 3. Car Garage: MAG PS & GTX FS (สะสมต่อเนื่อง Q4: ต.ค. - ธ.ค. 2569)
  // =========================================================================
  {
    id: 'MAG_PS_GTX_FS_Q4',
    name: 'Car Garage: MAG กึ่งสังเคราะห์ & GTX สังเคราะห์ 100%',
    category: 'PCO',
    periodType: 'QUARTERLY_Q4', // สะสมต่อเนื่อง ต.ค. - ธ.ค.
    channels: ['CAS_T1', 'CAS_T2', '4IWS_T3'],
    eligibleClasses: ['MAG_PS', 'GTX_FS'],
    focType: 'PCO_GALLON_AND_BOTTLE',
    ruleNote: 'ไม่นับขนาด 12x1L และรุ่นแถมเสื้อ • สะสมต่อเนื่อง ต.ค.-ธ.ค. 69 (อ้างอิงราคา MAG PU 10W-30)',
    tiers: [
      { minCases: 60, rewardType: 'GALLON', qty: 9, pricing: FREE_ITEM_PRICING.MAG_PS_GALLON, label: 'ครบ 60 ลัง แถม MAG PU 9 แกลลอน (3 ลัง)' },
      { minCases: 25, rewardType: 'GALLON', qty: 3, pricing: FREE_ITEM_PRICING.MAG_PS_GALLON, label: 'ครบ 25 ลัง แถม MAG PU 3 แกลลอน (1 ลัง)' },
      { minCases: 10, rewardType: 'GALLON', qty: 1, pricing: FREE_ITEM_PRICING.MAG_PS_GALLON, label: 'ครบ 10 ลัง แถม MAG PU 1 แกลลอน' },
      { minCases: 5, rewardType: 'BOTTLE', qty: 2, pricing: FREE_ITEM_PRICING.MAG_PS_BOTTLE_1L, label: 'ครบ 5 ลัง แถม MAG PU 1L 2 กป.' }
    ]
  },

  // =========================================================================
  // 4. Car Garage: GTX PS (สะสมต่อเนื่อง Q4: ต.ค. - ธ.ค. 2569)
  // =========================================================================
  {
    id: 'GTX_PS_Q4',
    name: 'Car Garage: GTX กึ่งสังเคราะห์ (GTX PS)',
    category: 'PCO',
    periodType: 'QUARTERLY_Q4',
    channels: ['CAS_T1', 'CAS_T2', '4IWS_T3'],
    eligibleClasses: ['GTX_PS'],
    focType: 'PCO_GALLON_AND_BOTTLE',
    ruleNote: 'ไม่นับขนาด 12x1L • สะสมต่อเนื่อง ต.ค.-ธ.ค. 69 (อ้างอิงราคา GTX DS 10W-30 PS)',
    tiers: [
      { minCases: 28, rewardType: 'GALLON', qty: 3, pricing: FREE_ITEM_PRICING.GTX_PS_GALLON, label: 'ครบ 28 ลัง แถม GTX PS PU 3 แกลลอน (1 ลัง)' },
      { minCases: 12, rewardType: 'GALLON', qty: 1, pricing: FREE_ITEM_PRICING.GTX_PS_GALLON, label: 'ครบ 12 ลัง แถม GTX PS PU 1 แกลลอน' },
      { minCases: 5, rewardType: 'BOTTLE', qty: 2, pricing: FREE_ITEM_PRICING.GTX_PS_BOTTLE_1L, label: 'ครบ 5 ลัง แถม GTX PS PU 1L 2 กป.' }
    ]
  },

  // =========================================================================
  // 5. Specialty Program (สะสมต่อเนื่อง Q4: ต.ค. - ธ.ค. 2569)
  // =========================================================================
  {
    id: 'SPECIALTY_Q4',
    name: 'รายการ Specialty (Transmax, น้ำมันเบรก, น้ำยาหล่อเย็น, จาระบี)',
    category: 'SPECIALTY',
    periodType: 'QUARTERLY_Q4',
    channels: ['CAS_T1', 'CAS_T2', '4IWS_T3', 'PCO_WS_SPARE'],
    eligibleClasses: ['SPECIALTY'],
    focType: 'BOTTLE_ONLY',
    ruleNote: 'นับรวม Transmax, Brake Fluid, Radicool, จาระบี • สะสมต่อเนื่อง ต.ค.-ธ.ค. 69',
    tiers: [
      { minCases: 20, rewardType: 'BOTTLE', qty: 12, pricing: FREE_ITEM_PRICING.TRANSMAX_1L, label: 'ครบ 20 ลัง แถม Transmax ATF 1L 12 กป. (1 ลัง)' },
      { minCases: 10, rewardType: 'BOTTLE', qty: 5, pricing: FREE_ITEM_PRICING.TRANSMAX_1L, label: 'ครบ 10 ลัง แถม Transmax ATF 1L 5 กป.' },
      { minCases: 5, rewardType: 'BOTTLE', qty: 2, pricing: FREE_ITEM_PRICING.TRANSMAX_1L, label: 'ครบ 5 ลัง แถม Transmax ATF 1L 2 กป.' },
      { minCases: 3, rewardType: 'BOTTLE', qty: 1, pricing: FREE_ITEM_PRICING.TRANSMAX_1L, label: 'ครบ 3 ลัง แถม Transmax ATF 1L 1 กป.' }
    ]
  },

  // =========================================================================
  // 6. Engine Shampoo (รายเดือน)
  // =========================================================================
  {
    id: 'ENGINE_SHAMPOO_MTH',
    name: 'รายการ Engine Shampoo',
    category: 'SPECIALTY',
    periodType: 'MONTHLY',
    channels: ['CAS_T1', 'CAS_T2', '4IWS_T3'],
    eligibleClasses: ['ENGINE_SHAMPOO'],
    focType: 'ENGINE_SHAMPOO',
    ruleNote: 'รายการรายเดือน (ตัดจบภายในเดือน)',
    tiers: [
      { minCases: 3, rewardType: 'BOTTLE', qty: 4, pricing: FREE_ITEM_PRICING.ENGINE_SHAMPOO, label: 'ครบ 3 ลัง แถม Engine Shampoo 4 ขวด' },
      { minCases: 1, rewardType: 'BOTTLE', qty: 1, pricing: FREE_ITEM_PRICING.ENGINE_SHAMPOO, label: 'ครบ 1 ลัง แถม Engine Shampoo 1 ขวด' }
    ]
  },

  // =========================================================================
  // 7. MCO: Power 1 Ultimate Superbike 10W-50 (ทุกช่องทาง - รายเดือน)
  // =========================================================================
  {
    id: 'MCO_PW1_SUPERBIKE_MTH',
    name: 'MCO: Power 1 Ultimate Superbike 10W-50',
    category: 'MCO',
    periodType: 'MONTHLY',
    channels: ['ALL'],
    eligibleClasses: ['PW1_SUPERBIKE'],
    focType: 'PW1_SUPERBIKE',
    ruleNote: 'ทุกประเภทร้านค้า • ซื้อ 1 ลัง แถม 1 กระป๋อง',
    tiers: [
      { minCases: 1, rewardType: 'BOTTLE', qty: 1, pricing: FREE_ITEM_PRICING.PW1_SUPERBIKE_1L, label: 'ครบ 1 ลัง แถม Superbike 10W-50 1 กป.' }
    ]
  },

  // =========================================================================
  // 8. MCO: Power 1 Ultimate (ทุกช่องทาง - รายเดือน)
  // =========================================================================
  {
    id: 'MCO_PW1_ULTIMATE_MTH',
    name: 'MCO: Power 1 Ultimate (Auto & 4T)',
    category: 'MCO',
    periodType: 'MONTHLY',
    channels: ['ALL'],
    eligibleClasses: ['PW1_ULTIMATE'],
    focType: 'BOTTLE_ONLY',
    ruleNote: 'ทุกประเภทร้านค้า • คละรุ่นได้ (1 ลัง แถม 2 กป. / 5 ลัง แถม 1 ลัง)',
    tiers: [
      { minCases: 5, rewardType: 'BOTTLE', qty: 12, pricing: FREE_ITEM_PRICING.PW1_ULTIMATE_1L, label: 'ครบ 5 ลัง แถม PW1 Ultimate 12 กป. (1 ลัง)' },
      { minCases: 1, rewardType: 'BOTTLE', qty: 2, pricing: FREE_ITEM_PRICING.PW1_ULTIMATE_1L, label: 'ครบ 1 ลัง แถม PW1 Ultimate 2 กป.' }
    ]
  },

  // =========================================================================
  // 9. MCO: Activ Essential (ทุกช่องทาง - รายเดือน)
  // =========================================================================
  {
    id: 'MCO_ACTIV_ESSENTIAL_MTH',
    name: 'MCO: Activ Essential',
    category: 'MCO',
    periodType: 'MONTHLY',
    channels: ['ALL'],
    eligibleClasses: ['ACTIV_ESSENTIAL'],
    focType: 'BOTTLE_ONLY',
    ruleNote: 'ทุกประเภทร้านค้า • คละขนาดได้ (1 ลัง แถม 1 กป. / 4 ลัง แถม 6 กป.)',
    tiers: [
      { minCases: 4, rewardType: 'BOTTLE', qty: 6, pricing: FREE_ITEM_PRICING.ACTIV_ESSENTIAL_08L, label: 'ครบ 4 ลัง แถม Activ Essential 0.8L 6 กป.' },
      { minCases: 1, rewardType: 'BOTTLE', qty: 1, pricing: FREE_ITEM_PRICING.ACTIV_ESSENTIAL_08L, label: 'ครบ 1 ลัง แถม Activ Essential 0.8L 1 กป.' }
    ]
  },

  // =========================================================================
  // 10. MCO Bike Point & 2IWS: Power 1 Family (รายเดือน)
  // =========================================================================
  {
    id: 'MCO_BP_PW1_FAMILY_MTH',
    name: 'Bike Point & 2IWS: Power 1 Family',
    category: 'MCO',
    periodType: 'MONTHLY',
    channels: ['BIKEPOINT', '2IWS'],
    eligibleClasses: ['PW1_REGULAR'],
    focType: 'BOTTLE_ONLY',
    ruleNote: 'เฉพาะ Bikepoint & 2IWS • รุ่น 6x0.92L ซื้อ 2 ลัง = 1 ลัง • ไม่นับรุ่นแถมเสื้อ',
    tiers: [
      { minCases: 100, onlyMonths: [10], rewardType: 'BOTTLE', qty: 84, pricing: FREE_ITEM_PRICING.PW1_4T_10W30_08L, label: 'ครบ 100 ลัง แถม PW1 4T 10W-30 0.8L 84 กป. (7 ลัง)' },
      { minCases: 25, rewardType: 'BOTTLE', qty: 18, pricing: FREE_ITEM_PRICING.PW1_4T_10W30_08L, label: 'ครบ 25 ลัง แถม PW1 4T 10W-30 0.8L 18 กป.' },
      { minCases: 8, rewardType: 'BOTTLE', qty: 4, pricing: FREE_ITEM_PRICING.PW1_4T_10W30_08L, label: 'ครบ 8 ลัง แถม PW1 4T 10W-30 0.8L 4 กป.' },
      { minCases: 3, rewardType: 'BOTTLE', qty: 1, pricing: FREE_ITEM_PRICING.PW1_4T_10W30_08L, label: 'ครบ 3 ลัง แถม PW1 4T 10W-30 0.8L 1 กป.' }
    ]
  },

  // =========================================================================
  // 11. MCO Bike Point & 2IWS: Activ 4T/Auto (รายเดือน)
  // =========================================================================
  {
    id: 'MCO_BP_ACTIV_MTH',
    name: 'Bike Point & 2IWS: Activ 4T/Auto',
    category: 'MCO',
    periodType: 'MONTHLY',
    channels: ['BIKEPOINT', '2IWS'],
    eligibleClasses: ['ACTIV_REGULAR'],
    focType: 'BOTTLE_ONLY',
    ruleNote: 'เฉพาะ Bikepoint & 2IWS • สะสมภายในเดือน',
    tiers: [
      { minCases: 100, onlyMonths: [10], rewardType: 'BOTTLE', qty: 72, pricing: FREE_ITEM_PRICING.ACTIV_4T_20W40_08L, label: 'ครบ 100 ลัง แถม Activ 4T 20W-40 0.8L 72 กป. (6 ลัง)' },
      { minCases: 25, rewardType: 'BOTTLE', qty: 16, pricing: FREE_ITEM_PRICING.ACTIV_4T_20W40_08L, label: 'ครบ 25 ลัง แถม Activ 4T 20W-40 0.8L 16 กป.' },
      { minCases: 8, rewardType: 'BOTTLE', qty: 4, pricing: FREE_ITEM_PRICING.ACTIV_4T_20W40_08L, label: 'ครบ 8 ลัง แถม Activ 4T 20W-40 0.8L 4 กป.' },
      { minCases: 3, rewardType: 'BOTTLE', qty: 1, pricing: FREE_ITEM_PRICING.ACTIV_4T_20W40_08L, label: 'ครบ 3 ลัง แถม Activ 4T 20W-40 0.8L 1 กป.' }
    ]
  },

  // =========================================================================
  // 12. MCO Wholesale & Spare Parts: Power 1 Family (รายเดือน)
  // =========================================================================
  {
    id: 'MCO_WS_PW1_FAMILY_MTH',
    name: 'MCO Wholesale & Spare Parts: Power 1 Family',
    category: 'MCO',
    periodType: 'MONTHLY',
    channels: ['MCO_WS_SPARE', 'PCO_WS_SPARE'],
    eligibleClasses: ['PW1_REGULAR'],
    focType: 'BOTTLE_ONLY',
    ruleNote: 'เฉพาะร้านค้าส่งและอะไหล่ • รุ่น 6x0.92L ซื้อ 2 ลัง = 1 ลัง',
    tiers: [
      { minCases: 50, rewardType: 'BOTTLE', qty: 36, pricing: FREE_ITEM_PRICING.PW1_4T_10W30_08L, label: 'ครบ 50 ลัง แถม PW1 4T 10W-30 0.8L 3 ลัง (36 กป.)' },
      { minCases: 25, rewardType: 'BOTTLE', qty: 12, pricing: FREE_ITEM_PRICING.PW1_4T_10W30_08L, label: 'ครบ 25 ลัง แถม PW1 4T 10W-30 0.8L 1 ลัง (12 กป.)' },
      { minCases: 12, rewardType: 'BOTTLE', qty: 3, pricing: FREE_ITEM_PRICING.PW1_4T_10W30_08L, label: 'ครบ 12 ลัง แถม PW1 4T 10W-30 0.8L 3 กป.' }
    ]
  },

  // =========================================================================
  // 13. MCO Wholesale & Spare Parts: Activ 4T/Auto (รายเดือน)
  // =========================================================================
  {
    id: 'MCO_WS_ACTIV_MTH',
    name: 'MCO Wholesale & Spare Parts: Activ 4T/Auto',
    category: 'MCO',
    periodType: 'MONTHLY',
    channels: ['MCO_WS_SPARE', 'PCO_WS_SPARE'],
    eligibleClasses: ['ACTIV_REGULAR'],
    focType: 'BOTTLE_ONLY',
    ruleNote: 'เฉพาะร้านค้าส่งและอะไหล่ • สะสมภายในเดือน',
    tiers: [
      { minCases: 100, rewardType: 'BOTTLE', qty: 48, pricing: FREE_ITEM_PRICING.ACTIV_4T_20W40_08L, label: 'ครบ 100 ลัง แถม Activ 4T 20W-40 0.8L 4 ลัง (48 กป.)' },
      { minCases: 50, rewardType: 'BOTTLE', qty: 12, pricing: FREE_ITEM_PRICING.ACTIV_4T_20W40_08L, label: 'ครบ 50 ลัง แถม Activ 4T 20W-40 0.8L 1 ลัง (12 กป.)' },
      { minCases: 25, rewardType: 'BOTTLE', qty: 3, pricing: FREE_ITEM_PRICING.ACTIV_4T_20W40_08L, label: 'ครบ 25 ลัง แถม Activ 4T 20W-40 0.8L 3 กป.' }
    ]
  }
];

// =========================================================================
// GO DEEP Project (ต.ค. – ธ.ค. 2569 สะสม 3 เดือน) — อ้างอิง Q4\Go Deep.pptx
// ร้านใหม่ หรือร้านที่ไม่ได้ซื้อเกิน 3 เดือน (Regain) ได้โปร Go Deep แทนโปรปกติของสินค้ากลุ่มเดียวกัน
// - PCO Welcome/Regain: MAG, GTX family, Vecton, CRB ครบ 1/3/5/10 ลัง -> ไส้กรอง + เสื้อโปโล
//   (Castrol จัดส่งตรง ไม่ได้ออกเป็นของแถมในบิล จึงไม่เกิดเงินสะสม แสดงไว้เพื่อตรวจสอบเท่านั้น)
// - BIKE Welcome set: PW1 family / Activ 4T & Auto ซื้อ 1 ลัง แถม 1 ขวด (ซื้อตัวไหนแถมตัวนั้น) สูงสุด 13 ชุด/ร้าน
// - Specialty: เงื่อนไขเดียวกับโปรปกติ (ใช้โปร SPECIALTY_Q4 เดิม)
// =========================================================================
const GODEEP_EXCLUDED_PROMOS = new Set([
  'MAG_PS_GTX_FS_Q4',
  'GTX_PS_Q4',
  'MCO_PW1_SUPERBIKE_MTH',
  'MCO_PW1_ULTIMATE_MTH',
  'MCO_BP_PW1_FAMILY_MTH',
  'MCO_BP_ACTIV_MTH',
  'MCO_WS_PW1_FAMILY_MTH',
  'MCO_WS_ACTIV_MTH'
]);

const GODEEP_PCO_TIERS = [
  { minCases: 10, filters: 30, polos: 5, value: 5250 },
  { minCases: 5, filters: 15, polos: 2, value: 2400 },
  { minCases: 3, filters: 9, polos: 1, value: 1350 },
  { minCases: 1, filters: 3, polos: 0, value: 300 }
];

const GODEEP_BIKE_MAX_BOTTLES = 13;
const GODEEP_BIKE_CLASSES = {
  PW1_SUPERBIKE: { pricing: FREE_ITEM_PRICING.PW1_SUPERBIKE_1L, focType: 'PW1_SUPERBIKE' },
  PW1_ULTIMATE: { pricing: FREE_ITEM_PRICING.PW1_ULTIMATE_1L, focType: 'BOTTLE_ONLY' },
  PW1_REGULAR: { pricing: FREE_ITEM_PRICING.PW1_4T_10W30_08L, focType: 'BOTTLE_ONLY' },
  ACTIV_REGULAR: { pricing: FREE_ITEM_PRICING.ACTIV_4T_20W40_08L, focType: 'BOTTLE_ONLY' }
};

function isGoDeepPcoProduct(row) {
  const fmt = String(row.formatcode || '').trim().toUpperCase();
  const name = String(row.Name1 || '').toUpperCase();
  const code = String(row.Code || '').trim();
  if (is1LiterPack(code, name) || name.includes('209L') || name.includes('209 L')) return false;
  if (String(row.UnitCode || '').trim() !== 'ล') return false;
  if (fmt.startsWith('MAG') && !fmt.includes('FS')) return true;
  if (fmt.startsWith('GTX') || fmt.startsWith('VECTON') || fmt.startsWith('CRB') || fmt === 'CT') return true; // CT = CRB
  return /MAGNATEC|\bMAG\b|GTX|VECTON|CRB/.test(name) && !/EDGE|FS\b|0W20|0W-20|5W30|5W-30|SUV/.test(name);
}

/**
 * ฟังก์ชันตัดขั้นโปรโมชั่นแบบทบขั้น (Greedy Tier Breakdown)
 * ตัดที่โปรสูงสุดที่ได้ก่อน แล้วค่อยๆ ทอนลงตามเศษที่เหลือ
 */
function calculateGreedyTiers(totalCases, tiers, month) {
  let remaining = Math.floor(totalCases + 1e-9); // ป้องกัน floating point เช่น 2.9999999999
  const activeTiers = tiers.filter(t => !t.onlyMonths || t.onlyMonths.includes(month));

  const breakdown = [];
  let entitledGallons = 0;
  let entitledBottles = 0;
  let entitledBoxes = 0;
  let entitledValue = 0;

  // เรียงจากขั้นสูงสุดไปต่ำสุด
  const sortedTiers = [...activeTiers].sort((a, b) => b.minCases - a.minCases);

  for (const tier of sortedTiers) {
    if (remaining >= tier.minCases) {
      const times = Math.floor(remaining / tier.minCases);
      remaining = remaining % tier.minCases;

      const rewardQty = times * tier.qty;
      const rewardVal = rewardQty * tier.pricing.unitPostTrade;

      if (tier.rewardType === 'GALLON') entitledGallons += rewardQty;
      else if (tier.rewardType === 'BOX') entitledBoxes += rewardQty;
      else entitledBottles += rewardQty;

      entitledValue += rewardVal;
      breakdown.push({
        minCases: tier.minCases,
        times,
        qtyPerSet: tier.qty,
        rewardType: tier.rewardType,
        rewardQty,
        unitName: tier.pricing.unitName,
        itemName: tier.pricing.name,
        unitPostTrade: tier.pricing.unitPostTrade,
        rewardVal
      });
    }
  }

  return {
    qualifyingCases: totalCases,
    unmatchedRemainderCases: remaining,
    entitledGallons,
    entitledBottles,
    entitledBoxes,
    entitledValue: Math.round(entitledValue),
    breakdown
  };
}

/**
 * ตรวจสอบว่าของแถมในบิล (FOC='Y') เป็นของแถมที่ตรงกับโปรโมชั่นนั้นหรือไม่
 */
function isFocForPromo(row, promo, productClass) {
  const code = String(row.Code || '').trim();
  const name = String(row.Name1 || '').toUpperCase();

  if (promo.id === 'EDGE_OCT') {
    return productClass === 'EDGE';
  }
  if (promo.id === 'MAG_FS_OCT') {
    return productClass === 'MAG_FS';
  }
  if (promo.id === 'MAG_PS_GTX_FS_Q4') {
    return productClass === 'MAG_PS' || productClass === 'GTX_FS';
  }
  if (promo.id === 'GTX_PS_Q4') {
    return productClass === 'GTX_PS';
  }
  if (promo.id === 'SPECIALTY_Q4') {
    return code === '3435956' || name.includes('TRANSMAX');
  }
  if (promo.id === 'ENGINE_SHAMPOO_MTH') {
    return ENGINE_SHAMPOO_CODES.has(code) || name.includes('ENGINE SHAMPOO');
  }
  if (promo.id === 'MCO_PW1_SUPERBIKE_MTH') {
    return productClass === 'PW1_SUPERBIKE';
  }
  if (promo.id === 'MCO_PW1_ULTIMATE_MTH') {
    return productClass === 'PW1_ULTIMATE';
  }
  if (promo.id === 'MCO_ACTIV_ESSENTIAL_MTH') {
    return productClass === 'ACTIV_ESSENTIAL';
  }
  if (promo.id === 'MCO_BP_PW1_FAMILY_MTH' || promo.id === 'MCO_WS_PW1_FAMILY_MTH') {
    return code === '3439376' || productClass === 'PW1_REGULAR';
  }
  if (promo.id === 'MCO_BP_ACTIV_MTH' || promo.id === 'MCO_WS_ACTIV_MTH') {
    return code === '3442858' || code === '3439391' || productClass === 'ACTIV_REGULAR';
  }
  return false;
}

/**
 * ประมวลผลข้อมูล sales_raw ทั้งหมด (เริ่มตั้งแต่เดือน startMonth เช่น เดือน 10)
 * คืนค่า:
 * - auditRecords: รายละเอียดการคำนวณแต่ละโปรโมชั่นของแต่ละร้าน
 * - autoTransactions: รายการ Transaction (type='Earn') สำหรับบันทึกลงฐานข้อมูล
 * - discoveredCustomers: รายชื่อร้านค้าทั้งหมดที่พบใน sales_raw
 * - discoveredDSRs: รายชื่อเซลส์ทั้งหมดที่พบใน sales_raw
 */
function evaluatePromotionsFromSalesRaw(rawRows, options = {}) {
  const startMonth = options.startMonth || 10;
  const targetYear = options.year || 2026; // รองรับทั้ง 2026 และ 2569

  // กรองเฉพาะข้อมูลตั้งแต่เดือน 10 เป็นต้นไป
  const filteredRows = rawRows.filter(r => {
    const y = parseInt(r.year || r['ปี'] || 2026, 10);
    const m = parseInt(r['เดือน'] || r.month || 0, 10);
    const validYear = (y === targetYear || y === targetYear + 543 || y === targetYear - 543);
    return validYear && m >= startMonth;
  });

  // ประวัติการซื้อ (รวมเดือนก่อน startMonth) ใช้หาร้าน GO DEEP: ร้านใหม่ / ไม่ซื้อเกิน 3 เดือนก่อนซื้อครั้งแรกใน Q4
  const historyMonths = new Map();
  rawRows.forEach(r => {
    const y = parseInt(r.year || r['ปี'] || 2026, 10);
    if (!(y === targetYear || y === targetYear + 543)) return;
    const custId = String(r['รหัสหลัก'] || r.customerId || '').trim();
    const m = parseInt(r['เดือน'] || r.month || 0, 10);
    if (!custId || !m) return;
    if (!historyMonths.has(custId)) historyMonths.set(custId, new Set());
    historyMonths.get(custId).add(m);
  });
  const goDeepOverrides = options.goDeepOverrides || {};
  function resolveProgram(custId) {
    const override = String(goDeepOverrides[custId] || '').trim().toUpperCase();
    if (override === 'GODEEP' || override === 'REGULAR') return { program: override, programSource: 'MANUAL' };
    const months = Array.from(historyMonths.get(custId) || []);
    const q4 = months.filter(m => m >= startMonth).sort((a, b) => a - b);
    if (q4.length === 0) return { program: 'REGULAR', programSource: 'AUTO' };
    const first = q4[0];
    const boughtWithin3 = months.some(m => m < first && m >= first - 3);
    return { program: boughtWithin3 ? 'REGULAR' : 'GODEEP', programSource: 'AUTO', firstQ4Month: first };
  }

  // รวบรวมข้อมูลร้านค้าและเซลส์
  const customersMap = new Map();
  const dsrsMap = new Map();

  // จัดกลุ่มรายการตามรหัสร้านค้า
  const shopRowsMap = new Map();

  filteredRows.forEach(r => {
    const custId = String(r['รหัสหลัก'] || r.customerId || '').trim();
    const custName = String(r['ชื่อหลัก'] || r['ลูกค้า'] || '').trim();
    if (!custId) return;

    const saleRaw = String(r['เซล'] || '').trim();
    const areaRaw = String(r['เขตการขาย'] || '').trim();
    // ใช้ประเภทร้านปัจจุบัน (LastSegment = ค่าล่าสุดในทะเบียนลูกค้า) ก่อน Segment ที่ติดมากับบิลเก่า
    // เช่น 113-2126 บิล ต.ค. ยังเป็น 4S แต่ทะเบียนแก้เป็น 2I แล้ว -> ต้องคิดโปรแบบ 2I
    const segmentRaw = String(r.LastSegment || r.Segment || '').trim();

    // สกัดรหัสเซลส์และจังหวัด
    let dsrId = saleRaw.split(':')[0].trim() || 'DSR_DEFAULT';
    let dsrName = saleRaw || 'พนักงานขาย';
    let province = areaRaw.includes(':') ? areaRaw.split(':')[1].trim() : (areaRaw || 'ไม่ระบุ');

    if (!dsrsMap.has(dsrId)) {
      dsrsMap.set(dsrId, { id: dsrId, name: dsrName, phone: '-', pin: '1234' });
    }

    if (!customersMap.has(custId)) {
      customersMap.set(custId, {
        id: custId,
        name: custName || custId,
        province: province,
        dsrId: dsrId,
        address: segmentRaw,
        segment: segmentRaw,
        channel: getCustomerChannel(segmentRaw),
        segCode: getSegCode(segmentRaw),
        groupCode: String(r.LastGroupCode || '').trim().toUpperCase(),
        ...resolveProgram(custId)
      });
    }

    if (!shopRowsMap.has(custId)) {
      shopRowsMap.set(custId, []);
    }
    shopRowsMap.get(custId).push({
      ...r,
      _month: parseInt(r['เดือน'] || r.month || 10, 10),
      _year: parseInt(r.year || 2026, 10),
      _isFoc: String(r.FOC || '').trim().toUpperCase() === 'Y' || parseNum(r.Price) === 0,
      _productClass: classifyProduct(r)
    });
  });

  const auditRecords = [];
  const autoTransactions = [];
  const salesSummary = [];

  // วนลูปคำนวณโปรโมชั่นทีละร้านค้า
  shopRowsMap.forEach((rows, custId) => {
    const cust = customersMap.get(custId);
    const channel = cust.channel;

    // หาเดือนทั้งหมดที่ร้านนี้มีการซื้อ
    const monthsPresent = Array.from(new Set(rows.map(r => r._month))).sort((a, b) => a - b);

    const isGoDeep = cust.program === 'GODEEP';
    buildSalesSummary(rows, custId, startMonth, targetYear).forEach(s => salesSummary.push(s));

    // Bike Point & 2IWS: วางแผนชุดคละต่อเดือนก่อน (ลังที่ใช้ในชุดคละจะถูกหักออกจากขั้นโปรหลัก)
    const bpMixPlan = {};
    if (!isGoDeep && ['BIKEPOINT', '2IWS'].includes(channel)) {
      monthsPresent.forEach(m => {
        let pw1Cases = 0;
        let activCases = 0;
        let mixAmt = 0;
        rows.filter(r => r._month === m && !r._isFoc).forEach(r => {
          if (r._productClass === 'PW1_REGULAR') {
            const q = getQualifyingCases(r, r._productClass, 'MCO_BP_PW1_FAMILY_MTH');
            pw1Cases += q;
            if (q > 0) mixAmt += parseNum(r.SumOfAmount || r.TurnOver || 0);
          } else if (r._productClass === 'ACTIV_REGULAR') {
            const q = getQualifyingCases(r, r._productClass, 'MCO_BP_ACTIV_MTH');
            activCases += q;
            if (q > 0) mixAmt += parseNum(r.SumOfAmount || r.TurnOver || 0);
          }
        });
        bpMixPlan[m] = { ...bestBikePointMix(pw1Cases, activCases, m), pw1Cases, activCases, mixAmt };
      });
    }

    PROMO_DEFINITIONS.forEach(promo => {
      // 1. ตรวจสอบสิทธิ์ประเภทร้านค้า (Channel)
      if (!promo.channels.includes('ALL') && !promo.channels.includes(channel)) {
        return;
      }
      // ร้าน GO DEEP ใช้โปร Go Deep แทนโปรปกติของสินค้ากลุ่มเดียวกัน
      if (isGoDeep && GODEEP_EXCLUDED_PROMOS.has(promo.id)) {
        return;
      }

      // 2. แยกงวดการคำนวณตามประเภทโปรโมชั่น:
      // - OCT_ONLY: คำนวณเฉพาะเดือน 10 (ตัดจบในเดือนตุลาคม)
      // - QUARTERLY_Q4: นับยอดรวมต่อเนื่อง ต.ค. - ธ.ค. (เดือน 10, 11, 12) แล้วหักของแถมที่ได้รับออก
      // - MONTHLY: คำนวณแยกทีละเดือน
      let periods = [];
      if (promo.periodType === 'OCT_ONLY') {
        if (monthsPresent.includes(10)) {
          periods.push({ key: '2026-10', label: 'ต.ค. 69 (ตัดจบเดือนเดียว)', months: [10], refMonth: 10, dateStr: '2026-10-31' });
        }
      } else if (promo.periodType === 'QUARTERLY_Q4') {
        const q4Months = monthsPresent.filter(m => m >= 10 && m <= 12);
        if (q4Months.length > 0) {
          const maxM = Math.max(...q4Months);
          const lastDay = maxM === 10 ? '2026-10-31' : (maxM === 11 ? '2026-11-30' : '2026-12-31');
          periods.push({
            key: '2026-Q4',
            label: `สะสม Q4 (เดือน ${q4Months.join(', ')})`,
            months: [10, 11, 12],
            refMonth: maxM,
            dateStr: lastDay
          });
        }
      } else {
        // MONTHLY
        monthsPresent.forEach(m => {
          const mNames = { 10: 'ต.ค. 69', 11: 'พ.ย. 69', 12: 'ธ.ค. 69' };
          const lastDay = m === 10 ? '2026-10-31' : (m === 11 ? '2026-11-30' : '2026-12-31');
          periods.push({
            key: `2026-${String(m).padStart(2, '0')}`,
            label: mNames[m] || `เดือน ${m}`,
            months: [m],
            refMonth: m,
            dateStr: lastDay
          });
        });
      }

      periods.forEach(period => {
        const periodRows = rows.filter(r => period.months.includes(r._month));

        // แยกรายการซื้อปกติ vs รายการของแถม (FOC)
        const buyRows = periodRows.filter(r => !r._isFoc && promo.eligibleClasses.includes(r._productClass));
        const focRows = periodRows.filter(r => r._isFoc && isFocForPromo(r, promo, r._productClass));

        // นับจำนวนลังที่ร่วมรายการ
        let totalQualifyingCases = 0;
        let totalPurchaseAmount = 0;
        buyRows.forEach(r => {
          const qCases = getQualifyingCases(r, r._productClass, promo.id);
          if (qCases > 0) {
            totalQualifyingCases += qCases;
            totalPurchaseAmount += parseNum(r.SumOfAmount || r.TurnOver || 0);
          }
        });

        // ลังที่ใช้ไปในชุดคละ Bike Point แล้ว นับขั้นโปรหลักซ้ำไม่ได้
        let mixNote = '';
        const plan = bpMixPlan[period.refMonth];
        if (plan && plan.useMix && period.months.length === 1) {
          const reserved = promo.id === 'MCO_BP_PW1_FAMILY_MTH' ? plan.pw1Used : (promo.id === 'MCO_BP_ACTIV_MTH' ? plan.activUsed : 0);
          if (reserved > 0) {
            totalQualifyingCases = Math.max(0, totalQualifyingCases - reserved);
            mixNote = ` (ใช้ ${reserved} ลังในชุดคละแล้ว)`;
          }
        }

        // ไม่มีทั้งยอดซื้อเข้าเกณฑ์และของแถม -> ข้าม (ถ้ามีของแถมแต่ไม่ถึงขั้น = แถมเกิน ต้องบันทึกติดลบ)
        if (totalQualifyingCases <= 0 && focRows.length === 0) return;

        // คำนวณสิทธิ์ของแถมแบบทบขั้น (ตัดจากโปรสูงสุดลงมา)
        const tierResult = totalQualifyingCases > 0
          ? calculateGreedyTiers(totalQualifyingCases, promo.tiers, period.refMonth)
          : { qualifyingCases: 0, unmatchedRemainderCases: 0, entitledGallons: 0, entitledBottles: 0, entitledBoxes: 0, entitledValue: 0, breakdown: [] };

        // คำนวณของแถมที่ได้รับจริงในบิล (FOC)
        const actualFoc = getActualFocValueAndUnits(focRows, promo.focType);

        // คำนวณจำนวนที่ค้างแถมและมูลค่าสะสมสุทธิ (ราคาสินค้าหลังลด Trade × จำนวนที่ควรแถมแต่ไม่ได้แถม)
        let unclaimedGallons = 0;
        let unclaimedBottles = 0;
        let unclaimedBoxes = 0;
        let actualFocValue = 0;
        let netAccumulatedValue = 0;
        let entitledSummaryParts = [];
        let actualSummaryParts = [];
        let unclaimedSummaryParts = [];

        if (promo.focType === 'EDGE') {
          const boxPrice = FREE_ITEM_PRICING.EDGE_BOX_VP.unitPostTrade;
          const botPrice = FREE_ITEM_PRICING.EDGE_BOTTLE_1L.unitPostTrade;

          actualFocValue = Math.round((actualFoc.totalBoxes * boxPrice) + (actualFoc.totalBottles * botPrice));
          unclaimedBoxes = Math.max(0, tierResult.entitledBoxes - actualFoc.totalBoxes);
          unclaimedBottles = Math.max(0, tierResult.entitledBottles - actualFoc.totalBottles);
          netAccumulatedValue = Math.round(tierResult.entitledValue - actualFocValue); // ติดลบ = แถมเกิน

          if (tierResult.entitledBoxes > 0) entitledSummaryParts.push(`${tierResult.entitledBoxes} กล่อง`);
          if (tierResult.entitledBottles > 0) entitledSummaryParts.push(`${tierResult.entitledBottles} กป.`);
          if (actualFoc.totalBoxes > 0) actualSummaryParts.push(`${actualFoc.totalBoxes} กล่อง`);
          if (actualFoc.totalBottles > 0) actualSummaryParts.push(`${actualFoc.totalBottles} กป.`);
          if (unclaimedBoxes > 0) unclaimedSummaryParts.push(`${unclaimedBoxes} กล่อง (×${boxPrice.toLocaleString()}฿)`);
          if (unclaimedBottles > 0) unclaimedSummaryParts.push(`${unclaimedBottles} กป. (×${Math.round(botPrice).toLocaleString()}฿)`);

        } else if (promo.focType === 'PCO_GALLON_AND_BOTTLE') {
          const galPricing = promo.id === 'MAG_FS_OCT'
            ? FREE_ITEM_PRICING.MAG_FS_GALLON
            : (promo.id === 'MAG_PS_GTX_FS_Q4' ? FREE_ITEM_PRICING.MAG_PS_GALLON : FREE_ITEM_PRICING.GTX_PS_GALLON);
          const botPricing = promo.id === 'MAG_FS_OCT'
            ? FREE_ITEM_PRICING.MAG_FS_BOTTLE_1L
            : (promo.id === 'MAG_PS_GTX_FS_Q4' ? FREE_ITEM_PRICING.MAG_PS_BOTTLE_1L : FREE_ITEM_PRICING.GTX_PS_BOTTLE_1L);

          actualFocValue = Math.round(
            (actualFoc.totalGallons * galPricing.unitPostTrade) +
            (actualFoc.totalBottles * botPricing.unitPostTrade)
          );
          unclaimedGallons = Math.max(0, tierResult.entitledGallons - actualFoc.totalGallons);
          unclaimedBottles = Math.max(0, tierResult.entitledBottles - actualFoc.totalBottles);
          netAccumulatedValue = Math.round(tierResult.entitledValue - actualFocValue); // ติดลบ = แถมเกิน

          if (tierResult.entitledGallons > 0) {
            const casesEq = tierResult.entitledGallons >= 3 && tierResult.entitledGallons % 3 === 0
              ? ` (${tierResult.entitledGallons / 3} ลัง)` : '';
            entitledSummaryParts.push(`${tierResult.entitledGallons} แกลลอน${casesEq}`);
          }
          if (tierResult.entitledBottles > 0) entitledSummaryParts.push(`${tierResult.entitledBottles} กป. (1L)`);

          if (actualFoc.totalGallons > 0) actualSummaryParts.push(`${actualFoc.totalGallons} แกลลอน`);
          if (actualFoc.totalBottles > 0) actualSummaryParts.push(`${actualFoc.totalBottles} กป. (1L)`);

          if (unclaimedGallons > 0) {
            unclaimedSummaryParts.push(`${unclaimedGallons} แกลลอน (×${Math.round(galPricing.unitPostTrade).toLocaleString()}฿)`);
          }
          if (unclaimedBottles > 0) {
            unclaimedSummaryParts.push(`${unclaimedBottles} กป. (×${Math.round(botPricing.unitPostTrade).toLocaleString()}฿)`);
          }
        } else {
          // โปรที่แถมเป็นกระป๋อง/ขวด (MCO, Specialty, Engine Shampoo)
          const unitPrice = promo.tiers[0].pricing.unitPostTrade;
          const unitLabel = promo.tiers[0].pricing.unitName;
          actualFocValue = Math.round(actualFoc.totalBottles * unitPrice);
          unclaimedBottles = Math.max(0, tierResult.entitledBottles - actualFoc.totalBottles);
          netAccumulatedValue = Math.round(tierResult.entitledValue - actualFocValue); // ติดลบ = แถมเกิน

          if (tierResult.entitledBottles > 0) entitledSummaryParts.push(`${tierResult.entitledBottles} ${unitLabel}`);
          if (actualFoc.totalBottles > 0) actualSummaryParts.push(`${actualFoc.totalBottles} ${unitLabel}`);
          if (unclaimedBottles > 0) {
            unclaimedSummaryParts.push(`${unclaimedBottles} ${unitLabel} (×${unitPrice.toLocaleString()}฿)`);
          }
        }

        // ไม่มีสิทธิ์และไม่มีของแถมที่คิดมูลค่าได้ -> ไม่ต้องบันทึก
        if (tierResult.entitledValue <= 0 && actualFocValue <= 0) return;

        // แถมเกิน: แสดงจำนวนหน่วยที่เกินจากสิทธิ์
        const overParts = [];
        const overGal = actualFoc.totalGallons - tierResult.entitledGallons;
        const overBot = actualFoc.totalBottles - tierResult.entitledBottles;
        const overBox = actualFoc.totalBoxes - tierResult.entitledBoxes;
        if (overGal > 0) overParts.push(`${overGal} แกลลอน`);
        if (overBox > 0) overParts.push(`${overBox} กล่อง`);
        if (overBot > 0) overParts.push(`${overBot} ${promo.tiers[0].pricing.unitName === 'กล่อง' ? 'กป.' : (promo.focType === 'PCO_GALLON_AND_BOTTLE' || promo.focType === 'EDGE' ? 'กป.' : promo.tiers[0].pricing.unitName)}`);

        const entitledText = entitledSummaryParts.join(' + ') || 'ไม่ถึงขั้นโปร (0)';
        const actualText = actualSummaryParts.join(' + ') || 'ไม่ได้แถม (0)';
        const unclaimedText = netAccumulatedValue < 0
          ? `แถมเกิน ${overParts.join(' + ') || ''} (−${Math.abs(netAccumulatedValue).toLocaleString()}฿)`.replace('  ', ' ')
          : (unclaimedSummaryParts.join(' + ') || 'ครบแล้ว (0)');

        const shortUnit = (u) => (u === 'กระป๋อง' ? 'กป.' : u);
        const tierBreakdownText = tierResult.breakdown
          .map(b => `โปรซื้อ ${b.minCases} ลัง แถม ${b.qtyPerSet} ${shortUnit(b.unitName)} จำนวน ${b.times} ชุด`)
          .join(' + ') + mixNote || `ซื้อ ${Number(totalQualifyingCases.toFixed(2))} ลัง (ไม่ถึงขั้นโปร)${mixNote}`;

        const auditId = `AUTO_${custId}_${promo.id}_${period.key}`;

        const auditItem = {
          id: auditId,
          customerId: custId,
          customerName: cust.name,
          dsrId: cust.dsrId,
          segCode: cust.segCode,
          channel: cust.channel,
          promoId: promo.id,
          promoName: promo.name,
          periodKey: period.key,
          periodLabel: period.label,
          qualifyingCases: Number(totalQualifyingCases.toFixed(2)),
          purchaseAmount: Math.round(totalPurchaseAmount),
          tierBreakdownText,
          entitledText,
          entitledValue: tierResult.entitledValue,
          actualText,
          actualFocValue,
          unclaimedText,
          netAccumulatedValue,
          date: period.dateStr
        };

        auditRecords.push(auditItem);

        // ค้างแถม (> 0) หรือแถมเกิน (< 0) -> สร้างรายการในสมุดบัญชีร้าน
        if (netAccumulatedValue !== 0) {
          const focStatusLine = netAccumulatedValue < 0
            ? `ได้สิทธิ์ ${entitledText} • แถมในบิลแล้ว ${actualText} → ${unclaimedText}`
            : (actualFocValue === 0
              ? `ได้สิทธิ์ ${entitledText} • ยังไม่ได้แถมในบิล → ค้างแถม ${unclaimedText}`
              : `ได้สิทธิ์ ${entitledText} • แถมในบิลแล้ว ${actualText} → ค้างแถม ${unclaimedText}`);

          autoTransactions.push({
            id: auditId,
            customerId: custId,
            dsrId: cust.dsrId,
            date: period.dateStr,
            type: 'earn',
            amount: Math.round(totalPurchaseAmount),
            qty: Number(totalQualifyingCases.toFixed(2)),
            rate: 0,
            promoVal: netAccumulatedValue,
            description: `${promo.name} (${period.label})\n${tierBreakdownText} (ยอดซื้อ ${Number(totalQualifyingCases.toFixed(2))} ลัง)\n${focStatusLine}`,
            status: 'approved'
          });
        }
      });
    });

    // ตรวจสอบโปรพิเศษ Bike Point & 2IWS: ชุดคละ PW1 + Activ ครบ 5 ลัง (ต้องมี PW1 >= 1 ลัง) แถม Activ 4T 0.8L 2 กป. (จำกัด 1 ชุด/ร้าน/เดือน)
    if (!isGoDeep && ['BIKEPOINT', '2IWS'].includes(channel)) {
      monthsPresent.forEach(m => {
        const plan = bpMixPlan[m];
        if (!plan || !plan.useMix) return;
        const { pw1Cases, activCases, mixAmt } = plan;
        const totalMixCases = plan.pw1Used + plan.activUsed;
        // สิทธิ์ Activ หลักหลังหักลังที่ใช้ในชุดคละ (ใช้หาของแถม Activ ที่ให้เกินสิทธิ์หลัก)
        const activTierRes = calculateGreedyTiers(Math.max(0, activCases - plan.activUsed), PROMO_DEFINITIONS.find(p => p.id === 'MCO_BP_ACTIV_MTH').tiers, m);

        {
          // ได้สิทธิ์ชุดคละ 1 ชุด = แถม Activ 4T 20W-40 0.8L จำนวน 2 กระป๋อง
          const mNames = { 10: 'ต.ค. 69', 11: 'พ.ย. 69', 12: 'ธ.ค. 69' };
          const periodKey = `2026-${String(m).padStart(2, '0')}`;
          const periodLabel = mNames[m] || `เดือน ${m}`;
          const lastDay = m === 10 ? '2026-10-31' : (m === 11 ? '2026-11-30' : '2026-12-31');

          // เช็คว่ามีของแถม Activ ที่เกินจากสิทธิ์โปร Activ หลักหรือไม่
          const focRows = rows.filter(r => r._month === m && r._isFoc && (String(r.Code || '').trim() === '3442858' || r._productClass === 'ACTIV_REGULAR'));
          const actualFoc = getActualFocValueAndUnits(focRows, 'BOTTLE_ONLY');
          const leftoverActualFoc = Math.max(0, actualFoc.totalBottles - activTierRes.entitledBottles);

          const entitledBottles = 2;
          const actualUsed = Math.min(entitledBottles, leftoverActualFoc);
          const unclaimedBottles = Math.max(0, entitledBottles - actualUsed);
          const unitPrice = FREE_ITEM_PRICING.ACTIV_4T_20W40_08L.unitPostTrade; // 108.5
          const entitledValue = Math.round(entitledBottles * unitPrice);
          // ของแถม Activ ที่ให้เกินสิทธิ์โปร Activ หลัก (สูงสุด 2 กป.) ย้ายมานับเป็นของแถมชุดคละ
          // -> รายการ Activ หลักจะไม่ขึ้นแถมเกินในส่วนที่จริง ๆ คือของแถมชุดคละ (ยอดรวมของร้านเท่าเดิม)
          const actualFocValue = Math.round(actualUsed * unitPrice);
          const netAccumulatedValue = entitledValue - actualFocValue;
          if (actualUsed > 0) {
            const activId = `AUTO_${custId}_MCO_BP_ACTIV_MTH_${periodKey}`;
            const activAudit = auditRecords.find(a => a.id === activId);
            if (activAudit) {
              activAudit.actualFocValue = Math.round(Number(activAudit.actualFocValue || 0) - actualFocValue);
              activAudit.netAccumulatedValue = Math.round(Number(activAudit.netAccumulatedValue || 0) + actualFocValue);
              activAudit.actualText = `${activAudit.actualText} (${actualUsed} กป. นับเป็นของแถมชุดคละ)`;
              if (activAudit.netAccumulatedValue === 0) activAudit.unclaimedText = 'ครบแล้ว (0)';
              const txIdx = autoTransactions.findIndex(t => t.id === activId);
              if (txIdx !== -1) {
                if (activAudit.netAccumulatedValue === 0) autoTransactions.splice(txIdx, 1);
                else autoTransactions[txIdx].promoVal = activAudit.netAccumulatedValue;
              }
            }
          }

          const auditId = `AUTO_${custId}_MCO_BP_MIXED_MTH_${periodKey}`;
          auditRecords.push({
            id: auditId,
            customerId: custId,
            customerName: cust.name,
            dsrId: cust.dsrId,
            segCode: cust.segCode,
            channel: cust.channel,
            promoId: 'MCO_BP_MIXED_MTH',
            promoName: 'Bike Point & 2IWS: ชุดคละ PW1 + Activ (ครบ 5 ลัง)',
            periodKey,
            periodLabel,
            qualifyingCases: totalMixCases,
            purchaseAmount: Math.round(mixAmt),
            tierBreakdownText: `ชุดคละ PW1 ${plan.pw1Used} + Activ ${plan.activUsed} ลัง (จำกัดร้านละ 1 ชุด/เดือน • เลือกเพราะได้ของแถมคุ้มกว่า ${Math.round(plan.valueWithMix - plan.valueWithout)}฿)`,
            entitledText: '2 กระป๋อง',
            entitledValue,
            actualText: actualUsed > 0 ? `${actualUsed} กระป๋อง` : 'ไม่ได้แถม (0)',
            actualFocValue,
            unclaimedText: unclaimedBottles > 0 ? `${unclaimedBottles} กระป๋อง (×${unitPrice}฿)` : 'ครบแล้ว (0)',
            netAccumulatedValue,
            date: lastDay
          });

          if (netAccumulatedValue > 0) {
            autoTransactions.push({
              id: auditId,
              customerId: custId,
              dsrId: cust.dsrId,
              date: lastDay,
              type: 'earn',
              amount: Math.round(mixAmt),
              qty: totalMixCases,
              rate: 0,
              promoVal: netAccumulatedValue,
              description: `Bike Point & 2IWS: ชุดคละ PW1 + Activ (${periodLabel})\nชุดคละ PW1 ${plan.pw1Used} + Activ ${plan.activUsed} ลัง แถม Activ 2 กป. (จำกัดร้านละ 1 ชุด/เดือน • ซื้อทั้งเดือน PW1 ${Number(pw1Cases.toFixed(2))} / Activ ${Number(activCases.toFixed(2))} ลัง)\nได้สิทธิ์ 2 กป. (×${unitPrice}฿) • แถมแล้ว ${actualUsed} กป. → ค้างแถม ${unclaimedBottles} กป.`,
              status: 'approved'
            });
          }
        }
      });
    }

    if (isGoDeep) {
      evaluateGoDeep(rows, cust, custId, auditRecords, autoTransactions);
    }
  });

  return {
    auditRecords,
    autoTransactions,
    salesSummary,
    discoveredCustomers: Array.from(customersMap.values()),
    discoveredDSRs: Array.from(dsrsMap.values()),
    processedRowsCount: filteredRows.length
  };
}

/**
 * Bike Point & 2IWS: เลือกวิธีที่ร้านได้ของแถมคุ้มที่สุดในเดือน
 *   แบบ A: ไม่ใช้ชุดคละ -> PW1 กับ Activ คิดขั้นโปรหลักแยกกัน
 *   แบบ B: ใช้ชุดคละ 1 ชุด (5 ลัง, PW1 อย่างน้อย 1 ลัง) ได้ Activ 2 กป. แล้วลังที่เหลือค่อยคิดขั้นโปรหลัก
 *   ลังที่ใช้ในชุดคละแล้ว นำไปนับขั้นโปรหลักซ้ำไม่ได้ / ชุดคละจำกัดร้านละ 1 ชุดต่อเดือน
 * คืน { useMix, pw1Used, activUsed, valueWithMix, valueWithout }
 */
const BP_MIX_REWARD_BOTTLES = 2;
function bestBikePointMix(pw1Cases, activCases, month) {
  const pw1Tiers = PROMO_DEFINITIONS.find(p => p.id === 'MCO_BP_PW1_FAMILY_MTH').tiers;
  const activTiers = PROMO_DEFINITIONS.find(p => p.id === 'MCO_BP_ACTIV_MTH').tiers;
  const val = (cases, tiers) => (cases > 0 ? calculateGreedyTiers(cases, tiers, month).entitledValue : 0);
  const pw1 = Math.floor(pw1Cases + 1e-9);
  const activ = Math.floor(activCases + 1e-9);
  const valueWithout = val(pw1Cases, pw1Tiers) + val(activCases, activTiers);
  let best = { useMix: false, pw1Used: 0, activUsed: 0, valueWithMix: 0, valueWithout };
  const mixValue = BP_MIX_REWARD_BOTTLES * FREE_ITEM_PRICING.ACTIV_4T_20W40_08L.unitPostTrade;
  for (let x = 1; x <= Math.min(5, pw1); x++) {
    const a = 5 - x;
    if (a > activ) continue;
    const v = mixValue + val(pw1Cases - x, pw1Tiers) + val(activCases - a, activTiers);
    // ใช้ชุดคละเฉพาะเมื่อได้มากกว่าแบบไม่ใช้ (เท่ากัน = ไม่ใช้ เพื่อความง่าย)
    if (v > Math.max(valueWithout, best.valueWithMix) + 1e-9) {
      best = { useMix: true, pw1Used: x, activUsed: a, valueWithMix: v, valueWithout };
    }
  }
  return best;
}

// ชื่อกลุ่มสินค้าสำหรับสรุปการซื้อ/ของแถมรายเดือนในสมุดบัญชีร้าน
const PRODUCT_GROUP_LABELS = {
  EDGE: 'EDGE',
  MAG_FS: 'Magnatec สังเคราะห์ 100% (MAG FS)',
  MAG_PS: 'Magnatec กึ่งสังเคราะห์ (MAG PS)',
  GTX_FS: 'GTX สังเคราะห์ 100%',
  GTX_PS: 'GTX กึ่งสังเคราะห์',
  SPECIALTY: 'Specialty (Transmax/เบรก/หล่อเย็น/จาระบี)',
  ENGINE_SHAMPOO: 'Engine Shampoo',
  PW1_SUPERBIKE: 'Power 1 Superbike',
  PW1_ULTIMATE: 'Power 1 Ultimate',
  PW1_REGULAR: 'Power 1 Family',
  ACTIV_REGULAR: 'Activ 4T/Auto',
  ACTIV_ESSENTIAL: 'Activ Essential'
};
const FORMAT_GROUP_LABELS = {
  OTHER: 'อื่นๆ', OTHERS: 'อื่นๆ', FREE: 'ของแถม/ของพรีเมียม (FREE)', GTX: 'GTX (ทั่วไป)', CT: 'CRB',
  GO2T: 'Go 2T', 'VISCO 3000': 'Visco 3000', 'MCO-ANCIL': 'MCO อื่นๆ', FILTERS: 'ไส้กรอง', TIRE: 'ยาง', SPARK: 'หัวเทียน'
};
// หน่วยใน sales_raw -> คำที่อ่านง่าย
const UNIT_LABELS = { 'ล': 'ลัง', 'กป': 'กป.', 'กล': 'แกลลอน', 'ถ-18': 'ถัง 18L', 'ต': 'ตัว', 'ส': 'เส้น', 'ห-02': 'หน่วย' };
const PRODUCT_GROUP_ORDER = ['EDGE', 'MAG_FS', 'MAG_PS', 'GTX_FS', 'GTX_PS', 'SPECIALTY', 'ENGINE_SHAMPOO', 'PW1_SUPERBIKE', 'PW1_ULTIMATE', 'PW1_REGULAR', 'ACTIV_REGULAR', 'ACTIV_ESSENTIAL'];

function productGroupOf(row) {
  if (row._productClass && row._productClass !== 'OTHER') {
    return { key: row._productClass, label: PRODUCT_GROUP_LABELS[row._productClass] || row._productClass };
  }
  const fmt = String(row.formatcode || '').trim().toUpperCase() || 'OTHER';
  return { key: 'FMT_' + fmt, label: FORMAT_GROUP_LABELS[fmt] || fmt };
}

/**
 * สรุปการซื้อและของแถมรายเดือน แยกกลุ่มสินค้า (ต่อร้าน) — ใช้แสดงในสมุดบัญชี
 * ซื้อ: นับลัง (หน่วย ล) + หน่วยอื่นแยกไว้, ยอดเงิน; ของแถม: จำนวนตามหน่วยในบิล (FOC = Y / ราคา 0)
 */
function buildSalesSummary(rows, custId, startMonth, year) {
  const map = new Map();
  rows.filter(r => r._month >= startMonth).forEach(r => {
    const g = productGroupOf(r);
    const periodKey = `${year}-${String(r._month).padStart(2, '0')}`;
    const id = `${custId}_${periodKey}_${g.key}`;
    if (!map.has(id)) {
      const order = PRODUCT_GROUP_ORDER.indexOf(g.key);
      map.set(id, { id, customerId: custId, periodKey, groupKey: g.key, groupLabel: g.label, sortOrder: order === -1 ? 99 : order, buyCases: 0, buyAmount: 0, buyOther: {}, foc: {} });
    }
    const s = map.get(id);
    const qty = parseNum(r['จำนวน']);
    const unit = String(r.UnitCode || '').trim() || 'หน่วย';
    if (qty <= 0) return;
    if (r._isFoc) {
      s.foc[unit] = (s.foc[unit] || 0) + qty;
    } else {
      if (unit === 'ล') s.buyCases += qty; else s.buyOther[unit] = (s.buyOther[unit] || 0) + qty;
      s.buyAmount += parseNum(r.SumOfAmount || r.TurnOver || 0);
    }
  });
  const fmt = obj => Object.entries(obj).map(([u, q]) => `${Number(q.toFixed(2))} ${UNIT_LABELS[u] || u}`).join(' + ');
  return Array.from(map.values()).map(s => ({
    id: s.id,
    customerId: s.customerId,
    periodKey: s.periodKey,
    groupKey: s.groupKey,
    groupLabel: s.groupLabel,
    sortOrder: s.sortOrder,
    buyCases: Number(s.buyCases.toFixed(2)),
    buyOther: fmt(s.buyOther),
    buyAmount: Math.round(s.buyAmount),
    focText: fmt(s.foc)
  }));
}

/**
 * โปร GO DEEP (สะสม Q4) ของร้านหนึ่ง
 */
function evaluateGoDeep(rows, cust, custId, auditRecords, autoTransactions) {
  const q4Rows = rows.filter(r => r._month >= 10 && r._month <= 12);
  const maxM = Math.max(10, ...q4Rows.map(r => r._month));
  const lastDay = maxM === 10 ? '2026-10-31' : (maxM === 11 ? '2026-11-30' : '2026-12-31');
  const base = {
    customerId: custId,
    customerName: cust.name,
    dsrId: cust.dsrId,
    segCode: cust.segCode,
    channel: cust.channel,
    periodKey: '2026-Q4',
    periodLabel: 'สะสม Q4 (GO DEEP)',
    date: lastDay
  };

  // ---- PCO Welcome / Regain (ของแถม Castrol จัดส่งตรง -> แสดงเพื่อตรวจสอบ ไม่เกิดเงินสะสม) ----
  let pcoCases = 0;
  let pcoAmt = 0;
  q4Rows.filter(r => !r._isFoc && isGoDeepPcoProduct(r)).forEach(r => {
    pcoCases += parseNum(r['จำนวน']);
    pcoAmt += parseNum(r.SumOfAmount || r.TurnOver || 0);
  });
  if (pcoCases >= 1) {
    const tier = GODEEP_PCO_TIERS.find(t => pcoCases >= t.minCases);
    auditRecords.push({
      ...base,
      id: `AUTO_${custId}_GODEEP_PCO_Q4_2026-Q4`,
      promoId: 'GODEEP_PCO_Q4',
      promoName: 'GO DEEP: PCO Welcome/Regain (MAG, GTX, Vecton, CRB)',
      qualifyingCases: Number(pcoCases.toFixed(2)),
      purchaseAmount: Math.round(pcoAmt),
      tierBreakdownText: `ครบ ${tier.minCases} ลัง (สูงสุดชุด 10 ลัง ไม่ทบ)`,
      entitledText: `ไส้กรอง ${tier.filters} ลูก${tier.polos ? ` + เสื้อโปโล ${tier.polos} ตัว` : ''}`,
      entitledValue: tier.value,
      actualText: 'Castrol จัดส่งตรง (ไม่อยู่ในบิล)',
      actualFocValue: tier.value,
      unclaimedText: 'ไม่นับเป็นเงินสะสม',
      netAccumulatedValue: 0
    });
  }

  // ---- BIKE Welcome set: ซื้อ 1 ลัง แถม 1 ขวด ตัวเดียวกัน สูงสุด 13 ขวด/ร้าน ----
  const caseByClass = {};
  let bikeAmt = 0;
  q4Rows.filter(r => !r._isFoc && GODEEP_BIKE_CLASSES[r._productClass]).forEach(r => {
    const q = getQualifyingCases(r, r._productClass, 'MCO_GODEEP_BIKE');
    if (q > 0) {
      caseByClass[r._productClass] = (caseByClass[r._productClass] || 0) + q;
      bikeAmt += parseNum(r.SumOfAmount || r.TurnOver || 0);
    }
  });
  const focByClass = {};
  q4Rows.filter(r => r._isFoc && GODEEP_BIKE_CLASSES[r._productClass]).forEach(r => {
    (focByClass[r._productClass] = focByClass[r._productClass] || []).push(r);
  });
  const totalCases = Object.values(caseByClass).reduce((s, v) => s + v, 0);
  const hasFoc = Object.keys(focByClass).length > 0;
  if (totalCases < 1 && !hasFoc) return;

  // สิทธิ์ = 1 ขวดต่อ 1 ลังของรุ่นที่ซื้อ, รวมไม่เกิน 13 ขวด (ตัดรุ่นราคาถูกออกก่อน)
  let budget = Math.min(GODEEP_BIKE_MAX_BOTTLES, Math.floor(totalCases + 1e-9));
  const classesByPrice = Object.keys(caseByClass)
    .sort((a, b) => GODEEP_BIKE_CLASSES[b].pricing.unitPostTrade - GODEEP_BIKE_CLASSES[a].pricing.unitPostTrade);
  const entitledByClass = {};
  classesByPrice.forEach(cls => {
    const n = Math.min(budget, Math.floor(caseByClass[cls] + 1e-9));
    if (n > 0) entitledByClass[cls] = n;
    budget -= n;
  });
  let entitledValue = 0;
  const entParts = [];
  Object.entries(entitledByClass).forEach(([cls, n]) => {
    const p = GODEEP_BIKE_CLASSES[cls].pricing;
    entitledValue += n * p.unitPostTrade;
    entParts.push(`${p.name} ${n} ขวด`);
  });

  let actualFocValue = 0;
  let actualBottles = 0;
  const actParts = [];
  Object.entries(focByClass).forEach(([cls, focRows]) => {
    const conf = GODEEP_BIKE_CLASSES[cls];
    const n = getActualFocValueAndUnits(focRows, conf.focType).totalBottles;
    if (n <= 0) return;
    actualBottles += n;
    actualFocValue += n * conf.pricing.unitPostTrade;
    actParts.push(`${conf.pricing.name} ${n} ขวด`);
  });
  entitledValue = Math.round(entitledValue);
  actualFocValue = Math.round(actualFocValue);
  const net = entitledValue - actualFocValue;
  const entitledBottles = Object.values(entitledByClass).reduce((s, v) => s + v, 0);
  if (entitledValue <= 0 && actualFocValue <= 0) return;

  const auditId = `AUTO_${custId}_GODEEP_BIKE_Q4_2026-Q4`;
  const unclaimedText = net > 0
    ? `${Math.max(0, entitledBottles - actualBottles)} ขวด (${net.toLocaleString()}฿)`
    : (net < 0 ? `แถมเกิน ${Math.max(0, actualBottles - entitledBottles)} ขวด (−${Math.abs(net).toLocaleString()}฿)` : 'ครบแล้ว (0)');
  auditRecords.push({
    ...base,
    id: auditId,
    promoId: 'GODEEP_BIKE_Q4',
    promoName: 'GO DEEP: BIKE Welcome set (PW1 / Activ ซื้อ 1 ลัง แถม 1 ขวด)',
    qualifyingCases: Number(totalCases.toFixed(2)),
    purchaseAmount: Math.round(bikeAmt),
    tierBreakdownText: `1 ลัง = 1 ขวด (สูงสุด ${GODEEP_BIKE_MAX_BOTTLES} ขวด/ร้าน)`,
    entitledText: entParts.join(' + ') || 'ไม่ถึงขั้นโปร (0)',
    entitledValue,
    actualText: actParts.join(' + ') || 'ไม่ได้แถม (0)',
    actualFocValue,
    unclaimedText,
    netAccumulatedValue: net
  });
  if (net !== 0) {
    autoTransactions.push({
      id: auditId,
      customerId: custId,
      dsrId: cust.dsrId,
      date: lastDay,
      type: 'earn',
      amount: Math.round(bikeAmt),
      qty: Number(totalCases.toFixed(2)),
      rate: 0,
      promoVal: net,
      description: `GO DEEP BIKE (สะสม Q4)\nโปรซื้อทุก 1 ลัง แถม 1 กป. จำนวน ${entitledBottles} ชุด (ยอดซื้อ ${Number(totalCases.toFixed(2))} ลัง)\nได้สิทธิ์ ${entParts.join(' + ') || '-'} • แถมในบิลแล้ว ${actParts.join(' + ') || '0'} → ${unclaimedText}`,
      status: 'approved'
    });
  }
}

/**
 * แปลงข้อความ CSV เป็น Array of Objects (รองรับเครื่องหมายคำพูดและคอมม่าในฟิลด์)
 */
function parseCsvToObjects(csvText) {
  const lines = [];
  let currentRow = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const nextCh = csvText[i + 1];

    if (inQuotes) {
      if (ch === '"' && nextCh === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentField);
        currentField = '';
      } else if (ch === '\r' && nextCh === '\n') {
        currentRow.push(currentField);
        lines.push(currentRow);
        currentRow = [];
        currentField = '';
        i++;
      } else if (ch === '\n') {
        currentRow.push(currentField);
        lines.push(currentRow);
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }
  }
  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    lines.push(currentRow);
  }

  if (lines.length < 2) return [];
  const headers = lines[0].map(h => String(h || '').trim());
  const results = [];

  for (let r = 1; r < lines.length; r++) {
    const row = lines[r];
    if (row.length < 5) continue;
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = row[idx] !== undefined ? row[idx] : '';
    });
    results.push(obj);
  }
  return results;
}

export {
  SALES_RAW_SHEET_ID,
  FREE_ITEM_PRICING,
  PROMO_DEFINITIONS,
  evaluatePromotionsFromSalesRaw,
  parseCsvToObjects,
  getCustomerChannel
};

if (typeof window !== 'undefined') {
  window.PromoEngine = {
    SALES_RAW_SHEET_ID,
    FREE_ITEM_PRICING,
    PROMO_DEFINITIONS,
    evaluatePromotionsFromSalesRaw,
    parseCsvToObjects,
    getCustomerChannel
  };
}
