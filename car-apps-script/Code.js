/**
 * CM Car Ledger: backend for car.charlesmaus.com.
 *
 * Only the Cloudflare Pages function may call this web app. Every request must
 * carry the shared secret stored in Script Properties (SHARED_SECRET). The
 * Pages function only sends that secret after Cloudflare Access has signed the
 * visitor in and their email is on the allow list.
 *
 * Data lives in a private Google Sheet owned by the deployer (SHEET_ID).
 */

var LEDGER = {
  startYear: 2025,
  startMonth: 2, // February 2025
  insuranceMonthly: 200,
  carMonthly: 60,
  carTotal: 2600,
  timeZone: 'America/Denver'
};

var ITEMS = ['insurance', 'car'];
var HEADERS = ['month', 'item', 'amount', 'paid_on', 'recorded_by', 'recorded_at'];

/** Run once from the Apps Script editor. Creates the sheet and the secret. */
function setup() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SHEET_ID')) {
    var ss = SpreadsheetApp.create('CM Car Ledger (private)');
    var sheet = ss.getSheets()[0];
    sheet.setName('Payments');
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    props.setProperty('SHEET_ID', ss.getId());
  }
  if (!props.getProperty('SHARED_SECRET')) {
    var bytes = [];
    for (var i = 0; i < 3; i++) bytes.push(Utilities.getUuid().replace(/-/g, ''));
    props.setProperty('SHARED_SECRET', bytes.join(''));
  }
  Logger.log('Sheet: https://docs.google.com/spreadsheets/d/' + props.getProperty('SHEET_ID'));
  Logger.log('Copy this into Cloudflare as APPS_SCRIPT_SECRET: ' + props.getProperty('SHARED_SECRET'));
}

/** GET reveals nothing. */
function doGet() {
  return ContentService.createTextOutput('');
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'bad_request' });
  }
  var secret = PropertiesService.getScriptProperties().getProperty('SHARED_SECRET');
  if (!secret || typeof body.secret !== 'string' || !safeEqual_(body.secret, secret)) {
    return json_({ ok: false, error: 'forbidden' });
  }
  var email = String(body.email || '').toLowerCase();
  if (!email) return json_({ ok: false, error: 'forbidden' });

  try {
    if (body.action === 'ledger') return json_({ ok: true, ledger: buildLedger_(readPayments_(), today_()) });
    if (body.action === 'setPaid') {
      setPaid_(String(body.month || ''), String(body.item || ''), body.paid === true, email);
      return json_({ ok: true, ledger: buildLedger_(readPayments_(), today_()) });
    }
    return json_({ ok: false, error: 'unknown_action' });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function safeEqual_(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function today_() {
  return Utilities.formatDate(new Date(), LEDGER.timeZone, 'yyyy-MM-dd');
}

function sheet_() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new Error('Run setup() first');
  return SpreadsheetApp.openById(id).getSheetByName('Payments');
}

function readPayments_() {
  var sheet = sheet_();
  var last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, HEADERS.length).getDisplayValues().map(function (r) {
    return { month: r[0], item: r[1], amount: Number(r[2]), paidOn: r[3], recordedBy: r[4], recordedAt: r[5] };
  });
}

function setPaid_(month, item, paid, email) {
  if (ITEMS.indexOf(item) < 0) throw new Error('Unknown item');
  var schedule = buildSchedule_(today_());
  var row = schedule.filter(function (m) { return m.month === month; })[0];
  if (!row) throw new Error('Unknown month');
  var amount = item === 'car' ? row.carDue : row.insuranceDue;
  if (!amount) throw new Error('Nothing due for that month');

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = sheet_();
    var last = sheet.getLastRow();
    var values = last >= 2 ? sheet.getRange(2, 1, last - 1, 2).getDisplayValues() : [];
    for (var i = values.length - 1; i >= 0; i--) {
      if (values[i][0] === month && values[i][1] === item) sheet.deleteRow(i + 2);
    }
    if (paid) {
      var now = new Date();
      sheet.appendRow([
        "'" + month, item, amount,
        Utilities.formatDate(now, LEDGER.timeZone, 'yyyy-MM-dd'),
        email,
        Utilities.formatDate(now, LEDGER.timeZone, "yyyy-MM-dd'T'HH:mm:ss")
      ]);
    }
  } finally {
    lock.releaseLock();
  }
}

/** Months from Feb 2025 through the current month, plus upcoming car months until payoff. */
function buildSchedule_(todayIso) {
  var now = todayIso.split('-');
  var nowKey = Number(now[0]) * 12 + Number(now[1]) - 1;
  var y = LEDGER.startYear, m = LEDGER.startMonth;
  var carLeft = LEDGER.carTotal;
  var months = [];
  while (true) {
    var key = y * 12 + m - 1;
    var past = key <= nowKey;
    if (!past && carLeft <= 0) break;
    var carDue = Math.min(LEDGER.carMonthly, carLeft);
    carLeft -= carDue;
    months.push({
      month: y + '-' + (m < 10 ? '0' : '') + m,
      insuranceDue: past ? LEDGER.insuranceMonthly : 0,
      carDue: carDue,
      isDue: past
    });
    if (++m > 12) { m = 1; y++; }
    if (months.length > 600) break;
  }
  return months;
}

function buildLedger_(payments, todayIso) {
  var paid = {};
  payments.forEach(function (p) { paid[p.month + '|' + p.item] = p; });
  var months = buildSchedule_(todayIso).map(function (m) {
    return {
      month: m.month,
      isDue: m.isDue,
      insuranceDue: m.insuranceDue,
      carDue: m.carDue,
      insurance: paid[m.month + '|insurance'] || null,
      car: paid[m.month + '|car'] || null
    };
  });
  var t = { insuranceOwed: 0, carOwed: 0, insurancePaid: 0, carPaid: 0 };
  months.forEach(function (m) {
    if (m.insurance) t.insurancePaid += m.insurance.amount;
    else if (m.isDue) t.insuranceOwed += m.insuranceDue;
    if (m.car) t.carPaid += m.car.amount;
    else if (m.isDue) t.carOwed += m.carDue;
  });
  var lastCar = months.filter(function (m) { return m.carDue > 0; }).pop();
  return {
    terms: LEDGER,
    today: todayIso,
    months: months,
    totals: {
      owedNow: t.insuranceOwed + t.carOwed,
      insuranceOwed: t.insuranceOwed,
      carOwed: t.carOwed,
      insurancePaid: t.insurancePaid,
      carPaid: t.carPaid,
      carRemaining: LEDGER.carTotal - t.carPaid,
      carPayoffMonth: lastCar ? lastCar.month : null
    }
  };
}
