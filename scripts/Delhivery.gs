// DevPooja - Delhivery shipping (Apps Script)
//
// Add this as a second file ("Delhivery.gs") in the same Apps Script project
// as Code.gs. Nothing secret lives in this file: the API token and settings
// are read from Project Settings → Script Properties (see docs/DELHIVERY_SETUP.md).
//
// Script Properties
//   DELHIVERY_TOKEN       (required) API token from Delhivery One → Settings → API Setup
//   DELHIVERY_PICKUP      (required) pickup location / warehouse name, exactly as registered
//   DELHIVERY_ENV         'staging' (default) or 'production'
//   DELHIVERY_SELLER      seller name printed on the label (default 'The DevPooja')
//   DEFAULT_WEIGHT_G      parcel weight in grams when products have none (default 500)
//   BOX_CM                parcel size L x W x H in cm (default '20x15x10')
//   AUTO_SHIP_COD         'true' (default) books COD orders immediately;
//                         'false' leaves them as "Awaiting confirmation" to ship from the sheet menu
//   OWNER_EMAIL           optional: email address that gets a mail for every new order

const DELHIVERY_HOSTS = {
  staging: 'https://staging-express.dlvdomain.com',
  production: 'https://track.delhivery.com'
};

function dlvConfig_() {
  const p = PropertiesService.getScriptProperties();
  const box = String(p.getProperty('BOX_CM') || '20x15x10').split(/x/i).map(Number);
  const env = p.getProperty('DELHIVERY_ENV') === 'production' ? 'production' : 'staging';
  return {
    token: p.getProperty('DELHIVERY_TOKEN') || '',
    pickup: p.getProperty('DELHIVERY_PICKUP') || '',
    env: env,
    host: DELHIVERY_HOSTS[env],
    seller: p.getProperty('DELHIVERY_SELLER') || 'The DevPooja',
    weightG: Number(p.getProperty('DEFAULT_WEIGHT_G')) || 500,
    box: { l: box[0] || 20, w: box[1] || 15, h: box[2] || 10 },
    autoShipCod: String(p.getProperty('AUTO_SHIP_COD') || 'true') !== 'false',
    ownerEmail: p.getProperty('OWNER_EMAIL') || ''
  };
}

function dlvReady_(cfg) { return !!(cfg.token && cfg.pickup); }

function dlvTrackingUrl(awb) { return awb ? 'https://www.delhivery.com/track/package/' + encodeURIComponent(awb) : ''; }

/**
 * Pincode serviceability, for the checkout page.
 * Returns { configured, serviceable, cod, prepaid, city, state }.
 */
function checkPincode(pin) {
  pin = String(pin || '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(pin)) throw new Error('Invalid pincode');
  const cfg = dlvConfig_();
  if (!cfg.token) return { configured: false };

  const cache = CacheService.getScriptCache();
  const hit = cache.get('pin:' + pin);
  if (hit) return JSON.parse(hit);

  const res = UrlFetchApp.fetch(cfg.host + '/c/api/pin-codes/json/?filter_codes=' + pin, {
    method: 'get',
    headers: { Authorization: 'Token ' + cfg.token, Accept: 'application/json' },
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) {
    console.error('Pincode check failed', res.getResponseCode(), res.getContentText().slice(0, 300));
    return { configured: true, error: true };
  }
  const codes = (JSON.parse(res.getContentText()).delivery_codes) || [];
  const pc = codes.length ? codes[0].postal_code || {} : null;
  const out = pc ? {
    configured: true,
    serviceable: true,
    cod: pc.cod === 'Y',
    prepaid: pc.pre_paid === 'Y',
    city: pc.district || '',
    state: pc.state_code || ''
  } : { configured: true, serviceable: false, cod: false, prepaid: false };
  cache.put('pin:' + pin, JSON.stringify(out), 6 * 60 * 60);
  return out;
}

/**
 * Book one order with Delhivery. `order` uses the website's order shape;
 * `amount` is the server-computed total. Returns { awb, status, note }.
 */
function createDelhiveryShipment(order, amount) {
  const cfg = dlvConfig_();
  if (!dlvReady_(cfg)) return { awb: '', status: 'Not configured', note: 'Set DELHIVERY_TOKEN and DELHIVERY_PICKUP' };

  const c = order.customer || {};
  const isCod = order.paymentMethod !== 'Online';
  const qty = (order.items || []).reduce(function (n, it) { return n + (Number(it.quantity) || 0); }, 0) || 1;
  const desc = (order.items || []).map(function (it) { return it.name + ' x' + it.quantity; }).join(', ').slice(0, 200);
  const phone = String(c.phone || '').replace(/\D/g, '').slice(-10);

  const shipment = {
    name: String(c.name || '').slice(0, 60),
    add: String(c.address || '').replace(/[&#;%\\]/g, ' ').slice(0, 250),
    pin: String(c.pincode || ''),
    city: c.city || '',
    state: c.state || '',
    country: 'India',
    phone: phone,
    order: order.orderId,
    payment_mode: isCod ? 'COD' : 'Prepaid',
    cod_amount: isCod ? amount : 0,
    total_amount: amount,
    products_desc: desc,
    quantity: String(qty),
    weight: cfg.weightG,
    shipment_length: cfg.box.l,
    shipment_width: cfg.box.w,
    shipment_height: cfg.box.h,
    shipping_mode: 'Surface',
    address_type: 'home',
    seller_name: cfg.seller
  };
  const body = { shipments: [shipment], pickup_location: { name: cfg.pickup } };

  const res = UrlFetchApp.fetch(cfg.host + '/api/cmu/create.json', {
    method: 'post',
    headers: { Authorization: 'Token ' + cfg.token, Accept: 'application/json' },
    contentType: 'application/x-www-form-urlencoded',
    payload: 'format=json&data=' + encodeURIComponent(JSON.stringify(body)),
    muteHttpExceptions: true
  });
  const text = res.getContentText();
  let json = null;
  try { json = JSON.parse(text); } catch (e) {}
  const pkg = json && json.packages && json.packages[0];
  if (res.getResponseCode() === 200 && pkg && pkg.waybill && String(pkg.status).toLowerCase() === 'success') {
    return { awb: String(pkg.waybill), status: 'Booked (' + cfg.env + ')', note: '' };
  }
  const why = (pkg && pkg.remarks && [].concat(pkg.remarks).join('; ')) || (json && (json.rmk || json.error)) || text.slice(0, 300);
  console.error('Delhivery create failed', res.getResponseCode(), why);
  return { awb: '', status: 'Failed', note: String(why).slice(0, 300) };
}

// ── Orders sheet: extra shipping columns ─────────────────────────────────
const SHIP_HEADERS = ['AWB', 'Shipping Status', 'Shipping Note', 'Tracking Link', 'Verified Total'];

function ensureShippingHeaders_(sheet) {
  const first = 12; // after the 11 original order columns (A–K)
  const have = sheet.getRange(1, first, 1, SHIP_HEADERS.length).getValues()[0];
  if (have.join('|') !== SHIP_HEADERS.join('|')) sheet.getRange(1, first, 1, SHIP_HEADERS.length).setValues([SHIP_HEADERS]);
  return first;
}

function writeShipping_(sheet, row, ship, verifiedTotal) {
  const first = ensureShippingHeaders_(sheet);
  sheet.getRange(row, first, 1, SHIP_HEADERS.length).setValues([[
    ship.awb, ship.status, ship.note, dlvTrackingUrl(ship.awb), verifiedTotal
  ]]);
}

/**
 * Called from addOrder() after the row is saved. Never throws: a shipping
 * problem must not lose the order.
 */
function shipNewOrder(sheet, row, order, verifiedTotal) {
  let ship;
  try {
    const cfg = dlvConfig_();
    if (order.paymentMethod !== 'Online' && !cfg.autoShipCod) {
      ship = { awb: '', status: 'Awaiting confirmation', note: 'COD: use DevPooja → Ship selected order' };
    } else {
      ship = createDelhiveryShipment(order, verifiedTotal);
    }
  } catch (e) {
    ship = { awb: '', status: 'Failed', note: String(e).slice(0, 300) };
  }
  try { writeShipping_(sheet, row, ship, verifiedTotal); } catch (e) { console.error('writeShipping failed', e); }
  try { notifyOwner_(order, verifiedTotal, ship); } catch (e) { console.error('notifyOwner failed', e); }
  return ship;
}

function notifyOwner_(order, total, ship) {
  const cfg = dlvConfig_();
  if (!cfg.ownerEmail) return;
  const c = order.customer || {};
  const lines = [
    'New order ' + order.orderId + ' (' + order.paymentMethod + ')',
    'Total: Rs ' + total,
    '',
    c.name + ' · ' + c.phone + (c.email ? ' · ' + c.email : ''),
    order.deliveryAddress,
    '',
    (order.items || []).map(function (it) { return '- ' + it.name + ' x' + it.quantity; }).join('\n'),
    '',
    c.notes ? 'Notes: ' + c.notes + '\n' : '',
    'Delhivery: ' + ship.status + (ship.awb ? ' · AWB ' + ship.awb + ' · ' + dlvTrackingUrl(ship.awb) : '') + (ship.note ? ' · ' + ship.note : '')
  ];
  MailApp.sendEmail(cfg.ownerEmail, 'DevPooja order ' + order.orderId + ' · ' + ship.status, lines.join('\n'));
}

// ── Sheet menu: book a COD order (or retry a failed one) by hand ─────────
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('DevPooja')
    .addItem('Ship selected order to Delhivery', 'shipSelectedOrder')
    .addItem('Check Delhivery settings', 'checkDelhiverySettingsFromMenu')
    .addToUi();
}

function shipSelectedOrder() {
  const ui = SpreadsheetApp.getUi();
  const sheet = SpreadsheetApp.getActiveSheet();
  const row = sheet.getActiveRange().getRow();
  if (sheet.getName() !== 'Orders' || row < 2) { ui.alert('Select an order row on the Orders sheet first.'); return; }
  const first = ensureShippingHeaders_(sheet);
  const v = sheet.getRange(row, 1, 1, first + SHIP_HEADERS.length - 1).getValues()[0];
  if (v[first - 1]) { ui.alert('This order already has AWB ' + v[first - 1] + '.'); return; }

  // rebuild the order from the row (A–K) — address is "street, city, state - pin"
  const m = String(v[5]).match(/^(.*),\s*([^,]+),\s*([^,]+)\s*-\s*(\d{6})\s*$/);
  if (!m) { ui.alert('Could not read the address in column F. Expected "street, city, state - pincode".'); return; }
  const items = String(v[6]).split(' | ').map(function (s) {
    const mm = s.match(/^(.*) \((\d+)x₹([\d.]+)\)$/);
    return mm ? { name: mm[1], quantity: Number(mm[2]), price: Number(mm[3]) } : { name: s, quantity: 1, price: 0 };
  });
  const order = {
    orderId: v[0],
    customer: { name: v[2], phone: String(v[3]), email: v[4], address: m[1], city: m[2], state: m[3], pincode: m[4] },
    items: items,
    paymentMethod: v[8],
    deliveryAddress: v[5]
  };
  const total = Number(v[first + 3]) || Number(v[7]) || 0;
  if (ui.alert('Book ' + order.orderId + ' with Delhivery (' + order.paymentMethod + ', Rs ' + total + ')?', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  const ship = createDelhiveryShipment(order, total);
  writeShipping_(sheet, row, ship, total);
  ui.alert(ship.awb ? 'Booked. AWB ' + ship.awb : 'Not booked: ' + ship.status + ' — ' + ship.note);
}

function checkDelhiverySettings() {
  const cfg = dlvConfig_();
  const msg = [
    'Environment: ' + cfg.env,
    'Token: ' + (cfg.token ? 'set' : 'MISSING'),
    'Pickup location: ' + (cfg.pickup || 'MISSING'),
    'Seller: ' + cfg.seller,
    'Parcel: ' + cfg.weightG + ' g, ' + cfg.box.l + 'x' + cfg.box.w + 'x' + cfg.box.h + ' cm',
    'COD orders: ' + (cfg.autoShipCod ? 'booked automatically' : 'wait for manual confirmation'),
    'Owner email: ' + (cfg.ownerEmail || '(none)')
  ];
  if (cfg.token) {
    try { const r = checkPincode('411001'); msg.push('Test pincode 411001: ' + (r.error ? 'API error' : r.serviceable ? 'serviceable' : 'not serviceable')); }
    catch (e) { msg.push('Pincode test failed: ' + e); }
  }
  console.log(msg.join('\n'));   // run from the editor: see the Execution log
  return msg.join('\n');
}

/** Sheet menu version: shows the same report as a pop-up in the spreadsheet. */
function checkDelhiverySettingsFromMenu() {
  SpreadsheetApp.getUi().alert(checkDelhiverySettings());
}
