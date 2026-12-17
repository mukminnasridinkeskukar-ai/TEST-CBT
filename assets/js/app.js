// =====================================================================
// TEST-CBT :: script.js — Frontend aplikasi (Vanilla ES6+)
// Seleksi Tenaga Medis dan Tenaga Kesehatan Kab. Kutai Kartanegara
// ---------------------------------------------------------------------
// CATATAN KONFIGURASI: sesuaikan API_BASE di bawah dengan URL Cloudflare
// Worker Anda setelah deploy (lihat docs/INSTALLATION.md).
// Sesi pengguna dikelola server dengan cookie HttpOnly+Secure+SameSite —
// browser TIDAK menyimpan token/keadaan aplikasi apa pun: localStorage dan
// sessionStorage sama sekali tidak dipakai. Seluruh data aplikasi tersimpan
// di Neon PostgreSQL melalui backend API.
// =====================================================================

const API_BASE = 'http://localhost:8787'; // ← GANTI: https://test-cbt-api.<akun>.workers.dev

const App = {
  user: null,
  offset: 0,            // selisih jam server - jam perangkat (ms)
  online: navigator.onLine,
  intervals: [],
  exam: null,
};

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

// ---------------------------------------------------------------------
// Helper DOM
// ---------------------------------------------------------------------
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v !== null && v !== undefined) el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

function svgIcon(path, viewBox = '0 0 24 24') {
  const wrap = h('span', { style: 'display:inline-flex' });
  wrap.innerHTML = `<svg viewBox="${viewBox}" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
  return wrap.firstChild;
}
const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7Z"/><path d="m2 12 10 5 10-5"/><path d="m2 17 10 5 10-5"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/>',
  box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
  award: '<circle cx="12" cy="8" r="6"/><path d="M15.5 13 17 22l-5-3-5 3 1.5-9"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1Z"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 11s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><path d="m2 2 20 20"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/>',
};

// ---------------------------------------------------------------------
// API
// ---------------------------------------------------------------------
class ApiError extends Error {
  constructor(status, code, message, extra) {
    super(message || code);
    this.status = status; this.code = code; this.extra = extra || {};
  }
}

async function api(method, path, body, opts = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-CBT-Client': 'web' };
  let res;
  try {
    res = await fetch(API_BASE + path, {
      method, headers,
      credentials: 'include', // cookie sesi HttpOnly dikelola server
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'Tidak dapat terhubung ke server. Periksa koneksi internet.');
  }
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok) {
    if (res.status === 401 && !opts.allow401) {
      clearSession();
      if (!location.hash.startsWith('#/login') && !App.exam) { location.hash = '#/login'; }
    }
    throw new ApiError(res.status, json?.error || 'ERROR', json?.message || `Kesalahan ${res.status}`, json);
  }
  return json?.data !== undefined ? json.data : json;
}

function clearSession() {
  App.user = null;
}

// ---------------------------------------------------------------------
// Format waktu (WITA — Asia/Makassar)
// ---------------------------------------------------------------------
const fmtDT = (iso) => iso ? new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Makassar', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)) : '—';
const fmtD = (iso) => iso ? new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Makassar', dateStyle: 'medium' }).format(new Date(iso)) : '—';
const fmtT = (iso) => iso ? new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Makassar', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '—';
const fmtNum = (n) => n === null || n === undefined ? '—' : new Intl.NumberFormat('id-ID').format(n);

function serverNow() { return Date.now() + App.offset; }
function fmtClock(ms) {
  if (ms < 0) ms = 0;
  const s = Math.floor(ms / 1000);
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return hh !== '00' ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`;
}
/** ISO UTC → nilai untuk input datetime-local (zona WITA). */
function isoToLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(new Date(iso).getTime() + 480 * 60000);
  return d.toISOString().slice(0, 16);
}

// ---------------------------------------------------------------------
// Toast, modal, confirm
// ---------------------------------------------------------------------
function toast(title, msg = '', type = 'info', ms = 4200) {
  const icons = { info: 'i', ok: '✓', err: '!', warn: '⚠' };
  const t = h('div', { class: `toast ${type}` },
    h('div', { class: 't-ico' }, icons[type] || 'i'),
    h('div', {}, h('b', {}, title), msg ? h('span', {}, msg) : null),
  );
  $('#toasts').append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 220); }, ms);
}

function modal({ title, body, footer, wide = false, onClose }) {
  const overlay = h('div', { class: 'modal-overlay' });
  const box = h('div', { class: `modal${wide ? ' wide' : ''}` });
  const head = h('div', { class: 'modal-head' }, h('h3', {}, title));
  const x = h('button', { class: 'x', onclick: close, 'aria-label': 'Tutup' }, '✕');
  head.append(x);
  const bodyEl = h('div', { class: 'modal-body' });
  if (body) body(bodyEl);
  box.append(head, bodyEl);
  if (footer) {
    const foot = h('div', { class: 'modal-foot' });
    footer(foot);
    box.append(foot);
  }
  overlay.append(box);
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
  $('#modal-root').append(overlay);
  function close() { overlay.remove(); if (onClose) onClose(); }
  return { close, body: bodyEl, overlay, box };
}

function confirmBox({ title = 'Konfirmasi', text = '', okText = 'Ya, Lanjutkan', danger = false, extra }) {
  return new Promise((resolve) => {
    const overlay = h('div', { class: 'modal-overlay' });
    const box = h('div', { class: 'confirm-box' },
      h('div', { class: 'c-ico', style: danger ? 'background:var(--danger-100)' : '' }, danger ? '⚠' : '❓'),
      h('h3', {}, title),
      h('p', {}, text),
      extra || null,
    );
    const foot = h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:18px' },
      h('button', { class: 'btn btn-ghost', onclick: () => { overlay.remove(); resolve(false); } }, 'Batal'),
      h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, onclick: () => { overlay.remove(); resolve(true); } }, okText),
    );
    box.append(foot);
    overlay.append(box);
    $('#confirm-root').append(overlay);
  });
}

// ---------------------------------------------------------------------
// Utilitas lain
// ---------------------------------------------------------------------
function badge(status) {
  const map = {
    BELUM_DIJADWALKAN: ['gray', 'Belum Dijadwalkan'],
    TERJADWAL: ['blue', 'Terjadwal'],
    SIAP_MENGIKUTI: ['teal', 'Siap Mengikuti Ujian'],
    SEDANG_BERLANGSUNG: ['yellow', 'Sedang Berlangsung'],
    SELESAI: ['green', 'Selesai'],
    WAKTU_HABIS: ['red', 'Waktu Habis'],
    DIBATALKAN: ['red', 'Dibatalkan'],
    DRAFT: ['gray', 'Draf'],
    AKTIF: ['green', 'Aktif'],
    NONAKTIF: ['gray', 'Nonaktif'],
    TERKUNCI: ['navy', 'Terkunci'],
  };
  const [cls, label] = map[status] || ['gray', status || '—'];
  return h('span', { class: `badge ${cls}` }, label);
}

function emptyState(icon = '📁', title = 'Belum ada data', sub = '') {
  return h('div', { class: 'empty' }, h('div', { class: 'e-ico' }, icon), h('b', {}, title), sub ? h('span', {}, sub) : null);
}

function skeletonRows(n = 4) {
  const d = h('div', { style: 'padding:16px' });
  for (let i = 0; i < n; i++) d.append(h('div', { class: 'skeleton', style: `width:${60 + Math.random() * 35}%` }));
  return d;
}

function avatarEl(photoData, cls = 'avatar') {
  if (photoData) {
    return h('img', { class: cls, src: photoData, alt: 'Foto profil' });
  }
  return h('div', { class: `${cls}`, style: 'display:grid;place-items:center;color:#9FB0C6;font-size:1.2rem' }, '👤');
}

async function fileToDataUrl(file, maxW = 480, maxH = 640) {
  const bitmap = await createImageBitmap(file);
  let { width: w, height: ht } = bitmap;
  const targetRatio = maxW / maxH;
  if (w / ht > targetRatio) { w = Math.round(ht * targetRatio); } else { ht = Math.round(w / targetRatio); }
  const cw = Math.min(maxW, w), ch = Math.min(maxH, ht);
  const srcW = bitmap.width, srcH = bitmap.height;
  const sw = srcW * (w / Math.max(w, ht)) === srcW ? 0 : 0; // sumber di-crop center sesuai rasio
  const cropW = srcH * targetRatio <= srcW ? srcH * targetRatio : srcW;
  const cropH = cropW / targetRatio;
  const canvas = document.createElement('canvas');
  canvas.width = cw; canvas.height = ch;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(bitmap, (srcW - cropW) / 2, (srcH - cropH) / 2, cropW, cropH, 0, 0, cw, ch);
  bitmap.close && bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.85);
}

/** Parser CSV sederhana (pemisah ; , atau tab, dukung kutip). */
function parseCSV(text) {
  text = text.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/)[0] || '';
  const delim = [';', '\t', ','].sort((a, b) => (firstLine.split(b).length - firstLine.split(a).length)).pop() || ';';
  const rows = [];
  let row = [], cell = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; }
      else cell += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const header = (rows.shift() || []).map((x) => x.trim());
  return rows.filter((r) => r.some((c) => c.trim() !== '')).map((r) => Object.fromEntries(header.map((k, i) => [k, (r[i] ?? '').trim()])));
}

function downloadBlob(filename, blob) {
  const a = h('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function csvBlob(rows) {
  const body = '\uFEFF' + rows.map((r) => r.map((c) => {
    const s = String(c ?? '');
    return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(';')).join('\r\n');
  return new Blob([body], { type: 'text/csv;charset=utf-8' });
}

async function clockSync() {
  try {
    const d = await api('GET', '/api/time', undefined, { allow401: true });
    App.offset = new Date(d.server_time).getTime() - Date.now();
  } catch { /* pakai offset terakhir */ }
}

function drawChart(container, cfg, tableRows) {
  if (window.Chart) {
    const canvas = h('canvas');
    container.append(canvas);
    new window.Chart(canvas, { responsive: true, maintainAspectRatio: false, ...cfg });
  } else if (tableRows) {
    const fb = h('div', { class: 'fallback-bars' });
    for (const [label, val, max] of tableRows) {
      fb.append(h('div', { class: 'fb-row' },
        h('span', {}, label),
        h('div', { class: 'fb-track' }, h('div', { class: 'fb-fill', style: `width:${max ? Math.round((val / max) * 100) : 0}%` })),
        h('span', { style: 'text-align:right;font-weight:700' }, fmtNum(val)),
      ));
    }
    container.append(fb);
  } else {
    container.append(h('div', { class: 'empty' }, 'Grafik tidak dapat dimuat'));
  }
}

const PALETTE = ['#1565C0', '#00BFA6', '#0B1D3A', '#1E88E5', '#0E4DA4', '#26C6B7', '#5470C6', '#91CC75', '#FAC858', '#EE6666'];

// ---------------------------------------------------------------------
// SPLASH + BOOT
// ---------------------------------------------------------------------
window.addEventListener('online', () => { App.online = true; document.body.classList.remove('is-offline'); });
window.addEventListener('offline', () => { App.online = false; document.body.classList.add('is-offline'); });

async function boot() {
  setTimeout(async () => {
    $('#splash').remove();
    $('#app').hidden = false;
    await clockSync();
    // Sesi dicek ke server via cookie HttpOnly (tidak ada state di browser).
    try {
      const me = await api('GET', '/api/auth/me', undefined, { allow401: true });
      App.user = me.user;
      route();
      return;
    } catch { clearSession(); }
    location.hash = '#/login';
    route();
  }, 3000);
  setInterval(clockSync, 120000);
}

// ---------------------------------------------------------------------
// ROUTER
// ---------------------------------------------------------------------
function clearIntervals() { App.intervals.forEach((id) => clearInterval(id)); App.intervals = []; }
function every(ms, fn) { const id = setInterval(fn, ms); App.intervals.push(id); fn(); return id; }

window.addEventListener('hashchange', () => { if (!App.exam) route(); });

function route() {
  clearIntervals();
  const hash = location.hash || '#/';
  const app = $('#app');
  app.innerHTML = '';
  window.scrollTo(0, 0);

  if (hash === '#/login' || hash === '#/') {
    if (App.user) { location.hash = App.user.role === 'SUPERADMIN' ? '#/admin/dashboard' : '#/peserta'; return; }
    viewLogin(app); return;
  }
  if (!App.user) { location.hash = '#/login'; return; }

  if (hash.startsWith('#/admin/')) {
    if (App.user.role !== 'SUPERADMIN') { app.append(deniedView()); return; }
    viewAdmin(app, hash.slice(8));
    return;
  }
  if (App.user.role !== 'PESERTA') { app.append(deniedView()); return; }
  if (hash === '#/peserta') { viewParticipantDashboard(app); return; }
  if (hash === '#/ujian') { viewExam(app); return; }
  if (hash === '#/hasil') { viewParticipantResult(app); return; }
  location.hash = '#/peserta';
}

function deniedView() {
  return h('div', { class: 'done-wrap' }, h('div', { class: 'done-card' },
    h('div', { class: 'd-ico', style: 'background:var(--danger-100);color:var(--danger)' }, '⛔'),
    h('h2', {}, 'Akses Ditolak'),
    h('p', {}, 'Anda tidak memiliki izin untuk membuka halaman ini.'),
    h('button', { class: 'btn btn-primary', onclick: () => { location.hash = '#/'; } }, 'Kembali'),
  ));
}

// ---------------------------------------------------------------------
// VIEW: LOGIN
// ---------------------------------------------------------------------
function viewLogin(app) {
  const err = h('div', { class: 'login-error' });
  const userInput = h('input', { class: 'input', id: 'lg-user', autocomplete: 'username', placeholder: 'Username' });
  const passInput = h('input', { class: 'input', id: 'lg-pass', type: 'password', autocomplete: 'current-password', placeholder: 'Password' });
  const eyeBtn = h('button', {
    class: 'eye-btn', type: 'button', 'aria-label': 'Tampilkan password',
    onclick: () => {
      const show = passInput.type === 'password';
      passInput.type = show ? 'text' : 'password';
      eyeBtn.innerHTML = show ? ICONS.eyeOff : ICONS.eye;
      eyeBtn.setAttribute('aria-label', show ? 'Sembunyikan password' : 'Tampilkan password');
    },
  });
  eyeBtn.innerHTML = ICONS.eye;
  const submitBtn = h('button', { class: 'btn btn-primary btn-block btn-lg', type: 'submit' }, 'Login');
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      err.classList.remove('show');
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span class="spinner"></span> Memproses…';
      try {
        await clockSync();
        // Cookie sesi HttpOnly di-set oleh server; tidak ada token di JS.
        const d = await api('POST', '/api/auth/login', { username: userInput.value.trim(), password: passInput.value });
        App.user = d.user;
        toast('Login berhasil', `Selamat datang, ${d.user.full_name || d.user.username}`, 'ok');
        location.hash = d.user.role === 'SUPERADMIN' ? '#/admin/dashboard' : '#/peserta';
        route();
      } catch (e2) {
        err.textContent = e2.message;
        err.classList.add('show');
        passInput.value = '';
        submitBtn.disabled = false;
        submitBtn.textContent = 'Login';
      }
    },
  },
    err,
    h('div', { class: 'field' }, h('label', { for: 'lg-user' }, 'Username'), userInput),
    h('div', { class: 'field' }, h('label', { for: 'lg-pass' }, 'Password'), h('div', { class: 'pass-wrap' }, passInput, eyeBtn)),
    submitBtn,
  );
  app.append(h('div', { class: 'login-wrap' },
    h('div', { class: 'login-hero' },
      h('span', { class: 'orb orb-1' }), h('span', { class: 'orb orb-2' }),
      h('div', { class: 'brand' },
        h('span', { html: `<svg viewBox="0 0 96 96" xmlns="http://www.w3.org/2000/svg"><rect x="4" y="4" width="88" height="88" rx="22" fill="#1565C0"/><path d="M48 24v48M24 48h48" stroke="#fff" stroke-width="10" stroke-linecap="round"/><path d="M14 62h14l5-12 6 20 6-14 4 6h33" stroke="#00E5C0" stroke-width="3.4" fill="none" stroke-linecap="round"/></svg>` }),
        h('b', {}, 'TEST-CBT'),
      ),
      h('h2', {}, 'Seleksi Tenaga Medis & Tenaga Kesehatan'),
      h('p', { class: 'lead' }, 'Platform Computer Based Test resmi Pemerintah Kabupaten Kutai Kartanegara. Terlindungi, terukur, dan transparan.'),
      h('ul', { class: 'points' },
        h('li', {}, h('span', { class: 'dot' }, '✓'), 'Timer berbasis waktu server — adil bagi seluruh peserta'),
        h('li', {}, h('span', { class: 'dot' }, '✓'), 'Jawaban tersimpan otomatis ke database pusat'),
        h('li', {}, h('span', { class: 'dot' }, '✓'), '120 soal: 20 soal umum + 100 soal khusus formasi'),
      ),
      h('div', { class: 'foot' }, '© Dinas Kesehatan Kabupaten Kutai Kartanegara'),
    ),
    h('div', { class: 'login-card-wrap' },
      h('div', { class: 'login-card' },
        h('h3', {}, 'Masuk ke Akun'),
        h('p', { class: 'sub' }, 'Gunakan username dan password yang diberikan panitia. Tidak tersedia pendaftaran mandiri.'),
        form,
      ),
    ),
  ));
}

// ---------------------------------------------------------------------
// VIEW: DASHBOARD PESERTA
// ---------------------------------------------------------------------
async function viewParticipantDashboard(app) {
  const loading = h('div', { class: 'content' }, skeletonRows(6));
  app.append(loading);
  let d;
  try {
    d = await api('GET', '/api/participant/me');
  } catch (e) {
    loading.remove();
    app.append(h('div', { class: 'content' }, h('div', { class: 'error-state' }, `Gagal memuat data: ${e.message}`),
      h('button', { class: 'btn btn-primary', style: 'margin-top:12px', onclick: () => route() }, 'Muat ulang')));
    return;
  }
  loading.remove();

  const p = d.participant;
  App.partPhoto = p.photo_data || null;
  App.partFormation = p.formation?.name || '';
  const statusInfo = badge(d.exam_status);

  // — hero profil
  const hero = h('div', { class: 'part-hero' },
    h('span', { class: 'orb orb-1' }), h('span', { class: 'orb orb-3' }),
    avatarEl(p.photo_data, 'avatar'),
    h('div', { class: 'ph-body' },
      h('div', { class: 'ph-name' }, p.full_name),
      h('div', { class: 'ph-meta' },
        h('span', { class: 'chip' }, `No. Registrasi: ${p.participant_code}`),
        p.formation ? h('span', { class: 'chip teal' }, `${p.formation.name}`) : null,
        p.formation?.category ? h('span', { class: 'chip' }, p.formation.category === 'MEDIS' ? 'Tenaga Medis' : 'Tenaga Kesehatan') : null,
        h('span', { class: 'chip' }, `Akun ${p.status === 'AKTIF' ? 'Aktif' : 'Nonaktif'}`),
      ),
    ),
    badge(d.exam_status),
  );

  // — data diri
  const info = h('div', { class: 'info-grid' },
    infoCard('NIK', p.nik), infoCard('Tempat, Tgl Lahir', `${p.birth_place || '—'}, ${fmtD(p.birth_date)}`),
    infoCard('Jenis Kelamin', p.gender === 'L' ? 'Laki-laki' : p.gender === 'P' ? 'Perempuan' : '—'),
    infoCard('Profesi', p.profession || '—'), infoCard('Unit Formasi', p.unit_name || '—'),
    infoCard('No. HP', p.phone || '—'), infoCard('Email', p.email || '—'),
    infoCard('Username', App.user.username),
  );

  // — jadwal & status ujian
  const sched = d.schedule;
  const pkg = d.package;
  const now = serverNow();
  const startAt = sched ? new Date(sched.start_at).getTime() : null;
  const endAt = sched ? new Date(sched.end_at).getTime() : null;
  const beforeStart = startAt && now < startAt;
  const inWindow = startAt && now >= startAt && now < endAt;
  const finished = ['SELESAI', 'WAKTU_HABIS'].includes(d.exam?.status);

  let countdown = null;
  if (sched && beforeStart) {
    const cd = h('div', { class: 'cd-num' }, '--:--:--');
    countdown = h('div', { class: 'countdown-box' },
      h('div', { class: 'cd-lbl' }, 'COUNTDOWN MENUJU UJIAN (WITA)'),
      cd,
      h('div', { class: 'cd-lbl', style: 'margin-top:6px' }, `Mulai: ${fmtDT(sched.start_at)} WITA`),
    );
    every(1000, () => {
      const left = startAt - serverNow();
      if (left <= 0) { route(); return; }
      cd.textContent = fmtClock(left);
    });
  }

  const startBtn = h('button', { class: 'btn btn-teal btn-lg' }, 'MULAI UJIAN');
  const resumeBtn = h('button', { class: 'btn btn-primary btn-lg' }, 'LANJUTKAN UJIAN');
  resumeBtn.onclick = () => { location.hash = '#/ujian'; };
  startBtn.onclick = async () => {
    startBtn.disabled = true;
    startBtn.innerHTML = '<span class="spinner"></span> Menyiapkan paket soal…';
    try {
      await api('POST', '/api/participant/exam/start');
      location.hash = '#/ujian';
    } catch (e) {
      startBtn.disabled = false;
      startBtn.textContent = 'MULAI UJIAN';
      if (e.code === 'NOT_STARTED_YET') {
        toast('Ujian belum dimulai', `Ujian akan terbuka pada ${fmtDT(e.extra.start_at)} WITA`, 'warn');
      } else if (e.code === 'ALREADY_FINISHED') {
        toast('Ujian sudah selesai', 'Hasil dapat dilihat pada halaman status ujian.', 'info');
        route();
      } else {
        toast('Tidak dapat memulai ujian', e.message, 'err');
        route();
      }
    }
  };

  let action = null;
  if (d.exam?.status === 'BERLANGSUNG') action = resumeBtn;
  else if (finished) {
    action = h('button', { class: 'btn btn-ghost btn-lg', onclick: () => { location.hash = '#/hasil'; } }, 'Lihat Status Ujian');
  } else if (d.can_start && inWindow) action = startBtn;
  else if (d.exam_status === 'SIAP_MENGIKUTI' && beforeStart) {
    action = h('button', { class: 'btn btn-teal btn-lg', disabled: true }, 'UJIAN TERBUKA SAAT JADWAL DIMULAI');
  } else if (d.exam_status === 'SIAP_MENGIKUTI' && sched && now >= endAt) {
    action = h('div', { class: 'error-state' }, 'Periode pelaksanaan jadwal ini telah berakhir. Hubungi panitia.');
  }

  const scheduleCard = h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('div', {}, h('h3', {}, 'Jadwal CBT'), sched ? h('div', { class: 'sub' }, sched.title) : null)),
    h('div', { class: 'card-body' },
      sched ? h('div', { class: 'info-grid' },
        infoCard('Tanggal Ujian', fmtD(sched.exam_date || sched.start_at)),
        infoCard('Jam Mulai (WITA)', fmtT(sched.start_at)),
        infoCard('Jam Berakhir (WITA)', fmtT(sched.end_at)),
        infoCard('Durasi Ujian', `${sched.duration_minutes} menit`),
        infoCard('Jumlah Soal', `${(pkg?.general_count || 20) + (pkg?.specific_count || 100)} (20 umum + 100 khusus)`),
        infoCard('Formasi', p.formation?.name || '—'),
        infoCard('Keterangan', sched.description || '—'),
        infoCard('Status Jadwal', badge(sched.status)),
      ) : emptyState('🗓️', 'Belum ada jadwal', 'Anda belum dijadwalkan oleh panitia. Pantau halaman ini secara berkala.'),
      countdown ? h('div', { style: 'margin-top:16px' }, countdown) : null,
      action ? h('div', { style: 'margin-top:18px;display:flex;justify-content:center' }, action) : null,
      action && d.exam?.status === 'BERLANGSUNG' ? h('div', { class: 'exam-footer-note' }, 'Sisa waktu Anda tetap berjalan berdasarkan waktu server.') : null,
    ),
  );

  const rulesCard = h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, 'Informasi Pelaksanaan CBT')),
    h('div', { class: 'card-body' },
      h('ul', { style: 'margin:0;padding-left:20px;color:#33445C;display:grid;gap:7px' },
        h('li', {}, 'Total 120 soal: 20 soal umum dan 100 soal khusus sesuai formasi yang dilamar.'),
        h('li', {}, 'Timer dihitung berdasarkan waktu server — memuat ulang halaman tidak menghentikan atau mengulang waktu.'),
        h('li', {}, 'Setiap jawaban tersimpan otomatis ke database; bila koneksi terputus, jawaban akan disinkronkan otomatis saat koneksi kembali.'),
        h('li', {}, d.flags?.allow_back_navigation ? 'Anda dapat berpindah antar-soal secara bebas melalui navigasi nomor soal.' : 'Navigasi hanya maju — soal yang sudah dilewati tidak dapat dibuka kembali (sesuai pengaturan panitia).'),
        d.flags?.allow_mark_review ? h('li', {}, 'Gunakan tombol "Tandai" untuk menandai soal yang ingin ditinjau kembali.') : null,
        h('li', {}, 'Setelah menyelesaikan ujian, jawaban dikunci dan ujian tidak dapat diulang.'),
        h('li', {}, 'Hasil ditampilkan sesuai kebijakan panitia.'),
      ),
      pkg ? h('div', { style: 'margin-top:14px' }, h('div', { class: 'count-chips' },
        h('span', { class: 'count-chip' }, `Paket soal: ${badge(pkg.status).textContent}`),
        h('span', { class: 'count-chip ok' }, `Soal umum: ${pkg.general_count}/20`),
        h('span', { class: 'count-chip ok' }, `Soal khusus: ${pkg.specific_count}/100`),
      )) : null,
    ),
  );

  const statusCard = h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, 'Status Ujian'), h('div', { class: 'actions' }, statusInfo)),
    h('div', { class: 'card-body' }, h('div', { class: 'info-grid' },
      infoCard('Status Anda', badge(d.exam_status)),
      infoCard('Status Ujian (Sistem)', d.exam ? badge(d.exam.status) : '—'),
      infoCard('Mulai Ujian', d.exam?.started_at ? fmtDT(d.exam.started_at) : '—'),
      infoCard('Batas Waktu (WITA)', d.exam?.deadline_at ? fmtDT(d.exam.deadline_at) : (sched ? fmtDT(sched.end_at) : '—')),
      infoCard('Selesai Pada', d.exam?.finished_at ? fmtDT(d.exam.finished_at) : '—'),
    )),
  );

  const content = h('div', { class: 'content' }, hero, statusCard, scheduleCard, h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, 'Data Diri Peserta'),
      h('div', { class: 'actions' }, h('button', { class: 'btn btn-ghost btn-sm', onclick: logoutBtn }, 'Keluar'))),
    h('div', { class: 'card-body' }, info),
  ), rulesCard);

  app.append(topbarPeserta(), content);
  every(30000, async () => {
    try {
      const nd = await api('GET', '/api/participant/me');
      if (nd.exam_status !== d.exam_status || nd.exam?.status !== d.exam?.status) route();
    } catch { /* diam */ }
  });
}

function infoCard(lbl, val) {
  return h('div', { class: 'info-card' }, h('div', { class: 'lbl' }, lbl), h('div', { class: 'val' }, val));
}

function logoutBtn() {
  api('POST', '/api/auth/logout').catch(() => {});
  clearSession();
  location.hash = '#/login';
  route();
}

function topbarPeserta() {
  return h('div', { class: 'topbar' },
    h('div', {}, h('div', { class: 'page-title' }, 'Dashboard Peserta'),
      h('div', { class: 'page-sub' }, 'Computer Based Test — Kab. Kutai Kartanegara')),
    h('div', { class: 'right' },
      h('span', { class: 'clock', id: 'wita-clock' }),
      h('button', { class: 'btn btn-ghost btn-sm', onclick: logoutBtn }, 'Keluar'),
    ),
  );
}

setInterval(() => {
  const el = $('#wita-clock');
  if (el) el.textContent = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Makassar', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(serverNow())) + ' WITA';
}, 1000);

// ---------------------------------------------------------------------
// VIEW: HASIL PESERTA
// ---------------------------------------------------------------------
async function viewParticipantResult(app) {
  const loading = h('div', { class: 'done-wrap' }, h('div', { class: 'done-card' }, h('div', { class: 'spinner dark' }), h('p', {}, 'Memuat status ujian…')));
  app.append(loading);
  let d;
  try {
    d = await api('GET', '/api/participant/result');
  } catch (e) {
    loading.remove();
    app.append(h('div', { class: 'done-wrap' }, h('div', { class: 'done-card' },
      h('div', { class: 'd-ico' }, '📝'),
      h('h2', {}, e.code === 'RESULT_NOT_READY' ? 'Ujian belum selesai' : 'Status tidak tersedia'),
      h('p', {}, e.message),
      h('button', { class: 'btn btn-primary', onclick: () => { location.hash = '#/peserta'; } }, 'Kembali ke Dashboard'),
    )));
    return;
  }
  loading.remove();
  const scores = d.score_visible ? h('div', { class: 'done-score' },
    h('div', { class: 'ds' }, h('b', {}, fmtNum(d.final_score)), h('span', {}, 'Nilai Akhir')),
    h('div', { class: 'ds' }, h('b', {}, fmtNum(d.correct_count)), h('span', {}, `Benar / ${d.total_questions}`)),
    h('div', { class: 'ds' }, h('b', {}, fmtNum(d.wrong_count)), h('span', {}, 'Salah')),
    h('div', { class: 'ds' }, h('b', {}, fmtNum(d.unanswered_count)), h('span', {}, 'Tidak Dijawab')),
    d.score_general !== undefined ? h('div', { class: 'ds' }, h('b', {}, fmtNum(d.score_general)), h('span', {}, 'Nilai Umum')) : null,
    d.score_specific !== undefined ? h('div', { class: 'ds' }, h('b', {}, fmtNum(d.score_specific)), h('span', {}, 'Nilai Khusus')) : null,
    d.passing ? h('div', { class: 'ds' }, h('b', { style: `color:${d.passing === 'LULUS' ? 'var(--ok)' : 'var(--danger)'}` }, d.passing), h('span', {}, 'Status Kelulusan')) : null,
  ) : null;

  app.append(h('div', { class: 'done-wrap' }, h('div', { class: 'done-card' },
    h('div', { class: 'd-ico' }, d.status === 'WAKTU_HABIS' ? '⏱️' : '✅'),
    h('h2', {}, d.status === 'WAKTU_HABIS' ? 'Waktu Ujian Habis' : 'Ujian Selesai'),
    h('p', {}, d.score_visible
      ? `Berikut hasil ujian Anda pada ${d.schedule_title}.`
      : (d.message || 'Hasil ujian akan diumumkan oleh panitia sesuai ketentuan.')),
    scores,
    h('p', { style: 'font-size:.8rem;color:var(--muted)' }, d.finished_at ? `Diselesaikan: ${fmtDT(d.finished_at)} WITA` : ''),
    h('div', { style: 'display:flex;gap:10px;justify-content:center;flex-wrap:wrap' },
      h('button', { class: 'btn btn-ghost', onclick: () => { location.hash = '#/peserta'; } }, 'Dashboard'),
      h('button', { class: 'btn btn-outline', onclick: logoutBtn }, 'Keluar'),
    ),
  )));
}

// =====================================================================
// VIEW: PELAKSANAAN UJIAN (CBT ENGINE)
// =====================================================================
window.addEventListener('beforeunload', (e) => {
  if (App.exam) {
    e.preventDefault();
    e.returnValue = 'Ujian sedang berlangsung. Yakin ingin meninggalkan halaman? Jawaban yang sudah tersimpan aman di server.';
    return e.returnValue;
  }
});

// Outbox jawaban tertunda HANYA di memori (bukan storage browser). Setiap
// jawaban sudah dikirim ke server seketika; outbox memegang jawaban yang
// belum sempat terkirim saat koneksi terputus, dan dicoba kirim ulang
// otomatis tiap 4 detik serta saat halaman ditutup (fetch keepalive).
function outboxLoad() {
  return {};
}
function outboxSave() { /* memori saja — sumber kebenaran tetap server */ }

// Upaya terakhir mengirim jawaban tertunda saat halaman ditutup/refresh.
window.addEventListener('pagehide', () => {
  const E = App.exam;
  if (!E) return;
  for (const [qid, it] of Object.entries(E.outbox)) {
    try {
      fetch(API_BASE + '/api/participant/exam/answer', {
        method: 'PUT',
        credentials: 'include',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', 'X-CBT-Client': 'web' },
        body: JSON.stringify({
          exam_question_id: qid,
          selected_label: it.label,
          is_marked: !!it.marked,
          is_confirmed: !!it.confirmed,
        }),
      }).catch(() => {});
    } catch { /* best-effort */ }
  }
});

async function viewExam(app) {
  let d;
  try {
    d = await api('GET', '/api/participant/exam');
  } catch (e) {
    if (e.code === 'EXAM_NOT_ONGOING') {
      try { await api('POST', '/api/participant/exam/start'); d = await api('GET', '/api/participant/exam'); }
      catch (e2) {
        toast('Tidak dapat membuka ujian', e2.message, 'err');
        location.hash = '#/peserta';
        return;
      }
    } else {
      toast('Gagal memuat ujian', e.message, 'err');
      location.hash = '#/peserta';
      return;
    }
  }
  if (d.finished) { location.hash = '#/hasil'; return; }

  // Pastikan identitas (foto/formasi) tersedia untuk header ujian
  if (App.partPhoto === undefined || !App.partFormation) {
    try {
      const me = await api('GET', '/api/participant/me');
      App.partPhoto = me.participant.photo_data || null;
      App.partFormation = me.participant.formation?.name || '';
    } catch { /* header tanpa foto */ }
  }

  const qs = d.questions.map((q) => ({
    id: q.id, no: q.no, type: q.type, text: q.text, image: q.image,
    options: q.options || [], selected: q.selected_label || null,
    marked: !!q.is_marked, confirmed: !!q.is_confirmed,
  }));
  App.exam = {
    id: d.exam.id,
    deadline: new Date(d.exam.deadline_at).getTime(),
    schedule: d.schedule,
    flags: d.flags || {},
    qs,
    cur: 0,
    outbox: outboxLoad(d.exam.id),
    saving: false,
    finishing: false,
  };
  // Terapkan jawaban lokal terbaru (outbox) di atas kondisi server
  for (const [qid, it] of Object.entries(App.exam.outbox)) {
    const q = qs.find((x) => x.id === qid);
    if (q) { q.selected = it.label; q.marked = !!it.marked; q.confirmed = !!it.confirmed; }
  }
  const firstUnanswered = qs.findIndex((q) => !q.selected);
  App.exam.cur = firstUnanswered === -1 ? 0 : firstUnanswered;

  renderExamUI(app);
  every(1000, examTick);
  every(30000, examHeartbeat);
  every(4000, flushOutbox);
  flushOutbox();
}

function qState(q) {
  if (q.marked) return 'marked';
  if (q.selected && q.confirmed) return 'confirmed';
  if (q.selected) return 'answered';
  return '';
}

function renderExamUI(app) {
  const E = App.exam;
  const me = App.user;
  app.innerHTML = '';

  const timerNum = h('div', { class: 't-num', id: 'ex-timer' }, '--:--');
  const conn = h('div', { class: 'exam-conn' }, h('span', { class: 'dot' }), h('span', { id: 'ex-conn-txt' }, 'Tersinkron'));
  const answeredChip = h('span', { class: 'badge blue', id: 'ex-answered' });
  const photo = (App.partPhoto || null);
  const header = h('div', { class: 'exam-header' },
    avatarEl(photo, 'avatar'),
    h('div', { class: 'ex-meta' },
      h('b', {}, me.fullName || me.username),
      h('span', {}, `${E.schedule?.title || 'Ujian CBT'} — ${App.partFormation || ''}`),
    ),
    answeredChip,
    conn,
    h('div', { class: 'exam-timer', id: 'ex-timer-box' },
      h('div', {}, h('div', { class: 't-label' }, 'Sisa Waktu (Server)'), timerNum),
    ),
  );

  const banner = h('div', { class: 'offline-banner', id: 'ex-banner', hidden: true });

  const qBody = h('div', { id: 'ex-question' });
  const sideGrid = h('div', { class: 'qgrid', id: 'ex-grid' });
  const side = h('div', { class: 'exam-side', id: 'ex-side' },
    h('div', { class: 'side-block' },
      h('h4', {}, 'Progres'),
      h('div', { class: 'exam-progress' }, h('span', { id: 'ex-progress' })),
      h('div', { style: 'margin-top:8px', id: 'ex-progress-txt', class: 'exam-footer-note' }),
    ),
    h('div', { class: 'side-block' },
      h('h4', {}, 'Navigasi Nomor Soal'),
      sideGrid,
    ),
    h('div', { class: 'side-block' },
      h('h4', {}, 'Keterangan Warna'),
      h('div', { class: 'legend' },
        h('div', { class: 'li' }, h('span', { class: 'sw', style: 'background:#A7B4C6' }), 'Belum dijawab'),
        h('div', { class: 'li' }, h('span', { class: 'sw', style: 'background:var(--blue-500)' }), 'Sudah dijawab'),
        h('div', { class: 'li' }, h('span', { class: 'sw', style: 'background:#E9B420' }), 'Ditandai untuk ditinjau'),
        h('div', { class: 'li' }, h('span', { class: 'sw', style: 'background:var(--ok)' }), 'Dijawab & dikonfirmasi'),
      ),
    ),
    h('div', { class: 'side-block' },
      h('button', { class: 'btn btn-teal btn-block', id: 'ex-finish-btn', onclick: examFinishFlow }, 'SELESAI UJIAN'),
    ),
  );
  const backdrop = h('div', { class: 'sidebar-backdrop', id: 'ex-backdrop', hidden: true, onclick: () => toggleSide(false) });
  const fab = h('button', { class: 'side-fab', onclick: () => toggleSide(true) }, svgIcon(ICONS.grid), 'Nomor Soal');

  const main = h('div', { class: 'exam-main' },
    h('div', { id: 'ex-qcard' }), qBody,
    h('div', { class: 'exam-finish-bar' },
      h('button', { class: 'btn btn-teal', onclick: examFinishFlow }, 'SELESAI UJIAN'),
    ),
    h('div', { class: 'exam-footer-note' }, 'Jawaban tersimpan otomatis ke server setiap kali dipilih atau diubah.'),
  );

  const root = h('div', { class: 'exam-root' }, header, banner, h('div', { class: 'exam-body' }, main, side), backdrop, fab);
  app.append(root);

  renderQuestion();
  refreshGrid();
  examTick();
  updateProgress();
  updateConn(false);
}

function toggleSide(open) {
  const side = $('#ex-side'), backdrop = $('#ex-backdrop');
  if (!side) return;
  side.classList.toggle('open', open);
  if (backdrop) backdrop.hidden = !open;
}

function updateConn(state) {
  const el = $('#ex-conn-txt')?.parentElement;
  if (!el) return;
  el.classList.toggle('off', state === 'off');
  el.classList.toggle('sync', state === 'sync');
  $('#ex-conn-txt').textContent = state === 'off' ? 'Koneksi terputus' : state === 'sync' ? 'Menyinkronkan…' : 'Tersinkron';
}

function renderQuestion() {
  const E = App.exam;
  const q = E.qs[E.cur];
  const card = $('#ex-qcard');
  if (!card || !q) return;
  card.innerHTML = '';

  const opts = h('ul', { class: 'opt-list' });
  for (const o of q.options) {
    const radio = h('input', { type: 'radio', name: `q-${q.id}`, value: o.label });
    radio.checked = q.selected === o.label;
    const opt = h('li', { class: `opt${q.selected === o.label ? ' selected' : ''}` },
      radio, h('span', { class: 'opt-letter' }, o.label),
      h('div', {}, h('div', { class: 'opt-text' }, o.text || ''), o.image ? h('div', {}, h('img', { src: o.image, alt: `Pilihan ${o.label}` })) : null),
    );
    opt.addEventListener('click', () => selectAnswer(q, o.label));
    opts.append(opt);
  }

  const prevBtn = h('button', {
    class: 'btn btn-outline', onclick: () => gotoQuestion(E.cur - 1),
    disabled: E.cur === 0 || !E.flags.allow_back_navigation,
  }, '← Sebelumnya');
  const nextBtn = h('button', { class: 'btn btn-primary', onclick: () => gotoQuestion(E.cur + 1), disabled: E.cur >= E.qs.length - 1 }, 'Berikutnya →');
  const markBtn = h('button', {
    class: `btn btn-mark${q.marked ? ' on' : ''}`,
    style: E.flags.allow_mark_review === false ? 'display:none' : '',
    onclick: () => { setAnswer(q, { marked: !q.marked }); },
  }, q.marked ? '★ Ditandai' : '☆ Tandai untuk Ditinjau');
  const confirmBtn = h('button', {
    class: `btn btn-confirm${q.confirmed ? ' on' : ''}`,
    onclick: () => setAnswer(q, { confirmed: true }),
    disabled: !q.selected || q.confirmed,
  }, '✓ Konfirmasi Jawaban');

  card.append(h('div', { class: 'q-card' },
    h('div', { class: 'q-no' }, `Soal Nomor ${q.no}`,
      h('span', { class: 'badge ' + (q.type === 'UMUM' ? 'blue' : 'teal') + ' q-type' }, q.type === 'UMUM' ? 'Soal Umum' : 'Soal Khusus')),
    h('div', { class: 'q-text' }, q.text),
    q.image ? h('div', { class: 'q-image' }, h('img', { src: q.image, alt: 'Gambar soal' })) : null,
    opts,
  ));
  $('#ex-question').innerHTML = '';
  $('#ex-question').append(h('div', { class: 'exam-nav-btns' }, prevBtn, markBtn, confirmBtn, nextBtn));
}

function gotoQuestion(i) {
  const E = App.exam;
  if (!E) return;
  if (i < 0 || i >= E.qs.length) return;
  if (!E.flags.allow_back_navigation && i < E.cur) return;
  E.cur = i;
  renderQuestion();
  refreshGrid();
  $('#ex-qcard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function selectAnswer(q, label) {
  const changed = q.selected !== label;
  setAnswer(q, { label, confirmed: changed ? false : q.confirmed });
}

/** Perbarui jawaban + kirim ke server (autosave dengan outbox). */
function setAnswer(q, patch) {
  const E = App.exam;
  if (!E) return;
  if (patch.label !== undefined) q.selected = patch.label;
  if (patch.marked !== undefined) q.marked = patch.marked;
  if (patch.confirmed !== undefined) q.confirmed = patch.confirmed;
  E.outbox[q.id] = { label: q.selected, marked: q.marked, confirmed: q.confirmed, ts: Date.now() };
  outboxSave(E.id, E.outbox);
  renderQuestion();
  refreshGrid();
  updateProgress();
  updateConn('sync');
  flushOutbox();
}

let flushing = false;
async function flushOutbox() {
  const E = App.exam;
  if (!E || flushing || !navigator.onLine) return;
  const items = Object.entries(E.outbox);
  if (!items.length) {
    updateConn('ok');
    return;
  }
  flushing = true;
  updateConn('sync');
  for (const [qid, it] of items) {
    try {
      await api('PUT', '/api/participant/exam/answer', {
        exam_question_id: qid,
        selected_label: it.label,
        is_marked: !!it.marked,
        is_confirmed: !!it.confirmed,
      });
      delete E.outbox[qid];
      outboxSave(E.id, E.outbox);
    } catch (e) {
      if (e.code === 'EXAM_ENDED') { delete E.outbox[qid]; outboxSave(E.id, E.outbox); examEnded(e.message); break; }
      break; // koneksi bermasalah — coba lagi pada siklus berikutnya
    }
  }
  flushing = false;
  if (!Object.keys(E.outbox).length) updateConn('ok'); else updateConn('sync');
}

function refreshGrid() {
  const grid = $('#ex-grid');
  if (!grid) return;
  const E = App.exam;
  grid.innerHTML = '';
  for (const q of E.qs) {
    const st = qState(q);
    const b = h('button', {
      class: `qbtn ${st}${q.no === E.qs[E.cur].no ? ' current' : ''}`,
      title: `Soal ${q.no}${st ? ` (${st})` : ''}`,
      onclick: () => gotoQuestion(E.qs.findIndex((x) => x.id === q.id)),
    }, String(q.no));
    grid.append(b);
  }
}

function updateProgress() {
  const E = App.exam;
  const answered = E.qs.filter((q) => q.selected).length;
  const chip = $('#ex-answered');
  if (chip) { chip.textContent = `${answered}/${E.qs.length} terjawab`; chip.className = `badge ${answered === E.qs.length ? 'green' : 'blue'}`; }
  const bar = $('#ex-progress');
  if (bar) bar.style.width = `${Math.round((answered / E.qs.length) * 100)}%`;
  const txt = $('#ex-progress-txt');
  if (txt) txt.textContent = `${answered} terjawab · ${E.qs.filter((q) => q.marked).length} ditandai · ${E.qs.length - answered} belum`;
}

function examTick() {
  const E = App.exam;
  if (!E) return;
  const left = E.deadline - serverNow();
  const box = $('#ex-timer-box');
  const num = $('#ex-timer');
  if (num) num.textContent = fmtClock(left);
  if (box) box.classList.toggle('warning', left <= 5 * 60000);
  if (left <= 0) {
    examFinishFlow({ auto: true });
  }
}

async function examHeartbeat() {
  const E = App.exam;
  if (!E) return;
  try {
    const d = await api('POST', '/api/participant/exam/heartbeat');
    App.offset = new Date(d.server_time).getTime() - Date.now();
    if (d.status !== 'BERLANGSUNG') {
      examEnded(d.status === 'WAKTU_HABIS' ? 'Waktu ujian telah habis. Jawaban terakhir yang terkirim tetap diproses.' : 'Ujian telah diakhiri.');
      return;
    }
    if (d.deadline_at) E.deadline = new Date(d.deadline_at).getTime();
    if (!Object.keys(E.outbox).length) updateConn('ok');
  } catch {
    updateConn(navigator.onLine ? 'sync' : 'off');
  }
}

function examEnded(msg) {
  const E = App.exam;
  if (!E || E.finishing) return;
  E.finishing = true;
  clearIntervals();
  App.exam = null;
  toast('Ujian diakhiri', msg, 'warn', 6000);
  location.hash = '#/hasil';
}

async function examFinishFlow(opts = {}) {
  const E = App.exam;
  if (!E || E.finishing) return;
  if (Object.keys(E.outbox).length && !opts.auto) {
    toast('Menyinkronkan jawaban', 'Tunggu sebentar, jawaban terakhir sedang dikirim…', 'warn');
    await flushOutbox();
  }
  const answered = E.qs.filter((q) => q.selected).length;
  const unanswered = E.qs.length - answered;
  const marked = E.qs.filter((q) => q.marked).length;

  if (opts.auto) {
    await doFinish(true);
    return;
  }
  const summary = h('div', { class: 'count-chips', style: 'margin:14px 0' },
    h('span', { class: 'count-chip ok' }, `Terjawab: ${answered}`),
    h('span', { class: 'count-chip bad' }, `Belum dijawab: ${unanswered}`),
    h('span', { class: 'count-chip' }, `Ditandai: ${marked}`),
  );
  const ok = await confirmBox({
    title: 'Selesaikan Ujian?',
    text: 'Setelah dikonfirmasi, jawaban Anda disimpan dan dikunci. Ujian TIDAK dapat diulang.',
    okText: 'Ya, Selesaikan Ujian',
    danger: unanswered > 0,
    extra: summary,
  });
  if (ok) await doFinish(false);
}

async function doFinish(auto) {
  const E = App.exam;
  if (!E) return;
  E.finishing = true;
  if (!auto) {
    toast('Memproses', 'Menyimpan dan mengunci jawaban Anda…', 'info');
  }
  try {
    await flushOutbox();
    const d = await api('POST', '/api/participant/exam/finish');
    clearIntervals();
    App.exam = null;
    toast('Ujian selesai', d.status === 'WAKTU_HABIS' ? 'Waktu habis — jawaban yang terkirim tetap diproses.' : 'Jawaban Anda telah dikunci.', 'ok');
    location.hash = '#/hasil';
  } catch (e) {
    E.finishing = false;
    if (e.code === 'EXAM_NOT_ONGOING' || e.status === 409) {
      clearIntervals();
      App.exam = null;
      location.hash = '#/hasil';
    } else {
      toast('Gagal mengakhiri ujian', `${e.message} — jawaban tetap aman di server; sistem akan mencoba lagi.`, 'err');
      examHeartbeat();
    }
  }
}

// Keyboard: pilih opsi A–E, navigasi panah
document.addEventListener('keydown', (e) => {
  if (!App.exam) return;
  const tag = (document.activeElement?.tagName || '').toLowerCase();
  if (['input', 'textarea', 'select'].includes(tag)) return;
  const E = App.exam;
  const q = E.qs[E.cur];
  const key = e.key.toUpperCase();
  if (['A', 'B', 'C', 'D', 'E'].includes(key)) {
    const opt = q.options.find((o) => o.label === key);
    if (opt) { selectAnswer(q, key); e.preventDefault(); }
  } else if (e.key === 'ArrowRight') { gotoQuestion(E.cur + 1); e.preventDefault(); }
  else if (e.key === 'ArrowLeft' && E.flags.allow_back_navigation) { gotoQuestion(E.cur - 1); e.preventDefault(); }
});

// =====================================================================
// PANEL SUPERADMIN
// =====================================================================
const ADMIN_PAGES = {
  dashboard: { title: 'Dashboard Utama', sub: 'Statistik pelaksanaan CBT', icon: ICONS.dashboard, fn: pageDashboard },
  peserta: { title: 'Manajemen Akun Peserta', sub: 'CRUD akun & biodata peserta', icon: ICONS.users, fn: pagePeserta },
  formasi: { title: 'Manajemen Formasi', sub: 'Master formasi tenaga medis & kesehatan', icon: ICONS.layers, fn: pageFormasi },
  'soal-umum': { title: 'Bank Soal Umum', sub: 'Digunakan 20 soal per peserta', icon: ICONS.file, fn: (r) => pageBankSoal(r, 'UMUM') },
  'soal-khusus': { title: 'Bank Soal Khusus Formasi', sub: '100 soal per peserta sesuai formasi', icon: ICONS.list, fn: (r) => pageBankSoal(r, 'KHUSUS') },
  paket: { title: 'Paket Soal Peserta', sub: '20 umum + 100 khusus = 120 soal', icon: ICONS.box, fn: pagePaket },
  jadwal: { title: 'Jadwal & Durasi CBT', sub: 'Kolektif per formasi atau individual', icon: ICONS.calendar, fn: pageJadwal },
  monitoring: { title: 'Monitoring CBT', sub: 'Pemantauan ujian real-time', icon: ICONS.monitor, fn: pageMonitoring },
  hasil: { title: 'Hasil & Penilaian', sub: 'Rekapitulasi dan detail jawaban', icon: ICONS.award, fn: pageHasil },
  pengaturan: { title: 'Pengaturan Sistem', sub: 'Penilaian, periode ujian, preferensi', icon: ICONS.settings, fn: pagePengaturan },
  'akun-admin': { title: 'Akun Superadmin', sub: 'CRUD akun pengelola', icon: ICONS.shield, fn: pageAdmins },
  audit: { title: 'Audit Log', sub: 'Jejak seluruh aktivitas penting', icon: ICONS.list, fn: pageAudit },
};

function viewAdmin(app, path) {
  const key = (path.split('/')[0] || 'dashboard').replace(/\/+$/, '');
  const page = ADMIN_PAGES[key] || ADMIN_PAGES.dashboard;
  const sidebar = h('div', { class: 'sidebar', id: 'sidebar' },
    h('div', { class: 'brand' },
      h('span', { html: `<svg viewBox="0 0 96 96" xmlns="http://www.w3.org/2000/svg" style="width:38px;height:38px"><rect x="4" y="4" width="88" height="88" rx="22" fill="#1565C0"/><path d="M48 24v48M24 48h48" stroke="#fff" stroke-width="10" stroke-linecap="round"/><path d="M14 62h14l5-12 6 20 6-14 4 6h33" stroke="#00E5C0" stroke-width="3.4" fill="none" stroke-linecap="round"/></svg>` }),
      h('div', {}, h('b', {}, 'TEST-CBT'), h('small', {}, 'PANEL SUPERADMIN')),
    ),
    h('div', { class: 'nav-group' }, 'Utama'),
    navItem('dashboard', key), navItem('monitoring', key),
    h('div', { class: 'nav-group' }, 'Data & Akun'),
    navItem('peserta', key), navItem('formasi', key), navItem('akun-admin', key),
    h('div', { class: 'nav-group' }, 'Bank Soal'),
    navItem('soal-umum', key), navItem('soal-khusus', key), navItem('paket', key),
    h('div', { class: 'nav-group' }, 'Pelaksanaan'),
    navItem('jadwal', key), navItem('hasil', key),
    h('div', { class: 'nav-group' }, 'Sistem'),
    navItem('pengaturan', key), navItem('audit', key),
    h('div', { class: 'spacer' }),
    h('div', { class: 'user-mini' },
      h('div', { class: 'avatar round', style: 'display:grid;place-items:center;background:#1B4076;color:#fff;font-weight:800' }, (App.user.fullName || 'A')[0]),
      h('div', {}, h('b', {}, App.user.fullName || App.user.username), h('span', {}, 'Superadmin')),
    ),
    h('button', { class: 'nav-item', style: 'color:#F0A5AD', onclick: logoutBtn }, svgIcon(ICONS.eyeOff), 'Keluar'),
  );
  const content = h('div', { class: 'content', id: 'page-root' });
  app.append(h('div', { class: 'layout' },
    sidebar,
    h('div', { class: 'main' },
      h('div', { class: 'topbar' },
        h('button', { class: 'hamburger', onclick: () => toggleSidebar(true) }, svgIcon(ICONS.menu)),
        h('div', {}, h('div', { class: 'page-title' }, page.title), h('div', { class: 'page-sub' }, page.sub)),
        h('div', { class: 'right' },
          h('span', { class: 'clock', id: 'wita-clock' }),
          h('button', { class: 'btn btn-ghost btn-sm', onclick: logoutBtn }, 'Keluar'),
        ),
      ),
      content,
    ),
  ));
  page.fn(content);
}
function navItem(key, active) {
  const p = ADMIN_PAGES[key];
  return h('button', {
    class: `nav-item${key === active ? ' active' : ''}`,
    onclick: () => { location.hash = `#/admin/${key}`; toggleSidebar(false); },
  }, svgIcon(p.icon), p.title.replace('Manajemen ', '').replace('Bank ', ''));
}
function toggleSidebar(open) {
  const sb = $('#sidebar');
  if (!sb) return;
  sb.classList.toggle('open', open);
  let bd = $('.sidebar-backdrop');
  if (open) {
    if (!bd) { bd = h('div', { class: 'sidebar-backdrop', onclick: () => toggleSidebar(false) }); document.body.append(bd); }
  } else if (bd) bd.remove();
}

const qsB = (obj) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(obj)) if (v !== '' && v !== null && v !== undefined) p.set(k, v); return p.toString(); };
function pageHead(title, actions = []) {
  return h('div', { style: 'display:flex;gap:12px;align-items:center;flex-wrap:wrap' },
    h('h3', { style: 'font-size:1.05rem;margin-right:auto' }, title),
    actions);
}
function statCard(ico, cls, value, label) {
  return h('div', { class: 'stat' }, h('div', { class: `ico ${cls}` }, ico), h('div', {}, h('b', {}, value), h('span', {}, label)));
}
function buildTable(cols, rows) {
  const thead = h('thead', {}, h('tr', {}, cols.map((c) => h('th', { style: c.right ? 'text-align:right' : '' }, c.label))));
  const tbody = h('tbody');
  for (const r of rows) tbody.append(h('tr', {}, cols.map((c) => h('td', { style: c.right ? 'text-align:right;vertical-align:middle' : 'vertical-align:middle' }, c.cell(r)))));
  return h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' }, thead, tbody));
}
function pagerEl(total, page, per, onPage) {
  const pages = Math.max(1, Math.ceil(total / per));
  const wrap = h('div', { class: 'pager' },
    h('span', { class: 'info' }, `Total ${fmtNum(total)} data — halaman ${page}/${pages}`),
  );
  const mk = (lbl, target, dis, act) => h('button', { disabled: dis, class: act ? 'active' : '', onclick: () => onPage(target) }, lbl);
  wrap.append(mk('‹', page - 1, page <= 1));
  const window = 5;
  let start = Math.max(1, page - 2), end = Math.min(pages, start + window - 1);
  start = Math.max(1, end - window + 1);
  for (let i = start; i <= end; i++) wrap.append(mk(String(i), i, false, i === page));
  wrap.append(mk('›', page + 1, page >= pages));
  return wrap;
}

// ---------------------------------------------------------------------
// ADMIN: DASHBOARD
// ---------------------------------------------------------------------
async function pageDashboard(root) {
  root.append(skeletonRows(5));
  let d;
  try { d = await api('GET', '/api/admin/dashboard'); } catch (e) { root.innerHTML = ''; root.append(h('div', { class: 'error-state' }, e.message)); return; }
  root.innerHTML = '';
  const s = d.stats;
  root.append(h('div', { class: 'stat-grid' },
    statCard('👥', 'blue', fmtNum(s.total_participants), 'Total Peserta'),
    statCard('✅', 'teal', fmtNum(s.active_accounts), 'Akun Aktif'),
    statCard('🗓️', 'navy', fmtNum(s.scheduled), 'Terjadwal'),
    statCard('⏳', 'warn', fmtNum(s.not_yet), 'Belum Mengikuti CBT'),
    statCard('💻', 'blue', fmtNum(s.ongoing), 'Sedang Ujian'),
    statCard('🏁', 'ok', fmtNum(s.finished), 'Selesai Ujian'),
    statCard('📘', 'navy', fmtNum(s.q_umum), 'Soal Umum (aktif)'),
    statCard('📗', 'teal', fmtNum(s.q_khusus), 'Soal Khusus (aktif)'),
    statCard('🏥', 'blue', fmtNum(s.formations), 'Formasi Aktif'),
    statCard('🎯', s.avg_score === null ? 'gray' : 'teal', s.avg_score === null ? '—' : String(s.avg_score), 'Rata-rata Nilai'),
  ));

  const sd = d.charts.score_distribution;
  const binLabels = ['0-10', '10-20', '20-30', '30-40', '40-50', '50-60', '60-70', '70-80', '80-90', '90-100'];
  const sdData = binLabels.map((_, i) => Number((sd.find((x) => x.bucket === i + 1) || {}).total || 0));
  const maxOf = (arr) => Math.max(1, ...arr.map((x) => x.total ?? x));

  const chartCard = (title, cfgFn, rowsFn) => {
    const wrap = h('div', { class: 'chart-wrap' });
    return h('div', { class: 'chart-box' }, h('h4', {}, title), wrap);
  };
  root.append(h('div', { class: 'chart-grid' },
    chartCard('Jumlah Peserta per Formasi'),
    chartCard('Peserta Berdasarkan Status Ujian'),
    chartCard('Distribusi Nilai'),
    chartCard('Rata-rata Hasil per Formasi'),
  ));
  const boxes = $$('.chart-box .chart-wrap', root);
  const bf = d.charts.by_formation;
  drawChart(boxes[0], {
    type: 'bar', data: { labels: bf.map((x) => x.name), datasets: [{ data: bf.map((x) => x.total), backgroundColor: PALETTE }] },
    options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } },
  }, bf.map((x) => [x.name, x.total, maxOf(bf)]));
  const bs = d.charts.by_status;
  drawChart(boxes[1], {
    type: 'doughnut', data: { labels: bs.map((x) => badge(x.status).textContent), datasets: [{ data: bs.map((x) => x.total), backgroundColor: PALETTE }] },
    options: { plugins: { legend: { position: 'bottom' } }, cutout: '58%' },
  }, bs.map((x) => [badge(x.status).textContent, x.total, maxOf(bs)]));
  drawChart(boxes[2], {
    type: 'bar', data: { labels: binLabels, datasets: [{ label: 'Peserta', data: sdData, backgroundColor: '#1E88E5' }] },
    options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } },
  }, sdData.map((v, i) => [binLabels[i], v, Math.max(1, ...sdData)]));
  const rf = d.charts.results_by_formation;
  drawChart(boxes[3], {
    type: 'bar', data: { labels: rf.map((x) => x.name), datasets: [{ label: 'Rata-rata', data: rf.map((x) => x.avg_score || 0), backgroundColor: '#00BFA6' }] },
    options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, max: 100 } } },
  }, rf.map((x) => [x.name, x.avg_score || 0, 100]));

  const schedRows = buildTable([
    { label: 'Jadwal', cell: (r) => h('div', {}, h('div', { class: 'cell-main' }, r.title), h('div', { class: 'cell-sub' }, fmtD(r.exam_date))) },
    { label: 'Status', cell: (r) => badge(r.status) },
    { label: 'Terjadwal', cell: (r) => fmtNum(r.scheduled), right: true },
    { label: 'Berlangsung', cell: (r) => fmtNum(r.ongoing), right: true },
    { label: 'Selesai', cell: (r) => fmtNum(r.finished), right: true },
    { label: 'Rata-rata', cell: (r) => r.avg_score === null ? '—' : String(r.avg_score), right: true },
  ], d.charts.by_schedule);
  root.append(h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, 'Statistik Pelaksanaan per Jadwal'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn btn-ghost btn-sm', onclick: backupBtn }, '⬇ Backup Data (JSON)'),
        h('button', { class: 'btn btn-ghost btn-sm', onclick: () => { location.hash = '#/admin/jadwal'; } }, 'Kelola Jadwal'),
      )),
    h('div', { class: 'card-body flush' }, schedRows),
  ));
}
async function backupBtn() {
  try {
    const res = await fetch(API_BASE + '/api/admin/backup', { credentials: 'include' });
    downloadBlob(`backup-testcbt-${new Date().toISOString().slice(0, 10)}.json`, await res.blob());
    toast('Backup diunduh', 'Data JSON seluruh tabel utama.', 'ok');
  } catch (e) { toast('Backup gagal', e.message, 'err'); }
}

// ---------------------------------------------------------------------
// ADMIN: PESERTA
// ---------------------------------------------------------------------
async function pagePeserta(root) {
  const state = { page: 1, search: '', formation: '', status: '', exam: '' };
  let formations = [];
  try { formations = (await api('GET', '/api/admin/formations?active=1')).items; } catch { /* kosong */ }

  const searchIn = h('input', { class: 'input search', placeholder: 'Cari nama / NIK / no. registrasi / username…', value: state.search });
  const fSel = h('select', { class: 'input' }, h('option', { value: '' }, 'Semua formasi'), formations.map((f) => h('option', { value: f.id }, f.name)));
  const sSel = h('select', { class: 'input' }, h('option', { value: '' }, 'Status akun'), h('option', { value: 'AKTIF' }, 'AKTIF'), h('option', { value: 'NONAKTIF' }, 'NONAKTIF'));
  const eSel = h('select', { class: 'input' },
    h('option', { value: '' }, 'Status CBT'),
    ['BELUM_DIJADWALKAN', 'TERJADWAL', 'SIAP_MENGIKUTI', 'SEDANG_BERLANGSUNG', 'SELESAI', 'WAKTU_HABIS'].map((x) => h('option', { value: x }, badge(x).textContent)));
  const listWrap = h('div');

  const load = async () => {
    listWrap.innerHTML = '';
    listWrap.append(skeletonRows(5));
    try {
      const d = await api('GET', '/api/admin/participants?' + qsB({ page: state.page, per_page: 20, search: state.search, formation_id: state.formation, status: state.status, exam_status: state.exam }));
      listWrap.innerHTML = '';
      if (!d.items.length) { listWrap.append(emptyState('👥', 'Tidak ada peserta', 'Ubah filter atau tambahkan peserta baru.')); return; }
      listWrap.append(buildTable([
        { label: 'Peserta', cell: (r) => h('div', { style: 'display:flex;gap:10px;align-items:center' },
          avatarEl(r.photo_data, 'avatar'), h('div', {}, h('div', { class: 'cell-main' }, r.full_name), h('div', { class: 'cell-sub' }, `${r.participant_code} · ${r.username}`))) },
        { label: 'NIK', cell: (r) => r.nik },
        { label: 'Formasi', cell: (r) => r.formation_name || '—' },
        { label: 'Akun', cell: (r) => r.is_active ? h('span', { class: 'badge green' }, 'Aktif') : h('span', { class: 'badge gray' }, 'Nonaktif') },
        { label: 'Status CBT', cell: (r) => badge(r.exam_disp) },
        { label: 'Aksi', cell: (r) => h('div', { class: 'row-actions' },
          h('button', { class: 'btn btn-outline btn-sm', onclick: () => pesertaDetail(r.id, load) }, 'Detail'),
          h('button', { class: 'btn btn-ghost btn-sm', onclick: () => pesertaForm(r.id, load) }, 'Edit'),
          h('button', { class: 'btn btn-ghost btn-sm', onclick: () => resetPwForm(r.id, r.full_name, load) }, 'Reset PW'),
          h('button', { class: `btn btn-sm ${r.is_active ? 'btn-outline' : 'btn-teal'}`, onclick: async () => {
            await api('POST', `/api/admin/participants/${r.id}/toggle-active`, { active: !r.is_active });
            toast('Berhasil', `Akun ${r.full_name} ${r.is_active ? 'dinonaktifkan' : 'diaktifkan'}.`, 'ok'); load();
          } }, r.is_active ? 'Nonaktifkan' : 'Aktifkan'),
          h('button', { class: 'btn btn-danger btn-sm', onclick: async () => {
            if (await confirmBox({ title: 'Hapus Peserta?', text: `${r.full_name} akan dihapus (soft delete). Riwayat ujian tetap tersimpan.`, okText: 'Hapus', danger: true })) {
              try { await api('DELETE', `/api/admin/participants/${r.id}`); toast('Peserta dihapus', '', 'ok'); load(); }
              catch (e) { toast('Gagal', e.message, 'err'); }
            }
          } }, 'Hapus'),
        ) },
      ], d.items));
      listWrap.append(pagerEl(d.total, d.page, d.per_page, (p) => { state.page = p; load(); }));
    } catch (e) { listWrap.innerHTML = ''; listWrap.append(h('div', { class: 'error-state' }, e.message)); }
  };

  searchIn.oninput = debounce(() => { state.search = searchIn.value.trim(); state.page = 1; load(); }, 350);
  fSel.onchange = () => { state.formation = fSel.value; state.page = 1; load(); };
  sSel.onchange = () => { state.status = sSel.value; state.page = 1; load(); };
  eSel.onchange = () => { state.exam = eSel.value; state.page = 1; load(); };

  root.append(h('div', { class: 'card' },
    h('div', { class: 'toolbar' },
      searchIn, fSel, sSel, eSel,
      h('div', { style: 'margin-left:auto;display:flex;gap:8px;flex-wrap:wrap' },
        h('button', { class: 'btn btn-ghost btn-sm', onclick: pesertaExport }, '⬇ Export CSV'),
        h('button', { class: 'btn btn-ghost btn-sm', onclick: () => pesertaImport(load) }, '⬆ Impor CSV'),
        h('button', { class: 'btn btn-primary btn-sm', onclick: () => pesertaForm(null, load) }, '+ Tambah Peserta'),
      ),
    ),
    listWrap,
  ));
  load();
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

async function pesertaExport() {
  try {
    const res = await fetch(API_BASE + '/api/admin/participants/export', { credentials: 'include' });
    downloadBlob('data-peserta-testcbt.csv', await res.blob());
  } catch (e) { toast('Gagal export', e.message, 'err'); }
}

function pesertaForm(id, reload) {
  const isEdit = !!id;
  const m = modal({
    title: isEdit ? 'Edit Peserta' : 'Tambah Peserta', wide: true,
    onClose: () => {},
    footer: (foot) => {
      const save = h('button', { class: 'btn btn-primary' }, 'Simpan');
      save.onclick = async () => {
        save.disabled = true;
        const body = collectForm(form);
        try {
          if (isEdit) { delete body.password; await api('PUT', `/api/admin/participants/${id}`, body); }
          else await api('POST', '/api/admin/participants', body);
          toast('Berhasil', isEdit ? 'Data peserta diperbarui.' : 'Peserta baru dibuat.', 'ok');
          m.close(); reload();
        } catch (e) {
          save.disabled = false;
          toast('Gagal menyimpan', e.message, 'err');
        }
      };
      foot.append(h('button', { class: 'btn btn-ghost', onclick: () => m.close() }, 'Batal'), save);
    },
  });
  const form = h('div', { class: 'form-grid' });
  m.body.append(form);
  fillPesertaForm(form, isEdit ? id : null);
}

async function fillPesertaForm(form, id) {
  let cur = null;
  if (id) {
    try { cur = (await api('GET', `/api/admin/participants/${id}`)).participant; } catch { /* baru */ }
  }
  const formations = (await api('GET', '/api/admin/formations?active=1')).items;
  const val = (k) => cur?.[k] ?? '';
  let photoValue = cur?.photo_data || null;
  const photoPreview = h('img', { class: 'avatar', src: photoValue || '', style: 'width:90px;height:120px;object-fit:cover;border-radius:12px;border:1.5px solid var(--line);background:#EEF3F9', alt: 'foto' });
  if (!photoValue) photoPreview.style.display = 'none';
  const photoFile = h('input', { type: 'file', accept: 'image/*', class: 'input' });
  photoFile.onchange = async () => {
    const f = photoFile.files[0];
    if (!f) return;
    try {
      photoValue = await fileToDataUrl(f);
      photoPreview.src = photoValue;
      photoPreview.style.display = '';
      toast('Foto siap', 'Foto dikompres otomatis (rasio 3:4).', 'ok');
    } catch { toast('Foto tidak valid', 'Gunakan berkas gambar JPG/PNG.', 'err'); }
  };
  const birthDate = h('input', { type: 'date', class: 'input', value: cur?.birth_date ? String(cur.birth_date).slice(0, 10) : '' });
  form.append(
    fieldEl('Foto Profil (rasio 3:4)', h('div', { style: 'display:flex;gap:12px;align-items:center' }, photoPreview, h('div', {}, photoFile,
      photoValue || cur ? h('button', { class: 'btn btn-ghost btn-sm', style: 'margin-top:8px', onclick: () => { photoValue = null; photoPreview.style.display = 'none'; } }, 'Hapus Foto') : null))),
    fieldEl('Nama Lengkap *', h('input', { class: 'input', 'data-f': 'full_name', value: val('full_name') })),
    fieldEl('NIK * (16 digit)', h('input', { class: 'input', 'data-f': 'nik', value: val('nik'), maxlength: '16' })),
    fieldEl('Nomor Registrasi *', h('input', { class: 'input', 'data-f': 'participant_code', value: val('participant_code') })),
    fieldEl('Tempat Lahir', h('input', { class: 'input', 'data-f': 'birth_place', value: val('birth_place') })),
    fieldEl('Tanggal Lahir', birthDate),
    fieldEl('Jenis Kelamin', h('select', { class: 'input', 'data-f': 'gender' },
      h('option', { value: '' }, '—'), h('option', { value: 'L', selected: cur?.gender === 'L' }, 'Laki-laki'), h('option', { value: 'P', selected: cur?.gender === 'P' }, 'Perempuan'))),
    fieldEl('Profesi', h('input', { class: 'input', 'data-f': 'profession', value: val('profession') })),
    fieldEl('Formasi yang Dilamar *', h('select', { class: 'input', 'data-f': 'formation_id' },
      h('option', { value: '' }, '— Pilih formasi —'), formations.map((f) => h('option', { value: f.id, selected: cur?.formation_id === f.id }, `${f.name} (${f.code})`)))),
    fieldEl('Unit Formasi', h('input', { class: 'input', 'data-f': 'unit_name', value: val('unit_name') })),
    fieldEl('Nomor HP', h('input', { class: 'input', 'data-f': 'phone', value: val('phone') })),
    fieldEl('Email', h('input', { class: 'input', 'data-f': 'email', value: cur?.email ?? cur?.user_email ?? '' })),
    fieldEl('Username *', h('input', { class: 'input', 'data-f': 'username', value: cur?.username ?? '', autocomplete: 'off' })),
    !id ? fieldEl('Password * (min. 8)', h('input', { class: 'input', 'data-f': 'password', type: 'text', value: '' })) : null,
    fieldEl('Status Akun', h('select', { class: 'input', 'data-f': 'status' },
      h('option', { value: 'AKTIF', selected: (cur?.status || 'AKTIF') === 'AKTIF' }, 'AKTIF'),
      h('option', { value: 'NONAKTIF', selected: cur?.status === 'NONAKTIF' }, 'NONAKTIF'))),
  );
  form.dataset.birthDate = '';
  birthDate.addEventListener('change', () => { form.dataset.birthDate = birthDate.value; });
  if (cur?.birth_date) form.dataset.birthDate = String(cur.birth_date).slice(0, 10);
  form._getBirthDate = () => birthDate.value;
  form._getPhoto = () => photoValue;
}
function fieldEl(label, control, hint) {
  return h('div', { class: 'field' }, h('label', {}, label), control, hint ? h('div', { class: 'hint' }, hint) : null);
}
function collectForm(form) {
  const body = {};
  for (const inp of $$('[data-f]', form)) {
    body[inp.dataset.f] = inp.value;
  }
  body.birth_date = form._getBirthDate ? form._getBirthDate() : '';
  const photo = form._getPhoto ? form._getPhoto() : null;
  if (photo) body.photo_data = photo;
  return body;
}

async function pesertaDetail(id, reload) {
  let d;
  try { d = await api('GET', `/api/admin/participants/${id}`); } catch (e) { toast('Gagal', e.message, 'err'); return; }
  const p = d.participant;
  const m = modal({
    title: `Detail Peserta — ${p.full_name}`, wide: true,
    footer: (foot) => foot.append(h('button', { class: 'btn btn-ghost', onclick: () => m.close() }, 'Tutup')),
  });
  m.body.append(h('div', { class: 'result-head' },
    avatarEl(p.photo_data, 'avatar'),
    h('div', {}, h('h4', {}, p.full_name), h('div', { class: 'cell-sub' }, `${p.participant_code} · NIK ${p.nik} · Username: ${p.username}`),
      h('div', { style: 'margin-top:8px;display:flex;gap:8px;flex-wrap:wrap' },
        badge(p.status), p.formation_name ? h('span', { class: 'badge teal' }, p.formation_name) : null,
        d.package ? badge(d.package.status) : null)),
  ));
  m.body.append(h('div', { class: 'info-grid', style: 'margin-top:16px' },
    infoCard('Tempat, Tgl Lahir', `${p.birth_place || '—'}, ${fmtD(p.birth_date)}`),
    infoCard('Jenis Kelamin', p.gender === 'L' ? 'Laki-laki' : p.gender === 'P' ? 'Perempuan' : '—'),
    infoCard('Profesi', p.profession || '—'), infoCard('Unit Formasi', p.unit_name || '—'),
    infoCard('No. HP', p.phone || '—'), infoCard('Email', p.email || '—'),
    infoCard('Login Terakhir', p.last_login_at ? fmtDT(p.last_login_at) : 'Belum pernah'),
    infoCard('Paket Soal', d.package ? `${badge(d.package.status).textContent} · ${d.package.general_count} umum + ${d.package.specific_count} khusus` : 'Belum dibuat'),
  ));
  m.body.append(h('h4', { style: 'margin:18px 0 8px' }, 'Riwayat Ujian'));
  m.body.append(d.exams.length ? buildTable([
    { label: 'Jadwal', cell: (r) => r.schedule_title },
    { label: 'Status', cell: (r) => badge(r.status) },
    { label: 'Mulai', cell: (r) => fmtDT(r.started_at) },
    { label: 'Selesai', cell: (r) => fmtDT(r.finished_at) },
    { label: 'Nilai Akhir', cell: (r) => r.final_score ?? '—', right: true },
    { label: 'Benar', cell: (r) => `${r.correct_count ?? '—'}/${r.total_questions ?? '—'}`, right: true },
  ], d.exams) : emptyState('📝', 'Belum ada riwayat ujian'));
}

function resetPwForm(id, name, reload) {
  const input = h('input', { class: 'input', type: 'text', placeholder: 'Password baru (min. 8 karakter)' });
  const m = modal({
    title: `Reset Password — ${name}`,
    footer: (foot) => {
      const save = h('button', { class: 'btn btn-primary' }, 'Reset Password');
      save.onclick = async () => {
        try { await api('POST', `/api/admin/participants/${id}/reset-password`, { password: input.value }); toast('Password direset', 'Sesi peserta dicabut.', 'ok'); m.close(); reload && reload(); }
        catch (e) { toast('Gagal', e.message, 'err'); }
      };
      foot.append(h('button', { class: 'btn btn-ghost', onclick: () => m.close() }, 'Batal'), save);
    },
  });
  m.body.append(fieldEl('Password Baru', input, 'Segera sampaikan password baru kepada peserta melalui saluran resmi.'));
}

function pesertaImport(reload) {
  const m = modal({ title: 'Impor Peserta (CSV)', wide: true });
  const fileIn = h('input', { type: 'file', accept: '.csv,text/csv', class: 'input' });
  const preview = h('div');
  const tplRows = [['nama_lengkap', 'nik', 'nomor_registrasi', 'tempat_lahir', 'tanggal_lahir', 'jenis_kelamin', 'profesi', 'formasi', 'unit_formasi', 'nomor_hp', 'email', 'username', 'password'],
  ['Contoh Nama', '1600000000000001', 'REG-101', 'Tenggarong', '1996-05-10', 'L', 'Dokter', 'DOKUM', 'UKM Puskesmas', '081200000001', 'contoh@mail.test', 'peserta101', 'Password#101']];
  m.body.append(
    h('p', { style: 'color:var(--muted)' }, 'Gunakan template CSV (pemisah titik-koma). Formasi diisi kode atau nama formasi yang sudah ada. Semua baris divalidasi — jika ada satu baris tidak valid, tidak ada data yang diimpor.'),
    h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px' },
      h('button', { class: 'btn btn-ghost btn-sm', onclick: () => downloadBlob('template-import-peserta.csv', csvBlob(tplRows)) }, '⬇ Unduh Template'),
    ),
    fieldEl('Berkas CSV', fileIn),
    preview,
  );
  fileIn.onchange = () => {
    const f = fileIn.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const rows = parseCSV(String(reader.result));
      if (!rows.length) { toast('CSV kosong', '', 'err'); return; }
      preview.innerHTML = '';
      preview.append(h('p', {}, `Terbaca ${rows.length} baris. Mengirim ke server untuk validasi…`));
      try {
        const d = await api('POST', '/api/admin/participants/import', { rows });
        toast('Impor berhasil', `${d.imported} peserta ditambahkan.`, 'ok');
        m.close(); reload();
      } catch (e) {
        preview.innerHTML = '';
        if (e.extra && e.extra.errors) {
          preview.append(h('div', { class: 'error-state', style: 'text-align:left' }, `${e.message}`),
            buildTable([{ label: 'Baris', cell: (r) => r.line }, { label: 'Masalah', cell: (r) => r.message }], e.extra.errors.slice(0, 100)));
        } else preview.append(h('div', { class: 'error-state' }, e.message));
      }
    };
    reader.readAsText(f);
  };
}

// ---------------------------------------------------------------------
// ADMIN: FORMASI
// ---------------------------------------------------------------------
async function pageFormasi(root) {
  const listWrap = h('div');
  const load = async () => {
    listWrap.innerHTML = '';
    listWrap.append(skeletonRows(4));
    try {
      const d = await api('GET', '/api/admin/formations');
      listWrap.innerHTML = '';
      if (!d.items.length) { listWrap.append(emptyState('🏥', 'Belum ada formasi', 'Tambahkan formasi seperti Dokter Umum, Perawat, Bidan, dst.')); return; }
      listWrap.append(buildTable([
        { label: 'Kode', cell: (r) => h('span', { class: 'cell-main' }, r.code) },
        { label: 'Nama Formasi', cell: (r) => r.name },
        { label: 'Kategori', cell: (r) => h('span', { class: 'badge ' + (r.category === 'MEDIS' ? 'blue' : 'teal') }, r.category === 'MEDIS' ? 'Tenaga Medis' : 'Tenaga Kesehatan') },
        { label: 'Peserta', cell: (r) => fmtNum(r.participant_count), right: true },
        { label: 'Soal Khusus (aktif)', cell: (r) => fmtNum(r.question_count), right: true },
        { label: 'Status', cell: (r) => r.is_active ? badge('AKTIF') : badge('NONAKTIF') },
        { label: 'Aksi', cell: (r) => h('div', { class: 'row-actions' },
          h('button', { class: 'btn btn-ghost btn-sm', onclick: () => formasiForm(r, load) }, 'Edit'),
          h('button', { class: `btn btn-sm ${r.is_active ? 'btn-outline' : 'btn-teal'}`, onclick: async () => {
            await api('PUT', `/api/admin/formations/${r.id}`, { is_active: !r.is_active });
            load();
          } }, r.is_active ? 'Nonaktifkan' : 'Aktifkan'),
          h('button', { class: 'btn btn-danger btn-sm', onclick: async () => {
            if (await confirmBox({ title: 'Hapus Formasi?', text: `${r.name} akan dihapus permanen. Hanya formasi yang belum terpakai yang dapat dihapus.`, okText: 'Hapus', danger: true })) {
              try { await api('DELETE', `/api/admin/formations/${r.id}`); toast('Formasi dihapus', '', 'ok'); load(); }
              catch (e) { toast('Gagal', e.message, 'err'); }
            }
          } }, 'Hapus'),
        ) },
      ], d.items));
    } catch (e) { listWrap.append(h('div', { class: 'error-state' }, e.message)); }
  };
  root.append(h('div', { class: 'card' },
    h('div', { class: 'toolbar' },
      h('div', { style: 'margin-left:auto' },
        h('button', { class: 'btn btn-primary btn-sm', onclick: () => formasiForm(null, load) }, '+ Tambah Formasi')),
    ),
    listWrap,
  ));
  load();
}
function formasiForm(cur, reload) {
  const code = h('input', { class: 'input', value: cur?.code || '', disabled: !!cur });
  const name = h('input', { class: 'input', value: cur?.name || '' });
  const cat = h('select', { class: 'input' }, h('option', { value: 'MEDIS', selected: cur?.category === 'MEDIS' }, 'Tenaga Medis'), h('option', { value: 'KESEHATAN', selected: cur?.category !== 'MEDIS' }, 'Tenaga Kesehatan'));
  const desc = h('input', { class: 'input', value: cur?.description || '' });
  const m = modal({
    title: cur ? 'Edit Formasi' : 'Tambah Formasi',
    footer: (foot) => {
      const save = h('button', { class: 'btn btn-primary' }, 'Simpan');
      save.onclick = async () => {
        save.disabled = true;
        try {
          const body = { code: code.value.trim(), name: name.value.trim(), category: cat.value, description: desc.value.trim() };
          if (cur) { delete body.code; await api('PUT', `/api/admin/formations/${cur.id}`, body); }
          else await api('POST', '/api/admin/formations', body);
          toast('Berhasil', 'Formasi tersimpan.', 'ok');
          m.close(); reload();
        } catch (e) { save.disabled = false; toast('Gagal', e.message, 'err'); }
      };
      foot.append(h('button', { class: 'btn btn-ghost', onclick: () => m.close() }, 'Batal'), save);
    },
  });
  m.body.append(
    fieldEl('Kode Formasi *', code, 'Contoh: DOKUM, PRWT, BDAN, APT. Kategori soal khusus otomatis dibuat.'),
    fieldEl('Nama Formasi *', name),
    fieldEl('Kategori', cat),
    fieldEl('Deskripsi', desc),
  );
}

// ---------------------------------------------------------------------
// ADMIN: BANK SOAL (UMUM & KHUSUS)
// ---------------------------------------------------------------------
async function pageBankSoal(root, type) {
  const state = { page: 1, search: '', formation: '', difficulty: '', active: '' };
  const formations = (await api('GET', '/api/admin/formations')).items.filter((f) => f.is_active);
  const searchIn = h('input', { class: 'input search', placeholder: 'Cari teks soal…' });
  const fSel = type === 'KHUSUS' ? h('select', { class: 'input' },
    h('option', { value: '' }, 'Semua formasi'),
    formations.map((f) => h('option', { value: f.id, 'data-count': f.question_count }, `${f.name} (${f.question_count} soal)`))) : null;
  const dSel = h('select', { class: 'input' }, h('option', { value: '' }, 'Semua tingkat'), ['MUDAH', 'SEDANG', 'SULIT'].map((x) => h('option', { value: x }, x)));
  const aSel = h('select', { class: 'input' }, h('option', { value: '' }, 'Semua status'), h('option', { value: '1' }, 'Aktif'), h('option', { value: '0' }, 'Nonaktif'));
  const listWrap = h('div');

  const load = async () => {
    listWrap.innerHTML = '';
    listWrap.append(skeletonRows(5));
    try {
      const d = await api('GET', '/api/admin/questions?' + qsB({ page: state.page, per_page: 20, type, search: state.search, formation_id: state.formation, difficulty: state.difficulty, active: state.active }));
      listWrap.innerHTML = '';
      if (!d.items.length) { listWrap.append(emptyState('📄', 'Belum ada soal', 'Tambahkan soal secara individual atau impor massal CSV.')); return; }
      listWrap.append(buildTable([
        { label: '#', cell: (r) => String((d.page - 1) * d.per_page + d.items.indexOf(r) + 1) },
        { label: 'Pertanyaan', cell: (r) => h('div', { style: 'max-width:420px' },
          h('div', {}, r.question_text.length > 120 ? r.question_text.slice(0, 120) + '…' : r.question_text),
          h('div', { class: 'cell-sub' }, r.options?.map((o) => `${o.label}. ${o.option_text.slice(0, 28)}`).join(' · '))) },
        ...(type === 'KHUSUS' ? [{ label: 'Formasi', cell: (r) => r.formation_name || '—' }] : []),
        { label: 'Kunci', cell: (r) => h('span', { class: 'badge green' }, r.correct_label) },
        { label: 'Tingkat', cell: (r) => h('span', { class: 'badge ' + (r.difficulty === 'MUDAH' ? 'teal' : r.difficulty === 'SULIT' ? 'red' : 'blue') }, r.difficulty) },
        { label: 'Status', cell: (r) => r.is_active ? badge('AKTIF') : badge('NONAKTIF') },
        { label: 'Aksi', cell: (r) => h('div', { class: 'row-actions' },
          h('button', { class: 'btn btn-ghost btn-sm', onclick: () => questionEditor(type, formations, r, load) }, 'Edit'),
          h('button', { class: 'btn btn-danger btn-sm', onclick: async () => {
            if (await confirmBox({ title: 'Hapus Soal?', text: r.question_text.slice(0, 90) + '…', okText: 'Hapus', danger: true })) {
              try { await api('DELETE', `/api/admin/questions/${r.id}`); toast('Soal dihapus', '', 'ok'); load(); }
              catch (e) { toast('Gagal', e.message, 'err'); }
            }
          } }, 'Hapus'),
        ) },
      ], d.items));
      listWrap.append(pagerEl(d.total, d.page, d.per_page, (p) => { state.page = p; load(); }));
    } catch (e) { listWrap.innerHTML = ''; listWrap.append(h('div', { class: 'error-state' }, e.message)); }
  };
  searchIn.oninput = debounce(() => { state.search = searchIn.value.trim(); state.page = 1; load(); }, 350);
  if (fSel) fSel.onchange = () => { state.formation = fSel.value; state.page = 1; load(); };
  dSel.onchange = () => { state.difficulty = dSel.value; state.page = 1; load(); };
  aSel.onchange = () => { state.active = aSel.value; state.page = 1; load(); };

  root.append(h('div', { class: 'card' },
    h('div', { class: 'toolbar' },
      searchIn, ...(fSel ? [fSel] : []), dSel, aSel,
      h('div', { style: 'margin-left:auto;display:flex;gap:8px;flex-wrap:wrap' },
        h('button', { class: 'btn btn-ghost btn-sm', onclick: () => questionImport(type, load) }, '⬆ Impor CSV'),
        h('button', { class: 'btn btn-primary btn-sm', onclick: () => questionEditor(type, formations, null, load) }, '+ Tambah Soal'),
      ),
    ),
    listWrap,
  ));
  load();
}

function questionEditor(type, formations, cur, reload) {
  const isEdit = !!cur;
  const fSel = h('select', { class: 'input' },
    type === 'UMUM' ? h('option', { value: '' }, 'Soal umum (tidak terikat formasi)') : h('option', { value: '' }, '— Pilih formasi —'),
    formations.map((f) => h('option', { value: f.id, selected: cur?.formation_id === f.id }, `${f.name} (${f.code})`)));
  const text = h('textarea', { class: 'input', style: 'min-height:110px', placeholder: 'Tulis pertanyaan…' });
  text.value = cur?.question_text || '';
  const imgVal = { v: cur?.question_image || null };
  const imgPreview = cur?.question_image ? h('img', { src: cur.question_image, style: 'max-height:130px;border-radius:10px;border:1px solid var(--line)' }) : null;
  const imgUrl = h('input', { class: 'input', placeholder: 'https://… atau kosongkan jika pakai unggahan' });
  imgUrl.value = cur?.question_image && !cur.question_image.startsWith('data:') ? cur.question_image : '';
  const imgFile = h('input', { type: 'file', accept: 'image/*', class: 'input' });
  imgFile.onchange = async () => {
    const f = imgFile.files[0];
    if (!f) return;
    try {
      const bitmap = await createImageBitmap(f);
      const scale = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bitmap.width * scale); c.height = Math.round(bitmap.height * scale);
      c.getContext('2d').drawImage(bitmap, 0, 0, c.width, c.height);
      imgVal.v = c.toDataURL('image/jpeg', 0.82);
      toast('Gambar siap', 'Gambar dikompres otomatis.', 'ok');
    } catch { toast('Gambar tidak valid', '', 'err'); }
  };
  const optInputs = {};
  const optWrap = h('div', { class: 'form-grid' });
  for (const l of ['A', 'B', 'C', 'D', 'E']) {
    const inp = h('textarea', { class: 'input', style: 'min-height:60px', placeholder: `Pilihan ${l}` });
    inp.value = cur?.options?.find((o) => o.label === l)?.option_text || '';
    optInputs[l] = inp;
    optWrap.append(h('div', { class: 'field' },
      h('label', { style: 'display:flex;align-items:center;gap:8px' },
        h('input', { type: 'radio', name: 'q-key', value: l, checked: cur?.correct_label === l, style: 'accent-color:var(--ok);width:16px;height:16px' }),
        `Pilihan ${l}${cur?.correct_label === l ? ' (KUNCI)' : ''}`),
      inp));
  }
  const diff = h('select', { class: 'input' }, ['MUDAH', 'SEDANG', 'SULIT'].map((x) => h('option', { value: x, selected: (cur?.difficulty || 'SEDANG') === x }, x)));
  const expl = h('textarea', { class: 'input', style: 'min-height:60px' });
  expl.value = cur?.explanation || '';
  const active = h('input', { type: 'checkbox', checked: cur ? cur.is_active : true, style: 'width:18px;height:18px;accent-color:var(--teal-500)' });

  const m = modal({
    title: isEdit ? 'Edit Soal' : (type === 'UMUM' ? 'Tambah Soal Umum' : 'Tambah Soal Khusus'), wide: true,
    footer: (foot) => {
      const save = h('button', { class: 'btn btn-primary' }, 'Simpan Soal');
      save.onclick = async () => {
        save.disabled = true;
        try {
          const key = $('input[name="q-key"]:checked', m.body)?.value;
          const body = {
            type,
            formation_id: type === 'KHUSUS' ? fSel.value : null,
            question_text: text.value.trim(),
            question_image: imgVal.v || imgUrl.value.trim() || null,
            options: Object.fromEntries(['A', 'B', 'C', 'D', 'E'].map((l) => [l, optInputs[l].value.trim()])),
            correct_label: key,
            difficulty: diff.value,
            explanation: expl.value.trim() || null,
            is_active: active.checked,
          };
          if (isEdit) await api('PUT', `/api/admin/questions/${cur.id}`, body);
          else await api('POST', '/api/admin/questions', body);
          toast('Berhasil', 'Soal tersimpan.', 'ok');
          m.close(); reload();
        } catch (e) { save.disabled = false; toast('Gagal menyimpan', e.message, 'err'); }
      };
      foot.append(h('button', { class: 'btn btn-ghost', onclick: () => m.close() }, 'Batal'), save);
    },
  });
  m.body.append(
    type === 'KHUSUS' ? fieldEl('Formasi *', fSel, 'Soal khusus hanya dipakai peserta formasi terkait.') : null,
    fieldEl('Pertanyaan *', text),
    fieldEl('Gambar Soal (opsional)', h('div', {}, imgUrl, h('div', { style: 'margin-top:8px;display:flex;gap:10px;align-items:center;flex-wrap:wrap' }, imgFile, imgPreview))),
    h('h4', { style: 'margin:8px 0 4px' }, 'Pilihan Jawaban — tandai radio pada pilihan KUNCI'),
    optWrap,
    h('div', { class: 'form-grid', style: 'margin-top:10px' },
      fieldEl('Tingkat Kesulitan', diff),
      fieldEl('Status', h('label', { class: 'check-row', style: 'margin:12px 0 0' }, active, ' Soal aktif')),
      fieldEl('Pembahasan (opsional, hanya untuk admin)', expl),
    ),
  );
}

function questionImport(type, reload) {
  const m = modal({ title: 'Impor Soal (CSV)', wide: true });
  const fileIn = h('input', { type: 'file', accept: '.csv,text/csv', class: 'input' });
  const preview = h('div');
  const header = ['kategori', 'formasi', 'pertanyaan', 'gambar_url', 'pilihan_a', 'pilihan_b', 'pilihan_c', 'pilihan_d', 'pilihan_e', 'kunci', 'tingkat_kesulitan', 'pembahasan', 'status_aktif'];
  const tplRows = [header,
    type === 'UMUM'
      ? ['UMUM', '', 'Ibu kota Provinsi Kalimantan Timur adalah?', '', 'Samarinda', 'Balikpapan', 'Bontang', 'Tenggarong', 'Banjarbaru', 'A', 'MUDAH', '', 'YA']
      : ['KHUSUS', 'DOKUM', 'Penyebab tersering diare pada anak di Indonesia adalah?', '', 'Rotavirus', 'E. coli', 'Salmonella', 'Shigella', 'Giardia', 'A', 'SEDANG', 'Rotavirus merupakan penyebab tersering.', 'YA']];
  m.body.append(
    h('p', { style: 'color:var(--muted)' }, `Impor untuk kategori ${type === 'UMUM' ? 'SOAL UMUM' : 'SOAL KHUSUS'}. Kolom formasi wajib diisi kode/nama formasi untuk soal KHUSUS. Kunci diisi A–E. Tingkat: MUDAH/SEDANG/SULIT. Semua baris divalidasi (all-or-nothing).`),
    h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px' },
      h('button', { class: 'btn btn-ghost btn-sm', onclick: () => downloadBlob(type === 'UMUM' ? 'template-soal-umum.csv' : 'template-soal-khusus.csv', csvBlob(tplRows)) }, '⬇ Unduh Template'),
    ),
    fieldEl('Berkas CSV', fileIn),
    preview,
  );
  fileIn.onchange = () => {
    const f = fileIn.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const rows = parseCSV(String(reader.result));
      if (!rows.length) { toast('CSV kosong', '', 'err'); return; }
      preview.innerHTML = '';
      preview.append(h('p', {}, `Terbaca ${rows.length} soal. Mengirim ke server…`));
      try {
        const d = await api('POST', '/api/admin/questions/import', { rows });
        toast('Impor berhasil', `${d.imported} soal ditambahkan.`, 'ok');
        m.close(); reload();
      } catch (e) {
        preview.innerHTML = '';
        if (e.extra && e.extra.errors) {
          preview.append(h('div', { class: 'error-state', style: 'text-align:left' }, e.message),
            buildTable([{ label: 'Baris', cell: (r) => r.line }, { label: 'Masalah', cell: (r) => r.message }], e.extra.errors.slice(0, 100)));
        } else preview.append(h('div', { class: 'error-state' }, e.message));
      }
    };
    reader.readAsText(f);
  };
}

// ---------------------------------------------------------------------
// ADMIN: PAKET SOAL
// ---------------------------------------------------------------------
async function pagePaket(root) {
  const state = { page: 1, search: '', formation: '' };
  const formations = (await api('GET', '/api/admin/formations')).items.filter((f) => f.is_active);
  const searchIn = h('input', { class: 'input search', placeholder: 'Cari nama / no. registrasi / NIK…' });
  const fSel = h('select', { class: 'input' }, h('option', { value: '' }, 'Semua formasi'), formations.map((f) => h('option', { value: f.id }, f.name)));
  const listWrap = h('div');

  const load = async () => {
    listWrap.innerHTML = '';
    listWrap.append(skeletonRows(5));
    try {
      const d = await api('GET', '/api/admin/packages?' + qsB({ page: state.page, per_page: 20, search: state.search, formation_id: state.formation }));
      listWrap.innerHTML = '';
      if (!d.items.length) { listWrap.append(emptyState('📦', 'Tidak ada peserta', '')); return; }
      listWrap.append(buildTable([
        { label: 'Peserta', cell: (r) => h('div', {}, h('div', { class: 'cell-main' }, r.full_name), h('div', { class: 'cell-sub' }, `${r.participant_code} · ${r.formation_name || '—'}`)) },
        { label: 'Paket', cell: (r) => r.package_id ? badge(r.package_status) : h('span', { class: 'badge gray' }, 'Belum dibuat') },
        { label: 'Komposisi', cell: (r) => h('div', { class: 'count-chips' },
          h('span', { class: `count-chip ${Number(r.general_count) === 20 ? 'ok' : 'bad'}` }, `${r.general_count ?? 0}/20 umum`),
          h('span', { class: `count-chip ${Number(r.specific_count) === 100 ? 'ok' : 'bad'}` }, `${r.specific_count ?? 0}/100 khusus`),
          h('span', { class: `count-chip ${(Number(r.general_count) === 20 && Number(r.specific_count) === 100) ? 'ok' : 'bad'}` }, `${(Number(r.general_count) || 0) + (Number(r.specific_count) || 0)}/120 total`)) },
        { label: 'Ujian Dimulai', cell: (r) => r.exam_started ? h('span', { class: 'badge red' }, 'Ya') : h('span', { class: 'badge gray' }, 'Belum') },
        { label: 'Aksi', cell: (r) => h('div', { class: 'row-actions' },
          h('button', { class: 'btn btn-outline btn-sm', onclick: () => paketEditor(r, load) }, 'Atur Soal'),
          r.package_id && r.package_status === 'TERKUNCI'
            ? h('button', { class: 'btn btn-ghost btn-sm', onclick: async () => {
              if (await confirmBox({ title: 'Buka Kunci Paket?', text: 'Paket dapat diubah ulang selama ujian belum dimulai.', okText: 'Buka Kunci' })) {
                try { await api('POST', `/api/admin/packages/${r.participant_id}/unlock`); toast('Paket dibuka', 'Kunci kembali sebelum ujian.', 'ok'); load(); }
                catch (e) { toast('Gagal', e.message, 'err'); }
              }
            } }, 'Buka Kunci')
            : r.package_id ? h('button', { class: 'btn btn-teal btn-sm', onclick: async () => {
              try { const dd = await api('POST', `/api/admin/packages/${r.participant_id}/lock`); toast('Paket dikunci', dd.message, 'ok'); load(); }
              catch (e) { toast('Gagal', e.message, 'err'); }
            } }, 'Kunci Paket') : null,
        ) },
      ], d.items));
      listWrap.append(pagerEl(d.total, d.page, d.per_page, (p) => { state.page = p; load(); }));
    } catch (e) { listWrap.innerHTML = ''; listWrap.append(h('div', { class: 'error-state' }, e.message)); }
  };
  searchIn.oninput = debounce(() => { state.search = searchIn.value.trim(); state.page = 1; load(); }, 350);
  fSel.onchange = () => { state.formation = fSel.value; state.page = 1; load(); };

  root.append(h('div', { class: 'card' },
    h('div', { class: 'toolbar' },
      searchIn, fSel,
      h('div', { style: 'margin-left:auto;display:flex;gap:8px;flex-wrap:wrap' },
        h('button', { class: 'btn btn-ghost btn-sm', onclick: () => paketGenerateFormation(formations, load) }, '⚡ Generate Massal per Formasi'),
      ),
    ),
    listWrap,
  ));
  load();
}

function paketGenerateFormation(formations, reload) {
  const fSel = h('select', { class: 'input' }, formations.map((f) => h('option', { value: f.id }, `${f.name} (${f.question_count} soal khusus aktif)`)));
  const m = modal({
    title: 'Generate Paket Massal per Formasi',
    footer: (foot) => {
      const save = h('button', { class: 'btn btn-teal' }, 'Generate & Kunci');
      save.onclick = async () => {
        save.disabled = true;
        save.innerHTML = '<span class="spinner"></span> Memproses…';
        try {
          const d = await api('POST', '/api/admin/packages/generate-formation', { formation_id: fSel.value });
          m.close();
          toast('Generate selesai', `${d.success.length} peserta berhasil, ${d.failed.length} gagal.`, d.failed.length ? 'warn' : 'ok');
          if (d.failed.length) {
            const mm = modal({ title: 'Peserta yang Gagal', footer: (f2) => f2.append(h('button', { class: 'btn btn-ghost', onclick: () => mm.close() }, 'Tutup')) });
            mm.body.append(buildTable([{ label: 'Peserta', cell: (r) => r.participant_code }, { label: 'Alasan', cell: (r) => r.reason }], d.failed));
          }
          reload();
        } catch (e) { save.disabled = false; save.textContent = 'Generate & Kunci'; toast('Gagal', e.message, 'err'); }
      };
      foot.append(h('button', { class: 'btn btn-ghost', onclick: () => m.close() }, 'Batal'), save);
    },
  });
  m.body.append(
    h('p', { style: 'color:var(--muted)' }, 'Sistem memilih 20 soal umum + 100 soal khusus secara acak untuk SETIAP peserta aktif pada formasi ini, lalu mengunci paketnya (snapshot dibuat bila peserta sudah terjadwal). Peserta yang sudah memulai ujian dikecualikan.'),
    fieldEl('Formasi', fSel),
  );
}

async function paketEditor(row, reload) {
  let d;
  try { d = await api('GET', `/api/admin/packages/${row.participant_id}`); } catch (e) { toast('Gagal', e.message, 'err'); return; }
  const mode = { value: 'RANDOM' };
  const picked = { umum: new Set(), khusus: new Set() };
  for (const q of d.questions) (q.type === 'UMUM' ? picked.umum : picked.khusus).add(q.question_id);

  const chips = h('div', { class: 'count-chips' },
    h('span', { class: `count-chip ${d.bank.umum >= 20 ? 'ok' : 'bad'}` }, `Bank umum: ${d.bank.umum} (perlu ≥20)`),
    h('span', { class: `count-chip ${d.bank.khusus >= 100 ? 'ok' : 'bad'}` }, `Bank khusus ${d.participant.formation_name}: ${d.bank.khusus} (perlu ≥100)`),
  );

  const manualWrap = h('div');
  const buildPicker = (title, type, needed) => {
    const search = h('input', { class: 'input', placeholder: 'Cari soal…', style: 'margin-bottom:8px' });
    const list = h('div', { class: 'picker-list' });
    const counter = h('span', { class: `count-chip bad` }, `0/${needed}`);
    let all = d.questions; // detail hanya berisi soal dalam paket; ambil bank penuh via list
    const loadPicker = async () => {
      list.innerHTML = '';
      try {
        const resp = await api('GET', '/api/admin/questions?' + qsB({ type, formation_id: type === 'KHUSUS' ? d.participant.formation_id : '', per_page: 100, search: search.value.trim() }));
        all = resp.items;
        list.innerHTML = '';
        if (!all.length) list.append(emptyState('📄', 'Bank soal kosong'));
        for (const q of all) {
          const cb = h('input', { type: 'checkbox' });
          cb.checked = picked[type].has(q.id);
          const item = h('label', { class: 'picker-item' },
            cb,
            h('div', {}, h('div', {}, q.question_text.length > 90 ? q.question_text.slice(0, 90) + '…' : q.question_text),
              h('div', { class: 'pv' }, `${q.difficulty} · kunci ${q.correct_label}`)),
            h('span', { class: 'pk' }, q.correct_label),
          );
          cb.addEventListener('change', () => {
            if (cb.checked) picked[type].add(q.id); else picked[type].delete(q.id);
            counter.textContent = `${picked[type].size}/${needed}`;
            counter.className = `count-chip ${picked[type].size === needed ? 'ok' : 'bad'}`;
          });
          list.append(item);
        }
        counter.textContent = `${picked[type].size}/${needed}`;
        counter.className = `count-chip ${picked[type].size === needed ? 'ok' : 'bad'}`;
      } catch (e) { list.append(h('div', { class: 'error-state' }, e.message)); }
    };
    search.oninput = debounce(loadPicker, 300);
    return h('div', { class: 'card', style: 'margin-top:10px' },
      h('div', { class: 'card-head' }, h('h4', {}, title), counter),
      h('div', { class: 'card-body' }, search, list),
    );
  };
  const pickerU = buildPicker('Soal Umum — pilih tepat 20', 'UMUM', 20);
  const pickerK = buildPicker('Soal Khusus Formasi — pilih tepat 100', 'KHUSUS', 100);
  manualWrap.append(pickerU, pickerK);
  loadPickerManual();

  async function loadPickerManual() { /* picker memuat sendiri */ }

  const radioRandom = h('input', { type: 'radio', name: 'pkg-mode', value: 'RANDOM', checked: true });
  const radioManual = h('input', { type: 'radio', name: 'pkg-mode', value: 'MANUAL' });
  const manualSection = h('div', { hidden: true }, manualWrap);
  radioRandom.addEventListener('change', () => { manualSection.hidden = true; mode.value = 'RANDOM'; });
  radioManual.addEventListener('change', () => { manualSection.hidden = false; mode.value = 'MANUAL'; });

  const m = modal({
    title: `Paket Soal — ${d.participant.full_name}`, wide: true,
    footer: (foot) => {
      const saveBtn = h('button', { class: 'btn btn-primary' }, 'Simpan Paket');
      saveBtn.onclick = async () => {
        saveBtn.disabled = true;
        try {
          await api('POST', '/api/admin/packages/save', {
            participant_id: d.participant.id,
            mode: mode.value,
            general_ids: mode.value === 'MANUAL' ? [...picked.umum] : undefined,
            specific_ids: mode.value === 'MANUAL' ? [...picked.khusus] : undefined,
          });
          toast('Paket tersimpan', '20 umum + 100 khusus = 120 soal. Jangan lupa KUNCI paket.', 'ok');
          m.close(); reload();
        } catch (e) { saveBtn.disabled = false; toast('Gagal', e.message, 'err'); }
      };
      foot.append(h('button', { class: 'btn btn-ghost', onclick: () => m.close() }, 'Batal'), saveBtn);
      if (d.package && d.package.status !== 'TERKUNCI' && !d.exam_started) {
        const lockBtn = h('button', { class: 'btn btn-teal', onclick: async () => {
          try { const dd = await api('POST', `/api/admin/packages/${d.participant.id}/lock`); toast('Terkunci', dd.message, 'ok'); m.close(); reload(); }
          catch (e) { toast('Gagal', e.message, 'err'); }
        } }, 'Kunci Paket');
        foot.prepend(lockBtn);
      }
    },
  });
  m.body.append(
    h('div', { style: 'display:flex;gap:12px;align-items:center;flex-wrap:wrap' },
      h('div', {}, h('b', {}, `${d.participant.full_name} (${d.participant.participant_code})`),
        h('div', { class: 'cell-sub' }, `Formasi: ${d.participant.formation_name || '—'} · ${d.exam_started ? 'UJIAN SUDAH DIMULAI — paket terkunci' : 'Ujian belum dimulai'}`)),
      h('div', { style: 'margin-left:auto' }, chips),
    ),
    h('div', { style: 'margin-top:14px;display:grid;gap:8px' },
      h('label', { class: 'check-row' }, radioRandom, ' 🎲 ACAK — sistem memilih 20 umum + 100 khusus secara acak dari bank soal aktif'),
      h('label', { class: 'check-row' }, radioManual, ' ✍️ MANUAL — pilih soal satu per satu'),
    ),
    manualSection,
    d.package ? h('p', { style: 'margin-top:12px;color:var(--muted)' }, `Paket saat ini: ${badge(d.package.status).textContent} — ${d.package.general_count} umum + ${d.package.specific_count} khusus${d.package.locked_at ? ` · dikunci ${fmtDT(d.package.locked_at)}` : ''}`) : null,
  );
}

// ---------------------------------------------------------------------
// ADMIN: JADWAL
// ---------------------------------------------------------------------
async function pageJadwal(root) {
  const state = { page: 1, search: '', status: '' };
  const formations = (await api('GET', '/api/admin/formations?active=1')).items;
  const listWrap = h('div');
  const searchIn = h('input', { class: 'input search', placeholder: 'Cari judul jadwal…' });
  const sSel = h('select', { class: 'input' }, h('option', { value: '' }, 'Semua status'), ['DRAFT', 'AKTIF', 'DIBATALKAN', 'SELESAI'].map((x) => h('option', { value: x }, badge(x).textContent)));

  const load = async () => {
    listWrap.innerHTML = '';
    listWrap.append(skeletonRows(4));
    try {
      const d = await api('GET', '/api/admin/schedules?' + qsB({ page: state.page, per_page: 20, search: state.search, status: state.status }));
      listWrap.innerHTML = '';
      if (!d.items.length) { listWrap.append(emptyState('🗓️', 'Belum ada jadwal', 'Buat jadwal kolektif per formasi atau individual per peserta.')); return; }
      listWrap.append(buildTable([
        { label: 'Jadwal', cell: (r) => h('div', {}, h('div', { class: 'cell-main' }, r.title), h('div', { class: 'cell-sub' }, `${r.formation_name ? 'Kolektif: ' + r.formation_name : 'Individual'} · ${fmtD(r.exam_date)}`)) },
        { label: 'Pelaksanaan (WITA)', cell: (r) => `${fmtT(r.start_at)} – ${fmtT(r.end_at)}` },
        { label: 'Durasi', cell: (r) => `${r.duration_minutes} mnt` },
        { label: 'Peserta', cell: (r) => `${r.scheduled_count} · ${r.ongoing_count} jalan · ${r.finished_count} selesai` },
        { label: 'Status', cell: (r) => badge(r.status) },
        { label: 'Aksi', cell: (r) => h('div', { class: 'row-actions' },
          h('button', { class: 'btn btn-outline btn-sm', onclick: () => jadwalDetail(r.id, load) }, 'Detail'),
          !['SELESAI', 'DIBATALKAN'].includes(r.status) && r.ongoing_count === 0 && r.finished_count === 0 ? h('button', { class: 'btn btn-ghost btn-sm', onclick: () => jadwalForm(r, formations, load) }, 'Edit') : null,
          r.status === 'AKTIF' || r.status === 'DRAFT' ? h('button', { class: 'btn btn-ghost btn-sm', onclick: () => jadwalToggle(r, load) }, r.status === 'AKTIF' ? 'Jadikan Draf' : 'Aktifkan') : null,
          ['AKTIF', 'DRAFT'].includes(r.status) ? h('button', { class: 'btn btn-danger btn-sm', onclick: () => jadwalCancel(r.id, load) }, 'Batalkan') : null,
        ) },
      ], d.items));
      listWrap.append(pagerEl(d.total, d.page, d.per_page, (p) => { state.page = p; load(); }));
    } catch (e) { listWrap.innerHTML = ''; listWrap.append(h('div', { class: 'error-state' }, e.message)); }
  };
  searchIn.oninput = debounce(() => { state.search = searchIn.value.trim(); state.page = 1; load(); }, 350);
  sSel.onchange = () => { state.status = sSel.value; state.page = 1; load(); };
  root.append(h('div', { class: 'card' },
    h('div', { class: 'toolbar' }, searchIn, sSel,
      h('div', { style: 'margin-left:auto' }, h('button', { class: 'btn btn-primary btn-sm', onclick: () => jadwalForm(null, formations, load) }, '+ Buat Jadwal CBT'))),
    listWrap,
  ));
  load();
}

async function jadwalDetail(id, reload) {
  let d;
  try { d = await api('GET', `/api/admin/schedules/${id}`); } catch (e) { toast('Gagal', e.message, 'err'); return; }
  const s = d.schedule;
  const m = modal({
    title: `Jadwal — ${s.title}`, wide: true,
    footer: (foot) => foot.append(h('button', { class: 'btn btn-ghost', onclick: () => { m.close(); reload && reload(); } }, 'Tutup')),
  });
  m.body.append(h('div', { class: 'info-grid' },
    infoCard('Tanggal', fmtD(s.exam_date)),
    infoCard('Mulai (WITA)', fmtDT(s.start_at)),
    infoCard('Batas Akhir (WITA)', fmtDT(s.end_at)),
    infoCard('Durasi', `${s.duration_minutes} menit`),
    infoCard('Target', s.formation_id ? `Kolektif — ${s.formation_name || ''}` : 'Individual'),
    infoCard('Status', badge(s.status)),
    infoCard('Acak Soal', tri(s.is_random_questions)),
    infoCard('Kembali ke Soal', tri(s.allow_back_navigation)),
    infoCard('Tandai Soal', tri(s.allow_mark_review)),
    infoCard('Nilai ke Peserta', tri(s.show_score_to_participant)),
    infoCard('Status Kelulusan', tri(s.show_passing_status)),
    infoCard('Keterangan', s.description || '—'),
    s.cancel_reason ? infoCard('Alasan Pembatalan', s.cancel_reason) : null,
  ));
  m.body.append(h('h4', { style: 'margin:18px 0 8px' }, `Peserta Terjadwal (${d.participants.length})`));
  m.body.append(d.participants.length ? buildTable([
    { label: 'Peserta', cell: (r) => h('div', {}, h('div', { class: 'cell-main' }, r.full_name), h('div', { class: 'cell-sub' }, r.participant_code)) },
    { label: 'Formasi', cell: (r) => r.formation_code || '—' },
    { label: 'Status Ujian', cell: (r) => r.exam_status ? badge(r.exam_status) : badge('TERJADWAL') },
    { label: 'Mulai', cell: (r) => fmtT(r.started_at) },
    { label: 'Selesai', cell: (r) => fmtT(r.finished_at) },
    { label: 'Nilai', cell: (r) => r.final_score ?? '—', right: true },
  ], d.participants) : emptyState('👥', 'Tidak ada peserta'));
}
function tri(v) {
  if (v === true) return h('span', { class: 'badge green' }, 'Ya');
  if (v === false) return h('span', { class: 'badge gray' }, 'Tidak');
  return h('span', { class: 'badge blue' }, 'Ikut Global');
}

function jadwalForm(cur, formations, reload) {
  const isEdit = !!cur;
  const title = h('input', { class: 'input', value: cur?.title || '' });
  const desc = h('textarea', { class: 'input', style: 'min-height:60px' });
  desc.value = cur?.description || '';
  const dateIn = h('input', { type: 'date', class: 'input', value: cur?.exam_date ? String(cur.exam_date).slice(0, 10) : '' });
  const startIn = h('input', { type: 'datetime-local', class: 'input', value: cur ? isoToLocalInput(cur.start_at) : '' });
  const endIn = h('input', { type: 'datetime-local', class: 'input', value: cur ? isoToLocalInput(cur.end_at) : '' });
  const durIn = h('input', { type: 'number', class: 'input', min: '1', max: '600', value: cur?.duration_minutes || 120 });
  const rFormation = h('input', { type: 'radio', name: 'jd-target', value: 'FORMATION', checked: !cur || !!cur.formation_id });
  const rIndividual = h('input', { type: 'radio', name: 'jd-target', value: 'INDIVIDUAL', checked: cur && !cur.formation_id });
  const fSel = h('select', { class: 'input' }, formations.map((f) => h('option', { value: f.id, selected: cur?.formation_id === f.id }, `${f.name} (${f.code})`)));

  const pickWrap = h('div', { class: 'picker-list', style: 'max-height:220px' });
  let participants = [];
  api('GET', '/api/admin/participants?per_page=100&status=AKTIF').then((d) => {
    participants = d.items;
    renderPick();
  }).catch(() => {});
  const picked = new Set();
  const searchPick = h('input', { class: 'input', placeholder: 'Cari peserta…', style: 'margin-bottom:8px' });
  function renderPick(filter = '') {
    pickWrap.innerHTML = '';
    for (const p of participants) {
      if (filter && !(`${p.full_name} ${p.participant_code} ${p.nik}`.toLowerCase().includes(filter.toLowerCase()))) continue;
      const cb = h('input', { type: 'checkbox' });
      cb.checked = picked.has(p.id);
      cb.addEventListener('change', () => { if (cb.checked) picked.add(p.id); else picked.delete(p.id); pickedCount(); });
      pickWrap.append(h('label', { class: 'picker-item' }, cb,
        h('div', {}, h('div', {}, p.full_name), h('div', { class: 'pv' }, `${p.participant_code} · ${p.formation_name || '—'}`))));
    }
  }
  searchPick.oninput = debounce(() => renderPick(searchPick.value.trim()), 250);
  const indWrap = h('div', { hidden: true }, fieldEl('Pilih Peserta', searchPick), pickWrap, h('div', { class: 'hint', style: 'margin-top:6px' }, 'Peserta terpilih: 0'));
  const pickedCount = () => { indWrap.querySelector('.hint').textContent = `Peserta terpilih: ${picked.size}`; };
  rFormation.addEventListener('change', () => { indWrap.hidden = true; });
  rIndividual.addEventListener('change', () => { indWrap.hidden = false; pickedCount(); });

  const triSelect = (label, key, def) => {
    const sel = h('select', { class: 'input', 'data-ov': key },
      h('option', { value: '' }, 'Ikuti Pengaturan Global'),
      h('option', { value: '1', selected: cur?.[key] === true }, 'Ya'),
      h('option', { value: '0', selected: cur?.[key] === false }, 'Tidak'));
    return fieldEl(label, sel);
  };
  const statusSel = h('select', { class: 'input' },
    h('option', { value: 'AKTIF', selected: (cur?.status || 'AKTIF') === 'AKTIF' }, 'AKTIF (dapat diikuti)'),
    h('option', { value: 'DRAFT', selected: cur?.status === 'DRAFT' }, 'DRAF (belum aktif)'));

  const m = modal({
    title: isEdit ? 'Edit Jadwal CBT' : 'Buat Jadwal CBT', wide: true,
    footer: (foot) => {
      const save = h('button', { class: 'btn btn-primary' }, 'Simpan Jadwal');
      save.onclick = async () => {
        save.disabled = true;
        const ov = {};
        for (const s of $$('select[data-ov]', m.body)) ov[s.dataset.ov] = s.value === '' ? null : s.value === '1';
        const body = {
          title: title.value.trim(), description: desc.value.trim(),
          exam_date: dateIn.value,
          start_at: startIn.value, end_at: endIn.value,
          duration_minutes: Number(durIn.value),
          target_mode: $('input[name="jd-target"]:checked', m.body).value,
          formation_id: fSel.value,
          participant_ids: [...picked],
          status: statusSel.value,
          ...ov,
        };
        try {
          if (isEdit) await api('PUT', `/api/admin/schedules/${cur.id}`, body);
          else await api('POST', '/api/admin/schedules', body);
          toast('Berhasil', 'Jadwal tersimpan.', 'ok');
          m.close(); reload();
        } catch (e) { save.disabled = false; toast('Gagal', e.message, 'err'); }
      };
      foot.append(h('button', { class: 'btn btn-ghost', onclick: () => m.close() }, 'Batal'), save);
    },
  });
  m.body.append(
    fieldEl('Judul Jadwal *', title),
    fieldEl('Keterangan Ujian', desc),
    h('div', { class: 'form-grid' },
      fieldEl('Tanggal Ujian *', dateIn),
      fieldEl('Durasi Ujian (menit) *', durIn, 'Waktu pengerjaan per peserta; deadline = mulai + durasi (maks. batas akhir).'),
      fieldEl('Jam Mulai * (WITA)', startIn),
      fieldEl('Batas Akhir * (WITA)', endIn, 'Peserta harus SELESAI sebelum waktu ini.'),
    ),
    h('h4', { style: 'margin:8px 0' }, 'Target Peserta'),
    h('div', { style: 'display:grid;gap:8px' },
      h('label', { class: 'check-row' }, rFormation, ' Kolektif — seluruh peserta aktif pada suatu formasi'),
      h('label', { class: 'check-row' }, rIndividual, ' Individual — pilih peserta tertentu'),
    ),
    fieldEl('Formasi', fSel),
    indWrap,
    h('h4', { style: 'margin:10px 0' }, 'Pengaturan Ujian (opsional — kosongkan untuk ikuti global)'),
    h('div', { class: 'form-grid' },
      triSelect('Soal dikerjakan acak', 'is_random_questions'),
      triSelect('Boleh kembali ke soal sebelumnya', 'allow_back_navigation'),
      triSelect('Boleh menandai soal', 'allow_mark_review'),
      triSelect('Nilai ditampilkan ke peserta', 'show_score_to_participant'),
      triSelect('Status kelulusan ke peserta', 'show_passing_status'),
      fieldEl('Status Jadwal', statusSel),
    ),
  );
}

async function jadwalToggle(r, reload) {
  try {
    await api('POST', `/api/admin/schedules/${r.id}/status`, { status: r.status === 'AKTIF' ? 'DRAFT' : 'AKTIF' });
    toast('Status jadwal diubah', '', 'ok'); reload();
  } catch (e) { toast('Gagal', e.message, 'err'); }
}
function jadwalCancel(id, reload) {
  const reason = h('textarea', { class: 'input', placeholder: 'Tulis alasan pembatalan (min. 5 karakter)…' });
  const m = modal({
    title: 'Batalkan Jadwal',
    footer: (foot) => {
      const save = h('button', { class: 'btn btn-danger' }, 'Batalkan Jadwal');
      save.onclick = async () => {
        try { await api('POST', `/api/admin/schedules/${id}/cancel`, { reason: reason.value.trim() }); toast('Jadwal dibatalkan', '', 'ok'); m.close(); reload(); }
        catch (e) { toast('Gagal', e.message, 'err'); }
      };
      foot.append(h('button', { class: 'btn btn-ghost', onclick: () => m.close() }, 'Kembali'), save);
    },
  });
  m.body.append(fieldEl('Alasan Pembatalan *', reason, 'Alasan tercatat di audit log dan tampil pada detail jadwal.'));
}

// ---------------------------------------------------------------------
// ADMIN: MONITORING
// ---------------------------------------------------------------------
async function pageMonitoring(root) {
  const chips = h('div', { class: 'chip-row' });
  const ongoingWrap = h('div');
  const finishedWrap = h('div');
  root.append(
    h('div', { class: 'card' },
      h('div', { class: 'toolbar' },
        chips,
        h('span', { style: 'margin-left:auto;color:var(--muted);font-size:.8rem' }, 'Diperbarui otomatis setiap 10 detik · ', h('span', { id: 'mon-time' })),
      ),
      h('div', { class: 'card-body' }, h('h4', { style: 'margin-bottom:10px' }, '🔴 Sedang Berlangsung'), ongoingWrap),
    ),
    h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h3', {}, 'Selesai Terbaru')),
      h('div', { class: 'card-body' }, finishedWrap),
    ),
    h('div', { class: 'legend', style: 'padding:0 4px' },
      h('div', { class: 'li' }, h('span', { class: 'mon-dot gray' }), 'Belum mulai'),
      h('div', { class: 'li' }, h('span', { class: 'mon-dot blue' }), 'Sedang berlangsung'),
      h('div', { class: 'li' }, h('span', { class: 'mon-dot green' }), 'Selesai'),
      h('div', { class: 'li' }, h('span', { class: 'mon-dot red' }), 'Waktu habis'),
      h('div', { class: 'li' }, h('span', { class: 'mon-dot yellow' }), 'Perlu perhatian / koneksi bermasalah'),
    ),
  );

  const load = async () => {
    let d;
    try { d = await api('GET', '/api/admin/monitoring'); } catch (e) { ongoingWrap.innerHTML = ''; ongoingWrap.append(h('div', { class: 'error-state' }, e.message)); return; }
    $('#mon-time').textContent = fmtT(d.server_time) + ' WITA';
    chips.innerHTML = '';
    chips.append(
      h('span', { class: 'badge blue' }, `Berlangsung: ${d.summary.ongoing}`),
      h('span', { class: 'badge gray' }, `Belum mulai: ${d.summary.pending}`),
      h('span', { class: 'badge green' }, `Selesai: ${d.summary.selesai}`),
      h('span', { class: 'badge red' }, `Waktu habis: ${d.summary.waktu_habis}`),
    );
    ongoingWrap.innerHTML = '';
    if (!d.ongoing.length) { ongoingWrap.append(emptyState('🖥️', 'Tidak ada ujian berlangsung', 'Peserta yang memulai ujian akan tampil di sini secara real-time.')); }
    else {
      ongoingWrap.append(buildTable([
        { label: 'Peserta', cell: (r) => h('div', { style: 'display:flex;gap:10px;align-items:center' },
          avatarEl(null, 'mini-avatar'),
          h('div', {}, h('div', { class: 'cell-main' }, r.full_name), h('div', { class: 'cell-sub' }, `${r.participant_code} · ${r.formation_name || '—'}`))) },
        { label: 'Jadwal', cell: (r) => r.schedule_title },
        { label: 'Mulai', cell: (r) => fmtT(r.started_at) },
        { label: 'Sisa Waktu', cell: (r) => {
          const sp = h('span', { 'data-dl': new Date(r.deadline_at).getTime(), style: 'font-weight:800;font-variant-numeric:tabular-nums' });
          return sp;
        } },
        { label: 'Progress', cell: (r) => `${r.answered}/${r.total_questions}` },
        { label: 'Sinkron Terakhir', cell: (r) => {
          const seen = r.last_seen ? new Date(r.last_seen).getTime() : 0;
          const diff = seen ? (serverNow() - seen) / 1000 : null;
          const cls = diff === null ? 'yellow' : diff < 40 ? 'green' : diff < 120 ? 'yellow' : 'red';
          const lbl = diff === null ? '—' : diff < 40 ? 'Baik' : diff < 120 ? 'Tertunda' : 'Perlu Perhatian';
          return h('span', { class: 'badge ' + cls }, `${lbl}${diff !== null ? ` · ${Math.round(diff)}s lalu` : ''}`);
        } },
        { label: 'Status', cell: () => h('span', { class: 'mon-dot blue', style: 'display:inline-block' }) },
      ], d.ongoing));
    }
    finishedWrap.innerHTML = '';
    if (!d.recent_finished.length) finishedWrap.append(emptyState('🏁', 'Belum ada peserta selesai'));
    else finishedWrap.append(buildTable([
      { label: 'Peserta', cell: (r) => h('div', {}, h('div', { class: 'cell-main' }, r.full_name), h('div', { class: 'cell-sub' }, r.participant_code)) },
      { label: 'Formasi', cell: (r) => r.formation_name || '—' },
      { label: 'Jadwal', cell: (r) => r.schedule_title },
      { label: 'Status', cell: (r) => badge(r.status) },
      { label: 'Nilai', cell: (r) => r.final_score ?? '—', right: true },
      { label: 'Selesai', cell: (r) => fmtT(r.finished_at) },
    ], d.recent_finished));
    bindCountdowns();
  };
  every(10000, load);
}

function bindCountdowns() {
  const update = () => {
    for (const el of $$('span[data-dl]')) {
      el.textContent = fmtClock(Number(el.dataset.dl) - serverNow());
    }
  };
  update();
  if (!bindCountdowns._timer) bindCountdowns._timer = setInterval(update, 1000);
  return update;
}

// ---------------------------------------------------------------------
// ADMIN: HASIL
// ---------------------------------------------------------------------
async function pageHasil(root) {
  const state = { page: 1, search: '', formation: '', schedule: '', status: '' };
  const formations = (await api('GET', '/api/admin/formations')).items;
  const schedules = (await api('GET', '/api/admin/schedules?per_page=50')).items;
  const searchIn = h('input', { class: 'input search', placeholder: 'Cari nama / NIK / no. registrasi…' });
  const fSel = h('select', { class: 'input' }, h('option', { value: '' }, 'Semua formasi'), formations.map((f) => h('option', { value: f.id }, f.name)));
  const sSel = h('select', { class: 'input' }, h('option', { value: '' }, 'Semua jadwal'), schedules.map((s) => h('option', { value: s.id }, s.title)));
  const stSel = h('select', { class: 'input' }, h('option', { value: '' }, 'Semua status'), h('option', { value: 'SELESAI' }, 'Selesai'), h('option', { value: 'WAKTU_HABIS' }, 'Waktu Habis'));
  const listWrap = h('div');
  let lastItems = [];

  const load = async () => {
    listWrap.innerHTML = '';
    listWrap.append(skeletonRows(5));
    try {
      const d = await api('GET', '/api/admin/results?' + qsB({ page: state.page, per_page: 20, search: state.search, formation_id: state.formation, schedule_id: state.schedule, status: state.status }));
      lastItems = d.items;
      listWrap.innerHTML = '';
      if (!d.items.length) { listWrap.append(emptyState('🎯', 'Belum ada hasil', 'Hasil muncul setelah peserta menyelesaikan ujian.')); return; }
      listWrap.append(buildTable([
        { label: 'Peserta', cell: (r) => h('div', {}, h('div', { class: 'cell-main' }, r.full_name), h('div', { class: 'cell-sub' }, `${r.participant_code} · NIK ${r.nik}`)) },
        { label: 'Formasi', cell: (r) => r.formation_name || '—' },
        { label: 'Jadwal', cell: (r) => r.schedule_title },
        { label: 'Benar', cell: (r) => `${r.correct_count}/${r.total_questions}`, right: true },
        { label: 'Salah', cell: (r) => fmtNum(r.wrong_count), right: true },
        { label: 'Kosong', cell: (r) => fmtNum(r.unanswered_count), right: true },
        { label: 'Nilai Umum', cell: (r) => fmtNum(r.score_general), right: true },
        { label: 'Nilai Khusus', cell: (r) => fmtNum(r.score_specific), right: true },
        { label: 'Nilai Akhir', cell: (r) => h('b', {}, fmtNum(r.final_score)), right: true },
        { label: 'Status', cell: (r) => badge(r.status) },
        { label: 'Aksi', cell: (r) => h('div', { class: 'row-actions' },
          h('button', { class: 'btn btn-outline btn-sm', onclick: () => hasilDetail(r.exam_id) }, 'Detail Jawaban'),
        ) },
      ], d.items));
      listWrap.append(pagerEl(d.total, d.page, d.per_page, (p) => { state.page = p; load(); }));
    } catch (e) { listWrap.innerHTML = ''; listWrap.append(h('div', { class: 'error-state' }, e.message)); }
  };
  searchIn.oninput = debounce(() => { state.search = searchIn.value.trim(); state.page = 1; load(); }, 350);
  fSel.onchange = () => { state.formation = fSel.value; state.page = 1; load(); };
  sSel.onchange = () => { state.schedule = sSel.value; state.page = 1; load(); };
  stSel.onchange = () => { state.status = stSel.value; state.page = 1; load(); };

  root.append(h('div', { class: 'card' },
    h('div', { class: 'toolbar' },
      searchIn, fSel, sSel, stSel,
      h('div', { style: 'margin-left:auto;display:flex;gap:8px;flex-wrap:wrap' },
        h('button', { class: 'btn btn-ghost btn-sm', onclick: hasilExport }, '⬇ Export CSV'),
        h('button', { class: 'btn btn-ghost btn-sm', onclick: () => hasilPrint(lastItems) }, '🖨 Cetak Laporan'),
      ),
    ),
    listWrap,
  ));
  load();
}

async function hasilExport() {
  try {
    const res = await fetch(API_BASE + '/api/admin/results/export', { credentials: 'include' });
    downloadBlob('rekap-hasil-testcbt.csv', await res.blob());
  } catch (e) { toast('Gagal export', e.message, 'err'); }
}

async function hasilDetail(examId) {
  let d;
  try { d = await api('GET', `/api/admin/results/${examId}`); } catch (e) { toast('Gagal', e.message, 'err'); return; }
  const e = d.exam;
  const m = modal({ title: `Detail Hasil — ${e.full_name}`, wide: true });
  m.body.append(h('div', { class: 'result-head' },
    avatarEl(e.photo_data, 'avatar'),
    h('div', {},
      h('h4', {}, `${e.full_name} (${e.participant_code})`),
      h('div', { class: 'cell-sub' }, `NIK ${e.nik} · ${e.formation_name || '—'} · Jadwal: ${e.schedule_title}`),
      h('div', { style: 'margin-top:6px;display:flex;gap:8px;flex-wrap:wrap' },
        badge(e.status), e.finalize_reason ? h('span', { class: 'badge gray' }, `Finalisasi: ${e.finalize_reason}`) : null),
    ),
  ));
  m.body.append(h('div', { class: 'score-cards' },
    h('div', { class: 'ds', style: 'background:#F5F8FC;border-radius:12px;padding:12px' }, h('b', { style: 'font-size:1.5rem' }, fmtNum(e.final_score)), h('div', { class: 'cell-sub' }, 'Nilai Akhir')),
    h('div', { class: 'ds', style: 'background:#F5F8FC;border-radius:12px;padding:12px' }, h('b', { style: 'font-size:1.5rem' }, fmtNum(e.correct_count)), h('div', { class: 'cell-sub' }, `Benar / ${e.total_questions}`)),
    h('div', { class: 'ds', style: 'background:#F5F8FC;border-radius:12px;padding:12px' }, h('b', { style: 'font-size:1.5rem' }, fmtNum(e.wrong_count)), h('div', { class: 'cell-sub' }, 'Salah')),
    h('div', { class: 'ds', style: 'background:#F5F8FC;border-radius:12px;padding:12px' }, h('b', { style: 'font-size:1.5rem' }, fmtNum(e.unanswered_count)), h('div', { class: 'cell-sub' }, 'Tidak Dijawab')),
    h('div', { class: 'ds', style: 'background:#F5F8FC;border-radius:12px;padding:12px' }, h('b', { style: 'font-size:1.5rem' }, fmtNum(e.score_general)), h('div', { class: 'cell-sub' }, 'Nilai Umum')),
    h('div', { class: 'ds', style: 'background:#F5F8FC;border-radius:12px;padding:12px' }, h('b', { style: 'font-size:1.5rem' }, fmtNum(e.score_specific)), h('div', { class: 'cell-sub' }, 'Nilai Khusus')),
  ));
  m.body.append(h('div', { class: 'info-grid', style: 'margin-top:14px' },
    infoCard('Mulai', fmtDT(e.started_at)), infoCard('Selesai', fmtDT(e.finished_at)),
    infoCard('Durasi Pengerjaan', e.started_at && e.finished_at ? fmtClock(new Date(e.finished_at) - new Date(e.started_at)) : '—'),
    infoCard('Mode Penilaian', e.scoring_mode || '—'),
  ));
  m.body.append(h('h4', { style: 'margin:18px 0 8px' }, 'Detail Jawaban vs Kunci'));
  m.body.append(buildTable([
    { label: 'No', cell: (r) => String(r.no) },
    { label: 'Jenis', cell: (r) => r.question_type === 'UMUM' ? h('span', { class: 'badge blue' }, 'Umum') : h('span', { class: 'badge teal' }, 'Khusus') },
    { label: 'Soal', cell: (r) => h('div', { style: 'max-width:340px' }, r.question_text.length > 100 ? r.question_text.slice(0, 100) + '…' : r.question_text) },
    { label: 'Jawaban', cell: (r) => r.selected_label ? h('b', {}, r.selected_label) : h('span', { class: 'cell-sub' }, '—') },
    { label: 'Kunci', cell: (r) => h('b', { style: 'color:var(--ok)' }, r.correct_label) },
    { label: 'Hasil', cell: (r) => r.selected_label ? (r.is_correct ? h('span', { class: 'ans-correct' }, '✔ Benar') : h('span', { class: 'ans-wrong' }, '✘ Salah')) : h('span', { class: 'cell-sub' }, 'Kosong') },
    { label: 'Ditandai', cell: (r) => r.is_marked ? '★' : '' },
  ], d.questions));
  m.body.append(h('div', { style: 'margin-top:12px' },
    h('button', { class: 'btn btn-ghost btn-sm', onclick: () => hasilDetailPrint(d) }, '🖨 Cetak Detail Ini'),
  ));
}

function hasilDetailPrint(d) {
  const e = d.exam;
  const doc = h('div', { class: 'print-doc print-only' },
    h('h2', {}, 'DETAIL HASIL CBT'),
    h('p', { style: 'font-size:12px' }, 'Seleksi Tenaga Medis dan Tenaga Kesehatan — Pemerintah Kabupaten Kutai Kartanegara'),
    h('p', { style: 'font-size:11px' }, `${e.full_name} (${e.participant_code}) · NIK ${e.nik} · ${e.formation_name || '—'} · Jadwal: ${e.schedule_title}`),
    h('p', { style: 'font-size:11px' }, `Mulai: ${fmtDT(e.started_at)} WITA · Selesai: ${fmtDT(e.finished_at)} WITA · Durasi: ${e.started_at && e.finished_at ? fmtClock(new Date(e.finished_at) - new Date(e.started_at)) : '—'}`),
    h('p', { style: 'font-size:12px' }, `Nilai Umum: ${fmtNum(e.score_general)} · Nilai Khusus: ${fmtNum(e.score_specific)} · NILAI AKHIR: ${fmtNum(e.final_score)} · Benar ${e.correct_count}/${e.total_questions} · Salah ${e.wrong_count} · Tidak Dijawab ${e.unanswered_count}`),
    buildTable([
      { label: 'No', cell: (r) => String(r.no) },
      { label: 'Jenis', cell: (r) => r.question_type },
      { label: 'Jawaban', cell: (r) => r.selected_label || '-' },
      { label: 'Kunci', cell: (r) => r.correct_label },
      { label: 'Hasil', cell: (r) => r.selected_label ? (r.is_correct ? 'Benar' : 'Salah') : 'Kosong' },
    ], d.questions),
  );
  document.body.append(doc);
  window.print();
  setTimeout(() => doc.remove(), 500);
}

function hasilPrint(items) {
  const doc = h('div', { class: 'print-doc print-only' },
    h('h2', {}, 'REKAPITULASI HASIL CBT'),
    h('p', {}, 'Seleksi Tenaga Medis dan Tenaga Kesehatan — Pemerintah Kabupaten Kutai Kartanegara'),
    h('p', { style: 'font-size:11px' }, `Dicetak: ${fmtDT(new Date().toISOString())} WITA · Jumlah data: ${items.length}`),
    buildTable([
      { label: 'No. Reg', cell: (r) => r.participant_code },
      { label: 'Nama', cell: (r) => r.full_name },
      { label: 'Formasi', cell: (r) => r.formation_name || '' },
      { label: 'Benar', cell: (r) => `${r.correct_count}/${r.total_questions}` },
      { label: 'Salah', cell: (r) => String(r.wrong_count) },
      { label: 'Kosong', cell: (r) => String(r.unanswered_count) },
      { label: 'Nilai Umum', cell: (r) => String(r.score_general ?? '') },
      { label: 'Nilai Khusus', cell: (r) => String(r.score_specific ?? '') },
      { label: 'Nilai Akhir', cell: (r) => String(r.final_score ?? '') },
      { label: 'Status', cell: (r) => r.status },
    ], items),
  );
  document.body.append(doc);
  window.print();
  setTimeout(() => doc.remove(), 500);
}

// ---------------------------------------------------------------------
// ADMIN: PENGATURAN
// ---------------------------------------------------------------------
async function pagePengaturan(root) {
  const d = await api('GET', '/api/admin/settings');
  const s = d.settings;
  const controls = {};

  const switchRow = (key, label, desc, lg = false) => {
    const inp = h('input', { type: 'checkbox', checked: !!s[key] });
    controls[key] = inp;
    return h('div', { class: 'setting-row' },
      h('div', { class: 's-body' }, h('b', {}, label), h('span', {}, desc)),
      h('label', { class: `switch${lg ? ' lg' : ''}` }, inp, h('span', { class: 'track' })),
    );
  };
  const numRow = (key, label, desc, { min, max, step } = {}) => {
    const inp = h('input', { type: 'number', class: 'input', style: 'width:130px', value: s[key] ?? '', min, max, step });
    controls[key] = inp;
    return h('div', { class: 'setting-row' },
      h('div', { class: 's-body' }, h('b', {}, label), h('span', {}, desc)), inp);
  };
  const modeSel = h('select', { class: 'input', style: 'width:auto' },
    h('option', { value: 'SIMPLE', selected: s.scoring_mode !== 'WEIGHTED' }, 'SIMPLE — (benar ÷ 120) × 100'),
    h('option', { value: 'WEIGHTED', selected: s.scoring_mode === 'WEIGHTED' }, 'WEIGHTED — nilai umum & khusus diboboti'));
  controls.scoring_mode = modeSel;

  const periodSwitch = switchRow('exam_period_open', 'Buka Periode Ujian (Saklar Global)', 'Saat ditutup, TIDAK ADA peserta yang dapat memulai ujian di seluruh sistem.', true);

  root.append(
    h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h3', {}, 'Periode Ujian'), badge('AKTIF')),
      h('div', { class: 'card-body' }, periodSwitch,
        h('p', { class: 'hint', style: 'margin-top:10px' }, 'Gunakan saklar ini untuk membuka/menutup pelaksanaan CBT secara keseluruhan (mis. menjaga keamanan atau menunda sesi).')),
    ),
    h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h3', {}, 'Penilaian Otomatis')),
      h('div', { class: 'card-body' },
        h('div', { class: 'setting-row' }, h('div', { class: 's-body' }, h('b', {}, 'Rumus Penilaian'), h('span', {}, 'Nilai akhir dihitung dari 120 soal: 20 umum + 100 khusus.')), modeSel),
        numRow('weight_general', 'Bobot Soal Umum', 'Mode WEIGHTED: kontribusi nilai umum (0.1–1000).', { min: '0.1', max: '1000', step: '0.1' }),
        numRow('weight_specific', 'Bobot Soal Khusus', 'Mode WEIGHTED: kontribusi nilai khusus (0.1–1000).', { min: '0.1', max: '1000', step: '0.1' }),
        numRow('passing_score', 'Nilai Ambang Lulus', 'Kosongkan jika kelulusan tidak ditetapkan (0–100).', { min: '0', max: '100', step: '0.1' }),
        h('p', { class: 'hint' }, 'Contoh (bobot sama): 90 benar dari 120 soal → 90 ÷ 120 × 100 = 75.00. Dengan bobot wU dan wK: Nilai = (benarU×wU + benarK×wK) ÷ (20×wU + 100×wK) × 100.'),
      ),
    ),
    h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h3', {}, 'Default Pengaturan Jadwal')),
      h('div', { class: 'card-body' },
        switchRow('default_is_random_questions', 'Urutan Soal Acak', 'Soal dan pilihan jawaban diacak & dikunci per peserta.'),
        switchRow('default_allow_back_navigation', 'Kembali ke Soal Sebelumnya', 'Peserta dapat membuka ulang soal sebelumnya.'),
        switchRow('default_allow_mark_review', 'Tandai Soal untuk Ditinjau', 'Tombol tandai (kuning) tersedia bagi peserta.'),
        switchRow('default_show_score_to_participant', 'Tampilkan Nilai ke Peserta', 'Setelah ujian selesai (default: hanya admin yang melihat).'),
        switchRow('default_show_passing_status', 'Tampilkan Status Kelulusan', 'Perlu nilai ambang lulus yang ditetapkan.'),
      ),
    ),
    h('div', { style: 'display:flex;justify-content:flex-end' },
      h('button', { class: 'btn btn-primary btn-lg', onclick: async (e) => {
        const btn = e.target;
        btn.disabled = true;
        const body = {};
        body.scoring_mode = controls.scoring_mode.value;
        for (const k of ['weight_general', 'weight_specific', 'passing_score']) {
          body[k] = controls[k].value === '' ? null : Number(controls[k].value);
        }
        for (const k of ['exam_period_open', 'default_is_random_questions', 'default_allow_back_navigation', 'default_allow_mark_review', 'default_show_score_to_participant', 'default_show_passing_status']) {
          body[k] = controls[k].checked;
        }
        try { await api('PUT', '/api/admin/settings', body); toast('Pengaturan disimpan', '', 'ok'); }
        catch (e2) { toast('Gagal', e2.message, 'err'); }
        btn.disabled = false;
      } }, 'Simpan Pengaturan'),
    ),
  );
}

// ---------------------------------------------------------------------
// ADMIN: AKUN SUPERADMIN
// ---------------------------------------------------------------------
async function pageAdmins(root) {
  const listWrap = h('div');
  const load = async () => {
    listWrap.innerHTML = '';
    try {
      const d = await api('GET', '/api/admin/admins');
      listWrap.append(buildTable([
        { label: 'Username', cell: (r) => h('span', { class: 'cell-main' }, r.username) },
        { label: 'Nama', cell: (r) => r.full_name || '—' },
        { label: 'Email', cell: (r) => r.email || '—' },
        { label: 'Status', cell: (r) => r.is_active ? badge('AKTIF') : badge('NONAKTIF') },
        { label: 'Login Terakhir', cell: (r) => r.last_login_at ? fmtDT(r.last_login_at) : 'Belum pernah' },
        { label: 'Aksi', cell: (r) => h('div', { class: 'row-actions' },
          h('button', { class: 'btn btn-ghost btn-sm', onclick: () => adminForm(r, load) }, 'Edit'),
          h('button', { class: 'btn btn-ghost btn-sm', onclick: () => adminReset(r, load) }, 'Reset PW'),
          r.username !== App.user.username ? h('button', { class: 'btn btn-danger btn-sm', onclick: async () => {
            if (await confirmBox({ title: 'Hapus Akun Superadmin?', text: r.username, okText: 'Hapus', danger: true })) {
              try { await api('DELETE', `/api/admin/admins/${r.id}`); toast('Akun dihapus', '', 'ok'); load(); }
              catch (e) { toast('Gagal', e.message, 'err'); }
            }
          } }, 'Hapus') : null,
        ) },
      ], d.items));
    } catch (e) { listWrap.append(h('div', { class: 'error-state' }, e.message)); }
  };
  root.append(h('div', { class: 'card' },
    h('div', { class: 'toolbar' },
      h('div', { style: 'margin-left:auto' }, h('button', { class: 'btn btn-primary btn-sm', onclick: () => adminForm(null, load) }, '+ Tambah Superadmin'))),
    listWrap,
  ));
  load();
}
function adminForm(cur, reload) {
  const uname = h('input', { class: 'input', value: cur?.username || '' });
  const fname = h('input', { class: 'input', value: cur?.full_name || '' });
  const email = h('input', { class: 'input', value: cur?.email || '' });
  const pass = h('input', { class: 'input', type: 'text', placeholder: cur ? 'Biarkan kosong jika tidak diubah' : 'Password (min. 8)' });
  const active = h('input', { type: 'checkbox', checked: cur ? cur.is_active : true, style: 'width:18px;height:18px;accent-color:var(--teal-500)' });
  const m = modal({
    title: cur ? 'Edit Superadmin' : 'Tambah Superadmin',
    footer: (foot) => {
      const save = h('button', { class: 'btn btn-primary' }, 'Simpan');
      save.onclick = async () => {
        save.disabled = true;
        try {
          const body = { username: uname.value.trim(), full_name: fname.value.trim(), email: email.value.trim(), is_active: active.checked };
          if (pass.value) body.password = pass.value;
          if (cur) { delete body.password; await api('PUT', `/api/admin/admins/${cur.id}`, body); }
          else await api('POST', '/api/admin/admins', body);
          toast('Berhasil', 'Akun superadmin tersimpan.', 'ok');
          m.close(); reload();
        } catch (e) { save.disabled = false; toast('Gagal', e.message, 'err'); }
      };
      foot.append(h('button', { class: 'btn btn-ghost', onclick: () => m.close() }, 'Batal'), save);
    },
  });
  m.body.append(
    fieldEl('Username *', uname), fieldEl('Nama Lengkap *', fname), fieldEl('Email', email),
    cur ? fieldEl('Reset Password', pass, 'Isi hanya jika ingin mengganti password.') : fieldEl('Password *', pass),
    fieldEl('Status', h('label', { class: 'check-row', style: 'margin:0' }, active, ' Akun aktif')),
  );
}
function adminReset(r, reload) {
  const input = h('input', { class: 'input', type: 'text', placeholder: 'Password baru (min. 8)' });
  const m = modal({
    title: `Reset Password — ${r.username}`,
    footer: (foot) => {
      const save = h('button', { class: 'btn btn-primary' }, 'Reset');
      save.onclick = async () => {
        try { await api('POST', `/api/admin/admins/${r.id}/reset-password`, { password: input.value }); toast('Password direset', '', 'ok'); m.close(); reload && reload(); }
        catch (e) { toast('Gagal', e.message, 'err'); }
      };
      foot.append(h('button', { class: 'btn btn-ghost', onclick: () => m.close() }, 'Batal'), save);
    },
  });
  m.body.append(fieldEl('Password Baru', input));
}

// ---------------------------------------------------------------------
// ADMIN: AUDIT LOG
// ---------------------------------------------------------------------
async function pageAudit(root) {
  const state = { page: 1, action: '', search: '' };
  const actions = ['LOGIN_OK', 'LOGIN_FAIL', 'LOGOUT', 'PARTICIPANT_CREATE', 'PARTICIPANT_UPDATE', 'PARTICIPANT_DELETE', 'PARTICIPANT_IMPORT', 'PARTICIPANT_RESET_PASSWORD', 'QUESTION_CREATE', 'QUESTION_UPDATE', 'QUESTION_DELETE', 'QUESTION_IMPORT', 'PACKAGE_SAVE', 'PACKAGE_LOCK', 'PACKAGE_UNLOCK', 'PACKAGE_GENERATE_FORMATION', 'SCHEDULE_CREATE', 'SCHEDULE_UPDATE', 'SCHEDULE_CANCEL', 'SCHEDULE_STATUS', 'EXAM_START', 'EXAM_RESUME', 'ANSWER_SAVE', 'EXAM_FINISH', 'EXAM_AUTO_FINALIZE', 'SETTINGS_UPDATE', 'EXPORT_PARTICIPANTS', 'EXPORT_RESULTS', 'BACKUP_EXPORT', 'ADMIN_CREATE', 'ADMIN_UPDATE', 'ADMIN_DELETE', 'ADMIN_RESET_PASSWORD'];
  const aSel = h('select', { class: 'input' }, h('option', { value: '' }, 'Semua aktivitas'), actions.map((x) => h('option', { value: x }, x)));
  const searchIn = h('input', { class: 'input search', placeholder: 'Cari username / detail…' });
  const listWrap = h('div');
  const load = async () => {
    listWrap.innerHTML = '';
    listWrap.append(skeletonRows(8));
    try {
      const d = await api('GET', '/api/admin/audit-logs?' + qsB({ page: state.page, per_page: 30, action: state.action, search: state.search }));
      listWrap.innerHTML = '';
      if (!d.items.length) { listWrap.append(emptyState('🧾', 'Tidak ada catatan')); return; }
      listWrap.append(buildTable([
        { label: 'Waktu (WITA)', cell: (r) => fmtDT(r.created_at) },
        { label: 'Aktivitas', cell: (r) => h('span', { class: 'badge navy' }, r.action) },
        { label: 'Oleh', cell: (r) => r.username || r.participant_code || 'Sistem' },
        { label: 'Objek', cell: (r) => r.entity_type || '—' },
        { label: 'IP', cell: (r) => r.ip_address || '—' },
        { label: 'Detail', cell: (r) => h('code', { style: 'font-size:.72rem;color:var(--muted);word-break:break-all' }, JSON.stringify(r.detail).slice(0, 140)) },
      ], d.items));
      listWrap.append(pagerEl(d.total, d.page, d.per_page, (p) => { state.page = p; load(); }));
    } catch (e) { listWrap.innerHTML = ''; listWrap.append(h('div', { class: 'error-state' }, e.message)); }
  };
  aSel.onchange = () => { state.action = aSel.value; state.page = 1; load(); };
  searchIn.oninput = debounce(() => { state.search = searchIn.value.trim(); state.page = 1; load(); }, 350);
  root.append(h('div', { class: 'card' },
    h('div', { class: 'toolbar' }, aSel, searchIn),
    listWrap,
  ));
  load();
}

// ---------------------------------------------------------------------
// BOOT
// ---------------------------------------------------------------------
boot();
