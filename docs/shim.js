/* מצפן משימות – שכבת חיבור לשרת Apps Script.
 * מחקה את window.claude.use("db"/"mcp") כך שאותו קוד אפליקציה רץ גם מחוץ ל־Claude.
 * פעיל רק ב־GitHub Pages, באפליקציית האנדרואיד או בהרצה מקומית. */
(function () {
  const host = location.hostname;
  const active = !!window.AndroidBridge || /github\.io$/.test(host) || host === "localhost" || host === "127.0.0.1" || location.protocol === "file:";
  if (!active || window.claude) return;

  const CFG = "mz.server", CACHE = "mz.cache", QUEUE = "mz.queue";
  const ls = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  function getCfg() {
    try { if (window.AndroidBridge) { const b = JSON.parse(AndroidBridge.getConfig() || "null"); if (b && b.url && b.token) return b; } } catch (e) {}
    const c = ls.get(CFG); return c && c.url && c.token ? c : null;
  }
  function setCfg(c) {
    ls.set(CFG, c);
    try { if (window.AndroidBridge) AndroidBridge.saveConfig(c.url, c.token); } catch (e) {}
  }
  async function api(op, body, cfg) {
    const c = cfg || getCfg();
    if (!c) throw { code: "not_configured", message: "השרת לא מוגדר" };
    let r;
    try {
      r = await fetch(c.url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(Object.assign({ token: c.token, op }, body || {})), redirect: "follow" });
    } catch (e) { throw { code: "server_unavailable", retryable: true, message: "אין חיבור לשרת" }; }
    if (r.status === 404 || r.status === 405 || r.status === 401 || r.status === 403) throw { code: "bad_url", message: "הכתובת אינה כתובת Web app פעילה (שגיאה " + r.status + "). העתק את ה־Web app URL מ־Deploy ← Manage deployments; היא צריכה להתחיל ב־https://script.google.com/macros/s/ ולהסתיים ב־/exec." };
    if (!r.ok) throw { code: "server_unavailable", retryable: true, message: "השרת החזיר " + r.status };
    let j; try { j = await r.json(); } catch (e) { throw { code: "upstream_error", message: "תשובה לא תקינה מהשרת. ודא שהכתובת מסתיימת ב־/exec ושהפריסה היא Web app." }; }
    if (!j.ok) {
      if (j.error === "unauthorized") throw { code: "unauthorized", message: "מפתח הגישה שגוי" };
      throw { code: "tool_error", message: j.error || "שגיאה בשרת" };
    }
    return j;
  }

  /* ---------- local store ---------- */
  const store = { cols: {}, loaded: false, listeners: new Set(), queue: ls.get(QUEUE) || [], flushing: false, lastSync: 0, error: null };
  function colMap(c) { return store.cols[c] || (store.cols[c] = new Map()); }
  function fromDocs(docs) { store.cols = {}; for (const d of docs) colMap(d.col).set(d.id, d.data); }
  function toDocs() { const out = []; for (const [c, m] of Object.entries(store.cols)) for (const [id, data] of m) out.push({ col: c, id, data }); return out; }
  const cached = ls.get(CACHE);
  if (cached && Array.isArray(cached.docs)) { fromDocs(cached.docs); store.lastSync = cached.ts || 0; }
  function persist() { ls.set(CACHE, { docs: toDocs(), ts: store.lastSync }); ls.set(QUEUE, store.queue); }
  const isObj = v => v && typeof v === "object" && !Array.isArray(v);
  function merge(a, b) { const o = Object.assign({}, a); for (const k of Object.keys(b)) { const v = b[k]; if (isObj(v) && v.__delete__ === true) delete o[k]; else if (isObj(v) && isObj(o[k])) o[k] = merge(o[k], v); else o[k] = v; } return o; }
  function applyLocal(op) {
    const m = colMap(op.col);
    if (op.op === "delete") m.delete(op.id);
    else if (op.op === "update") m.set(op.id, merge(m.get(op.id) || {}, op.data));
    else m.set(op.id, JSON.parse(JSON.stringify(op.data)));
  }
  function emit(fromCache) { for (const l of store.listeners) { try { l(fromCache); } catch (e) { console.error(e); } } syncBadge(); }

  let flushTimer = null;
  function schedule(ms) { clearTimeout(flushTimer); flushTimer = setTimeout(flush, ms == null ? 300 : ms); }
  async function flush() {
    if (store.flushing || !store.queue.length) return;
    store.flushing = true;
    const batch = store.queue.slice(0, 200);
    try {
      await api("write", { ops: batch });
      store.queue.splice(0, batch.length);
      store.error = null; persist();
      try { if (window.AndroidBridge) AndroidBridge.refreshWidget(); } catch (e) {}
    } catch (e) {
      store.error = e; schedule(e.code === "unauthorized" ? 60000 : 15000);
    } finally {
      store.flushing = false; syncBadge();
      if (store.queue.length && !store.error) schedule(50);
    }
  }
  function enqueue(op) {
    applyLocal(op); store.queue.push(op); persist(); emit(false); schedule();
    return Promise.resolve();
  }
  async function pull() {
    if (store.queue.length || store.flushing) return;
    try {
      const j = await api("all");
      if (store.queue.length) return;
      fromDocs(j.docs || []); store.lastSync = j.ts || Date.now(); store.loaded = true; store.error = null; persist(); emit(false);
    } catch (e) { store.error = e; if (!store.loaded) { store.loaded = true; } emit(!store.lastSync); }
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { flush(); pull(); } });
  window.addEventListener("online", () => { flush(); pull(); });
  setInterval(() => { if (!document.hidden) { if (store.queue.length) flush(); else pull(); } }, 60000);

  /* ---------- db facade (subset used by the app) ---------- */
  const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(15)), b => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("").slice(0, 20);
  const snapDoc = (id, d, fc) => ({ id, exists: !!d, data: () => d ? JSON.parse(JSON.stringify(d)) : undefined, metadata: { fromCache: fc, hasPendingWrites: store.queue.length > 0 } });
  function docRef(col, id) {
    return {
      id, path: col + "/" + id,
      get: async () => snapDoc(id, colMap(col).get(id), !store.loaded),
      set: data => enqueue({ op: "set", col, id, data }),
      update: data => enqueue({ op: "update", col, id, data }),
      delete: () => enqueue({ op: "delete", col, id }),
      onSnapshot(next) {
        const l = fc => next(snapDoc(id, colMap(col).get(id), fc));
        store.listeners.add(l); setTimeout(() => l(!store.loaded), 0);
        return () => store.listeners.delete(l);
      },
      collection: sub => colRef(col + "/" + id + "/" + sub)
    };
  }
  function colRef(col) {
    return {
      path: col,
      doc: id => docRef(col, id || rid()),
      add: async data => { const r = docRef(col, rid()); await r.set(data); return r; },
      onSnapshot(next) {
        const l = fc => { const docs = [...colMap(col)].map(([id, d]) => snapDoc(id, d, fc)); next({ docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: { fromCache: fc, hasPendingWrites: store.queue.length > 0 } }); };
        store.listeners.add(l); setTimeout(() => l(!store.loaded), 0);
        return () => store.listeners.delete(l);
      }
    };
  }
  const db = {
    collection: p => colRef(p),
    doc: p => { const i = p.lastIndexOf("/"); return docRef(p.slice(0, i), p.slice(i + 1)); }
  };
  const mcp = {
    async callTool(server, tool, input) { const j = await api("cal", { tool, input: input || {} }); return { payload: j.payload, content: [] }; },
    async listTools() { return { servers: [{ server: "Google Calendar", authStatus: "connected", tools: [] }] }; }
  };

  /* ---------- sync badge ---------- */
  function syncBadge() {
    let el = document.getElementById("mz-sync");
    if (!el) { if (!document.body) return; el = document.createElement("div"); el.id = "mz-sync"; document.body.appendChild(el); }
    const q = store.queue.length;
    if (store.error && store.error.code === "unauthorized") { el.textContent = "מפתח הגישה לשרת שגוי. עדכן אותו בהגדרות."; el.className = "bad"; }
    else if (q && store.error) { el.textContent = `${q} שינויים ממתינים לסנכרון (אין חיבור)`; el.className = "warn"; }
    else if (q) { el.textContent = "שומר…"; el.className = "busy"; }
    else { el.textContent = ""; el.className = ""; }
  }
  const css = document.createElement("style");
  css.textContent = `#mz-sync{position:fixed;bottom:10px;inset-inline-start:10px;z-index:40;font:600 .8rem Assistant,system-ui,sans-serif;border-radius:999px;padding:0}#mz-sync.busy,#mz-sync.warn,#mz-sync.bad{padding:4px 10px;box-shadow:0 1px 4px rgba(0,0,0,.2)}#mz-sync.busy{background:var(--soft,#eee);color:var(--muted,#555)}#mz-sync.warn{background:#a86d12;color:#fff}#mz-sync.bad{background:#b42318;color:#fff}
  .mz-setup{position:fixed;inset:0;z-index:50;background:var(--bg,#f2f4f1);color:var(--ink,#1b2520);overflow:auto;font-family:Assistant,system-ui,sans-serif}
  .mz-setup .in{max-width:520px;margin:0 auto;padding:28px 16px;display:grid;gap:14px}
  .mz-setup h1{font-family:"Secular One",Assistant,sans-serif;font-weight:400;margin:0}
  .mz-setup label{display:grid;gap:4px;font-weight:600}
  .mz-setup input{font:inherit;border:1px solid var(--line,#ccc);border-radius:8px;padding:10px;background:var(--surface,#fff);color:inherit;direction:ltr;text-align:left}
  .mz-setup button{font:inherit;font-weight:700;border:0;border-radius:8px;padding:11px;background:var(--accent,#2f6b4f);color:var(--accent-ink,#fff)}
  .mz-setup .err{color:#b42318;font-weight:600}.mz-setup ol{margin:0;padding-inline-start:20px;color:var(--muted,#555)}`;
  document.head.appendChild(css);

  /* ---------- setup screen ---------- */
  function showSetup(msg) {
    const c = getCfg() || {};
    const wrap = document.createElement("div");
    wrap.className = "mz-setup";
    wrap.innerHTML = `<div class="in"><h1>מצפן משימות</h1>
      <p>כדי להתחיל, חבר את האפליקציה לשרת שלך ב־Google (Apps Script).</p>
      <ol><li>בגיליון של מצפן, בתפריט <b>מצפן</b> ← <b>הצג מפתח גישה</b>.</li><li>את כתובת השרת מקבלים בפריסה (Deploy) כ־Web app; היא מסתיימת ב־<b>/exec</b>.</li></ol>
      <label for="mz-url">כתובת השרת<input id="mz-url" type="url" placeholder="https://script.google.com/macros/s/…/exec"></label>
      <label for="mz-token">מפתח גישה<input id="mz-token" type="text" autocomplete="off"></label>
      <div class="err" id="mz-err"></div>
      <button id="mz-go" type="button">בדוק והתחבר</button></div>`;
    document.body.appendChild(wrap);
    wrap.querySelector("#mz-url").value = c.url || "";
    wrap.querySelector("#mz-token").value = c.token || "";
    if (msg) wrap.querySelector("#mz-err").textContent = msg;
    wrap.querySelector("#mz-go").onclick = async () => {
      const url = wrap.querySelector("#mz-url").value.trim(), token = wrap.querySelector("#mz-token").value.trim();
      const err = wrap.querySelector("#mz-err");
      if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(url) && !/localhost|127\.0\.0\.1/.test(url)) { err.textContent = "הכתובת צריכה להיראות כך: https://script.google.com/macros/s/…/exec. מעתיקים אותה מ־Deploy ← Manage deployments ← Web app URL (לא את כתובת העורך)."; return; }
      err.textContent = "בודק…";
      try { await api("ping", {}, { url, token }); setCfg({ url, token }); ls.set(CACHE, null); location.reload(); }
      catch (e) { err.textContent = e.message || "החיבור נכשל"; }
    };
  }

  /* ---------- public helpers for the app ---------- */
  window.MZ = {
    standalone: true,
    isApp: !!window.AndroidBridge,
    appVersion() { try { return window.AndroidBridge ? AndroidBridge.appVersion() : null; } catch (e) { return null; } },
    checkUpdate() { try { AndroidBridge.checkUpdate(); } catch (e) {} },
    getCfg, setup: () => showSetup(),
    async importDocs(docs, onStep) {
      const ops = docs.filter(d => d && d.col && d.id && d.data).map(d => ({ op: "set", col: d.col, id: d.id, data: d.data }));
      for (let i = 0; i < ops.length; i += 150) { await api("write", { ops: ops.slice(i, i + 150) }); if (onStep) onStep(Math.min(i + 150, ops.length), ops.length); }
      store.queue = []; persist(); await pull(); return ops.length;
    },
    syncNow() { flush(); pull(); },
    media: {
      async upload(blob, name) {
        const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1] || ""); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
        try { return (await api("upload", { b64, mime: blob.type, name: name || "file" })).file; }
        catch (e) { throw oldServer(e); }
      },
      async get(id) {
        let j; try { j = await api("media", { id }); } catch (e) { throw oldServer(e); }
        const bin = atob(j.media.b64 || ""); const u = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        return new Blob([u], { type: j.media.mime || "application/octet-stream" });
      }
    }
  };
  function oldServer(e) {
    if (e && e.code === "tool_error" && /unknown op/.test(e.message || "")) return { code: "server_outdated", message: "צריך לעדכן את השרת (Code.gs גרסה 4) כדי לשמור תמונות, ציורים והקלטות." };
    return e;
  }

  window.claude = {
    async use(name) {
      if (!getCfg()) { if (name === "db") { const go = () => showSetup(); document.body ? go() : document.addEventListener("DOMContentLoaded", go); } return null; }
      if (name === "db") { if (!store.lastSync) await pull(); else { store.loaded = true; setTimeout(pull, 100); } schedule(0); return db; }
      if (name === "mcp") return mcp;
      return null;
    }
  };
})();
