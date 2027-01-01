// DevPooja - Admin backend (Apps Script)
//
// Add this as another file ("Admin.gs") in the same Apps Script project as
// Code.gs. Every admin action (add / update / delete product, upload image,
// list orders, change order status) must carry the Google ID token of a
// signed-in admin; the token is verified here, on the server.
//
// Script Properties (Project Settings → Script Properties)
//   ADMIN_CLIENT_ID        (required) the OAuth client ID from js/config.js → ADMIN_AUTH_CONFIG.clientId
//   ADMIN_EMAILS           (required) comma-separated admin Google emails
//   IMGBB_API_KEY          (optional) ImgBB key; photos then upload through the backend
//   ORDERS_SPREADSHEET_ID  (optional) a separate, private spreadsheet for the Orders tab

const ADMIN_ACTIONS = ['add', 'update', 'delete', 'uploadImage', 'listProducts', 'listOrders', 'updateOrderStatus', 'whoami'];
const DEFAULT_ORDERS_SPREADSHEET_ID = '1A4s3oVEamoZJxE-lDl9mDuT2iZhrQTueWu2VtrWwro8';
const ORDER_STATUSES = ['Pending', 'Paid', 'Confirmed', 'Shipped', 'Delivered', 'Cancelled'];

/**
 * Verify a Google ID token and that it belongs to an admin.
 * Throws 'AUTH_REQUIRED' / 'AUTH_EXPIRED' / 'AUTH_DENIED' / 'AUTH_NOT_CONFIGURED'.
 */
function verifyAdmin_(idToken) {
  const props = PropertiesService.getScriptProperties();
  const clientId = props.getProperty('ADMIN_CLIENT_ID');
  const emails = String(props.getProperty('ADMIN_EMAILS') || '')
    .split(',').map(function (e) { return e.trim().toLowerCase(); }).filter(String);
  if (!clientId || !emails.length) throw new Error('AUTH_NOT_CONFIGURED: set ADMIN_CLIENT_ID and ADMIN_EMAILS in Script Properties');
  if (!idToken) throw new Error('AUTH_REQUIRED');

  const cache = CacheService.getScriptCache();
  const key = 'adm:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idToken));
  const hit = cache.get(key);
  if (hit) return hit;

  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('AUTH_EXPIRED');
  const info = JSON.parse(res.getContentText());
  const email = String(info.email || '').toLowerCase();
  if (info.aud !== clientId) throw new Error('AUTH_DENIED: token is for another app');
  if (String(info.email_verified) !== 'true' || emails.indexOf(email) === -1) throw new Error('AUTH_DENIED: ' + email + ' is not an admin');

  const ttl = Math.min(21600, Math.max(0, Number(info.exp) - Math.floor(Date.now() / 1000) - 30));
  if (ttl > 0) cache.put(key, email, ttl);
  return email;
}

function getOrdersSpreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('ORDERS_SPREADSHEET_ID') || DEFAULT_ORDERS_SPREADSHEET_ID;
  return SpreadsheetApp.openById(id);
}

/** Upload a base64 image to ImgBB with the key kept in Script Properties. */
function uploadImage(data) {
  const key = PropertiesService.getScriptProperties().getProperty('IMGBB_API_KEY');
  if (!key) throw new Error('IMGBB_NOT_CONFIGURED');
  const b64 = String(data && data.base64 || '').replace(/^data:[^,]+,/, '');
  if (!b64) throw new Error('No image data');
  if (b64.length > 14 * 1024 * 1024) throw new Error('Image too large');
  const res = UrlFetchApp.fetch('https://api.imgbb.com/1/upload', {
    method: 'post',
    payload: { key: key, image: b64, name: String(data.name || 'product').replace(/[^\w\-]+/g, '-').slice(0, 60) },
    muteHttpExceptions: true
  });
  const json = JSON.parse(res.getContentText() || '{}');
  if (!json.success) throw new Error('ImgBB upload failed: ' + ((json.error && json.error.message) || res.getResponseCode()));
  return { url: json.data.url, thumb: (json.data.thumb && json.data.thumb.url) || json.data.url };
}

/** Fresh product rows straight from the sheet (no public API / cache). */
function listProducts() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  const values = sheet.getDataRange().getValues().slice(DATA_START_ROW - 1);
  return values.filter(function (r) { return r[COLUMNS.ID] !== '' && r[COLUMNS.NAME] !== ''; }).map(function (r) {
    return {
      id: Number(r[COLUMNS.ID]) || String(r[COLUMNS.ID]),
      name: String(r[COLUMNS.NAME]),
      category: String(r[COLUMNS.CATEGORY]),
      price: Number(r[COLUMNS.PRICE]) || 0,
      image: String(r[COLUMNS.IMAGE] || ''),
      description: String(r[COLUMNS.DESCRIPTION] || ''),
      features: String(r[COLUMNS.FEATURES] || '').split('|').map(function (f) { return f.trim(); }).filter(String),
      quantity: parseInt(r[COLUMNS.QUANTITY], 10) || 0,
      featured: r[COLUMNS.FEATURED] === true || String(r[COLUMNS.FEATURED]).toUpperCase() === 'TRUE',
      image2: String(r[COLUMNS.IMAGE2] || ''),
      image3: String(r[COLUMNS.IMAGE3] || ''),
      image4: String(r[COLUMNS.IMAGE4] || ''),
      image5: String(r[COLUMNS.IMAGE5] || ''),
      variant_group: String(r[COLUMNS.VARIANT_GROUP] || ''),
      variant_label: String(r[COLUMNS.VARIANT_LABEL] || ''),
      mrp: Number(r[COLUMNS.MRP]) || 0
    };
  });
}

/** All orders, newest first, including Delhivery columns when present. */
function listOrders() {
  const sheet = getOrdersSpreadsheet_().getSheetByName('Orders');
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, Math.max(11, sheet.getLastColumn())).getValues();
  return values.map(function (r, i) {
    return {
      row: i + 2,
      id: String(r[0]),
      date: r[1] instanceof Date ? r[1].toISOString() : String(r[1]),
      customerName: String(r[2]),
      phone: String(r[3]),
      email: String(r[4]),
      address: String(r[5]),
      items: String(r[6]),
      total: Number(r[7]) || 0,
      paymentMethod: String(r[8]),
      paymentId: String(r[9]),
      status: String(r[10] || 'Pending'),
      awb: String(r[11] || ''),
      shippingStatus: String(r[12] || ''),
      shippingNote: String(r[13] || ''),
      trackingUrl: String(r[14] || '')
    };
  }).filter(function (o) { return o.id; }).reverse();
}

function updateOrderStatus(data) {
  const status = String(data && data.status || '');
  if (ORDER_STATUSES.indexOf(status) === -1) throw new Error('Unknown status: ' + status);
  const sheet = getOrdersSpreadsheet_().getSheetByName('Orders');
  const row = Number(data.row);
  if (!sheet || !(row >= 2) || row > sheet.getLastRow()) throw new Error('Order row not found');
  if (String(sheet.getRange(row, 1).getValue()) !== String(data.id)) throw new Error('Order list changed; reload and try again');
  sheet.getRange(row, 11).setValue(status);
  return { id: data.id, status: status };
}

/** Run once from the editor after setting the properties. */
function checkAdminSettings() {
  const p = PropertiesService.getScriptProperties();
  const lines = [
    'ADMIN_CLIENT_ID: ' + (p.getProperty('ADMIN_CLIENT_ID') ? 'set' : 'MISSING'),
    'ADMIN_EMAILS: ' + (p.getProperty('ADMIN_EMAILS') || 'MISSING'),
    'IMGBB_API_KEY: ' + (p.getProperty('IMGBB_API_KEY') ? 'set' : 'not set (admins paste the key in Settings)'),
    'Orders spreadsheet: ' + getOrdersSpreadsheet_().getName()
  ];
  console.log(lines.join('\n'));
  return lines.join('\n');
}
