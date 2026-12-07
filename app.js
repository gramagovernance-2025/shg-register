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
  if (type === 'meeting_attendance_table') {
    for (const m of data.members || []) {
      const p = m.previous_savings, t = m.today_savings, tot = m.total_savings;
      if (isNum(p) && isNum(t) && isNum(tot) && p + t !== tot) {
        flags.push(`${m.name || 'unknown'}: ${p}+${t}=${p + t} ≠ total ${tot}`);
      }
    }
  } else if (type === 'meeting_minutes') {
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
  meeting_attendance_table: ['उपस्थिति और बचत', 'Attendance &amp; savings'],
  meeting_minutes: ['बैठक कार्यवाही', 'Meeting minutes'],
  clf_attendance: ['VO उपस्थिति', 'VO attendance'],
  clf_minutes: ['कार्यवाही / एजेंडा', 'Minutes / agenda'],
  clf_loan_repayment: ['ऋण वापसी (VO से प्राप्त)', 'Loan repayments from VOs'],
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
  if (type === 'meeting_attendance_table') {
    for (const m of data.members || []) {
      const p = m.previous_savings, t = m.today_savings, tot = m.total_savings;
      if (isNum(p) && isNum(t) && isNum(tot) && p + t !== tot) {
        out.push([`${m.name_hi || m.name || '?'}: ${p} + ${t} = ${p + t}, पर कुल ${tot} लिखा है`,
                  `${m.name || m.name_hi || '?'}: ${p} + ${t} = ${p + t}, but total says ${tot}`]);
      }
    }
  } else if (type === 'meeting_minutes') {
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
