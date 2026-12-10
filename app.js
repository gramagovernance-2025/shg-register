// Shared helpers for all pages.

// ─── Hindi / English toggle ───
// Labels are written with both languages (<span class="l-hi">…</span><span class="l-en">…</span>);
// the body class hides one. Switching never re-renders, so unsaved edits are kept.
let LANG = localStorage.getItem('lang') === 'en' ? 'en' : 'hi';
function applyLang() {
  document.body.classList.toggle('lang-en', LANG === 'en');
  document.body.classList.toggle('lang-hi', LANG === 'hi');
  document.documentElement.lang = LANG;
}
function toggleLang() {
  LANG = LANG === 'hi' ? 'en' : 'hi';
  localStorage.setItem('lang', LANG);
  applyLang();
}
// Both-language label as HTML: T('नाम', 'Name')
function T(hi, en) { return `<span class="l-hi">${hi}</span><span class="l-en">${en}</span>`; }
// Plain text in the current language (for alerts and status lines)
function LT(hi, en) { return LANG === 'en' ? en : hi; }
applyLang();

function esc(v) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function qs(name) { return new URLSearchParams(location.search).get(name); }

// CMs and MBKs use the app without a password: each phone is signed in
// automatically as an anonymous user, and the database only shows it the
// meetings it sent. The team logs in (login.html) and sees everything.
// requireLogin({ team: true }) is for team-only pages. Returns {user, role}
// where role is 'admin' / 'cm' (team accounts) or 'guest' (a phone).
async function requireLogin({ team = false } = {}) {
  const toLogin = () => {
    location.href = 'login.html?next=' + encodeURIComponent(location.pathname.split('/').pop() + location.search);
    return new Promise(() => {});  // stop the page while redirecting
  };
  let { data: { session } } = await sb.auth.getSession();
  if (!session) {
    if (team) return toLogin();
    const { data, error } = await sb.auth.signInAnonymously();
    if (error) {
      document.querySelector('main').innerHTML = `<p class="error">${T('ऐप शुरू नहीं हो पाया — इंटरनेट जाँचें और पेज फिर से खोलें।',
        'Could not start the app — check the internet and reload the page.')}<br><small>${esc(error.message)}</small></p>`;
      return new Promise(() => {});
    }
    session = data.session;
  }
  let role = 'guest';
  if (!session.user.is_anonymous) {
    const { data: profile } = await sb.from('profiles').select('role, name').eq('id', session.user.id).maybeSingle();
    if (!profile) {
      await sb.auth.signOut();
      location.href = 'login.html?error=noprofile';
      return new Promise(() => {});
    }
    role = profile.role;
  } else if (team) {
    return toLogin();
  }
  document.body.classList.toggle('is-team', role !== 'guest');
  const nav = document.getElementById('nav');
  if (nav) nav.hidden = false;
  return { user: session.user, role };
}

// Team only. The phone then starts a fresh anonymous session, so a team
// member should log out only on their own phone.
async function logout() {
  await sb.auth.signOut();
  location.href = 'login.html';
}

function fmtDate(d) {
  if (!d) return '—';
  const [y, m, day] = String(d).slice(0, 10).split('-');
  return day ? `${day}/${m}/${y}` : d;
}

function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

// ─── Arithmetic checks (same rules as the Edge Function) ───
const isNum = v => typeof v === 'number' && Number.isFinite(v);

function computeFlags(type, data) {
  const flags = [];
  if (type === 'meeting_attendance_table') return LDP.memberChecks(LDP.normalizeMember(data)).map(([, en]) => en);
  if (type === 'shg_cash_book') return LDP.cashChecks(data).map(([, en]) => en);
  if (type === 'meeting_minutes') {
    const f = data.financial_summary || {};
    const o = f.opening_savings, t = f.today_collection, c = f.closing_balance;
    if (isNum(o) && isNum(t) && isNum(c) && o + t !== c) flags.push(`financial: ${o}+${t}=${o + t} ≠ closing ${c}`);
  } else if (type === 'clf_loan_repayment') {
    return clfLoanFlags(data).map(([, en]) => en);   // stored in English, like the server
  }
  return flags;
}

// ─── CLF meetings ───
// Loan-repayment columns: [key, Hindi, English]. Their sum should equal the row total.
const CLF_LOAN_COLS = [
  ['ldp', 'LDP', 'LDP'], ['vo_savings', 'VO बचत', 'VO savings'],
  ['icf_principal', 'ICF मूलधन', 'ICF principal'], ['icf_interest', 'ICF ब्याज', 'ICF interest'],
  ['general_principal', 'सामान्य ऋण मूलधन', 'General loan principal'], ['general_interest', 'सामान्य ऋण ब्याज', 'General loan interest'],
  ['pmfme_principal', 'PMFME मूलधन', 'PMFME principal'], ['pmfme_interest', 'PMFME ब्याज', 'PMFME interest'],
  ['bk_contribution', 'BK अंशदान', 'BK contribution'], ['vrf', 'VRF', 'VRF'], ['penalty', 'दण्ड', 'Penalty'],
];
const RECORD_TITLES = {
  meeting_attendance_table: ['सदस्य तालिका', 'Member table'],
  meeting_minutes: ['बैठक कार्यवाही', 'Meeting minutes'],
  shg_cash_book: ['नकद / बैंक बही (LDP)', 'Cash / bank book (LDP)'],
  clf_attendance: ['VO उपस्थिति', 'VO attendance'],
  clf_minutes: ['कार्यवाही / एजेंडा', 'Minutes / agenda'],
  clf_loan_repayment: ['ऋण वापसी (VO से प्राप्त)', 'Loan repayments from VOs'],
};
// Member tables come in three formats; the title says which.
const FORMAT_TITLES = {
  printed_sheet: ['सदस्य तालिका (LDP)', 'Member table (LDP)'],
  handwritten_table: ['सदस्य तालिका (कॉपी)', 'Member table (notebook)'],
  name_list: ['उपस्थित सदस्यों की सूची', 'List of members present'],
};
const recordTitle = r => {
  if (r.type === 'meeting_attendance_table') {
    const d = r.data || {};
    // The CM can say a page is a name list / signature page, or that it is the savings table after all.
    if (d.page_role === 'list') return ['हस्ताक्षर / नाम सूची पेज', 'Signature / name-list page'];
    if (d.page_role === 'table' && d.register_format === 'name_list') return FORMAT_TITLES.handwritten_table;
    if (FORMAT_TITLES[d.register_format]) return FORMAT_TITLES[d.register_format];
  }
  return RECORD_TITLES[r.type] || [r.type, r.type];
};
const ATTENDANCE_STYLES = {
  pa_marks: ['P / A', 'P / A'], tick_cross: ['✓ / ✗', '✓ / ✗'], signature: ['हस्ताक्षर', 'signatures'],
  present_list: ['सिर्फ उपस्थित के नाम', 'names of those present'], none: ['नहीं लिखी', 'not shown'],
};
const isClf = s => s && s.level === 'clf';
const groupName = s => (isClf(s) ? s.clf_name : s.shg_name) || '';
const levelTag = s => `<span class="tag level-${isClf(s) ? 'clf' : 'shg'}">${isClf(s) ? 'CLF' : T('समूह', 'SHG')}</span>`;
const round2 = x => Math.round(x * 100) / 100;
const loanRowSum = r => round2(CLF_LOAN_COLS.map(([k]) => r[k]).filter(isNum).reduce((a, b) => a + b, 0));
// Does a loan row's total differ from the sum of its parts? (blank rows don't count)
const loanRowBad = r => isNum(r.total) && (r.total !== 0 || loanRowSum(r) !== 0) && Math.abs(loanRowSum(r) - r.total) >= 0.01;

// Loan page checks as [[hindi, english], ...]
function clfLoanFlags(d) {
  const out = [], rows = d.rows || [], tot = d.totals_row || {};
  for (const r of rows) {
    if (loanRowBad(r)) {
      const who = `${r.serial ?? '?'} ${r.vo_name_hi || r.vo_name || ''}`;
      out.push([`पंक्ति ${who}: जोड़ ${loanRowSum(r)}, पर कुल ${r.total} लिखा है`,
                `Row ${r.serial ?? '?'} ${r.vo_name || r.vo_name_hi || ''}: parts add to ${loanRowSum(r)}, total says ${r.total}`]);
    }
  }
  for (const [k, hi, en] of [...CLF_LOAN_COLS, ['total', 'कुल', 'Total']]) {
    const sum = round2(rows.map(r => r[k]).filter(isNum).reduce((a, b) => a + b, 0));
    if (isNum(tot[k]) && tot[k] !== 0 && Math.abs(sum - tot[k]) >= 0.01) {
      out.push([`कॉलम "${hi}": पंक्तियों का जोड़ ${sum}, पर नीचे ${tot[k]} लिखा है`,
                `Column "${en}": rows add to ${sum}, totals row says ${tot[k]}`]);
    }
  }
  return out;
}

// Order-insensitive comparison of two JSON values.
function sameJson(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => sameJson(x, b[i]));
  const ka = Object.keys(a).filter(k => a[k] !== undefined), kb = Object.keys(b).filter(k => b[k] !== undefined);
  return ka.length === kb.length && ka.every(k => sameJson(a[k], b[k]));
}

// ─── Photo shrinking (faster uploads on weak signal) ───
async function shrinkPhoto(file, maxEdge = 2576, quality = 0.85) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', quality));
    if (blob) return blob;
  } catch (e) { /* fall through */ }
  return file;
}

// ─── Upload one photo to a meeting and start reading it ───
async function uploadPhoto(submissionId, file, pageNo) {
  const blob = await shrinkPhoto(file);
  const path = `${submissionId}/${String(pageNo).padStart(2, '0')}_${Date.now()}.jpg`;
  const up = await sb.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: 'image/jpeg' });
  if (up.error) throw up.error;
  const { data, error } = await sb.from('photos')
    .insert({ submission_id: submissionId, page_no: pageNo, storage_path: path }).select('id').single();
  if (error) throw error;
  await startProcessing(data.id);   // the server answers at once and keeps reading in the background
  return data.id;
}

// Why a photo needs to be retaken (set by the quality check)
const RETAKE_REASONS = {
  blurry: ['फोटो धुंधली है', 'Photo is blurry'],
  cut_off: ['पेज का कुछ हिस्सा फोटो से बाहर है', 'Part of the page is cut off'],
  too_dark: ['फोटो बहुत अंधेरी है', 'Photo is too dark'],
  glare: ['रोशनी की चमक से लिखावट छिप रही है', 'Glare hides the writing'],
  not_a_register: ['यह बैठक रजिस्टर का पेज नहीं लगता', 'This does not look like a meeting register page'],
  other: ['फोटो पढ़ी नहीं जा सकी', 'Photo could not be read'],
};

// ─── Start reading a photo (Edge Function answers immediately) ───
async function startProcessing(photoId) {
  const { error } = await sb.functions.invoke('process-photo', { body: { photoId } });
  if (error) console.error('process-photo', photoId, error);
  return !error;
}

// ─── Meetings entered on this phone (for "add to an earlier meeting") ───
function myMeetings() {
  try { return JSON.parse(localStorage.getItem('my_meetings') || '[]'); } catch (e) { return []; }
}
function rememberMeeting(id) {
  const ids = [id, ...myMeetings().filter(x => x !== id)].slice(0, 300);
  localStorage.setItem('my_meetings', JSON.stringify(ids));
}

// ─── Arithmetic warnings in both languages, for display: [[hindi, english], ...] ───
function flagTexts(type, data) {
  const out = [];
  if (type === 'meeting_attendance_table') return LDP.memberChecks(LDP.normalizeMember(data));
  if (type === 'shg_cash_book') return LDP.cashChecks(data);
  if (type === 'meeting_minutes') {
    const f = data.financial_summary || {};
    const o = f.opening_savings, t = f.today_collection, c = f.closing_balance;
    if (isNum(o) && isNum(t) && isNum(c) && o + t !== c) {
      out.push([`बचत: ${o} + ${t} = ${o + t}, पर कुल ${c} लिखा है`, `Savings: ${o} + ${t} = ${o + t}, but closing says ${c}`]);
    }
  } else if (type === 'clf_loan_repayment') {
    return clfLoanFlags(data);
  }
  return out;
}

// ─── CSV download (with BOM so Excel shows Hindi correctly) ───
function downloadCsv(name, rows) {
  if (!rows.length) { alert(LT('अभी कोई डेटा नहीं', 'No data yet')); return; }
  const cols = Object.keys(rows[0]);
  const cell = v => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const csv = '﻿' + [cols.join(','), ...rows.map(r => cols.map(c => cell(r[c])).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const d = new Date();
  a.download = `${name}_${d.toISOString().slice(0, 16).replace(/[-:T]/g, '')}.csv`;
  a.click();
}

// ─── Records as the website uses them ───
// Older member tables are converted to the current format (see ldp.js).
function prepareRecords(recs) {
  for (const r of recs) if (r.type === 'meeting_attendance_table') r.data = LDP.normalizeMember(r.data);
  return recs;
}

// Dates as written by the reader: "14/9/2026" and "14/09/2026" are the same date.
function normDate(d) {
  const m = String(d || '').match(/(\d{1,2})\D(\d{1,2})\D(\d{2,4})/);
  if (!m) return '';
  const y = m[3].length === 2 ? '20' + m[3] : m[3];
  return `${m[1].padStart(2, '0')}/${m[2].padStart(2, '0')}/${y}`;
}

// ─── LDP register: two photos of one sheet ───
// The whole-sheet photo gives the member table and the cash book; a close-up of the member
// table (read more reliably) replaces the member table of the whole-sheet photo. Pairs are
// matched within a meeting: same date, or a date missing on one of them.
// Returns { superseded: {recordId: closeupRecord}, closeupOf: {closeupId: wholeSheetRecord},
//           needsCloseup: Set(recordId), memberFor: {cashRecordId: memberRecord} }
function ldpPlan(recs) {
  const plan = { superseded: {}, closeupOf: {}, needsCloseup: new Set(), memberFor: {} };
  const bySub = {};
  for (const r of recs) (bySub[r.submission_id] = bySub[r.submission_id] || []).push(r);
  for (const list of Object.values(bySub)) {
    const att = list.filter(r => r.type === 'meeting_attendance_table');
    const closeups = att.filter(r => r.data && r.data.photo_view === 'member_table_closeup');
    const fulls = att.filter(r => r.data && r.data.photo_view === 'whole_sheet');
    const used = new Set(), date = r => normDate(r.data.meeting_date);
    const take = (f, sameDateOnly) => closeups.find(c => !used.has(c.id) &&
      (sameDateOnly ? date(c) && date(c) === date(f) : !date(c) || !date(f) || date(c) === date(f)));
    for (const pass of [true, false]) {
      for (const f of fulls) {
        if (plan.superseded[f.id]) continue;
        const c = take(f, pass);
        if (c) { used.add(c.id); plan.superseded[f.id] = c; plan.closeupOf[c.id] = f; }
      }
    }
    for (const f of fulls) if (!plan.superseded[f.id]) plan.needsCloseup.add(f.id);
    for (const cb of list.filter(r => r.type === 'shg_cash_book')) {
      const same = att.find(a => a.photo_id === cb.photo_id);
      plan.memberFor[cb.id] = same ? (plan.superseded[same.id] || same)
        : closeups.find(c => date(c) && date(c) === normDate(cb.data.meeting_date)) || (closeups.length === 1 ? closeups[0] : null);
    }
  }
  return plan;
}

// ─── Crop and rotate a photo before sending ───
// Opens a full-screen editor. Resolves with a JPEG blob, or null if cancelled.
function editPhoto(file) {
  return new Promise(async resolve => {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { alert(LT('यह फोटो खुल नहीं पाई', 'Could not open this photo')); resolve(null); return; }
    const MAX = 2576;
    let src = null;   // the photo at the current rotation (canvas)
    let crop = { x: 0, y: 0, w: 1, h: 1 };   // fraction of `src`
    let angle = 0;
    const box = document.createElement('div');
    box.className = 'editor';
    box.innerHTML = `<div class="editor-top">
        <button type="button" data-a="left">↺ ${T('बाएँ घुमाएँ', 'Rotate left')}</button><button type="button" data-a="right">↻ ${T('दाएँ घुमाएँ', 'Rotate right')}</button>
        <button type="button" data-a="reset">${T('पूरी फोटो', 'Whole photo')}</button></div>
      <div class="editor-stage"><canvas></canvas></div>
      <p class="editor-hint">${T('कोनों को खींचकर सिर्फ ज़रूरी हिस्सा चुनें', 'Drag the corners to keep only the part you need')}</p>
      <div class="editor-bottom"><button type="button" data-a="cancel">${T('रद्द करें', 'Cancel')}</button>
        <button type="button" class="primary" data-a="ok">✔ ${T('ठीक है', 'Done')}</button></div>`;
    document.body.append(box);
    document.body.classList.add('editing');
    const canvas = box.querySelector('canvas'), ctx = canvas.getContext('2d'), stage = box.querySelector('.editor-stage');

    function rotateSrc() {
      const big = Math.max(bmp.width, bmp.height), scale = Math.min(1, 3200 / big);
      const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
      const c = document.createElement('canvas');
      const turned = angle % 180 !== 0;
      c.width = turned ? h : w; c.height = turned ? w : h;
      const g = c.getContext('2d');
      g.translate(c.width / 2, c.height / 2); g.rotate(angle * Math.PI / 180);
      g.drawImage(bmp, -w / 2, -h / 2, w, h);
      src = c;
    }
    let view = { s: 1, ox: 0, oy: 0 };   // display scale and offset
    function draw() {
      const W = stage.clientWidth, H = stage.clientHeight, dpr = window.devicePixelRatio || 1;
      canvas.width = W * dpr; canvas.height = H * dpr; canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const s = Math.min((W - 40) / src.width, (H - 40) / src.height);
      view = { s, ox: (W - src.width * s) / 2, oy: (H - src.height * s) / 2 };
      ctx.fillStyle = '#111'; ctx.fillRect(0, 0, W, H);
      ctx.drawImage(src, view.ox, view.oy, src.width * s, src.height * s);
      const r = rect();
      ctx.fillStyle = 'rgba(0,0,0,.55)';
      ctx.fillRect(view.ox, view.oy, src.width * s, r.y - view.oy);
      ctx.fillRect(view.ox, r.y + r.h, src.width * s, view.oy + src.height * s - r.y - r.h);
      ctx.fillRect(view.ox, r.y, r.x - view.ox, r.h);
      ctx.fillRect(r.x + r.w, r.y, view.ox + src.width * s - r.x - r.w, r.h);
      ctx.strokeStyle = '#ffd54a'; ctx.lineWidth = 2; ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.fillStyle = '#ffd54a';
      for (const [x, y] of corners(r)) ctx.fillRect(x - 9, y - 9, 18, 18);
    }
    const rect = () => ({ x: view.ox + crop.x * src.width * view.s, y: view.oy + crop.y * src.height * view.s,
                          w: crop.w * src.width * view.s, h: crop.h * src.height * view.s });
    const corners = r => [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]];

    let drag = null;
    const pos = e => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    canvas.addEventListener('pointerdown', e => {
      const [px, py] = pos(e), r = rect();
      const i = corners(r).findIndex(([x, y]) => Math.hypot(x - px, y - py) < 36);
      if (i >= 0) drag = { corner: i };
      else if (px > r.x && px < r.x + r.w && py > r.y && py < r.y + r.h) drag = { move: true, px, py, c: { ...crop } };
      else return;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (!drag) return;
      const [px, py] = pos(e);
      const fx = Math.min(1, Math.max(0, (px - view.ox) / (src.width * view.s)));
      const fy = Math.min(1, Math.max(0, (py - view.oy) / (src.height * view.s)));
      const MIN = 0.08;
      if (drag.move) {
        const dx = (px - drag.px) / (src.width * view.s), dy = (py - drag.py) / (src.height * view.s);
        crop.x = Math.min(1 - crop.w, Math.max(0, drag.c.x + dx));
        crop.y = Math.min(1 - crop.h, Math.max(0, drag.c.y + dy));
      } else {
        let x1 = crop.x, y1 = crop.y, x2 = crop.x + crop.w, y2 = crop.y + crop.h;
        if (drag.corner % 2 === 0) x1 = Math.min(fx, x2 - MIN); else x2 = Math.max(fx, x1 + MIN);
        if (drag.corner < 2) y1 = Math.min(fy, y2 - MIN); else y2 = Math.max(fy, y1 + MIN);
        crop = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
      }
      draw();
    });
    const end = () => { drag = null; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    const onResize = () => draw();
    window.addEventListener('resize', onResize);

    function close(result) {
      window.removeEventListener('resize', onResize);
      box.remove();
      document.body.classList.remove('editing');
      resolve(result);
    }
    box.addEventListener('click', async e => {
      const a = e.target.closest('button')?.dataset.a;
      if (a === 'left' || a === 'right') { angle = (angle + (a === 'left' ? 270 : 90)) % 360; rotateSrc(); crop = { x: 0, y: 0, w: 1, h: 1 }; draw(); }
      else if (a === 'reset') { crop = { x: 0, y: 0, w: 1, h: 1 }; draw(); }
      else if (a === 'cancel') close(null);
      else if (a === 'ok') {
        // Cut from the full-resolution photo (not the screen copy).
        const sw = crop.w * src.width, sh = crop.h * src.height;
        const s = Math.min(1, MAX / Math.max(sw, sh));
        const out = document.createElement('canvas');
        out.width = Math.round(sw * s); out.height = Math.round(sh * s);
        out.getContext('2d').drawImage(src, crop.x * src.width, crop.y * src.height, sw, sh, 0, 0, out.width, out.height);
        out.toBlob(b => close(b), 'image/jpeg', 0.9);
      }
    });
    rotateSrc();
    requestAnimationFrame(draw);
  });
}

// ─── Photos chosen but not yet sent (previews with crop/rotate and remove) ───
// makePicker(previewsEl, countEl) → { items: [Blob|File], add(files), lock(), render() }
function makePicker(previews, count, onChange = () => {}) {
  const items = [];
  let locked = false;
  function render() {
    previews.innerHTML = '';
    items.forEach((file, i) => {
      const div = document.createElement('div');
      div.className = 'preview';
      const img = document.createElement('img');
      img.src = URL.createObjectURL(file);
      div.append(img);
      if (!locked) {
        const x = document.createElement('button');
        x.type = 'button'; x.className = 'preview-x'; x.textContent = '✕';
        x.title = LT('हटाएँ', 'Remove');
        x.onclick = () => { items.splice(i, 1); render(); };
        const c = document.createElement('button');
        c.type = 'button'; c.className = 'preview-crop';
        c.innerHTML = '✂️ ' + T('काटें / घुमाएँ', 'Crop / rotate');
        c.onclick = async () => { const b = await editPhoto(items[i]); if (b) { items[i] = b; render(); } };
        div.append(x, c);
      }
      previews.append(div);
    });
    if (count) {
      count.innerHTML = items.length
        ? T(`${items.length} फोटो — और जोड़ सकते हैं। ज़रूरत हो तो ✂️ से फोटो काटें या घुमाएँ।`,
            `${items.length} photo(s) — you can add more. Use ✂️ to crop or rotate a photo if needed.`)
        : T('कोई फोटो नहीं', 'No photos yet');
    }
    onChange(items);
  }
  render();
  return {
    items, render,
    add(files) { for (const f of files) items.push(f); render(); },
    lock() { locked = true; render(); },
    unlock() { locked = false; render(); },
    isLocked: () => locked,
    clear() { items.splice(0); locked = false; render(); },
  };
}

// Cells where the close-up and the whole-sheet photo were read differently (e.g. an amount
// one row up or down): returns the field paths, e.g. ["members[2].savings", ...].
function closeupDiffs(close, full) {
  const a = close.members || [], b = full.members || [], out = [];
  const keys = ['attendance', ...(close.columns_present || [])];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (!a[i]) continue;
    for (const k of keys) if (String(a[i][k] ?? '') !== String((b[i] || {})[k] ?? '')) out.push(`members[${i}].${k}`);
  }
  return out;
}

// ─── Same meeting sent twice: same VO + SHG (or CLF) + meeting date ───
// Names are compared without capitals, spaces or punctuation ("Anand VO" = "anand  vo").
const normKey = s => String(s || '').toLowerCase().replace(/[^a-z0-9ऀ-ॿ]/g, '');
const meetingKey = s => s.meeting_date
  ? [isClf(s) ? 'clf' : 'shg', normKey(isClf(s) ? s.clf_name : s.vo_name), normKey(isClf(s) ? '' : s.shg_name), s.meeting_date].join('|')
  : '';

// ─── Attendance: a signature / name-list page and the savings table of one meeting ───
// A page counts as a name list if the CM said so (data.page_role), or else if it was read as one.
function isNameList(r) {
  const d = r.data || {};
  if (d.page_role) return d.page_role === 'list';
  return d.register_format === 'name_list';
}
const normName = s => String(s || '').toLowerCase().replace(/[^a-zऀ-ॿ]/g, '');
// Same person: names equal, or (when the S.No. already matches) the first letters agree.
function namesMatch(a, b, loose) {
  const pairs = [[normName(a.name), normName(b.name), 3], [normName(a.name_hi), normName(b.name_hi), 3]];
  return pairs.some(([x, y, n]) => x && y && (x === y || (loose && x.slice(0, n) === y.slice(0, n))));
}
// Rows for the attendance export of ONE meeting (records in page order). Members of a name-list
// page are joined to the savings table by S.No. (names are often read a little differently on the
// two pages, so the list name is kept for checking), or by name when there is no S.No.; the rest
// are kept as "list_only" rows. Returns [{ r, m, kind: 'member'|'totals'|'list_only', list: [{r, m}] }].
function mergeAttendance(recs) {
  const tables = recs.filter(r => !isNameList(r)), lists = recs.filter(isNameList);
  const out = [];
  if (!tables.length) {   // only name lists: export them as they are
    for (const r of lists) (r.data.members || []).forEach(m => out.push({ r, m, kind: 'member', list: [] }));
    return out;
  }
  const main = [], totals = [];
  for (const r of tables) {
    (r.data.members || []).forEach(m => { const row = { r, m, kind: 'member', list: [] }; out.push(row); main.push(row); });
    if (r.data.totals_row) totals.push({ r, m: r.data.totals_row, kind: 'totals', list: [] });
  }
  const extra = [];
  for (const r of lists) {
    const free = main.slice();   // each table row is matched at most once per list page
    for (const m of r.data.members || []) {
      const sn = Number(m.serial_number) || 0;
      let k = sn ? free.findIndex(x => Number(x.m.serial_number) === sn) : -1;
      if (k < 0 && !sn) k = free.findIndex(x => namesMatch(x.m, m, false));
      if (k >= 0) { free[k].list.push({ r, m }); free.splice(k, 1); }
      else extra.push({ r, m, kind: 'list_only', list: [] });
    }
  }
  return out.concat(extra, totals);
}
