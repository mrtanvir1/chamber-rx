/* ============================================================
   license.js — লগইন + অনুমোদন (লাইসেন্স) সিস্টেম
   Firebase Authentication ও Firestore-এর REST API সরাসরি ব্যবহার করে,
   তাই আলাদা কোনো লাইব্রেরি লাগে না এবং অ্যাপ অফলাইনেও খোলে।
   ============================================================ */
(function () {
  'use strict';
  const cfg = () => window.FB || {};
  const SESSION_KEY = 'cp_session';
  const LICENSE_KEY = 'cp_license';
  const DAY = 864e5;

  /* ---------- ছোট সাহায্যকারী ---------- */
  const BN = '০১২৩৪৫৬৭৮৯';
  const bn = (s) => String(s).replace(/\d/g, (d) => BN[d]);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDate = (ms) => { if (!ms) return '—'; const d = new Date(ms); return bn(String(d.getDate()).padStart(2, '0') + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + d.getFullYear()); };
  const lsGet = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } };
  const lsDel = (k) => { try { localStorage.removeItem(k); } catch (e) { } };
  const devName = () => ((navigator.userAgent.match(/\(([^)]+)\)/) || [])[1] || 'unknown').slice(0, 70);

  class NetErr extends Error { }
  class AuthErr extends Error { constructor(code, msg) { super(msg || code); this.code = code; } }

  const base = {
    auth: () => cfg().authBase || 'https://identitytoolkit.googleapis.com/v1',
    tok: () => cfg().tokenBase || 'https://securetoken.googleapis.com/v1',
    fs: () => cfg().fsBase || ('https://firestore.googleapis.com/v1/projects/' + cfg().projectId + '/databases/(default)/documents')
  };

  async function req(url, opt, ms) {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), ms || 9000);
    try { return await fetch(url, Object.assign({}, opt, { signal: c.signal })); }
    catch (e) { throw new NetErr('network'); }
    finally { clearTimeout(t); }
  }

  /* ---------- Firebase Auth (REST) ---------- */
  async function authCall(method, body) {
    const r = await req(base.auth() + '/accounts:' + method + '?key=' + encodeURIComponent(cfg().apiKey), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const code = ((j.error && j.error.message) || 'ERROR').split(' ')[0];
      if (r.status >= 500) throw new NetErr(code);
      throw new AuthErr(code);
    }
    return j;
  }
  const signUp = (email, password) => authCall('signUp', { email, password, returnSecureToken: true });
  const signIn = (email, password) => authCall('signInWithPassword', { email, password, returnSecureToken: true });
  const resetPw = (email) => authCall('sendOobCode', { requestType: 'PASSWORD_RESET', email });
  async function refresh(rt) {
    const r = await req(base.tok() + '/token?key=' + encodeURIComponent(cfg().apiKey), {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(rt)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status >= 500) throw new NetErr('srv');
      throw new AuthErr((j.error && j.error.message) || 'TOKEN');
    }
    return { idToken: j.id_token, refreshToken: j.refresh_token, uid: j.user_id };
  }

  /* ---------- Firestore (REST) ---------- */
  const enc = (v) => v === null || v === undefined ? { nullValue: null }
    : typeof v === 'number' ? { integerValue: String(Math.round(v)) }
      : typeof v === 'boolean' ? { booleanValue: v } : { stringValue: String(v) };
  const dec = (v) => 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue)
    : 'booleanValue' in v ? v.booleanValue : 'doubleValue' in v ? v.doubleValue : null;
  const toFields = (o) => { const f = {}; Object.keys(o).forEach((k) => { f[k] = enc(o[k]); }); return { fields: f }; };
  const fromDoc = (d) => { const o = { _id: d.name.split('/').pop() }; Object.keys(d.fields || {}).forEach((k) => { o[k] = dec(d.fields[k]); }); return o; };

  async function fsCall(method, path, tok, body, qs) {
    const r = await req(base.fs() + '/' + path + (qs || ''), {
      method, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined
    });
    if (r.status === 404) return null;
    if (r.status === 401 || r.status === 403) throw new AuthErr('PERMISSION', String(r.status));
    if (r.status >= 500) throw new NetErr('srv');
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.error && j.error.message) || ('HTTP ' + r.status));
    return j;
  }
  const getDoc = async (path, tok) => { const j = await fsCall('GET', path, tok); return j ? fromDoc(j) : null; };
  const createDoc = (path, obj, tok) => fsCall('PATCH', path, tok, toFields(obj), '?currentDocument.exists=false');
  const updateDoc = (path, obj, tok) => fsCall('PATCH', path, tok, toFields(obj), '?' + Object.keys(obj).map((k) => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&'));
  const deleteDoc = (path, tok) => fsCall('DELETE', path, tok);
  async function listDocs(col, tok) {
    let out = [], token = '';
    do {
      const j = await fsCall('GET', col, tok, null, '?pageSize=300' + (token ? '&pageToken=' + encodeURIComponent(token) : ''));
      if (!j) break;
      (j.documents || []).forEach((d) => out.push(fromDoc(d)));
      token = j.nextPageToken || '';
    } while (token);
    return out;
  }

  const ERR_BN = {
    EMAIL_EXISTS: 'এই ইমেইলে আগেই অ্যাকাউন্ট খোলা আছে। লগইন করুন।',
    INVALID_LOGIN_CREDENTIALS: 'ইমেইল বা পাসওয়ার্ড ভুল।', INVALID_PASSWORD: 'ইমেইল বা পাসওয়ার্ড ভুল।', EMAIL_NOT_FOUND: 'ইমেইল বা পাসওয়ার্ড ভুল।',
    WEAK_PASSWORD: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।', INVALID_EMAIL: 'ইমেইল ঠিকভাবে লিখুন।', MISSING_PASSWORD: 'পাসওয়ার্ড লিখুন।',
    TOO_MANY_ATTEMPTS_TRY_LATER: 'অনেকবার চেষ্টা হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।', USER_DISABLED: 'এই অ্যাকাউন্ট বন্ধ করা হয়েছে।',
    OPERATION_NOT_ALLOWED: 'Firebase-এ Email/Password লগইন চালু করা হয়নি (README দেখুন)।', API_KEY_INVALID: 'firebase-config.js এর apiKey ভুল।', CONFIGURATION_NOT_FOUND: 'Firebase-এ Authentication চালু করা হয়নি।'
  };
  const errText = (e) => e instanceof NetErr ? 'ইন্টারনেট সংযোগ পাওয়া যায়নি। নেট চালু করে আবার চেষ্টা করুন।'
    : (ERR_BN[e.code] || ('সমস্যা হয়েছে: ' + (e.code || e.message)));

  /* ---------- সবার জন্য খোলা API (admin.html ও এখানে ব্যবহৃত) ---------- */
  window.FBX = { NetErr, AuthErr, signUp, signIn, signIn_: signIn, resetPw, refresh, getDoc, createDoc, updateDoc, deleteDoc, listDocs, errText, bn, esc, fmtDate, lsGet, lsSet, lsDel, devName, DAY };

  /* ============================================================
     Gate — অ্যাপ খোলার আগের লগইন/অনুমোদন পর্দা
     ============================================================ */
  const CSS = `
  #gate{position:fixed;inset:0;z-index:9999;background:var(--bg,#eef2f4);color:var(--ink,#14232b);overflow:auto;font-family:var(--font,system-ui,sans-serif);padding:max(16px,env(safe-area-inset-top,0px)) max(16px,env(safe-area-inset-right,0px)) 24px max(16px,env(safe-area-inset-left,0px));display:none}
  #gate.on{display:block}
  #gate .gw{max-width:420px;margin:4vh auto 0}
  #gate h1{font-size:22px;margin:0 0 4px;color:var(--accent,#0b6e6a)}
  #gate p.s{margin:0 0 14px;color:var(--muted,#5c6f79)}
  #gate .gc{background:var(--surface,#fff);border:1px solid var(--line,#d5dee3);border-radius:10px;padding:16px}
  #gate label{display:block;font-size:13px;font-weight:600;color:var(--muted,#5c6f79);margin:10px 0 3px}
  #gate input{width:100%;padding:11px 12px;border:1px solid var(--line,#d5dee3);border-radius:8px;background:var(--surface,#fff);color:inherit;font:inherit}
  #gate input:focus,#gate button:focus-visible{outline:2px solid var(--accent,#0b6e6a);outline-offset:1px}
  #gate .gb{margin-top:14px;width:100%;padding:12px;border:0;border-radius:8px;font:inherit;font-weight:700;background:var(--accent,#0b6e6a);color:var(--accent-ink,#fff);cursor:pointer}
  #gate .gb.sec{background:var(--surface,#fff);color:inherit;border:1px solid var(--line,#d5dee3)}
  #gate .tabs{display:flex;gap:6px;margin-bottom:6px}
  #gate .tabs button{flex:1;padding:10px;border:1px solid var(--line,#d5dee3);background:var(--surface,#fff);color:inherit;border-radius:8px;font:inherit;font-weight:600;cursor:pointer}
  #gate .tabs button.on{background:var(--accent,#0b6e6a);color:var(--accent-ink,#fff);border-color:var(--accent,#0b6e6a)}
  #gate .err{background:#fde8e6;color:#9b1c10;border-radius:8px;padding:9px 12px;margin-top:12px;font-size:14px}
  #gate .ok{background:#e1f5e7;color:#14602c;border-radius:8px;padding:9px 12px;margin-top:12px;font-size:14px}
  #gate .lk{background:none;border:0;color:var(--accent,#0b6e6a);padding:8px 0 0;font:inherit;cursor:pointer;text-decoration:underline}
  #gate .big{font-size:40px;line-height:1;margin:2px 0 8px}
  #gate code{background:var(--bg,#eef2f4);padding:2px 6px;border-radius:5px;font-size:12px;word-break:break-all}
  `;

  const Gate = {
    session: null, lic: null, offline: false, ready: false, onReady: null,

    enabled() {
      const c = cfg();
      return !!(c.apiKey && c.projectId && !/PASTE|YOUR_/i.test(c.apiKey + c.projectId));
    },
    el() {
      let g = document.getElementById('gate');
      if (!g) {
        const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
        g = document.createElement('div'); g.id = 'gate'; document.body.appendChild(g);
      }
      return g;
    },
    show(html) { const g = this.el(); g.innerHTML = '<div class="gw">' + html + '</div>'; g.classList.add('on'); g.scrollTop = 0; },
    hide() { const g = document.getElementById('gate'); if (g) { g.classList.remove('on'); g.innerHTML = ''; } },
    title() { return esc(cfg().appName || 'চেম্বার প্রেসক্রিপশন'); },
    contact() { const c = cfg().supportContact; return c ? '<p class="s" style="margin-top:12px">অনুমোদন বা সহায়তার জন্য যোগাযোগ: <b>' + esc(c) + '</b></p>' : ''; },

    /* ---------- শুরু ---------- */
    async start(onReady) {
      this.onReady = onReady;
      if (!this.enabled()) { onReady(null); return; }
      const s = lsGet(SESSION_KEY);
      if (!s || !s.refreshToken) { this.showAuth(); return; }
      this.session = s;
      await this.check();
    },

    /* ---------- লগইন / নতুন অ্যাকাউন্ট ---------- */
    showAuth(msg, tab) {
      tab = tab || 'login';
      const reg = tab === 'reg';
      this.show(`<h1>${this.title()}</h1><p class="s">${reg ? 'নতুন অ্যাকাউন্ট খুলুন। অ্যাডমিন অনুমোদন দিলে অ্যাপ চালু হবে।' : 'আপনার অ্যাকাউন্টে লগইন করুন।'}</p>
      <div class="gc"><div class="tabs"><button data-g="tab-login" class="${reg ? '' : 'on'}">লগইন</button><button data-g="tab-reg" class="${reg ? 'on' : ''}">নতুন অ্যাকাউন্ট</button></div>
      <form id="gform" novalidate>
      ${reg ? '<label for="g_name">আপনার নাম</label><input id="g_name" autocomplete="name"><label for="g_clinic">চেম্বার / প্র্যাকটিসের নাম</label><input id="g_clinic"><label for="g_phone">মোবাইল নম্বর</label><input id="g_phone" inputmode="tel" autocomplete="tel">' : ''}
      <label for="g_email">ইমেইল</label><input id="g_email" type="email" autocomplete="email" inputmode="email">
      <label for="g_pass">পাসওয়ার্ড${reg ? ' (কমপক্ষে ৬ অক্ষর)' : ''}</label><input id="g_pass" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}">
      <div id="g_msg">${msg ? '<div class="err">' + esc(msg) + '</div>' : ''}</div>
      <button class="gb" type="submit">${reg ? 'অ্যাকাউন্ট খুলুন' : 'লগইন'}</button></form>
      ${reg ? '' : '<button class="lk" data-g="forgot">পাসওয়ার্ড ভুলে গেছেন?</button>'}</div>${this.contact()}`);
      const g = this.el();
      g.querySelectorAll('[data-g]').forEach((b) => b.addEventListener('click', () => {
        const a = b.dataset.g;
        if (a === 'tab-login') this.showAuth('', 'login');
        else if (a === 'tab-reg') this.showAuth('', 'reg');
        else if (a === 'forgot') this.forgot();
      }));
      g.querySelector('#gform').addEventListener('submit', (e) => { e.preventDefault(); reg ? this.doRegister() : this.doLogin(); });
    },
    setMsg(t, ok) { const m = document.getElementById('g_msg'); if (m) m.innerHTML = t ? '<div class="' + (ok ? 'ok' : 'err') + '">' + esc(t) + '</div>' : ''; },
    busy(on) { const b = document.querySelector('#gform .gb'); if (b) { b.disabled = on; b.style.opacity = on ? .6 : 1; } },
    val(id) { const e = document.getElementById(id); return e ? e.value.trim() : ''; },

    async doLogin() {
      const email = this.val('g_email'), pass = document.getElementById('g_pass').value;
      if (!email || !pass) { this.setMsg('ইমেইল ও পাসওয়ার্ড দিন।'); return; }
      this.busy(true); this.setMsg('');
      try {
        const r = await signIn(email, pass);
        this.session = { uid: r.localId, email: r.email || email, refreshToken: r.refreshToken };
        lsSet(SESSION_KEY, this.session);
        await this.check();
      } catch (e) { this.busy(false); this.setMsg(errText(e)); }
    },
    async doRegister() {
      const name = this.val('g_name'), clinic = this.val('g_clinic'), phone = this.val('g_phone'), email = this.val('g_email'), pass = document.getElementById('g_pass').value;
      if (!name || !phone || !email || pass.length < 6) { this.setMsg('নাম, মোবাইল, ইমেইল ও কমপক্ষে ৬ অক্ষরের পাসওয়ার্ড দিন।'); return; }
      this.busy(true); this.setMsg('');
      try {
        const r = await signUp(email, pass);
        this.session = { uid: r.localId, email: r.email || email, refreshToken: r.refreshToken, profile: { name, clinic, phone } };
        lsSet(SESSION_KEY, this.session);
        await this.check();
      } catch (e) { this.busy(false); this.setMsg(errText(e)); }
    },
    async forgot() {
      const email = this.val('g_email');
      if (!email) { this.setMsg('আগে ওপরে ইমেইল লিখুন, তারপর এই বাটন চাপুন।'); return; }
      try { await resetPw(email); this.setMsg('পাসওয়ার্ড বদলানোর লিংক ইমেইলে পাঠানো হয়েছে (স্প্যাম ফোল্ডারও দেখুন)।', true); }
      catch (e) { this.setMsg(errText(e)); }
    },

    /* ---------- লাইসেন্স যাচাই ---------- */
    async check() {
      const s = this.session;
      this.show(`<h1>${this.title()}</h1><p class="s">যাচাই করা হচ্ছে…</p>`);
      let tok, lic;
      try {
        const t = await refresh(s.refreshToken);
        s.refreshToken = t.refreshToken; lsSet(SESSION_KEY, s); tok = t.idToken;
        lic = await getDoc('users/' + s.uid, tok);
        if (!lic) lic = await this.ensureProfile(s, tok);
        else updateDoc('users/' + s.uid, { lastSeen: Date.now(), device: devName(), appVersion: String(cfg().appVersion || '1') }, tok).catch(() => { });
      } catch (e) {
        if (e instanceof NetErr) { this.offlineCheck(); return; }
        if (e instanceof AuthErr && e.code === 'PERMISSION') {
          this.showLocked('সার্ভারে আপনার রেজিস্ট্রেশন সংরক্ষণ করা যায়নি (অনুমতি নেই, কোড ' + (e.message === 'PERMISSION' ? '403' : e.message) + '). অ্যাডমিনকে জানান: Firebase এর Firestore Rules ঠিকভাবে Publish করা আছে কিনা দেখতে হবে।');
          return;
        }
        if (e instanceof AuthErr) { this.logoutLocal(); this.showAuth('লগইনের মেয়াদ শেষ বা অ্যাকাউন্টে সমস্যা — আবার লগইন করুন।'); return; }
        this.showLocked('যাচাই করতে সমস্যা হয়েছে: ' + e.message); return;
      }
      this.apply(lic);
    },
    async ensureProfile(s, tok) {
      const p = s.profile || {}, now = Date.now();
      const doc = { email: s.email, name: p.name || (s.email || '').split('@')[0], phone: p.phone || '', clinic: p.clinic || '', status: 'pending', createdAt: now, lastSeen: now, expiresAt: 0, note: '', device: devName(), appVersion: String(cfg().appVersion || '1') };
      try { await createDoc('users/' + s.uid, doc, tok); }
      catch (e) { if (e instanceof NetErr || e instanceof AuthErr) throw e; const again = await getDoc('users/' + s.uid, tok); if (again) return again; throw e; }
      return doc;
    },
    state(lic) {
      const exp = Number(lic.expiresAt || 0);
      if (lic.status === 'approved' && exp && exp < Date.now()) return 'expired';
      return lic.status || 'pending';
    },
    apply(lic) {
      const st = this.state(lic), now = Date.now();
      const rec = { uid: this.session.uid, status: st, expiresAt: Number(lic.expiresAt || 0), checkedAt: now, lastRun: now, name: lic.name, email: lic.email, clinic: lic.clinic };
      lsSet(LICENSE_KEY, rec); this.lic = rec; this.offline = false;
      if (st === 'approved') this.launch();
      else this.showStatus(st, lic);
    },
    offlineCheck() {
      const rec = lsGet(LICENSE_KEY), now = Date.now(), grace = Number(cfg().graceDays || 7);
      if (!rec || rec.uid !== this.session.uid || rec.status !== 'approved') { this.showLocked('এই ডিভাইসে প্রথমবার চালু করতে ইন্টারনেট লাগবে। নেট চালু করে আবার চেষ্টা করুন।'); return; }
      if (rec.expiresAt && rec.expiresAt < now) { this.showStatus('expired', rec); return; }
      if (now < (rec.lastRun || 0) - 10 * 60e3) { this.showLocked('ফোনের তারিখ-সময় ঠিক নেই। সঠিক সময় দিয়ে নেট চালু করে আবার চেষ্টা করুন।'); return; }
      if ((now - rec.checkedAt) > grace * DAY) { this.showLocked('অনেকদিন অনলাইনে যাচাই হয়নি (' + bn(grace) + ' দিনের বেশি)। একবার ইন্টারনেট চালু করে অ্যাপ খুলুন।'); return; }
      rec.lastRun = now; lsSet(LICENSE_KEY, rec); this.lic = rec; this.offline = true; this.launch();
    },
    launch() {
      if (this.ready) { this.hide(); return; }
      this.ready = true; this.hide();
      window.__UID = this.session.uid;
      this.onReady(this.session.uid);
      /* চালু থাকা অবস্থায় মাঝে মাঝে আবার যাচাই: ব্লক হলে সঙ্গে সঙ্গে বন্ধ */
      const silent = async () => {
        if (!navigator.onLine) return;
        try {
          const t = await refresh(this.session.refreshToken); this.session.refreshToken = t.refreshToken; lsSet(SESSION_KEY, this.session);
          const lic = await getDoc('users/' + this.session.uid, t.idToken);
          if (lic && this.state(lic) !== 'approved') { this.apply(lic); location.reload(); }
          else if (lic) { const rec = lsGet(LICENSE_KEY) || {}; rec.checkedAt = Date.now(); rec.status = 'approved'; rec.expiresAt = Number(lic.expiresAt || 0); rec.uid = this.session.uid; lsSet(LICENSE_KEY, rec); this.lic = rec; this.offline = false; }
        } catch (e) { }
      };
      setInterval(silent, 30 * 60e3);
      window.addEventListener('online', silent);
    },

    /* ---------- অনুমোদন/ব্লক/মেয়াদ পর্দা ---------- */
    showStatus(st, lic) {
      const map = {
        pending: ['', 'অনুমোদনের অপেক্ষায়', 'আপনার অ্যাকাউন্ট খোলা হয়েছে। অ্যাডমিন অনুমোদন দিলে অ্যাপ চালু হবে। অনুমোদনের পর "আবার যাচাই করুন" চাপুন।'],
        blocked: ['', 'অ্যাকাউন্ট বন্ধ আছে', 'অ্যাডমিন আপনার অ্যাকাউন্ট বন্ধ করে রেখেছেন। বিস্তারিত জানতে যোগাযোগ করুন।'],
        expired: ['', 'মেয়াদ শেষ হয়েছে', 'আপনার ব্যবহারের মেয়াদ শেষ। চালিয়ে যেতে অ্যাডমিনের সঙ্গে যোগাযোগ করুন। আপনার সব ডেটা এই ফোনে নিরাপদ আছে।']
      };
      const m = map[st] || map.pending;
      this.show(`<h1>${this.title()}</h1><div class="gc" style="margin-top:12px"><b style="font-size:18px">${m[1]}</b>
      <p class="s" style="margin-top:8px">${m[2]}</p>
      <p class="s" style="font-size:13px">অ্যাকাউন্ট: <b>${esc(this.session.email)}</b>${lic && lic.name ? '<br>নাম: ' + esc(lic.name) : ''}</p>
      <button class="gb" data-g="recheck">আবার যাচাই করুন</button><button class="gb sec" data-g="logout">লগআউট</button></div>${this.contact()}`);
      this.bindStatus();
    },
    showLocked(text) {
      this.show(`<h1>${this.title()}</h1><div class="gc" style="margin-top:12px"><b style="font-size:18px">যাচাই করা যায়নি</b><p class="s" style="margin-top:8px">${esc(text)}</p>
      <button class="gb" data-g="recheck">আবার চেষ্টা করুন</button><button class="gb sec" data-g="logout">লগআউট</button></div>${this.contact()}`);
      this.bindStatus();
    },
    bindStatus() {
      this.el().querySelectorAll('[data-g]').forEach((b) => b.addEventListener('click', () => {
        if (b.dataset.g === 'recheck') this.check(); else if (b.dataset.g === 'logout') this.logout();
      }));
    },

    /* ---------- লগআউট ---------- */
    logoutLocal() { lsDel(SESSION_KEY); lsDel(LICENSE_KEY); this.session = null; },
    logout() { this.logoutLocal(); location.reload(); },
    async recheck() {
      if (!navigator.onLine) { (window.toast || alert)('ইন্টারনেট চালু করুন'); return; }
      this.ready = true; await this.check();
      if (this.lic && this.lic.status === 'approved') location.reload();
    },

    /* ---------- অ্যাপের সেটিংসে অ্যাকাউন্ট কার্ড ---------- */
    accountCardHTML() {
      if (!this.enabled()) return '<div class="card"><h3>অ্যাকাউন্ট ও লাইসেন্স</h3><div class="muted" style="font-size:14px">লাইসেন্স সিস্টেম বন্ধ আছে (firebase-config.js এ Firebase তথ্য দেওয়া হয়নি)। অ্যাপ সবার জন্য খোলা।</div></div>';
      const l = this.lic || {}, s = this.session || {};
      const left = l.expiresAt ? Math.ceil((l.expiresAt - Date.now()) / DAY) : null;
      return `<div class="card"><h3>অ্যাকাউন্ট ও লাইসেন্স</h3>
      <div style="font-size:14px;line-height:1.7">নাম: <b>${esc(l.name || '')}</b><br>ইমেইল: <b>${esc(s.email || '')}</b><br>অবস্থা: <b style="color:var(--go)">চালু</b> ·
      মেয়াদ: <b>${l.expiresAt ? fmtDate(l.expiresAt) + ' (' + bn(Math.max(left, 0)) + ' দিন বাকি)' : 'আজীবন'}</b><br>
      শেষ যাচাই: ${fmtDate(l.checkedAt)}${this.offline ? ' · <b style="color:var(--warn)">এখন অফলাইন মোডে চলছে</b>' : ''}</div>
      <div class="row" style="margin-top:10px"><button class="btn" data-act="recheck">এখনই যাচাই করুন</button><button class="btn bad" data-act="logout">লগআউট</button></div></div>`;
    }
  };
  window.Gate = Gate;
})();
