/**
 * מצפן משימות – שרת (Google Apps Script)
 * נשמר בתוך Google Sheet. הנתונים בגיליון "docs", כל שורה היא מסמך JSON.
 * גרסה: ראה VERSION. לעדכון: מדביקים קוד חדש ← Deploy ← Manage deployments ← עריכה ← New version.
 */
const VERSION = 4;
const TZ = 'Asia/Jerusalem';
const SHEET = 'docs';

/* ---------- setup & helpers ---------- */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('מצפן')
    .addItem('הצג מפתח גישה', 'showToken')
    .addItem('צור מפתח גישה חדש', 'resetToken')
    .addToUi();
}
function showToken() {
  SpreadsheetApp.getUi().alert('מפתח הגישה של מצפן משימות:\n\n' + token_() + '\n\nהעתק אותו למסך החיבור באפליקציה.');
}
function resetToken() {
  PropertiesService.getScriptProperties().deleteProperty('TOKEN');
  showToken();
}
/** הרצה ראשונה מהעורך: יוצר את הגיליון ואת מפתח הגישה ומבקש הרשאות. */
function setup() {
  sheet_();
  Calendar.CalendarList.list({ maxResults: 1 });
  mediaFolder_();
  Logger.log('מפתח גישה: ' + token_());
}
function token_() {
  const p = PropertiesService.getScriptProperties();
  let t = p.getProperty('TOKEN');
  if (!t) { t = Utilities.getUuid().replace(/-/g, ''); p.setProperty('TOKEN', t); }
  return t;
}
function sheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(SHEET);
  if (!sh) {
    sh = ss.insertSheet(SHEET);
    sh.getRange(1, 1, 1, 4).setValues([['col', 'id', 'updatedAt', 'json']]);
    sh.setFrozenRows(1);
  }
  return sh;
}
function rows_() {
  const sh = sheet_();
  const n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, 4).getValues();
}
function listDocs_() {
  return rows_().filter(r => r[0] && r[1]).map(r => {
    let data = null;
    try { data = JSON.parse(r[3]); } catch (e) {}
    return { col: String(r[0]), id: String(r[1]), updatedAt: Number(r[2]) || 0, data: data };
  }).filter(d => d.data);
}
function isObj_(v) { return v && typeof v === 'object' && !Array.isArray(v); }
function merge_(a, b) {
  const out = Object.assign({}, a);
  Object.keys(b).forEach(k => {
    const v = b[k];
    if (isObj_(v) && v.__delete__ === true) delete out[k];
    else if (isObj_(v) && isObj_(out[k])) out[k] = merge_(out[k], v);
    else out[k] = v;
  });
  return out;
}
function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- web app entry ---------- */
function doGet(e) { return handle_(e && e.parameter || {}); }
function doPost(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents); } catch (x) {}
  return handle_(Object.assign({}, e && e.parameter || {}, body));
}
function handle_(p) {
  try {
    if (!p.token || p.token !== token_()) return out_({ ok: false, error: 'unauthorized' });
    switch (p.op) {
      case 'ping': return out_({ ok: true, version: VERSION, sheet: SpreadsheetApp.getActive().getName() });
      case 'all': return out_({ ok: true, docs: listDocs_(), ts: Date.now() });
      case 'write': return out_({ ok: true, results: write_(p.ops || []), ts: Date.now() });
      case 'cal': return out_({ ok: true, payload: cal_(p.tool, p.input || {}) });
      case 'widget': return out_({ ok: true, widget: widget_() });
      case 'upload': return out_({ ok: true, file: upload_(p) });
      case 'media': return out_({ ok: true, media: media_(p.id) });
      default: return out_({ ok: false, error: 'unknown op' });
    }
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  }
}

/* ---------- storage ---------- */
function write_(ops) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_();
    const old = rows_();
    const map = new Map();
    old.forEach(r => { if (r[0] && r[1]) map.set(r[0] + '|' + r[1], { col: String(r[0]), id: String(r[1]), t: r[2], json: r[3] }); });
    const now = Date.now();
    const results = [];
    ops.forEach(op => {
      const key = op.col + '|' + op.id;
      const cur = map.get(key);
      if (op.op === 'delete') { map.delete(key); results.push({ ok: true }); return; }
      let data = op.data || {};
      if (op.op === 'update' || op.op === 'merge') {
        let base = {};
        if (cur) { try { base = JSON.parse(cur.json); } catch (e) {} }
        data = merge_(base, data);
      }
      const json = JSON.stringify(data);
      if (json.length > 49000) { results.push({ ok: false, error: 'too large' }); return; }
      map.set(key, { col: op.col, id: op.id, t: now, json: json });
      results.push({ ok: true });
    });
    const vals = Array.from(map.values()).map(v => [v.col, v.id, v.t, v.json]);
    const maxRows = Math.max(old.length, vals.length);
    if (maxRows > 0) sh.getRange(2, 1, maxRows, 4).clearContent();
    if (vals.length) sh.getRange(2, 1, vals.length, 4).setValues(vals);
    return results;
  } finally {
    lock.releaseLock();
  }
}

/* ---------- media (photos, drawings, recordings) in a Drive folder ---------- */
const MEDIA_MAX = 15 * 1024 * 1024;
const MEDIA_TYPES = /^(image\/(jpeg|png|webp)|audio\/(webm|ogg|mp4|mpeg|aac|wav|x-m4a))(;.*)?$/;
function mediaFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('MEDIA_FOLDER');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {} }
  const f = DriveApp.createFolder('מצפן משימות – קבצים');
  props.setProperty('MEDIA_FOLDER', f.getId());
  return f;
}
function upload_(p) {
  const mime = String(p.mime || '');
  if (!MEDIA_TYPES.test(mime)) throw new Error('סוג קובץ לא נתמך: ' + mime);
  const bytes = Utilities.base64Decode(String(p.b64 || ''));
  if (!bytes.length) throw new Error('קובץ ריק');
  if (bytes.length > MEDIA_MAX) throw new Error('הקובץ גדול מדי');
  const name = String(p.name || 'file').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
  const file = mediaFolder_().createFile(Utilities.newBlob(bytes, mime.split(';')[0], name));
  return { id: file.getId(), size: bytes.length };
}
function media_(id) {
  const folderId = mediaFolder_().getId();
  const file = DriveApp.getFileById(String(id || ''));
  let inside = false;
  const parents = file.getParents();
  while (parents.hasNext()) { if (parents.next().getId() === folderId) { inside = true; break; } }
  if (!inside) throw new Error('הקובץ לא נמצא');
  const blob = file.getBlob();
  return { mime: blob.getContentType(), b64: Utilities.base64Encode(blob.getBytes()) };
}

/* ---------- calendar (same shapes as the Claude connector) ---------- */
function rfc_(s) {
  if (!s) return null;
  if (/[zZ]$|[+-]\d\d:\d\d$/.test(s)) return new Date(s).toISOString();
  return Utilities.parseDate(String(s).slice(0, 19), TZ, "yyyy-MM-dd'T'HH:mm:ss").toISOString();
}
function cal_(tool, input) {
  const calId = input.calendarId || 'primary';
  switch (tool) {
    case 'list_calendars': {
      const r = Calendar.CalendarList.list({ maxResults: 250 });
      return { calendars: (r.items || []).map(c => ({ id: c.id, summary: c.summaryOverride || c.summary, primary: !!c.primary })) };
    }
    case 'list_events': {
      const q = { singleEvents: true, orderBy: 'startTime', maxResults: Math.min(input.pageSize || 250, 250) };
      if (input.startTime) q.timeMin = rfc_(input.startTime);
      if (input.endTime) q.timeMax = rfc_(input.endTime);
      if (input.pageToken) q.pageToken = input.pageToken;
      const r = Calendar.Events.list(calId, q);
      return { events: r.items || [], nextPageToken: r.nextPageToken || null };
    }
    case 'create_event': {
      const ev = {
        summary: input.summary,
        description: input.description || '',
        start: { dateTime: rfc_(input.startTime), timeZone: TZ },
        end: { dateTime: rfc_(input.endTime), timeZone: TZ }
      };
      if (Array.isArray(input.overrideReminders)) ev.reminders = { useDefault: false, overrides: input.overrideReminders };
      const r = Calendar.Events.insert(ev, calId);
      return { id: r.id, htmlLink: r.htmlLink };
    }
    case 'delete_event': {
      Calendar.Events.remove(calId, input.eventId);
      return {};
    }
    default: throw new Error('unknown calendar tool: ' + tool);
  }
}

/* ---------- widget summary ---------- */
function widget_() {
  const docs = listDocs_();
  // The app pushes a ready summary (respects deferred tasks etc.); use it when present.
  const pushed = docs.find(d => d.col === 'config' && d.id === 'widget');
  if (pushed && pushed.data && Array.isArray(pushed.data.items)) {
    return Object.assign({}, pushed.data, { updated: Date.now() });
  }
  const tasks = docs.filter(d => d.col === 'tasks').map(d => Object.assign({ id: d.id }, d.data));
  const settingsDoc = docs.find(d => d.col === 'config' && d.id === 'settings');
  const cats = {};
  ((settingsDoc && settingsDoc.data.categories) || []).forEach(c => { cats[c.id] = c; });
  const byId = {};
  tasks.forEach(t => { byId[t.id] = t; });
  const todayS = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const snoozed = t => { let x = t, g = 0; while (x && g++ < 20) { if (x.snoozeUntil && x.snoozeUntil > todayS) return true; x = x.parentId ? byId[x.parentId] : null; } return false; };
  const open = tasks.filter(t => t.status !== 'done' && !snoozed(t));
  const hasOpenKids = {};
  open.forEach(t => { if (t.parentId) hasOpenKids[t.parentId] = true; });
  const now = Date.now();
  const todayStr = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const dayEnd = Utilities.parseDate(todayStr + ' 23:59:59', TZ, 'yyyy-MM-dd HH:mm:ss').getTime();
  const crumb = t => { const p = t.parentId && byId[t.parentId]; return p ? p.title : ''; };
  const color = t => { const c = cats[t.category]; return c ? c.color : '#78837d'; };
  const hhmm = ms => Utilities.formatDate(new Date(ms), TZ, 'HH:mm');
  const items = [], seen = {};
  const push = (t, tag, kind) => {
    if (seen[t.id] || items.length >= 12) return;
    seen[t.id] = true;
    items.push({ id: t.id, title: t.title, crumb: crumb(t), color: color(t), tag: tag, kind: kind });
  };
  let pending = 0;
  open.forEach(t => (t.slots || []).forEach(s => { if (!s.outcome && s.end <= now) { pending++; push(t, 'לדווח', 'pending'); } }));
  const today = [];
  open.forEach(t => (t.slots || []).forEach(s => { if (!s.outcome && s.end > now && s.start <= dayEnd) today.push({ t: t, s: s }); }));
  today.sort((a, b) => a.s.start - b.s.start).forEach(x => push(x.t, 'היום ' + hhmm(x.s.start), 'today'));
  const leaves = open.filter(t => !hasOpenKids[t.id]).sort((a, b) => (a.order || 0) - (b.order || 0));
  const late = t => t.deadline && t.deadline < todayStr;
  leaves.filter(late).forEach(t => push(t, 'עבר מועד', 'late'));
  const q1 = leaves.filter(t => t.urgent && t.important);
  q1.forEach(t => push(t, 'דחוף וחשוב', 'q1'));
  leaves.filter(t => t.important && !t.urgent).forEach(t => push(t, 'חשוב', 'q2'));
  return { items: items, counts: { open: open.length, pending: pending, q1: q1.length }, updated: now };
}
