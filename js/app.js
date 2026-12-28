// Mark Gobby · Audit Dashboard
import * as db from './store.js';

/* ================= Constants & defaults ================= */
const DEFAULT_ROLES = [{ code: 'L', name: 'Lead', sort: 1 }, { code: 'S', name: 'Support', sort: 2 }, { code: 'TR', name: 'Tech Reviewer', sort: 3 }];
let ROLES = Object.fromEntries(DEFAULT_ROLES.map((r) => [r.code, r.name])); // rebuilt from the roles table on load
const roleName = (k) => ROLES[k] || k;
const syncRoles = () => { S.roles.sort((a, b) => a.sort - b.sort); ROLES = Object.fromEntries(S.roles.map((r) => [r.code, r.name])); };
const DEFAULT_SESSION_TYPES = [['Phone meeting', 30], ['Online meeting - Consult', 60], ['Online meeting - Clinical', 60], ['Online meeting - Operational', 60], ['On-site visit', 480, true], ['Education', 120]]
  .map(([name, default_min, full_day = false], i) => ({ name, default_min, full_day, sort: i + 1 }));
const PALETTE = ['#7A3E9D', '#C2410C', '#15803D', '#BE185D', '#4D7C0F', '#0369A1'];
const DEFAULT_TYPES = ['Provisional', 'Midterm', 'Certification'].map((name, i) => ({ name, sort: i + 1 }));
let TYPES = DEFAULT_TYPES.map((t) => t.name); // rebuilt from the audit_types table on load
const syncTypes = () => { S.audit_types.sort((a, b) => a.sort - b.sort); TYPES = S.audit_types.map((t) => t.name); };
const DEFAULT_COMPANIES = [
  { code: 'A', name: 'Company A', colour: '#2E5299', heads_up_days: 14, sort: 1 },
  { code: 'P', name: 'Company P', colour: '#00949B', heads_up_days: 14, sort: 2 },
];
// [name, kind, anchor, offset days, roles] — read from Mark's sketch; editable per company in Settings.
const DEFAULT_TEMPLATE = [
  ['Intro email', 'dated', 'S1', -21, ['L']],
  ['Itinerary email', 'dated', 'S1', -14, ['L']],
  ['Stage 1 audit', 'dated', 'S1', 0, ['L']],
  ['Draft report due (Stage 1)', 'dated', 'S1', 3, ['L', 'S']],
  ['Reminder email', 'dated', 'S2', -2, ['L']],
  ['Stage 2 audit', 'dated', 'S2', 0, ['L', 'S']],
  ['Thank-you email', 'dated', 'S2', 1, ['L']],
  ['Draft report due (Stage 2)', 'dated', 'S2', 5, ['L', 'S']],
  ['Technical review', 'dated', 'S2', 10, ['TR']],
  ['Finalised report sent', 'dated', 'S2', 14, ['L']],
  ['Invoiced', 'tick', 'S2', 0, ['L', 'S', 'TR']],
  ['Paid', 'tick', 'S2', 0, ['L', 'S', 'TR']],
];

/* ================= Date helpers (all dates are YYYY-MM-DD, local) ================= */
const pad = (n) => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const toD = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const toS = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = toD(s); d.setUTCDate(d.getUTCDate() + n); return toS(d); };
const addMonths = (s, n) => { const d = toD(s); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); return toS(d); };
const diff = (a, b) => Math.round((toD(a) - toD(b)) / 864e5);
const fmt = (s, o = {}) => toD(s).toLocaleDateString('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short', ...o });
const fmtLong = (s) => fmt(s, { weekday: 'short', year: 'numeric' });
const monthStart = (s) => s.slice(0, 8) + '01';
const mondayOf = (s) => addDays(s, -((toD(s).getUTCDay() + 6) % 7));
const rel = (s) => {
  const n = diff(s, today());
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  return n < 0 ? `${-n}d overdue` : `In ${n}d`;
};
const dueClass = (s) => { const n = diff(s, today()); return n < 0 ? 'over' : n === 0 ? 'today' : n <= 7 ? 'soon' : 'later'; };

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, el = document) => el.querySelector(sel);

/* ================= State ================= */
const S = {
  companies: [], templates: [], audits: [], actions: [], roles: [], audit_types: [], clients: [], session_types: [], sessions: [], leave_days: [], prefs: null, prefsRows: [],
  view: 'overview', fbTab: 'outstanding', fb: { area: 'General', kind: 'Change', priority: 'Normal', body: '' }, sel: null, selType: 'audit', filter: 'all', cfilter: 'all', q: '', cq: '', archQ: '',
  cal: { range: '1M', offset: 0, pick: null },
  edit: {},          // settings drafts by company id
  editingDate: null, // action id whose date is being edited
};

const co = (id) => S.companies.find((c) => c.id === id) || { code: '?', colour: '#777', name: '?', heads_up_days: 14 };
const colourOf = (id) => co(id).colour;
const actionsOf = (auditId) => S.actions.filter((a) => a.audit_id === auditId).sort(actionOrder);
function actionOrder(a, b) {
  if (a.kind !== b.kind) return a.kind === 'tick' ? 1 : -1;
  if (a.kind === 'dated' && a.due_date !== b.due_date) return a.due_date < b.due_date ? -1 : 1;
  return (a.sort ?? 0) - (b.sort ?? 0);
}

function info(audit) {
  const acts = actionsOf(audit.id);
  const done = acts.filter((a) => a.done_at).length;
  const openDated = acts.filter((a) => a.kind === 'dated' && !a.done_at);
  const openTick = acts.filter((a) => a.kind === 'tick' && !a.done_at);
  const next = openDated[0] || null;
  const c = co(audit.company_id);
  const firstDue = acts.filter((a) => a.due_date).map((a) => a.due_date).sort()[0];
  const headsUp = !done && firstDue && diff(firstDue, today()) <= c.heads_up_days && diff(firstDue, today()) >= 0 ? diff(firstDue, today()) : null;
  let group = 'later';
  if (next) { const n = diff(next.due_date, today()); group = n < 0 ? 'over' : n <= 7 ? 'week' : 'later'; }
  else if (openTick.length) group = 'money';
  else group = 'complete';
  return { acts, done, total: acts.length, pct: acts.length ? Math.round((done / acts.length) * 100) : 0, next, openTick, nextTick: openTick[0] || null, group, headsUp, c };
}

const activeAudits = () => S.audits.filter((a) => !a.archived_at);

/* ================= Boot ================= */
const app = $('#app');

async function boot() {
  try { await db.init(); } catch (e) { app.innerHTML = `<div class="login"><div class="login-card"><p>Couldn't reach the database library. Check your connection and refresh.</p></div></div>`; return; }
  db.onRecovery(() => openPasswordModal());
  const user = await db.getUser();
  if (!user) return renderLogin();
  await loadData();
}

async function loadData() {
  try {
    let d = await db.loadAll();
    if (!d.roles.length) d.roles = await db.insert('roles', DEFAULT_ROLES);
    if (!d.audit_types.length) d.audit_types = await db.insert('audit_types', DEFAULT_TYPES);
    if (!d.session_types.length) d.session_types = await db.insert('session_types', DEFAULT_SESSION_TYPES);
    if (!d.prefs.length) d.prefs = await db.insert('prefs', { day_hours: [10, 10, 10, 10, 10, 0, 0] });
    if (db.DEMO && !d.clients.length) await seedDemoConsulting(d);
    if (!d.companies.length) { await seed(); d = await db.loadAll(); }
    Object.assign(S, d);
    S.prefs = d.prefs[0]; S.session_types.sort((a, b) => a.sort - b.sort); S.clients.sort((a, b) => a.sort - b.sort);
    syncRoles(); syncTypes();
    S.companies.sort((a, b) => a.sort - b.sort);
    applyCompanyColours();
    renderShell();
    startBackfill();
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="login"><div class="login-card"><img src="assets/logo.png" alt="Mark Gobby"><p>Couldn't load your data: ${esc(e.message)}</p><button class="btn-primary" onclick="location.reload()">Retry</button></div></div>`;
  }
}

async function seed() {
  const cos = await db.insert('companies', DEFAULT_COMPANIES);
  for (const c of cos) {
    await db.insert('templates', DEFAULT_TEMPLATE.map(([name, kind, anchor, offset_days, roles], i) => ({ company_id: c.id, sort: i + 1, name, kind, anchor, offset_days, roles })));
  }
  if (db.DEMO) await seedDemoAudits(cos);
}

async function seedDemoAudits(cos) {
  const t = today();
  const samples = [
    [0, '24-0153', 'Certification', 'L', -9, 6, 4],
    [1, 'P-7781', 'Midterm', 'L', 18, 32, 0],
    [0, '24-0160', 'Provisional', 'S', -20, -8, 3],
    [1, 'P-7802', 'Certification', 'L', -40, -25, 7],
    [0, '24-0171', 'Midterm', 'TR', -30, -16, 0],
    [1, 'P-7815', 'Provisional', 'L', 4, 11, 2],
    [0, '24-0188', 'Certification', 'L', 45, 60, 0],
  ];
  S.templates = (await db.loadAll()).templates;
  for (const [ci, no, type, role, s1, s2, doneN] of samples) {
    const [a] = await db.insert('audits', { company_id: cos[ci].id, audit_no: no, audit_type: type, role, stage1: addDays(t, s1), stage2: addDays(t, s2) });
    const rows = buildActions(a);
    rows.sort((x, y) => (x.due_date || '9') < (y.due_date || '9') ? -1 : 1).forEach((r, i) => { if (i < doneN) r.done_at = new Date().toISOString(); });
    await db.insert('actions', rows);
  }
}

async function seedDemoConsulting(d) {
  const t = today();
  d.clients = await db.insert('clients', [{ name: 'Riverside Clinic', colour: '#7A3E9D', sort: 1 }, { name: 'Hillview Aged Care', colour: '#C2410C', sort: 2 }]);
  const ty = (n) => d.session_types.find((x) => x.name === n)?.id ?? null;
  const rows = [
    [0, 'Online meeting - Clinical', -8, '10:00', 60, 30, true], [0, 'Online meeting - Clinical', -1, '10:00', 60, 30, false], [1, 'Phone meeting', 0, '14:00', 30, 0, false],
    [1, 'On-site visit', 3, '08:00', 480, 60, false], [0, 'Education', 5, '13:00', 120, 60, false], [1, 'Online meeting - Operational', 9, '11:00', 60, 15, false],
  ];
  d.sessions = await db.insert('sessions', rows.map(([c, n, off, time, len, extra, done]) => ({
    client_id: d.clients[c].id, type_id: ty(n), title: n, date: addDays(t, off), start_time: time, planned_min: len, prep_min: extra, follow_min: 0,
    travel: n.startsWith('On-site'), travel_min: n.startsWith('On-site') ? 90 : 0,
    ...(done ? { actual_min: 75, actual_extra_min: 30, actual_travel_min: 0, done_at: new Date().toISOString() } : {}),
  })));
}

function buildActions(audit) {
  return S.templates
    .filter((t) => t.company_id === audit.company_id && (t.roles || []).includes(audit.role))
    .sort((a, b) => a.sort - b.sort)
    .map((t, i) => ({
      audit_id: audit.id, sort: i + 1, name: t.name, kind: t.kind,
      anchor: t.kind === 'dated' ? t.anchor : null,
      offset_days: t.kind === 'dated' ? t.offset_days : null,
      due_date: t.kind === 'dated' ? addDays(anchorDate(audit, t.anchor, t.offset_days), t.offset_days) : null,
      manual: false, done_at: null, note: null,
    }));
}

// Stage 2 can run over several days: actions before/on Stage 2 count from its start, actions after it count from its end.
function anchorDate(audit, anchor, offset) {
  if (anchor === 'S1') return audit.stage1;
  return offset > 0 ? (audit.stage2_end || audit.stage2) : audit.stage2;
}
const s2Label = (a, o = {}) => a.stage2_end && a.stage2_end !== a.stage2 ? `${fmt(a.stage2, o)}–${fmt(a.stage2_end, o)}` : fmt(a.stage2, o);

function applyCompanyColours() {
  S.companies.forEach((c) => document.documentElement.style.setProperty(`--co-${c.code}`, c.colour));
}

/* ================= Login ================= */
function renderLogin(msg = '') {
  app.innerHTML = `
  <div class="login"><div class="login-card">
    <img src="assets/logo.png" alt="Mark Gobby · Health Quality Partnership">
    <form id="login-form" autocomplete="on">
      <div class="login-err">${esc(msg)}</div>
      <label for="em">Email</label><input id="em" type="email" autocomplete="username" required ${db.DEMO ? 'value="demo@local"' : ''}>
      <label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password" ${db.DEMO ? '' : 'required'}>
      <button class="btn-primary" type="submit">Sign in</button>
      ${db.DEMO ? '' : '<button type="button" class="link" id="forgot">Forgot password?</button>'}
    </form>
    ${db.DEMO ? '<div class="demo-note">Demo mode: no database connected. Data stays in this browser.</div>' : ''}
  </div></div>`;
  $('#login-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Signing in…';
    try { await db.signIn($('#em').value.trim(), $('#pw').value); await loadData(); }
    catch (err) { renderLogin(err.message === 'Invalid login credentials' ? 'Email or password is incorrect.' : err.message); }
  };
  const f = $('#forgot');
  if (f) f.onclick = async () => {
    const em = $('#em').value.trim();
    if (!em) return renderLogin('Enter your email first, then tap Forgot password.');
    try { await db.resetPassword(em); renderLogin('Reset link sent. Check your email.'); } catch (err) { renderLogin(err.message); }
  };
}

function openPasswordModal() {
  modal(`
    <div class="modal-head"><h2>Set new password</h2></div>
    <form id="pwf"><div class="modal-body"><div class="field"><label>New password</label><input type="password" id="npw" minlength="8" required autocomplete="new-password"></div><div class="form-err"></div></div>
    <div class="modal-foot"><button class="btn btn-green" type="submit">Save password</button></div></form>`);
  $('#pwf').onsubmit = async (e) => {
    e.preventDefault();
    try { await db.updatePassword($('#npw').value); closeModal(); toast('Password updated'); await loadData(); }
    catch (err) { $('#pwf .form-err').textContent = err.message; }
  };
}

const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
/* ================= Shell ================= */
function renderShell() {
  app.innerHTML = `
  <header class="top">
    <div class="brand"><img src="assets/mark.png" alt=""><div class="brand-text"><b>MARK GOBBY</b><span>Audit Dashboard</span></div></div>
    <nav class="nav">
      ${[['overview', 'Overview'], ['dashboard', 'Audits'], ['consult', 'Consulting'], ['archive', 'Archive'], ['feedback', 'Feedback'], ['settings', 'Settings']].map(([v, l]) => `<button data-a="view" data-v="${v}" class="${S.view === v ? 'on' : ''}">${l}</button>`).join('')}
    </nav>
    <div class="spacer"></div>
    ${db.DEMO ? '<span class="demo-pill">DEMO</span>' : ''}
    <button class="btn-primary new-btn" data-a="new" id="newbtn">+ New</button>
    <button class="signout" data-a="signout">Sign out</button>
  </header>
  <main id="view"></main>
  <aside class="drawer" id="drawer" aria-label="Audit detail"></aside>
  <button class="fab" data-a="new" aria-label="New">+</button>
  <nav class="tabbar">${[['overview', 'Overview', '◎'], ['dashboard', 'Audits', '▤'], ['consult', 'Consulting', '◷'], ['archive', 'Archive', '▣'], ['feedback', 'Feedback', '✎'], ['settings', 'Settings', '⚙']].map(([v, l, i]) => `<button data-a="view" data-v="${v}" class="${S.view === v ? 'on' : ''}"><span>${i}</span>${l}</button>`).join('')}</nav>`;
  renderView();
  renderDrawer();
}

function renderView() {
  document.querySelectorAll('.nav button, .tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.v === S.view));
  const v = $('#view');
  const nb = $('#newbtn'); if (nb) nb.textContent = S.view === 'dashboard' ? '+ New audit' : S.view === 'consult' ? '+ New session' : '+ New';
  if (S.view === 'overview') v.innerHTML = overviewHTML();
  else if (S.view === 'dashboard') v.innerHTML = dashboardHTML();
  else if (S.view === 'consult') v.innerHTML = consultHTML();
  else if (S.view === 'archive') v.innerHTML = archiveHTML();
  else if (S.view === 'feedback') v.innerHTML = feedbackHTML();
  else v.innerHTML = settingsHTML();
  renderData();
}

function renderData() {
  if (S.view === 'overview') { const lc = document.querySelector('.load-chart'); if (lc) lc.outerHTML = loadChartHTML(); renderOverview(); renderCalendar(); }
  if (S.view === 'dashboard') { renderList(); renderMetrics(); renderCharts(); renderCalendar(); }
  if (S.view === 'consult') { renderConsult(); renderCalendar(); }
}
function refresh() { // re-render data-driven parts without losing view state
  renderData();
  if (S.view === 'archive') $('#view').innerHTML = archiveHTML();
  if (S.view === 'feedback') { const y = scrollY, d = $('#fb-body')?.value; $('#view').innerHTML = feedbackHTML(); if (d != null) $('#fb-body').value = d; scrollTo(0, y); }
  if (S.view === 'settings') { const y = scrollY; $('#view').innerHTML = settingsHTML(); scrollTo(0, y); }
  renderDrawer();
}

/* ================= Dashboard ================= */
function dashboardHTML() {
  return `
  <div class="dash">
    <section class="col-left">
      <div class="panel list-panel">
        <div class="panel-head"><h2>Outstanding audits</h2><div class="spacer"></div><span class="muted small" id="list-count"></span></div>
        <div class="filters">
          <button class="chip ${S.filter === 'all' ? 'on' : ''}" data-a="filter" data-v="all">All</button>
          ${S.companies.map((c) => `<button class="chip ${S.filter === c.id ? 'on' : ''}" data-a="filter" data-v="${c.id}"><span class="dot" style="background:${c.colour}"></span>${esc(c.name)}</button>`).join('')}
        </div>
        <input class="search" id="search" type="search" placeholder="Search audit number…" value="${esc(S.q)}">
        <div class="audit-list" id="list"></div>
      </div>
    </section>
    <section class="col-right">
      <div class="metrics" id="metrics"></div>
      <div class="charts" id="charts"></div>
      <div class="lower">
        <div class="panel" id="board"></div>
        <div class="panel cal-panel" id="cal"></div>
      </div>
    </section>
  </div>`;
}

function renderList() {
  const el = $('#list'); if (!el) return;
  const q = S.q.trim().toLowerCase();
  const rows = activeAudits()
    .filter((a) => S.filter === 'all' || a.company_id === S.filter)
    .filter((a) => !q || a.audit_no.toLowerCase().includes(q))
    .map((a) => ({ a, i: info(a) }));
  const key = (r) => r.i.next ? r.i.next.due_date : '9999';
  rows.sort((x, y) => key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0);
  const groups = [
    ['over', 'Overdue', 'red'], ['week', 'Due in the next 7 days', ''], ['later', 'Upcoming', ''], ['money', 'Awaiting invoice / payment', ''], ['complete', 'Ready to archive', ''],
  ];
  $('#list-count').textContent = `${rows.length} active`;
  if (!activeAudits().length) {
    el.innerHTML = `<div class="empty"><h3>No audits yet</h3><p>Add your first audit and every deadline is worked out for you.</p><button class="btn btn-green" data-a="new">+ New audit</button></div>`;
    return;
  }
  if (!rows.length) { el.innerHTML = `<div class="empty">No audits match.</div>`; return; }
  el.innerHTML = groups.map(([g, label, cls]) => {
    const gr = rows.filter((r) => r.i.group === g);
    if (!gr.length) return '';
    return `<div class="group-label ${cls}">${label}<span class="count">${gr.length}</span></div>` + gr.map(({ a, i }) => auditCard(a, i)).join('');
  }).join('');
}

function auditCard(a, i) {
  const nx = i.next
    ? `<span class="name">${esc(i.next.name)}</span><span class="due ${dueClass(i.next.due_date)}" title="${fmtLong(i.next.due_date)}">${rel(i.next.due_date)}</span>`
    : i.nextTick ? `<span class="name">${esc(i.nextTick.name)}</span><span class="due tick">Tick off</span>`
      : `<span class="name">All actions complete</span>`;
  return `
  <button class="audit-card ${S.sel === a.id ? 'sel' : ''}" style="--c:${i.c.colour}" data-a="open" data-id="${a.id}">
    <div class="ac-top"><span class="co-badge">${esc(i.c.code)}</span><span class="ac-no">${esc(a.audit_no)}</span><span class="ac-meta">${esc(a.audit_type)} · ${esc(roleName(a.role))}</span></div>
    <div class="ac-next">${nx}</div>
    <div class="progress"><i style="width:${i.pct}%"></i></div>
    <div class="ac-foot"><span>${i.headsUp !== null ? `<span class="headsup">⚑ Heads-up: first action ${i.headsUp === 0 ? 'today' : `in ${i.headsUp}d`}</span>` : `S1 ${fmt(a.stage1)} · S2 ${s2Label(a)}`}</span><span>${i.done}/${i.total}</span></div>
  </button>`;
}

function renderMetrics() {
  const t = today(), wk = addDays(t, 6), ms = monthStart(t);
  const act = activeAudits(), ids = new Set(act.map((a) => a.id));
  const open = S.actions.filter((x) => ids.has(x.audit_id) && !x.done_at);
  const overdue = open.filter((x) => x.kind === 'dated' && x.due_date < t);
  const week = open.filter((x) => x.kind === 'dated' && x.due_date >= t && x.due_date <= wk);
  const infos = act.map((a) => ({ a, i: info(a) }));
  const money = infos.filter((r) => r.i.group === 'money');
  const toInv = money.filter((r) => r.i.openTick.some((x) => /invoic/i.test(x.name))).length;
  const doneMonth = S.audits.filter((a) => a.archived_at && a.archived_at.slice(0, 7) === ms.slice(0, 7)).length;
  const actsMonth = S.actions.filter((x) => x.done_at && x.done_at.slice(0, 7) === ms.slice(0, 7)).length;
  const overAudits = new Set(overdue.map((x) => x.audit_id)).size;
  const byCo = S.companies.map((c) => `${esc(c.code)} ${act.filter((a) => a.company_id === c.id).length}`).join(' · ');

  $('#metrics').innerHTML = [
    ['Overdue', overdue.length, overdue.length ? `across ${overAudits} audit${overAudits === 1 ? '' : 's'}` : 'All on track', overdue.length ? 'alert' : ''],
    ['Due this week', week.length, `next 7 days`, week.length ? 'warn' : ''],
    ['Active audits', act.length, byCo, ''],
    ['Awaiting money', money.length, `${toInv} to invoice · ${money.length - toInv} unpaid`, ''],
    ['Completed', doneMonth, `this month · ${actsMonth} actions done`, ''],
  ].map(([l, v, s, cls]) => `<div class="metric ${cls}"><div class="lbl">${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`).join('');


  const todo = [...overdue, ...open.filter((x) => x.kind === 'dated' && x.due_date === t)].sort((a, b) => a.due_date < b.due_date ? -1 : 1);
  const heads = infos.filter((r) => r.i.headsUp !== null).sort((x, y) => x.i.headsUp - y.i.headsUp);
  const auditOf = (id) => S.audits.find((a) => a.id === id);
  $('#board').innerHTML = `
    <div class="panel-head"><h2>Action board</h2><div class="spacer"></div><span class="muted small">${fmtLong(t)}</span></div>
    <div class="board">
      <div><h3>Today &amp; overdue</h3>
        ${todo.length ? todo.slice(0, 8).map((x) => { const a = auditOf(x.audit_id); const c = co(a.company_id); return `
          <div class="todo" style="--c:${c.colour}"><button class="chk" data-a="quickdone" data-id="${x.id}" title="Mark done" aria-label="Mark ${esc(x.name)} done"></button>
          <div class="txt" data-a="open" data-id="${a.id}"><b>${esc(x.name)}</b><span><span class="co-badge" style="--c:${c.colour}">${esc(c.code)}</span> ${esc(a.audit_no)} · <span class="due ${dueClass(x.due_date)}">${rel(x.due_date)}</span></span></div></div>`; }).join('')
          + (todo.length > 8 ? `<div class="none">+ ${todo.length - 8} more in the list</div>` : '')
        : `<div class="none">Nothing due today. Enjoy it while it lasts.</div>`}
      </div>
      <div><h3>Heads-up</h3>
        ${heads.length ? heads.slice(0, 6).map(({ a, i }) => `
          <div class="todo" style="--c:${i.c.colour}"><div class="txt" data-a="open" data-id="${a.id}"><b><span class="co-badge">${esc(i.c.code)}</span> ${esc(a.audit_no)}</b><span>${esc(a.audit_type)} · ${i.next ? esc(i.next.name) : ''} ${i.headsUp === 0 ? 'today' : `in ${i.headsUp}d`}</span></div></div>`).join('')
        : `<div class="none">No new audits starting in the heads-up window.</div>`}
      </div>
    </div>`;
}


/* ================= Charts ================= */
const svgNS = 'http://www.w3.org/2000/svg';
function renderCharts() {
  const el = $('#charts'); if (!el) return;
  const t = today();
  const act = activeAudits().filter((a) => S.filter === 'all' || a.company_id === S.filter);
  const ids = new Set(act.map((a) => a.id));
  const cos = S.companies.filter((c) => S.filter === 'all' || c.id === S.filter);
  const coOfAudit = Object.fromEntries(S.audits.map((a) => [a.id, a.company_id]));

  // 1. Workload: open dated actions per month, next 6 months, stacked by company
  const months = [...Array(6)].map((_, i) => addMonths(monthStart(t), i));
  const work = months.map((m) => {
    const key = m.slice(0, 7);
    const row = { m };
    cos.forEach((c) => (row[c.id] = 0));
    S.actions.forEach((x) => {
      if (x.done_at || x.kind !== 'dated' || !ids.has(x.audit_id) || x.due_date.slice(0, 7) !== key) return;
      const cid = coOfAudit[x.audit_id]; if (cid in row) row[cid]++;
    });
    row.total = cos.reduce((n, c) => n + row[c.id], 0);
    return row;
  });
  const maxW = Math.max(4, ...work.map((r) => r.total));
  const W = 420, H = 150, padL = 26, padB = 24, padT = 18, bw = 34, gap = (W - padL - bw * 6) / 6;
  const y = (v) => (H - padB) - (v / maxW) * (H - padB - padT);
  const ticks = [0, Math.round(maxW / 2), maxW];
  let bars = ticks.map((v) => `<line x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${padL - 6}" y="${y(v) + 4}" class="ax" text-anchor="end">${v}</text>`).join('');
  work.forEach((r, i) => {
    const x = padL + gap / 2 + i * (bw + gap);
    let base = 0;
    cos.forEach((c, ci) => {
      const v = r[c.id]; if (!v) return;
      const y0 = y(base), y1 = y(base + v), h = Math.max(0, y0 - y1 - (base ? 2 : 0));
      const top = cos.slice(ci + 1).every((cc) => !r[cc.id]);
      const rr = top ? 4 : 0;
      const yTop = y1;
      bars += top
        ? `<path d="M${x},${yTop + h} V${yTop + rr} Q${x},${yTop} ${x + rr},${yTop} H${x + bw - rr} Q${x + bw},${yTop} ${x + bw},${yTop + rr} V${yTop + h} Z" fill="${c.colour}" data-tip="${esc(c.name)} · ${fmt(r.m, { day: undefined, month: 'long' })}: ${v} action${v === 1 ? '' : 's'}"/>`
        : `<rect x="${x}" y="${yTop}" width="${bw}" height="${h}" fill="${c.colour}" data-tip="${esc(c.name)} · ${fmt(r.m, { day: undefined, month: 'long' })}: ${v} action${v === 1 ? '' : 's'}"/>`;
      base += v;
    });
    if (r.total) bars += `<text x="${x + bw / 2}" y="${y(r.total) - 6}" class="val-lbl" text-anchor="middle">${r.total}</text>`;
    bars += `<text x="${x + bw / 2}" y="${H - 6}" class="ax" text-anchor="middle">${fmt(r.m, { day: undefined, month: 'short' })}</text>`;
  });
  const legend = cos.length > 1 ? `<div class="ch-legend">${cos.map((c) => `<span><i style="background:${c.colour}"></i>${esc(c.name)}</span>`).join('')}</div>` : '';

  // 2. Donut: active audits by company
  const counts = cos.map((c) => ({ c, n: act.filter((a) => a.company_id === c.id).length }));
  const total = counts.reduce((n, r) => n + r.n, 0);
  const R = 58, r0 = 40, cx = 75, cy = 75;
  let ang = -Math.PI / 2, arcs = '';
  const arc = (a0, a1) => {
    const p = (a, rad) => [cx + rad * Math.cos(a), cy + rad * Math.sin(a)];
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const [x0, y0] = p(a0, R), [x1, y1] = p(a1, R), [x2, y2] = p(a1, r0), [x3, y3] = p(a0, r0);
    return `M${x0},${y0} A${R},${R} 0 ${large} 1 ${x1},${y1} L${x2},${y2} A${r0},${r0} 0 ${large} 0 ${x3},${y3} Z`;
  };
  if (total) counts.forEach(({ c, n }) => {
    if (!n) return;
    const sweep = (n / total) * Math.PI * 2;
    const gapA = counts.filter((q) => q.n).length > 1 ? 0.03 : 0;
    const a1 = ang + sweep - gapA;
    arcs += sweep >= Math.PI * 2 - 0.001
      ? `<circle cx="${cx}" cy="${cy}" r="${(R + r0) / 2}" fill="none" stroke="${c.colour}" stroke-width="${R - r0}" data-tip="${esc(c.name)}: ${n} audit${n === 1 ? '' : 's'} (100%)"/>`
      : `<path d="${arc(ang, a1)}" fill="${c.colour}" data-tip="${esc(c.name)}: ${n} audit${n === 1 ? '' : 's'} (${Math.round((n / total) * 100)}%)"/>`;
    ang += sweep;
  });
  else arcs = `<circle cx="${cx}" cy="${cy}" r="${(R + r0) / 2}" fill="none" stroke="var(--line)" stroke-width="${R - r0}"/>`;

  // 3. Audit types: horizontal bars
  const types = TYPES.map((tp) => ({ tp, n: act.filter((a) => a.audit_type === tp).length }));
  const maxT = Math.max(1, ...types.map((r) => r.n));

  // 4. On-time gauge: done dated actions completed on or before due date (all audits)
  const doneDated = S.actions.filter((x) => x.kind === 'dated' && x.done_at && (S.filter === 'all' || coOfAudit[x.audit_id] === S.filter));
  const onTime = doneDated.filter((x) => x.done_at.slice(0, 10) <= x.due_date).length;
  const pct = doneDated.length ? Math.round((onTime / doneDated.length) * 100) : null;
  const gR = 62, gcx = 80, gcy = 78, gw = 14;
  const gp = (f) => [gcx - gR * Math.cos(Math.PI * f), gcy - gR * Math.sin(Math.PI * f)];
  const [gx0, gy0] = gp(0), [gx1, gy1] = gp(1), [gxv, gyv] = gp(Math.max(0.001, (pct ?? 0) / 100));
  const gauge = `
    <path d="M${gx0},${gy0} A${gR},${gR} 0 0 1 ${gx1},${gy1}" class="g-track" stroke-width="${gw}"/>
    ${pct !== null ? `<path d="M${gx0},${gy0} A${gR},${gR} 0 0 1 ${gxv},${gyv}" fill="none" stroke="var(--green-3)" stroke-width="${gw}" stroke-linecap="round" data-tip="${onTime} of ${doneDated.length} done actions finished on or before their due date"/>` : ''}
    <text x="${gcx}" y="${gcy - 8}" text-anchor="middle" class="g-val">${pct === null ? '–' : pct + '%'}</text>`;

  el.innerHTML = `
    <div class="panel chart wide">
      <div class="ch-head"><h3>Workload · next 6 months</h3>${legend}</div>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Open actions per month for the next six months: ${work.map((r) => `${fmt(r.m, { day: undefined, month: 'short' })} ${r.total}`).join(', ')}">${bars}</svg>
    </div>
    <div class="panel chart">
      <div class="ch-head"><h3>Active by company</h3></div>
      <div class="donut-wrap">
        <svg viewBox="0 0 150 150" class="donut" role="img" aria-label="${counts.map((r) => `${r.c.name} ${r.n}`).join(', ')}">${arcs}<text x="75" y="76" text-anchor="middle" class="d-val">${total}</text><text x="75" y="94" text-anchor="middle" class="ax">active</text></svg>
        <div class="d-legend">${counts.map(({ c, n }) => `<div><i style="background:${c.colour}"></i><span>${esc(c.name)}</span><b>${n}</b></div>`).join('')}</div>
      </div>
    </div>
    <div class="panel chart">
      <div class="ch-head"><h3>Audit types</h3></div>
      <div class="hbars">${types.map(({ tp, n }) => `<div class="hb" data-tip="${tp}: ${n} active"><span class="hb-l">${tp}</span><span class="hb-t"><i style="width:${(n / maxT) * 100}%"></i></span><b>${n}</b></div>`).join('')}</div>
    </div>
    <div class="panel chart">
      <div class="ch-head"><h3>On-time rate</h3></div>
      <svg viewBox="0 0 160 96" class="gauge" role="img" aria-label="On-time rate ${pct === null ? 'no data yet' : pct + ' percent'}">${gauge}</svg>
      <div class="g-sub">${doneDated.length ? `${onTime} of ${doneDated.length} done on time` : 'Fills in as actions are ticked off'}</div>
    </div>`;
}

// Hover tooltip for any [data-tip]
const tip = document.createElement('div'); tip.id = 'tip'; document.body.appendChild(tip);
document.addEventListener('mousemove', (e) => {
  const el = e.target.closest?.('[data-tip],[data-tipx]');
  if (!el) { tip.style.opacity = 0; return; }
  if (el.dataset.tipx !== undefined) { tip.innerHTML = el.dataset.tipx; tip.classList.add('rich'); } else { tip.textContent = el.dataset.tip; tip.classList.remove('rich'); }
  tip.style.opacity = 1;
  const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8);
  const y = e.clientY + 14 + tip.offsetHeight > innerHeight - 8 ? e.clientY - tip.offsetHeight - 10 : e.clientY + 14;
  tip.style.transform = `translate(${x}px, ${y}px)`;
});
['scroll', 'click'].forEach((ev) => document.addEventListener(ev, () => (tip.style.opacity = 0), true));

/* ================= Calendar ================= */
// mode: 'audit' (Audits tab), 'consult' (Consulting tab), 'both' (Overview: each day split in half)
const RANGES = [['W', 'Week'], ['1M', '1M'], ['3M', '3M'], ['6M', '6M'], ['12M', '12M']];
const calMode = () => (S.view === 'overview' ? 'both' : S.view === 'consult' ? 'consult' : 'audit');

function calEvents(mode = calMode()) {
  const map = {};
  const push = (d, e) => (map[d] ||= []).push(e);
  if (mode !== 'consult') {
    const ids = new Map(activeAudits().map((a) => [a.id, a]));
    S.actions.forEach((x) => {
      if (!x.due_date || !ids.has(x.audit_id)) return;
      if (mode === 'audit' && S.filter !== 'all' && ids.get(x.audit_id).company_id !== S.filter) return;
      push(x.due_date, { k: 'a', x, a: ids.get(x.audit_id) });
    });
  }
  if (mode !== 'audit') {
    S.sessions.forEach((s) => {
      if (mode === 'consult' && S.cfilter !== 'all' && s.client_id !== S.cfilter) return;
      push(s.date, { k: 's', s });
    });
  }
  const done = (e) => (e.k === 'a' ? !!e.x.done_at : !!e.s.done_at);
  const rank = (e) => (e.k === 'a' ? (isS2(e.x) ? 0 : 1) : 2);
  Object.values(map).forEach((l) => l.sort((p, q) => (done(p) - done(q)) || (rank(p) - rank(q)) || ((p.s?.start_time || '') < (q.s?.start_time || '') ? -1 : 1)));
  return map;
}

// Stage 2 audit days (start to end): highlighted bright yellow
const isS2 = (x) => x.kind === 'dated' && x.anchor === 'S2' && Number(x.offset_days) === 0;
let S2DAYS = new Set();
function s2Days() {
  const set = new Set();
  if (calMode() === 'consult') return set;
  activeAudits().filter((a) => calMode() === 'both' || S.filter === 'all' || a.company_id === S.filter).forEach((a) => {
    for (let d = a.stage2, end = a.stage2_end || a.stage2, n = 0; d <= end && n < 60; d = addDays(d, 1), n++) set.add(d);
  });
  return set;
}
const s2Day = (d) => (S2DAYS.has(d) ? 's2' : '');
const isLeave = (d) => S.leave_days.some((l) => l.date === d);

// Hover card for a calendar item: the whole line, readable without opening it
function evTip(e) {
  const t = today();
  if (e.k === 's') {
    const s = e.s, c = client(s.client_id), ty = stype(s.type_id), est = estSession(s.type_id, s.client_id);
    return `<b>${esc(s.title)}</b><span class="tp-sub"><i style="background:${c.colour}"></i>${esc(c.name)} · Consulting${ty ? ' · ' + esc(ty.name) : ''}</span>`
      + `<span>${fmtLong(s.date)}${s.start_time ? ' · ' + hm(s.start_time) : ''}${isFull(s) ? ' · <em>full day block</em>' : ''}</span>`
      + `<span>${s.done_at ? `Logged: ${fmtH(billable(s))} billable` : `Planned ${fmtH(s.planned_min)}${s.prep_min + s.follow_min ? ` + ${fmtH(s.prep_min + s.follow_min)} prep / write-up` : ''}${s.travel ? ` · travel ${fmtH(s.travel_min)} each way` : ''}`}</span>`
      + (!s.done_at && est.min ? `<span class="tp-m">${esc(estLabel(est))}</span>` : '') + (!s.done_at && s.date < t ? '<span class="tp-r">Time not logged yet</span>' : '');
  }
  const { x, a } = e, c = co(a.company_id), est = estFor(x);
  return `<b>${esc(x.name)}</b><span class="tp-sub"><i style="background:${c.colour}"></i>${esc(c.code)} · ${esc(a.audit_no)} · ${esc(a.audit_type)} · ${esc(roleName(a.role))}</span>`
    + `<span>Due ${fmtLong(x.due_date)}${isS2(x) ? ` · Stage 2 ${s2Label(a)}` : ''}</span>`
    + (x.done_at ? `<span class="tp-g">Done ${fmt(x.done_at.slice(0, 10))}${x.time_min != null ? ` · took ${fmtH(x.time_min)}` : ''}</span>` : `<span>${x.due_date < t ? `<span class="tp-r">${rel(x.due_date)}</span>` : rel(x.due_date)}${est.min ? ` · ${esc(estLabel(est))}` : ''}</span>`)
    + (x.note ? `<span class="tp-m">${esc(x.note)}</span>` : '');
}

function evHTML(e) {
  if (e.k === 's') {
    const s = e.s, c = client(s.client_id), over = !s.done_at && s.date < today();
    return `<button class="ev ses ${isFull(s) ? 'full' : ''} ${s.done_at ? 'done' : ''} ${over ? 'over' : ''}" style="--c:${c.colour}" data-a="opens" data-id="${s.id}" data-tipx="${esc(evTip(e))}"><span class="kb c">C</span>${s.start_time ? `<b>${hm(s.start_time)}</b> ` : ''}${esc(s.title)}<span class="ev-no"> · ${esc(c.name)}</span></button>`;
  }
  const { x, a } = e, c = co(a.company_id);
  const over = !x.done_at && x.due_date < today();
  return `<button class="ev ${x.done_at ? 'done' : ''} ${over ? 'over' : ''} ${isS2(x) ? 's2' : ''}" style="--c:${c.colour}" data-a="open" data-id="${a.id}" data-tipx="${esc(evTip(e))}"><span class="kb">A</span><b>${esc(c.code)}</b><span class="ev-no"> ${esc(a.audit_no)}</span> · ${esc(x.name)}</button>`;
}

function dayCell(d, list, max, split) {
  if (!split) return list.slice(0, max).map(evHTML).join('') + (list.length > max ? `<button class="more" data-a="pick" data-d="${d}">+${list.length - max} more</button>` : '');
  const half = (l, cls) => `<div class="half ${cls} ${cls === 'h-a' ? s2Day(d) : l.some((e) => isFull(e.s)) ? 'full' : ''}">${l.slice(0, max).map(evHTML).join('')}${l.length > max ? `<button class="more" data-a="pick" data-d="${d}">+${l.length - max}</button>` : ''}</div>`;
  return `<div class="halves">${half(list.filter((e) => e.k === 'a'), 'h-a')}${half(list.filter((e) => e.k === 's'), 'h-c')}</div>`;
}

function renderCalendar() {
  const el = $('#cal'); if (!el) return;
  const { range, offset } = S.cal;
  const mode = calMode(), split = mode === 'both';
  const t = today(), ev = calEvents(mode);
  S2DAYS = s2Days();
  let body = '', title = '';

  if (range === 'W') {
    const start = addDays(mondayOf(t), offset * 7);
    title = `${fmt(start)} – ${fmt(addDays(start, 6), { year: 'numeric' })}`;
    body = `<div class="week">${[...Array(7)].map((_, i) => {
      const d = addDays(start, i);
      return `<div class="wday ${d === t ? 'today' : ''} ${split ? 'split' : s2Day(d) || (mode === 'consult' && (ev[d] || []).some((e) => e.k === 's' && isFull(e.s)) ? 'full' : '')} ${isLeave(d) ? 'leave' : ''}"><button class="dh" data-a="pick" data-d="${d}">${fmt(d, { weekday: 'short', day: undefined, month: undefined })}<b>${toD(d).getUTCDate()}</b>${isLeave(d) ? '<span class="off">Off</span>' : ''}</button>${dayCell(d, ev[d] || [], 99, split)}</div>`;
    }).join('')}</div>`;
  } else if (range === '1M') {
    const ms = addMonths(monthStart(t), offset);
    title = fmt(ms, { day: undefined, month: 'long', year: 'numeric' });
    const gridStart = mondayOf(ms);
    const weeks = Math.ceil((diff(addMonths(ms, 1), gridStart)) / 7);
    let cells = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="dow">${d}</div>`).join('');
    for (let i = 0; i < weeks * 7; i++) {
      const d = addDays(gridStart, i), list = ev[d] || [];
      cells += `<div class="mday ${d.slice(0, 7) !== ms.slice(0, 7) ? 'out' : ''} ${d === t ? 'today' : ''} ${split ? 'split' : s2Day(d) || (mode === 'consult' && list.some((e) => e.k === 's' && isFull(e.s)) ? 'full' : '')} ${isLeave(d) ? 'leave' : ''}"><button class="n" data-a="pick" data-d="${d}">${toD(d).getUTCDate()}</button>${isLeave(d) ? '<span class="off">Off</span>' : ''}${dayCell(d, list, split ? 1 : 2, split)}</div>`;
    }
    body = `<div class="month" style="grid-template-rows:auto repeat(${weeks},minmax(0,1fr))">${cells}</div>`;
  } else {
    const n = parseInt(range, 10);
    const first = addMonths(monthStart(t), offset * n);
    title = `${fmt(first, { day: undefined, month: 'short', year: 'numeric' })} – ${fmt(addMonths(first, n - 1), { day: undefined, month: 'short', year: 'numeric' })}`;
    body = `<div class="months">${[...Array(n)].map((_, m) => miniMonth(addMonths(first, m), ev, split)).join('')}</div>`;
  }

  const legend = split ? `<div class="cal-legend"><span><i class="lg-a"></i>Audits</span><span><i class="lg-c"></i>Consulting</span><span><i class="lg-s2"></i>Stage 2</span><span><i class="lg-full"></i>Full day block</span><span><i class="lg-off"></i>Day off</span></div>` : '';
  el.classList.toggle('both', split);
  el.innerHTML = `
    <div class="panel-head">
      <h2>${split ? 'Calendar' : mode === 'consult' ? 'Sessions' : 'Calendar'}</h2>
      <div class="seg">${RANGES.map(([k, l]) => `<button class="${range === k ? 'on' : ''}" data-a="range" data-v="${k}">${l}</button>`).join('')}</div>
      <div class="spacer"></div>
      <span class="cal-title">${title}</span>
      <button class="icon-btn" data-a="calnav" data-v="-1" aria-label="Previous">‹</button>
      <button class="btn" data-a="calnav" data-v="0">Today</button>
      <button class="icon-btn" data-a="calnav" data-v="1" aria-label="Next">›</button>
    </div>
    ${legend}
    <div class="cal-body">${body}</div>`;
}

function miniMonth(ms, ev, split) {
  const lead = (toD(ms).getUTCDay() + 6) % 7, days = diff(addMonths(ms, 1), ms), t = today();
  let cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<div class="dow">${d}</div>`).join('');
  cells += '<span class="md blank"></span>'.repeat(lead);
  for (let i = 0; i < days; i++) {
    const d = addDays(ms, i), list = (ev[d] || []).filter((e) => !(e.k === 'a' ? e.x.done_at : e.s.done_at));
    const hasA = list.some((e) => e.k === 'a'), hasC = list.some((e) => e.k === 's'), hasF = list.some((e) => e.k === 's' && isFull(e.s));
    const shade = split ? `${hasA ? 'sa' : ''} ${hasC ? 'sc' : ''} ${hasF ? 'sf' : ''} ${hasA && S2DAYS.has(d) ? 'sa2' : ''}` : s2Day(d) || (hasF ? 'full' : '');
    cells += `<button class="md ${list.length ? 'has' : ''} ${shade} ${isLeave(d) ? 'leave' : ''} ${d === t ? 'today' : ''} ${S.cal.pick === d ? 'pick' : ''}" data-a="pick" data-d="${d}" ${list.length || isLeave(d) ? `data-tipx="${esc(`<b>${fmtLong(d)}</b>${isLeave(d) ? '<span class="tp-m">Day off</span>' : ''}` + list.slice(0, 8).map((e) => `<span>${e.k === 's' ? `<span class="kb c">C</span>${e.s.start_time ? hm(e.s.start_time) + ' ' : ''}${esc(e.s.title)} · ${esc(client(e.s.client_id).name)}${isFull(e.s) ? ' (full day)' : ''}` : `<span class="kb">A</span>${esc(co(e.a.company_id).code)} ${esc(e.a.audit_no)} · ${esc(e.x.name)}`}</span>`).join('') + (list.length > 8 ? `<span class="tp-m">+ ${list.length - 8} more</span>` : ''))}"` : ''}>${i + 1}${list.length ? `<span class="dots">${list.slice(0, 4).map((e) => `<i class="${e.k === 's' ? 'sq' : ''}" style="--c:${e.k === 's' ? client(e.s.client_id).colour : colourOf(e.a.company_id)}"></i>`).join('')}</span>` : ''}</button>`;
  }
  return `<div class="mini"><h4>${fmt(ms, { day: undefined, month: 'long', year: 'numeric' })}</h4><div class="mini-grid">${cells}</div></div>`;
}

// Floating popover: a day's items, its workload, and a day-off toggle
function openDayPop(d, anchor) {
  closeDayPop();
  const list = calEvents()[d] || [];
  const ld = loadByDay().get(d), cap = dayCap(d);
  const pop = document.createElement('div');
  pop.id = 'daypop'; pop.setAttribute('role', 'dialog');
  pop.innerHTML = `<div class="dp-head"><b>${fmtLong(d)}</b><button class="icon-btn" data-a="closepop" aria-label="Close">✕</button></div>
    <div class="dp-load"><span>${ld ? fmtH(ld.total) : '0h'} booked</span><span class="muted">of ${fmtH(cap)}</span></div>
    ${list.length ? list.map(evHTML).join('') : '<div class="muted small" style="padding:4px 0 8px">Nothing on.</div>'}
    <button class="btn dp-off" data-a="leave" data-d="${d}">${isLeave(d) ? 'Remove day off' : 'Mark as day off'}</button>`;
  document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
  let x = r.left + r.width / 2 - pw / 2, y = r.bottom + 6;
  if (y + ph > innerHeight - 8) y = r.top - ph - 6;
  pop.style.left = Math.max(8, Math.min(x, innerWidth - pw - 8)) + 'px';
  pop.style.top = Math.max(8, y) + 'px';
  S.cal.pick = d;
}
function closeDayPop() { document.getElementById('daypop')?.remove(); S.cal.pick = null; }

/* ================= Detail drawer ================= */
function renderDrawer() {
  const el = $('#drawer'); if (!el) return;
  if (S.selType === 'session') return renderSessionDrawer(el);
  const a = S.audits.find((x) => x.id === S.sel);
  document.body.classList.toggle('has-drawer', !!a);
  if (!a) { el.classList.remove('open'); syncScrollLock(); return; }
  const i = info(a);
  el.style.setProperty('--c', i.c.colour);
  const current = i.next || i.nextTick;
  el.innerHTML = `
    <div class="dr-head">
      <div><div class="sub">${esc(i.c.name)}${a.archived_at ? ' · Archived' : ''}</div><h2>${esc(a.audit_no)}</h2><div class="sub">${esc(a.audit_type)} · ${esc(roleName(a.role))}</div></div>
      <button class="icon-btn" data-a="close" aria-label="Close">✕</button>
    </div>
    <div class="dr-body">
      <div class="dr-prog"><div class="progress" style="--c:${i.c.colour}"><i style="width:${i.pct}%"></i></div><span>${i.done} of ${i.total} done</span></div>
      <div class="stages">
        <div class="field"><label>Stage 1</label><input type="date" id="s1" value="${a.stage1}"></div>
        <div class="field"><label>Stage 2 start</label><input type="date" id="s2" value="${a.stage2}"></div>
        <div class="field"><label>Stage 2 end <span class="muted">(optional)</span></label><input type="date" id="s2e" value="${a.stage2_end || ''}"></div>
      </div>
      <div id="stage-save" class="hidden" style="margin:-6px 0 14px"><button class="btn btn-green" data-a="savestages">Update stage dates</button> <span class="muted small">Recalculates open actions (hand-edited dates are kept).</span></div>
      ${current ? `
        <div class="next-box">
          <div class="lbl">${i.next ? 'Next action' : 'To tick off'}</div>
          <div class="nm"><span>${esc(current.name)}</span>${current.due_date ? `<span class="due ${dueClass(current.due_date)}">${rel(current.due_date)}</span>` : ''}</div>
          ${current.due_date ? `<div class="muted small">${fmtLong(current.due_date)}</div>` : ''}
          ${current.kind === 'dated' ? (() => { const e = estFor(current); return `<div class="time-row"><div class="field"><label>${e.days > 1 ? `Total time over ${e.days} days (hours)` : 'Time taken (hours)'}</label><input type="number" step="0.25" min="0" id="donetime" data-donetime placeholder="${e.min ? toHrs(e.min) : 'e.g. 1.5'}"></div><span class="muted small">${esc(estLabel(e))}</span></div>`; })() : ''}
          <textarea id="donenote" placeholder="Optional note…"></textarea>
          <div class="done-btns">${current.kind === 'dated' ? `<button class="btn" data-a="skipdone" data-id="${current.id}">Skip time</button>` : ''}<button class="btn btn-green" data-a="done" data-id="${current.id}">✓ Mark done</button></div>
        </div>` : `<div class="done-box">All actions complete${a.archived_at ? ' · archived' : ''}</div>`}
      <div class="steps"><h3>All actions</h3>
        ${i.acts.map((x) => stepHTML(x, current)).join('')}
      </div>
      ${a.notes ? `<div class="s-note" style="margin-top:12px">${esc(a.notes)}</div>` : ''}
      <div class="dr-actions">
        <button class="btn" data-a="editaudit">Edit details</button>
        ${a.archived_at ? `<button class="btn" data-a="restore" data-id="${a.id}">Restore to active</button>` : `<button class="btn" data-a="archive">Archive now</button>`}
        <button class="btn btn-danger" data-a="delaudit">Delete</button>
      </div>
    </div>`;
  el.classList.add('open');
  syncScrollLock();
  const chk = () => $('#stage-save').classList.toggle('hidden', $('#s1').value === a.stage1 && $('#s2').value === a.stage2 && $('#s2e').value === (a.stage2_end || ''));
  $('#s1').oninput = chk; $('#s2').oninput = chk; $('#s2e').oninput = chk;
}

function stepHTML(x, current) {
  const isDone = !!x.done_at;
  const editing = S.editingDate === x.id;
  const src = x.kind === 'dated' ? `${x.offset_days >= 0 ? '+' : ''}${x.offset_days}d from ${x.anchor === 'S1' ? 'Stage 1' : x.offset_days > 0 && S.audits.find((a) => a.id === x.audit_id)?.stage2_end ? 'Stage 2 end' : 'Stage 2'}` : 'Tick when done';
  let date = '';
  if (x.kind === 'dated') {
    date = editing
      ? `<span class="s-date"><input type="date" value="${x.due_date}" data-dateinput="${x.id}"></span>`
      : `<button class="s-date" data-a="editdate" data-id="${x.id}" title="Change date">${fmt(x.due_date, { weekday: 'short' })}</button>${x.manual ? '<span class="s-manual">edited</span>' : ''}`;
  }
  return `
    <div class="step ${isDone ? 'is-done' : ''} ${current && current.id === x.id ? 'is-next' : ''}">
      <button class="chk" data-a="toggle" data-id="${x.id}" aria-label="${isDone ? 'Undo' : 'Mark done'}: ${esc(x.name)}">${isDone ? '✓' : ''}</button>
      <div><div class="s-name">${esc(x.name)}</div><div class="s-sub">${isDone ? `Done ${fmt(x.done_at.slice(0, 10))}${x.time_min != null ? ` · took ${fmtH(x.time_min)}` : ''}${x.kind === 'dated' ? (() => { const e = estFor(x); return e.min ? ` (est ${fmtH(e.min)})` : ''; })() : ''}` : `${src}${x.kind === 'dated' ? (() => { const e = estFor(x); return e.min ? ` · est ${fmtH(e.min)}` : ''; })() : ''}`}</div>${x.note ? `<div class="s-note">${esc(x.note)}</div>` : ''}</div>
      <div>${date}</div>
    </div>`;
}

/* ================= Archive ================= */
/* ================= Feedback ================= */
const FB_AREAS = ['General', 'Overview', 'Audits', 'Consulting', 'Archive', 'Settings'];
const FB_STATUS = { outstanding: 'Outstanding', implemented: 'Implemented', not_required: 'Not required' };
const fbWho = () => localStorage.getItem('mg_fb_who') || 'Mark';
function feedbackHTML() {
  const f = S.fb, list = S.feedback || [], tab = S.fbTab;
  const n = (st) => list.filter((x) => x.status === st).length;
  const chips = (k, opts) => opts.map((o) => `<button type="button" class="opt ${f[k] === o ? 'on' : ''}" data-fbo="${k}" data-v="${o}">${o}</button>`).join('');
  const rank = { High: 0, Normal: 1, Low: 2 };
  const shown = list.filter((x) => tab === 'all' || x.status === tab).sort((a, b) => tab === 'outstanding' ? (rank[a.priority] - rank[b.priority]) || a.created_at.localeCompare(b.created_at) : (b.resolved_at || b.created_at).localeCompare(a.resolved_at || a.created_at));
  const card = (x) => `<div class="fb-card st-${x.status}">
      <div class="fb-top"><span class="fb-kind k-${x.kind.toLowerCase()}">${x.kind}</span><span class="muted small">${esc(x.area)} · ${esc(x.author || '')} · ${fmt(x.created_at.slice(0, 10), { year: 'numeric' })}</span>${x.priority === 'High' ? '<span class="fb-hi">High</span>' : ''}<div class="spacer"></div><span class="fb-st">${FB_STATUS[x.status]}${x.resolved_at && x.status !== 'outstanding' ? ' · ' + fmt(x.resolved_at.slice(0, 10)) : ''}</span></div>
      <div class="fb-text">${esc(x.body).replace(/\n/g, '<br>')}</div>
      ${x.response ? `<div class="fb-resp"><b>Update:</b> ${esc(x.response).replace(/\n/g, '<br>')}</div>` : ''}
      <div class="fb-btns"><button class="link-btn" data-a="fbedit" data-id="${x.id}">Edit</button>${x.status === 'outstanding' ? `<button class="link-btn" data-a="fbdel" data-id="${x.id}">Delete</button>` : `<button class="link-btn" data-a="fbreopen" data-id="${x.id}">Reopen</button>`}</div>
    </div>`;
  return `
  <div class="page">
    <h1>Feedback</h1><p class="muted">Anything annoying, broken or missing, write it here as you go. It's reviewed daily and each item is marked Implemented, Not required, or stays Outstanding with an update.</p>
    <div class="panel"><form id="fbf" class="fb-form">
      <textarea id="fb-body" rows="3" required maxlength="2000" placeholder="What should change? e.g. 'Let me drag a session to a new day on the calendar'">${esc(f.body)}</textarea>
      <div class="fb-opts"><div><label>Area</label><div class="opts">${chips('area', FB_AREAS)}</div></div>
        <div><label>Type</label><div class="opts">${chips('kind', ['Bug', 'Change', 'Idea'])}</div></div>
        <div><label>Priority</label><div class="opts">${chips('priority', ['Low', 'Normal', 'High'])}</div></div>
        <div><label>From</label><div class="opts">${['Mark', 'Michael'].map((w) => `<button type="button" class="opt ${fbWho() === w ? 'on' : ''}" data-fbwho="${w}">${w}</button>`).join('')}</div></div></div>
      <div class="fb-foot"><button class="btn btn-green" type="submit">Add feedback</button></div>
    </form></div>
    <div class="panel">
      <div class="panel-head"><div class="seg">${[['outstanding', 'Outstanding'], ['implemented', 'Implemented'], ['not_required', 'Not required'], ['all', 'All']].map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-a="fbtab" data-v="${k}">${l} <span class="seg-n">${k === 'all' ? list.length : n(k)}</span></button>`).join('')}</div></div>
      <div class="fb-list">${shown.length ? shown.map(card).join('') : `<div class="empty"><h3>${tab === 'outstanding' ? 'Nothing outstanding' : 'Nothing here yet'}</h3><p>${tab === 'outstanding' ? 'Add feedback above as you use the dashboard.' : 'Reviewed items land here.'}</p></div>`}</div>
    </div>
  </div>`;
}
function openFeedbackModal(x) {
  const opt = (k, v, l) => `<button type="button" class="opt ${x[k] === v ? 'on' : ''}" data-fe="${k}" data-v="${v}">${l}</button>`;
  const f = { ...x };
  const draw = () => {
    modal(`<div class="modal-head"><h2>Feedback</h2><button class="icon-btn" data-a="closemodal" aria-label="Close">✕</button></div>
    <form id="fef"><div class="modal-body"><div class="grid2">
      <div class="field full"><label>Feedback</label><textarea id="fe-body" rows="3" required>${esc(f.body)}</textarea></div>
      <div class="field full"><label>Area</label><div class="opts">${FB_AREAS.map((a) => `<button type="button" class="opt ${f.area === a ? 'on' : ''}" data-fe="area" data-v="${a}">${a}</button>`).join('')}</div></div>
      <div class="field"><label>Type</label><div class="opts">${['Bug', 'Change', 'Idea'].map((k) => `<button type="button" class="opt ${f.kind === k ? 'on' : ''}" data-fe="kind" data-v="${k}">${k}</button>`).join('')}</div></div>
      <div class="field"><label>Priority</label><div class="opts">${['Low', 'Normal', 'High'].map((k) => `<button type="button" class="opt ${f.priority === k ? 'on' : ''}" data-fe="priority" data-v="${k}">${k}</button>`).join('')}</div></div>
      <div class="field full"><label>Status</label><div class="opts">${Object.entries(FB_STATUS).map(([k, l]) => `<button type="button" class="opt ${f.status === k ? 'on' : ''}" data-fe="status" data-v="${k}">${l}</button>`).join('')}</div></div>
      <div class="field full"><label>Update / reply <span class="muted">(what was done, or why not)</span></label><textarea id="fe-resp" rows="2">${esc(f.response || '')}</textarea></div>
    </div><div class="form-err" id="fe-err"></div></div>
    <div class="modal-foot"><button type="button" class="btn" data-a="closemodal">Cancel</button><button class="btn btn-green" type="submit">Save</button></div></form>`);
    const sync = () => { f.body = $('#fe-body').value; f.response = $('#fe-resp').value; };
    $('#fef').addEventListener('click', (e) => { const b = e.target.closest('[data-fe]'); if (!b) return; sync(); f[b.dataset.fe] = b.dataset.v; draw(); });
    $('#fef').onsubmit = async (e) => {
      e.preventDefault(); sync();
      if (!f.body.trim()) return ($('#fe-err').textContent = 'Write the feedback first.');
      const patch = { body: f.body.trim(), area: f.area, kind: f.kind, priority: f.priority, status: f.status, response: f.response.trim() || null, updated_at: new Date().toISOString(),
        resolved_at: f.status === 'outstanding' ? null : (x.status === f.status && x.resolved_at) || new Date().toISOString() };
      try { Object.assign(x, await db.update('feedback', x.id, patch)); closeModal(); refresh(); toast('Feedback saved'); }
      catch (ex) { $('#fe-err').textContent = ex.message; }
    };
  };
  draw();
}

function archiveHTML() {
  const q = S.archQ.trim().toLowerCase(), tab = S.archTab || 'audits';
  const has = (...v) => !q || v.some((x) => String(x ?? '').toLowerCase().includes(q));
  const audits = S.audits.filter((a) => a.archived_at && has(a.audit_no, co(a.company_id).name, co(a.company_id).code, a.audit_type, roleName(a.role), a.notes)).sort((a, b) => b.archived_at.localeCompare(a.archived_at));
  const sess = S.sessions.filter((s) => archivedS(s) && has(s.title, client(s.client_id).name, stype(s.type_id)?.name, s.note)).sort((a, b) => b.date.localeCompare(a.date));
  const nA = S.audits.filter((a) => a.archived_at).length, nS = S.sessions.filter(archivedS).length;
  const auditTable = audits.length ? `<div style="overflow-x:auto"><table class="arch-table"><thead><tr><th>Audit</th><th>Type</th><th class="hide-sm">Role</th><th class="hide-sm">Stage 1</th><th class="hide-sm">Stage 2</th><th class="hide-sm">Time logged</th><th>Archived</th><th></th></tr></thead><tbody>
      ${audits.map((a) => { const c = co(a.company_id), mins = actionsOf(a.id).reduce((n, x) => n + (x.time_min || 0), 0); return `<tr><td><span class="co-badge" style="--c:${c.colour}">${esc(c.code)}</span> <b>${esc(a.audit_no)}</b></td><td>${esc(a.audit_type)}</td><td class="hide-sm">${esc(roleName(a.role))}</td><td class="hide-sm">${fmt(a.stage1, { year: 'numeric' })}</td><td class="hide-sm">${s2Label(a, { year: 'numeric' })}</td><td class="hide-sm">${mins ? fmtH(mins) : '–'}</td><td>${fmt(a.archived_at.slice(0, 10), { year: 'numeric' })}</td><td class="arch-btns"><button class="btn" data-a="open" data-id="${a.id}">View</button> <button class="btn" data-a="restore" data-id="${a.id}">Restore</button></td></tr>`; }).join('')}
    </tbody></table></div>` : `<div class="empty"><h3>${q ? 'No matches' : 'No archived audits yet'}</h3><p>${q ? 'Try an audit number, company, type or role.' : 'Audits move here once every action is ticked off.'}</p></div>`;
  const sessTable = sess.length ? `<div style="overflow-x:auto"><table class="arch-table"><thead><tr><th>Date</th><th>Session</th><th>Client</th><th class="hide-sm">Type</th><th>Billable</th><th class="hide-sm">Amount</th><th class="hide-sm">Travel</th><th class="hide-sm">Paid</th><th></th></tr></thead><tbody>
      ${sess.map((s) => { const c = client(s.client_id); return `<tr><td>${fmt(s.date, { year: 'numeric' })}</td><td><b>${esc(s.title)}</b>${isFull(s) ? ' <span class="muted small">full day</span>' : ''}</td><td><span class="co-badge" style="--c:${c.colour}">${esc(c.name)}</span></td><td class="hide-sm">${esc(stype(s.type_id)?.name || '–')}</td><td>${fmtH(billable(s))}</td><td class="hide-sm">${isRet(s) ? '<span class="muted">retainer</span>' : amount(billable(s), c) || '–'}</td><td class="hide-sm">${s.actual_travel_min ? fmtH(s.actual_travel_min) : '–'}</td><td class="hide-sm">${s.paid_at ? fmt(s.paid_at.slice(0, 10), { year: 'numeric' }) : 'Retainer'}</td><td class="arch-btns"><button class="btn" data-a="opens" data-id="${s.id}">View</button> ${s.paid_at ? `<button class="btn" data-a="sreopen" data-id="${s.id}">Reopen</button>` : ''}</td></tr>`; }).join('')}
    </tbody></table></div>` : `<div class="empty"><h3>${q ? 'No matches' : 'No archived sessions yet'}</h3><p>${q ? 'Try a session name, client or type.' : 'Consulting sessions move here once they are logged, invoiced and paid.'}</p></div>`;
  const total = sess.reduce((n, s) => n + billable(s), 0);
  const totalAmt = sess.filter((s) => !isRet(s)).reduce((n, s) => n + (client(s.client_id).hourly_rate || 0) * billable(s) / 60, 0);
  return `
  <div class="page">
    <h1>Archive</h1><p class="muted">Finished work. Audits land here when every action is ticked off; consulting sessions once they are paid.</p>
    <div class="panel">
      <div class="panel-head">
        <div class="seg"><button class="${tab === 'audits' ? 'on' : ''}" data-a="archtab" data-v="audits">Audits <span class="seg-n">${nA}</span></button><button class="${tab === 'consult' ? 'on' : ''}" data-a="archtab" data-v="consult">Consulting <span class="seg-n">${nS}</span></button></div>
        <input class="search arch-search" id="archsearch" type="search" placeholder="${tab === 'audits' ? 'Search audit number, company, type…' : 'Search session, client, type…'}" value="${esc(S.archQ)}">
        <div class="spacer"></div><span class="muted small">${tab === 'audits' ? `${audits.length} audit${audits.length === 1 ? '' : 's'}` : `${sess.length} session${sess.length === 1 ? '' : 's'} · ${fmtH(total)}${totalAmt ? ` · ${money(Math.round(totalAmt))} invoiced` : ''}`}</span>
      </div>
      ${tab === 'audits' ? auditTable : sessTable}
    </div>
  </div>`;
}

/* ================= Settings ================= */
function draftFor(c) {
  if (!S.edit[c.id]) {
    S.edit[c.id] = {
      co: { name: c.name, colour: c.colour, heads_up_days: c.heads_up_days },
      rows: S.templates.filter((t) => t.company_id === c.id).sort((a, b) => a.sort - b.sort).map((t) => ({ ...t, roles: [...(t.roles || [])] })),
      dirty: false,
    };
  }
  return S.edit[c.id];
}

function settingsHTML() {
  return `
  <div class="page">
    <div class="set-head"><h1>Settings</h1><button class="btn sm-only" data-a="signout">Sign out</button></div>
    <p class="muted">Each company has its own deadline template. Changes apply to audits added from now on; existing audits keep their dates.</p>
    ${S.companies.map(companyCard).join('')}
    <div class="add-co"><button class="btn btn-green" data-a="addco">+ Add company</button></div>
    <h1 style="margin-top:28px">Consulting and workload</h1>
    ${consultSettingsHTML()}
    <h1 style="margin-top:28px">Audit lists</h1>
    ${rolesPanel()}
    ${typesPanel()}
    <div class="panel"><div class="panel-head"><h2>Data</h2></div>
      <div class="co-foot" style="padding-top:0">
        <button class="btn" data-a="export">Download backup (JSON)</button>
        <span class="muted small">Worth doing monthly. Free Supabase has no automatic backups.</span>
        <div class="spacer"></div>
        ${db.DEMO ? '<button class="btn btn-danger" data-a="resetdemo">Reset demo data</button>' : ''}
        <button class="btn" data-a="signout">Sign out</button>
      </div>
    </div>
  </div>`;
}

function rolesPanel() {
  const used = (k) => S.audits.some((a) => a.role === k);
  return `
  <div class="panel"><div class="panel-head"><h2>Roles</h2></div>
    <div class="role-list">${S.roles.map((r) => `
      <div class="role-row"><span class="role-t on">${esc(r.code)}</span><span class="role-name">${esc(r.name)}</span>
        ${used(r.code) ? '<span class="muted small">In use</span>' : `<button class="icon-btn btn-danger" style="width:28px;height:28px" data-a="delrole" data-id="${r.id}" aria-label="Remove ${esc(r.name)}">✕</button>`}</div>`).join('')}
    </div>
    <div class="co-foot"><button class="btn" data-a="addrole">+ Add role</button><span class="muted small">New roles start with no actions ticked. Tick them in each company's “Done by” column.</span></div>
  </div>`;
}

function typesPanel() {
  const used = (n) => S.audits.some((a) => a.audit_type === n);
  return `
  <div class="panel"><div class="panel-head"><h2>Audit types</h2></div>
    <div class="role-list">${S.audit_types.map((t) => `
      <div class="role-row"><span class="role-name">${esc(t.name)}</span>
        ${used(t.name) ? '<span class="muted small">In use</span>' : `<button class="icon-btn btn-danger" style="width:28px;height:28px" data-a="deltype" data-id="${t.id}" aria-label="Remove ${esc(t.name)}">✕</button>`}</div>`).join('')}
    </div>
    <div class="co-foot"><button class="btn" data-a="addtype">+ Add audit type</button></div>
  </div>`;
}

function openAddType() {
  modal(`
    <div class="modal-head"><h2>New audit type</h2><button class="icon-btn" data-a="closemodal" aria-label="Close">✕</button></div>
    <form id="ntf"><div class="modal-body"><div class="field"><label>Type name</label><input id="nt-name" required maxlength="40" placeholder="e.g. Recertification"></div><div class="form-err" id="nt-err"></div></div>
    <div class="modal-foot"><button type="button" class="btn" data-a="closemodal">Cancel</button><button class="btn btn-green" type="submit">Add type</button></div></form>`);
  $('#ntf').onsubmit = async (e) => {
    e.preventDefault();
    const name = $('#nt-name').value.trim();
    if (TYPES.some((t) => t.toLowerCase() === name.toLowerCase())) return ($('#nt-err').textContent = `${name} already exists.`);
    const [row] = await db.insert('audit_types', { name, sort: Math.max(0, ...S.audit_types.map((t) => t.sort)) + 1 });
    S.audit_types.push(row); syncTypes(); closeModal(); renderView(); toast(`${name} added`);
  };
}

function openAddRole() {
  modal(`
    <div class="modal-head"><h2>New role</h2><button class="icon-btn" data-a="closemodal" aria-label="Close">✕</button></div>
    <form id="nrf"><div class="modal-body"><div class="grid2">
      <div class="field"><label>Role name</label><input id="nr-name" required maxlength="30" placeholder="e.g. Observer"></div>
      <div class="field"><label>Short code (1–3 letters)</label><input id="nr-code" required maxlength="3" placeholder="e.g. O" style="text-transform:uppercase"></div>
    </div><div class="form-err" id="nr-err"></div></div>
    <div class="modal-foot"><button type="button" class="btn" data-a="closemodal">Cancel</button><button class="btn btn-green" type="submit">Add role</button></div></form>`);
  $('#nr-name').addEventListener('input', (e) => { const c = $('#nr-code'); if (!c.dataset.touched) c.value = e.target.value.trim().slice(0, 1).toUpperCase(); });
  $('#nr-code').addEventListener('input', (e) => (e.target.dataset.touched = '1'));
  $('#nrf').onsubmit = async (e) => {
    e.preventDefault();
    const name = $('#nr-name').value.trim(), code = $('#nr-code').value.trim().toUpperCase(), err = $('#nr-err');
    if (!/^[A-Z]{1,3}$/.test(code)) return (err.textContent = 'Code must be 1–3 letters.');
    if (ROLES[code]) return (err.textContent = `${code} is already used by ${ROLES[code]}.`);
    const [row] = await db.insert('roles', { code, name, sort: Math.max(0, ...S.roles.map((r) => r.sort)) + 1 });
    S.roles.push(row); syncRoles(); closeModal(); renderView(); toast(`Role ${name} added`);
  };
}

function openAddCompany() {
  const src = S.companies[0];
  const colour = PALETTE.find((p) => !S.companies.some((c) => c.colour.toLowerCase() === p.toLowerCase())) || PALETTE[0];
  modal(`
    <div class="modal-head"><h2>New company</h2><button class="icon-btn" data-a="closemodal" aria-label="Close">✕</button></div>
    <form id="ncf"><div class="modal-body"><div class="grid2">
      <div class="field"><label>Company name</label><input id="nc-name" required maxlength="40"></div>
      <div class="field"><label>Short code (1–3 letters)</label><input id="nc-code" required maxlength="3" style="text-transform:uppercase"></div>
      <div class="field"><label>Colour</label><input id="nc-colour" type="color" value="${colour}"></div>
      <div class="field"><label>Heads-up days</label><input id="nc-heads" type="number" min="0" max="120" value="${src?.heads_up_days ?? 14}"></div>
      <div class="full muted small">${src ? `Starts with a copy of ${esc(src.name)}'s deadline template. Adjust it below once added.` : 'Starts with the standard deadline template.'}</div>
    </div><div class="form-err" id="nc-err"></div></div>
    <div class="modal-foot"><button type="button" class="btn" data-a="closemodal">Cancel</button><button class="btn btn-green" type="submit">Add company</button></div></form>`);
  $('#nc-name').addEventListener('input', (e) => { const c = $('#nc-code'); if (!c.dataset.touched) c.value = e.target.value.trim().slice(0, 1).toUpperCase(); });
  $('#nc-code').addEventListener('input', (e) => (e.target.dataset.touched = '1'));
  $('#ncf').onsubmit = async (e) => {
    e.preventDefault();
    const name = $('#nc-name').value.trim(), code = $('#nc-code').value.trim().toUpperCase(), err = $('#nc-err');
    if (!/^[A-Z]{1,3}$/.test(code)) return (err.textContent = 'Code must be 1–3 letters.');
    if (S.companies.some((c) => c.code === code)) return (err.textContent = `${code} is already used.`);
    const btn = e.target.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Adding…';
    try {
      const [c] = await db.insert('companies', { code, name, colour: $('#nc-colour').value, heads_up_days: Number($('#nc-heads').value) || 0, sort: Math.max(0, ...S.companies.map((x) => x.sort)) + 1 });
      const base = src ? S.templates.filter((t) => t.company_id === src.id).sort((a, b) => a.sort - b.sort).map(({ name, kind, anchor, offset_days, roles }) => ({ name, kind, anchor, offset_days, roles }))
        : DEFAULT_TEMPLATE.map(([name, kind, anchor, offset_days, roles]) => ({ name, kind, anchor, offset_days, roles }));
      const tpl = await db.insert('templates', base.map((t, i) => ({ ...t, company_id: c.id, sort: i + 1 })));
      S.companies.push(c); S.templates.push(...tpl);
      applyCompanyColours(); closeModal(); renderView();
      document.querySelector(`[data-co="${c.id}"]`)?.scrollIntoView({ behavior: 'smooth' });
      toast(`${name} added`);
    } catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = 'Add company'; }
  };
}

function companyCard(c) {
  const d = draftFor(c);
  return `
  <div class="panel co-card" style="--c:${d.co.colour}" data-co="${c.id}">
    <div class="panel-head"><span class="co-badge">${esc(c.code)}</span><h2>${esc(d.co.name)}</h2></div>
    <div class="co-fields">
      <div class="field"><label>Company name</label><input type="text" data-f="name" value="${esc(d.co.name)}"></div>
      <div class="field"><label>Colour</label><input type="color" data-f="colour" value="${esc(d.co.colour)}"></div>
      <div class="field"><label>Heads-up (days before first action)</label><input type="number" min="0" max="120" data-f="heads_up_days" value="${d.co.heads_up_days}"></div>
    </div>
    <div class="tpl-wrap"><table class="tpl">
      <thead><tr><th></th><th>Action</th><th>Type</th><th>From</th><th>Days</th><th>Done by</th><th title="Mark's starting guess, used until 3 are logged">Est. (h)</th><th class="when">Lands</th><th></th></tr></thead>
      <tbody>${d.rows.map((r, idx) => `
        <tr data-row="${idx}">
          <td style="white-space:nowrap"><button class="icon-btn" style="width:26px;height:26px" data-a="tplmove" data-v="-1" ${idx === 0 ? 'disabled' : ''} aria-label="Move up">↑</button> <button class="icon-btn" style="width:26px;height:26px" data-a="tplmove" data-v="1" ${idx === d.rows.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button></td>
          <td><input type="text" data-r="name" value="${esc(r.name)}"></td>
          <td><select data-r="kind"><option value="dated" ${r.kind === 'dated' ? 'selected' : ''}>Dated</option><option value="tick" ${r.kind === 'tick' ? 'selected' : ''}>Tick only</option></select></td>
          <td>${r.kind === 'dated' ? `<select data-r="anchor"><option value="S1" ${r.anchor === 'S1' ? 'selected' : ''}>Stage 1</option><option value="S2" ${r.anchor === 'S2' ? 'selected' : ''}>Stage 2</option></select>` : '<span class="muted">–</span>'}</td>
          <td>${r.kind === 'dated' ? `<input type="number" data-r="offset_days" value="${r.offset_days}">` : ''}</td>
          <td><div class="roles">${Object.keys(ROLES).map((k) => `<button class="role-t ${r.roles.includes(k) ? 'on' : ''}" data-a="tplrole" data-v="${k}" title="${esc(ROLES[k])}">${esc(k)}</button>`).join('')}</div></td>
          <td>${r.kind === 'dated' ? `<input type="number" step="0.25" min="0" class="est-in" data-r="est_h" value="${r.est_h ?? toHrs(r.est_min)}">${r.anchor === 'S2' && Number(r.offset_days) === 0 ? '<span class="muted small" title="Multiplied by the number of Stage 2 days"> /day</span>' : ''}` : ''}</td>
          <td class="when">${r.kind === 'dated' ? `${r.offset_days > 0 ? r.offset_days + 'd after' : r.offset_days < 0 ? -r.offset_days + 'd before' : 'On'} ${r.anchor === 'S1' ? 'S1' : 'S2'}` : 'Any time'}</td>
          <td><button class="icon-btn btn-danger" style="width:28px;height:28px" data-a="tpldel" aria-label="Remove">✕</button></td>
        </tr>`).join('')}
      </tbody></table></div>
    <div class="co-foot">
      <button class="btn" data-a="tpladd">+ Add action</button>
      ${S.audits.some((a) => a.company_id === c.id) ? '' : `<button class="btn btn-danger" data-a="delco">Delete company</button>`}
      <div class="spacer"></div>
      <button class="btn" data-a="tplreset" ${d.dirty ? '' : 'disabled'}>Discard changes</button>
      <button class="btn btn-green" data-a="tplsave" ${d.dirty ? '' : 'disabled'}>Save ${esc(c.code)}</button>
    </div>
  </div>`;
}

function rerenderCo(cid) {
  const card = document.querySelector(`[data-co="${cid}"]`);
  const c = S.companies.find((x) => x.id === cid);
  card.outerHTML = companyCard(c);
}

async function saveTemplate(cid) {
  const d = S.edit[cid];
  if (d.rows.some((r) => !r.name.trim())) return toast('Every action needs a name', true);
  if (d.rows.some((r) => !r.roles.length)) return toast('Every action needs at least one role', true);
  const existing = S.templates.filter((t) => t.company_id === cid);
  const keep = new Set(d.rows.filter((r) => r.id).map((r) => r.id));
  for (const t of existing) if (!keep.has(t.id)) await db.remove('templates', t.id);
  for (const [i, r] of d.rows.entries()) {
    const row = { name: r.name.trim(), kind: r.kind, anchor: r.anchor || 'S1', offset_days: Number(r.offset_days) || 0, roles: r.roles, sort: i + 1, est_min: r.est_h !== undefined ? toMin(r.est_h) : (r.est_min ?? null) };
    if (r.id) await db.update('templates', r.id, row);
    else await db.insert('templates', { ...row, company_id: cid });
  }
  await db.update('companies', cid, { name: d.co.name.trim() || 'Company', colour: d.co.colour, heads_up_days: Number(d.co.heads_up_days) || 0 });
  const all = await db.loadAll();
  S.templates = all.templates; S.companies = all.companies.sort((a, b) => a.sort - b.sort);
  delete S.edit[cid];
  applyCompanyColours();
  rerenderCo(cid);
  toast('Saved');
}

/* ================= Modals ================= */
// Freeze the page behind a modal (and the full-screen drawer on phones). iOS ignores overflow:hidden, so pin the body.
let lockY = 0;
function syncScrollLock() {
  const want = !!$('#modal-root').innerHTML || (S.sel && matchMedia('(max-width: 720px)').matches);
  const on = document.body.classList.contains('locked');
  if (want && !on) { lockY = scrollY; document.body.style.top = `-${lockY}px`; document.body.classList.add('locked'); }
  else if (!want && on) { document.body.classList.remove('locked'); document.body.style.top = ''; scrollTo(0, lockY); }
}
function modal(html) {
  $('#modal-root').innerHTML = `<div class="modal-bg" data-a="modalbg"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  syncScrollLock();
  setTimeout(() => $('#modal-root input:not([type=hidden])')?.focus(), 30);
}
function closeModal() { $('#modal-root').innerHTML = ''; syncScrollLock(); }

function openNewAudit() {
  const f = { company_id: S.filter !== 'all' ? S.filter : S.companies[0]?.id, audit_type: TYPES.includes('Certification') ? 'Certification' : TYPES[0], role: ROLES.L ? 'L' : Object.keys(ROLES)[0] };
  const opt = (k, v, label, extra = '') => `<button type="button" class="opt ${f[k] === v ? 'on' : ''}" data-opt="${k}" data-v="${v}" ${extra}>${label}</button>`;
  const draw = () => {
    modal(`
    <div class="modal-head"><h2>New audit</h2><button class="icon-btn" data-a="closemodal" aria-label="Close">✕</button></div>
    <form id="naf"><div class="modal-body"><div class="grid2">
      <div class="field full"><label>Company</label><div class="opts">${S.companies.map((c) => opt('company_id', c.id, `${esc(c.code)} · ${esc(c.name)}`, `style="--c:${c.colour}"`)).join('')}</div></div>
      <div class="field full"><label>Audit number</label><input id="na-no" required placeholder="e.g. 24-0153" value="${esc(f.audit_no || '')}"></div>
      <div class="field full"><label>Audit type</label><div class="opts">${TYPES.map((t) => opt('audit_type', t, esc(t))).join('')}</div></div>
      <div class="field full"><label>Your role</label><div class="opts">${Object.entries(ROLES).map(([k, l]) => opt('role', k, esc(l))).join('')}</div></div>
      <div class="field"><label>Stage 1 date</label><input id="na-s1" type="date" required value="${f.stage1 || ''}"></div>
      <div class="field"><label>Stage 2 start</label><input id="na-s2" type="date" required value="${f.stage2 || ''}"></div>
      <div class="field"><label>Stage 2 end <span class="muted">(optional)</span></label><input id="na-s2e" type="date" value="${f.stage2_end || ''}"></div>
    </div>
    <div class="preview" id="na-prev"></div>
    <div class="form-err" id="na-err"></div></div>
    <div class="modal-foot"><button type="button" class="btn" data-a="closemodal">Cancel</button><button class="btn btn-green" type="submit">Add audit</button></div></form>`);
    const sync = () => { f.audit_no = $('#na-no').value; f.stage1 = $('#na-s1').value; f.stage2 = $('#na-s2').value; f.stage2_end = $('#na-s2e').value || null; preview(); };
    const preview = () => {
      const p = $('#na-prev');
      if (!f.stage1 || !f.stage2) { p.innerHTML = '<span class="muted">Enter Stage 1 and Stage 2 start to preview the deadlines.</span>'; return; }
      const rows = buildActions({ ...f, id: 'x' });
      const au = { ...f, id: 'x' }, ex = [];
      rows.forEach((r) => { if (r.kind !== 'dated') return; if (r.anchor && Number(r.offset_days) === 0) return; const e = estAction(r.name, f.company_id); if (e.min) ex.push({ d: r.due_date < today() ? today() : r.due_date, min: e.min, k: 'a' }); });
      if (rows.some((r) => r.anchor === 'S1' && Number(r.offset_days) === 0)) ex.push({ d: f.stage1, min: 0, k: 'a', full: true });
      if (rows.some((r) => isS2(r))) for (let d = f.stage2, n = 0; d <= (f.stage2_end || f.stage2) && n < 60; d = addDays(d, 1), n++) ex.push({ d, min: 0, k: 'a', full: true });
      p.innerHTML = loadWarning(ex) + `<div style="font-weight:700;margin:6px 0 4px">${rows.length} actions will be created</div>` + rows.sort(actionOrder).map((r) => `<div class="row"><span>${esc(r.name)}</span><span class="muted">${r.due_date ? fmt(r.due_date, { weekday: 'short' }) : 'tick'}</span></div>`).join('');
    };
    ['#na-no', '#na-s1', '#na-s2', '#na-s2e'].forEach((s) => $(s).addEventListener('input', sync));
    $('#naf').addEventListener('click', (e) => {
      const b = e.target.closest('[data-opt]'); if (!b) return;
      sync(); f[b.dataset.opt] = b.dataset.v; draw();
    });
    $('#naf').onsubmit = async (e) => {
      e.preventDefault(); sync();
      const err = $('#na-err');
      if (!f.company_id) return (err.textContent = 'Pick a company.');
      if (f.stage2 < f.stage1) return (err.textContent = 'Stage 2 must be on or after Stage 1.');
      if (f.stage2_end && f.stage2_end < f.stage2) return (err.textContent = 'Stage 2 end must be on or after its start.');
      if (f.stage2_end === f.stage2) f.stage2_end = null;
      const btn = e.target.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Adding…';
      try {
        const [a] = await db.insert('audits', { company_id: f.company_id, audit_no: f.audit_no.trim(), audit_type: f.audit_type, role: f.role, stage1: f.stage1, stage2: f.stage2, stage2_end: f.stage2_end || null });
        const acts = await db.insert('actions', buildActions(a));
        S.audits.push(a); S.actions.push(...acts);
        closeModal(); S.sel = a.id;
        if (S.view !== 'dashboard') { S.view = 'dashboard'; renderView(); }
        refresh(); toast(`Audit ${a.audit_no} added`);
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = 'Add audit'; }
    };
    preview();
  };
  draw();
}

function openEditAudit(a) {
  modal(`
    <div class="modal-head"><h2>Edit ${esc(a.audit_no)}</h2><button class="icon-btn" data-a="closemodal" aria-label="Close">✕</button></div>
    <form id="eaf"><div class="modal-body"><div class="grid2">
      <div class="field"><label>Audit number</label><input id="ea-no" required value="${esc(a.audit_no)}"></div>
      <div class="field"><label>Audit type</label><select id="ea-type">${[...new Set([...TYPES, a.audit_type])].map((t) => `<option ${a.audit_type === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
      <div class="field full"><label>Notes</label><textarea id="ea-notes" rows="3">${esc(a.notes || '')}</textarea></div>
      <div class="full muted small">Company and role set which actions exist. To change them, delete and re-add the audit.</div>
    </div><div class="form-err"></div></div>
    <div class="modal-foot"><button type="button" class="btn" data-a="closemodal">Cancel</button><button class="btn btn-green" type="submit">Save</button></div></form>`);
  $('#eaf').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const u = await db.update('audits', a.id, { audit_no: $('#ea-no').value.trim(), audit_type: $('#ea-type').value, notes: $('#ea-notes').value.trim() || null });
      Object.assign(a, u); closeModal(); refresh(); toast('Saved');
    } catch (ex) { $('#eaf .form-err').textContent = ex.message; }
  };
}

function confirmModal(title, text, okLabel, onOk) {
  modal(`<div class="modal-head"><h2>${esc(title)}</h2></div><div class="modal-body">${text}</div>
    <div class="modal-foot"><button class="btn" data-a="closemodal">Cancel</button><button class="btn btn-danger" id="cm-ok">${esc(okLabel)}</button></div>`);
  $('#cm-ok').onclick = async () => { closeModal(); await onOk(); };
}

/* ================= Mutations ================= */
async function setDone(actionId, done, note, timeMin, skipped) {
  const x = S.actions.find((r) => r.id === actionId); if (!x) return;
  const patch = { done_at: done ? new Date().toISOString() : null };
  if (done) { patch.time_min = timeMin ?? null; patch.time_skipped = !!skipped; } else { patch.time_min = null; patch.time_skipped = false; }
  if (note !== undefined) patch.note = note || x.note || null;
  Object.assign(x, await db.update('actions', x.id, patch));
  const a = S.audits.find((r) => r.id === x.audit_id);
  const allDone = actionsOf(a.id).every((r) => r.done_at);
  if (allDone && !a.archived_at) { Object.assign(a, await db.update('audits', a.id, { archived_at: new Date().toISOString() })); toast(`${a.audit_no} complete and archived`); }
  else if (!done && a.archived_at) { Object.assign(a, await db.update('audits', a.id, { archived_at: null })); toast(`${a.audit_no} back in active`); }
  else if (done) toast(`${x.name} done`);
  refresh();
}

async function saveStages(a) {
  const s1 = $('#s1').value, s2 = $('#s2').value, s2e = $('#s2e').value;
  if (!s1 || !s2) return toast('Stage 1 and Stage 2 start are needed', true);
  if (s2 < s1) return toast('Stage 2 must be on or after Stage 1', true);
  if (s2e && s2e < s2) return toast('Stage 2 end must be on or after its start', true);
  Object.assign(a, await db.update('audits', a.id, { stage1: s1, stage2: s2, stage2_end: s2e && s2e !== s2 ? s2e : null }));
  for (const x of actionsOf(a.id)) {
    if (x.kind !== 'dated' || x.done_at || x.manual || !x.anchor) continue;
    const due = addDays(anchorDate(a, x.anchor, x.offset_days), x.offset_days);
    if (due !== x.due_date) Object.assign(x, await db.update('actions', x.id, { due_date: due }));
  }
  refresh(); toast('Dates updated');
}

/* ================= Events ================= */
document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'fbf') return;
  e.preventDefault();
  const body = $('#fb-body').value.trim(); if (!body) return;
  const btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
  try {
    const [n] = await db.insert('feedback', { body, area: S.fb.area, kind: S.fb.kind, priority: S.fb.priority, author: fbWho(), status: 'outstanding' });
    S.feedback.push(n); S.fb.body = ''; S.fb.kind = 'Change'; S.fb.priority = 'Normal'; S.fbTab = 'outstanding'; $('#fb-body').value = ''; refresh(); $('#fb-body').value = ''; toast('Feedback added. Thanks!');
  } catch (ex) { toast(ex.message, true); btn.disabled = false; }
});

document.addEventListener('click', async (e) => {
  if (!e.target.closest('#daypop') && !e.target.closest('[data-a=pick]')) closeDayPop();
  const fo = e.target.closest('[data-fbo], [data-fbwho]');
  if (fo) { S.fb.body = $('#fb-body')?.value || ''; if (fo.dataset.fbwho) localStorage.setItem('mg_fb_who', fo.dataset.fbwho); else S.fb[fo.dataset.fbo] = fo.dataset.v; refresh(); return; }
  const el = e.target.closest('[data-a]'); if (!el) return;
  if (el.closest('#daypop') && el.dataset.a === 'open') closeDayPop();
  const a = el.dataset.a, id = el.dataset.id, v = el.dataset.v;
  const sel = () => S.audits.find((x) => x.id === S.sel);
  try {
    switch (a) {
      case 'view': S.view = v; S.edit = {}; if (v === 'settings') { S.sel = null; renderDrawer(); } renderView(); window.scrollTo(0, 0); break;
      case 'new': S.view === 'dashboard' ? openNewAudit() : S.view === 'consult' ? openNewSession() : openNewChooser(); break;
      case 'newaudit': closeModal(); openNewAudit(); break;
      case 'newsession': closeModal(); openNewSession(); break;
      case 'cfilter': S.cfilter = v; renderView(); break;
      case 'archtab': S.archTab = v; S.archQ = ''; renderView(); break;
      case 'fbtab': S.fbTab = v; refresh(); break;
      case 'fbedit': openFeedbackModal(S.feedback.find((x) => x.id === id)); break;
      case 'fbreopen': { const x = S.feedback.find((y) => y.id === id); Object.assign(x, await db.update('feedback', x.id, { status: 'outstanding', resolved_at: null, updated_at: new Date().toISOString() })); refresh(); toast('Back to Outstanding'); break; }
      case 'fbdel': { const x = S.feedback.find((y) => y.id === id); confirmModal('Delete feedback', `<p>Delete this feedback? This can't be undone.</p>`, 'Delete', async () => { await db.remove('feedback', x.id); S.feedback = S.feedback.filter((y) => y.id !== x.id); refresh(); toast('Feedback deleted'); }); break; }
      case 'sreopen': { const s = S.sessions.find((x) => x.id === id); Object.assign(s, await db.update('sessions', s.id, { paid_at: null })); refresh(); toast(`${s.title} back in Consulting (awaiting payment)`); break; }
      case 'workx': openWorkX(); break;
      case 'opens': S.sel = id; S.selType = 'session'; renderDrawer(); if (S.view === 'consult') renderConsult(); break;
      case 'logsession': openLogModal(S.sessions.find((x) => x.id === id)); break;
      case 'sdone': { const s = S.sessions.find((x) => x.id === id); el.disabled = true; try { await logSession(s, el.closest('.modal, .next-box') || document); } finally { el.disabled = false; } break; }
      case 'sundo': { const s = S.sessions.find((x) => x.id === id); Object.assign(s, await db.update('sessions', s.id, { done_at: null, actual_min: null, actual_extra_min: null, actual_travel_min: null, invoiced_at: null, paid_at: null })); refresh(); toast('Logged time removed'); break; }
      case 'sinv': case 'spaid': { const s = S.sessions.find((x) => x.id === id), f = a === 'sinv' ? 'invoiced_at' : 'paid_at'; Object.assign(s, await db.update('sessions', s.id, { [f]: s[f] ? null : new Date().toISOString() })); refresh(); break; }
      case 'invoiceclient': case 'paidclient': {
        const inv = a === 'invoiceclient', list = S.sessions.filter((s) => s.client_id === id && (inv ? s.done_at && !s.invoiced_at : s.invoiced_at && !s.paid_at));
        for (const s of list) Object.assign(s, await db.update('sessions', s.id, { [inv ? 'invoiced_at' : 'paid_at']: new Date().toISOString() }));
        refresh(); toast(`${list.length} session${list.length === 1 ? '' : 's'} marked ${inv ? 'invoiced' : 'paid'}`); break;
      }
      case 'editsession': openNewSession(S.sessions.find((x) => x.id === id)); break;
      case 'delsession': { const s = S.sessions.find((x) => x.id === id); confirmModal('Delete session', `<p>Delete <b>${esc(s.title)}</b> on ${fmtLong(s.date)}? This can't be undone.</p>`, 'Delete', async () => { await db.remove('sessions', s.id); S.sessions = S.sessions.filter((x) => x.id !== s.id); S.sel = null; refresh(); toast('Session deleted'); }); break; }
      case 'leave': {
        const d = el.dataset.d, ex = S.leave_days.find((l) => l.date === d);
        if (ex) { await db.remove('leave_days', ex.id); S.leave_days = S.leave_days.filter((l) => l.id !== ex.id); }
        else { const [n] = await db.insert('leave_days', { date: d }); S.leave_days.push(n); }
        closeDayPop(); refresh(); toast(ex ? 'Day off removed' : `${fmtLong(d)} marked as a day off`); break;
      }
      case 'savecap': {
        const hrs = [...document.querySelectorAll('[data-cap]')].map((i) => Math.max(0, Number(i.value) || 0));
        for (const inp of document.querySelectorAll('[data-st-est]')) { const t = stype(inp.dataset.stEst), m = toMin(inp.value); if (t && m !== t.default_min) Object.assign(t, await db.update('session_types', t.id, { default_min: m })); }
        S.prefs = await db.update('prefs', S.prefs.id, { day_hours: hrs }); refresh(); toast('Capacity saved'); break;
      }
      case 'addclient': openClientModal(); break;
      case 'editclient': openClientModal(S.clients.find((x) => x.id === id)); break;
      case 'delclient': { const c = S.clients.find((x) => x.id === id); confirmModal('Remove client', `<p>Remove <b>${esc(c.name)}</b>?</p>`, 'Remove', async () => { await db.remove('clients', c.id); S.clients = S.clients.filter((x) => x.id !== c.id); if (S.cfilter === c.id) S.cfilter = 'all'; refresh(); }); break; }
      case 'addstype': openAddNamed('New session type', 'Type name', async (name) => {
        const [t] = await db.insert('session_types', { name, default_min: 60, full_day: false, sort: S.session_types.length + 1 }); S.session_types.push(t); toast(`${name} added`); }); break;
      case 'delstype': { const t = stype(id); confirmModal('Remove session type', `<p>Remove <b>${esc(t.name)}</b>?</p>`, 'Remove', async () => { await db.remove('session_types', t.id); S.session_types = S.session_types.filter((x) => x.id !== t.id); refresh(); }); break; }
      case 'signout': await db.signOut(); location.reload(); break;
      case 'filter': S.filter = v; renderView(); break;
      case 'open': S.sel = id; S.selType = 'audit'; S.editingDate = null; renderDrawer(); if (S.view === 'dashboard') renderList(); break;
      case 'close': S.sel = null; renderDrawer(); if (S.view === 'dashboard') renderList(); if (S.view === 'consult') renderConsult(); break;
      case 'range': S.cal.range = v; S.cal.offset = 0; closeDayPop(); renderCalendar(); break;
      case 'calnav': S.cal.offset = v === '0' ? 0 : S.cal.offset + Number(v); closeDayPop(); renderCalendar(); break;
      case 'pick': if (S.cal.pick === el.dataset.d) closeDayPop(); else openDayPop(el.dataset.d, el); break;
      case 'closepop': closeDayPop(); break;
      case 'quickdone': openTimeModal(S.actions.find((r) => r.id === id)); break;
      case 'done': case 'skipdone': {
        const x = S.actions.find((r) => r.id === id), skip = a === 'skipdone';
        const box = el.closest('.modal, .next-box') || document; // the drawer and the pop-up can both be on screen
        const inp = $('[data-donetime]', box);
        const m = skip ? null : x.kind === 'dated' ? toMin(inp?.value) : null;
        if (!skip && x.kind === 'dated' && m == null) { toast('Enter the time it took, or tap Skip time', true); inp?.focus(); break; }
        const note = $('#donenote', box)?.value.trim(); closeModal();
        el.disabled = true; await setDone(id, true, note, m, skip); break;
      }
      case 'toggle': { const x = S.actions.find((r) => r.id === id); if (!x.done_at && x.kind === 'dated') { openTimeModal(x); break; } el.disabled = true; await setDone(id, !x.done_at); break; }
      case 'editdate': S.editingDate = id; renderDrawer(); $(`[data-dateinput="${id}"]`)?.focus(); break;
      case 'savestages': await saveStages(sel()); break;
      case 'archive': { const au = sel(); Object.assign(au, await db.update('audits', au.id, { archived_at: new Date().toISOString() })); refresh(); toast(`${au.audit_no} archived`); break; }
      case 'restore': { const au = S.audits.find((x) => x.id === id); Object.assign(au, await db.update('audits', au.id, { archived_at: null })); refresh(); toast(`${au.audit_no} restored`); break; }
      case 'editaudit': openEditAudit(sel()); break;
      case 'delaudit': { const au = sel(); confirmModal('Delete audit', `<p>Delete <b>${esc(au.audit_no)}</b> and all its actions? This can't be undone.</p>`, 'Delete', async () => { await db.remove('audits', au.id); S.audits = S.audits.filter((x) => x.id !== au.id); S.actions = S.actions.filter((x) => x.audit_id !== au.id); S.sel = null; refresh(); toast('Audit deleted'); }); break; }
      case 'addco': openAddCompany(); break;
      case 'addrole': openAddRole(); break;
      case 'addtype': openAddType(); break;
      case 'deltype': { const t = S.audit_types.find((x) => x.id === id); confirmModal('Remove audit type', `<p>Remove <b>${esc(t.name)}</b>?</p>`, 'Remove', async () => {
        await db.remove('audit_types', t.id); S.audit_types = S.audit_types.filter((x) => x.id !== t.id); syncTypes(); renderView(); toast('Type removed'); }); break; }
      case 'delrole': { const r = S.roles.find((x) => x.id === id); confirmModal('Remove role', `<p>Remove <b>${esc(r.name)}</b>? It comes off every template too.</p>`, 'Remove', async () => {
        await db.remove('roles', r.id);
        for (const t of S.templates.filter((t) => (t.roles || []).includes(r.code))) Object.assign(t, await db.update('templates', t.id, { roles: t.roles.filter((k) => k !== r.code) }));
        S.roles = S.roles.filter((x) => x.id !== r.id); syncRoles(); S.edit = {}; renderView(); toast('Role removed'); }); break; }
      case 'delco': { const c = S.companies.find((x) => x.id === el.closest('[data-co]').dataset.co); confirmModal('Delete company', `<p>Delete <b>${esc(c.name)}</b> and its template? This can't be undone.</p>`, 'Delete', async () => {
        await db.remove('companies', c.id); S.companies = S.companies.filter((x) => x.id !== c.id); S.templates = S.templates.filter((t) => t.company_id !== c.id);
        if (S.filter === c.id) S.filter = 'all'; delete S.edit[c.id]; renderView(); toast('Company deleted'); }); break; }
      case 'closemodal': closeModal(); break;
      case 'modalbg': if (e.target === el) closeModal(); break;
      case 'export': {
        const blob = new Blob([JSON.stringify({ exported: new Date().toISOString(), companies: S.companies, roles: S.roles, audit_types: S.audit_types, clients: S.clients, session_types: S.session_types, sessions: S.sessions, leave_days: S.leave_days, prefs: S.prefs, templates: S.templates, audits: S.audits, actions: S.actions }, null, 2)], { type: 'application/json' });
        const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `audit-backup-${today()}.json` });
        link.click(); URL.revokeObjectURL(link.href); break;
      }
      case 'resetdemo': confirmModal('Reset demo', '<p>Wipe demo data and reload the samples?</p>', 'Reset', async () => { localStorage.removeItem('mg_demo_db'); location.reload(); }); break;
      // settings template editing
      case 'tplrole': case 'tplmove': case 'tpldel': case 'tpladd': case 'tplreset': case 'tplsave': {
        const cid = el.closest('[data-co]').dataset.co, d = S.edit[cid];
        const idx = Number(el.closest('[data-row]')?.dataset.row);
        if (a === 'tplrole') { const r = d.rows[idx].roles; r.includes(v) ? r.splice(r.indexOf(v), 1) : r.push(v); }
        if (a === 'tplmove') { const j = idx + Number(v); [d.rows[idx], d.rows[j]] = [d.rows[j], d.rows[idx]]; }
        if (a === 'tpldel') d.rows.splice(idx, 1);
        if (a === 'tpladd') d.rows.push({ name: '', kind: 'dated', anchor: 'S2', offset_days: 0, roles: ['L'] });
        if (a === 'tplreset') { delete S.edit[cid]; rerenderCo(cid); break; }
        if (a === 'tplsave') { el.disabled = true; await saveTemplate(cid); break; }
        d.dirty = true; rerenderCo(cid);
        if (a === 'tpladd') document.querySelector(`[data-co="${cid}"] tbody tr:last-child input`)?.focus();
        break;
      }
    }
  } catch (ex) { console.error(ex); toast(ex.message || 'Something went wrong', true); refresh(); }
});

document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'search') { S.q = t.value; renderList(); return; }
  if (t.id === 'csearch') { S.cq = t.value; renderConsult(); return; }
  if (t.id === 'archsearch') { S.archQ = t.value; const pos = t.selectionStart; $('#view').innerHTML = archiveHTML(); const n = $('#archsearch'); n.focus(); n.setSelectionRange(pos, pos); return; }
  const card = t.closest('[data-co]');
  if (card && (t.dataset.f || t.dataset.r)) {
    const d = S.edit[card.dataset.co];
    if (t.dataset.f) { d.co[t.dataset.f] = t.value; if (t.dataset.f === 'colour') card.style.setProperty('--c', t.value); }
    else d.rows[Number(t.closest('[data-row]').dataset.row)][t.dataset.r] = t.dataset.r === 'offset_days' ? Number(t.value) : t.value;
    if (!d.dirty) { d.dirty = true; card.querySelectorAll('[data-a=tplsave],[data-a=tplreset]').forEach((b) => (b.disabled = false)); }
  }
});

document.addEventListener('change', async (e) => {
  const t = e.target;
  try {
    if (t.dataset.clColour) { const c = S.clients.find((x) => x.id === t.dataset.clColour); Object.assign(c, await db.update('clients', c.id, { colour: t.value })); toast('Colour saved'); return; }
    if (t.dataset.stFull) { const ty = stype(t.dataset.stFull); Object.assign(ty, await db.update('session_types', ty.id, { full_day: t.checked })); toast('Saved'); return; }
    if (t.dataset.stEst) { const ty = stype(t.dataset.stEst); Object.assign(ty, await db.update('session_types', ty.id, { default_min: toMin(t.value) })); toast('Starting guess saved'); return; }
  } catch (ex) { toast(ex.message, true); return; }
  if (t.closest('[data-co]') && t.dataset.r === 'kind') rerenderCo(t.closest('[data-co]').dataset.co);
  if (t.dataset.dateinput && t.value) {
    const x = S.actions.find((r) => r.id === t.dataset.dateinput);
    try { Object.assign(x, await db.update('actions', x.id, { due_date: t.value, manual: true })); S.editingDate = null; refresh(); toast('Date changed'); }
    catch (ex) { toast(ex.message, true); }
  }
});

// Click anywhere outside the detail panel closes it (it overlays the page rather than squashing it).
document.addEventListener('pointerdown', (e) => {
  if (!S.sel || $('#modal-root').innerHTML || document.getElementById('daypop')) return;
  if (e.target.closest('#drawer, [data-a=open], [data-a=opens], .top, .tabbar, #tip, .mpop, .toast')) return;
  S.sel = null; S.editingDate = null; renderDrawer(); if (S.view === 'dashboard') renderList();
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (document.getElementById('daypop')) return closeDayPop();
  if (S.sel && S.selType === 'session' && !$('#modal-root').innerHTML) { S.sel = null; renderDrawer(); return; }
  if ($('#modal-root').innerHTML) closeModal();
  else if (S.editingDate) { S.editingDate = null; renderDrawer(); }
  else if (S.sel) { S.sel = null; renderDrawer(); if (S.view === 'dashboard') renderList(); }
});

let toastT;
function toast(msg, err = false) {
  const t = $('#toast'); t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toastT); toastT = setTimeout(() => (t.className = ''), 2600);
}

/* ================= Time, estimates and workload ================= */
const fmtH = (m) => { if (m == null || isNaN(m)) return '–'; m = Math.round(m); const h = Math.floor(m / 60), r = m % 60; return h ? `${h}h${r ? ` ${r}m` : ''}` : `${r}m`; };
const hm = (t) => (t || '').slice(0, 5);
const toMin = (h) => { const n = parseFloat(h); return isNaN(n) ? null : Math.round(n * 4) * 15; }; // hours in, 15-minute steps out
const toHrs = (m) => (m == null ? '' : +(m / 60).toFixed(2));
const median = (arr) => { const s = [...arr].sort((a, b) => a - b), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const client = (id) => S.clients.find((c) => c.id === id) || { name: '?', colour: '#777' };
const stype = (id) => S.session_types.find((t) => t.id === id);
const isFull = (s) => !!(s.full_day || stype(s.type_id)?.full_day); // on-site visits are always a full day

// Estimate = median of the last 10 logged; Mark's starting guess until 3 are logged.
function estimate(hist, guess) {
  const last = hist.slice(0, 10);
  if (last.length >= 3 || (last.length && guess == null)) return { min: Math.round(median(last) / 15) * 15, n: last.length, src: 'history' };
  if (guess != null) return { min: guess, n: last.length, src: 'guess' };
  return { min: null, n: 0, src: null };
}
// Stage 2 audit estimates are per day: a 2-day Stage 2 at 8h/day = 16h. History is stored as total, compared per day.
function auditDays(x, a) {
  if (!isS2(x) || !a?.stage2) return 1;
  let n = 0; for (let d = a.stage2; d <= (a.stage2_end || a.stage2) && n < 60; d = addDays(d, 1)) n++;
  return Math.max(1, n);
}
function estFor(x) {
  const a = S.audits.find((r) => r.id === x.audit_id), e = estAction(x.name, a?.company_id), days = auditDays(x, a);
  return e.min != null && isS2(x) ? { ...e, perDay: e.min, days, min: e.min * days } : e;
}
function estAction(name, companyId) {
  const byId = Object.fromEntries(S.audits.map((a) => [a.id, a]));
  const hist = S.actions.filter((x) => x.name === name && x.time_min != null && x.done_at && byId[x.audit_id]?.company_id === companyId)
    .sort((a, b) => b.done_at.localeCompare(a.done_at)).map((x) => x.time_min / auditDays(x, byId[x.audit_id]));
  const tpl = S.templates.find((t) => t.company_id === companyId && t.name === name);
  return estimate(hist, tpl?.est_min ?? null);
}
function estSession(typeId, clientId) {
  const hist = S.sessions.filter((s) => s.type_id === typeId && s.client_id === clientId && s.actual_min != null && s.done_at)
    .sort((a, b) => b.done_at.localeCompare(a.done_at)).map((s) => s.actual_min);
  return estimate(hist, stype(typeId)?.default_min ?? null);
}
const estLabel = (e) => (e.min == null ? 'no estimate yet' : `est ${fmtH(e.min)}${e.perDay != null ? ` (${fmtH(e.perDay)}/day × ${e.days} day${e.days === 1 ? '' : 's'})` : ''}${e.src === 'history' ? ` (median of ${e.n})` : ' (starting guess)'}`);

const dayHours = () => S.prefs?.day_hours || [10, 10, 10, 10, 10, 0, 0];
const dayCap = (d) => (isLeave(d) ? 0 : Number(dayHours()[(toD(d).getUTCDay() + 6) % 7]) * 60);
const fullDayMin = (d) => Number(dayHours()[(toD(d).getUTCDay() + 6) % 7]) * 60 || 600;
const sessionMin = (s) => (s.done_at && s.actual_min != null
  ? s.actual_min + (s.actual_extra_min ?? s.prep_min + s.follow_min) + (s.actual_travel_min ?? (s.travel ? s.travel_min * 2 : 0))
  : s.planned_min + s.prep_min + s.follow_min + (s.travel ? s.travel_min * 2 : 0));

// Workload items: { d, min, k: 'a'|'s', full }. Audit / on-site days block the whole day.
function workItems() {
  const t = today(), items = [];
  activeAudits().forEach((a) => {
    const acts = actionsOf(a.id);
    const stageDays = new Set();
    if (acts.some((x) => x.anchor === 'S1' && Number(x.offset_days) === 0)) stageDays.add(a.stage1);
    if (acts.some((x) => isS2(x))) for (let d = a.stage2, n = 0; d <= (a.stage2_end || a.stage2) && n < 60; d = addDays(d, 1), n++) stageDays.add(d);
    const al = `${co(a.company_id).code} ${a.audit_no}`;
    stageDays.forEach((d) => items.push({ d, min: 0, k: 'a', full: true, label: `${d === a.stage1 ? 'Stage 1' : 'Stage 2'} audit`, sub: al, ref: a.id, src: 'full day' }));
    acts.forEach((x) => {
      if (x.kind !== 'dated' || (x.anchor && Number(x.offset_days) === 0)) return; // stage days already counted
      if (x.done_at) { if (x.time_min) items.push({ d: x.done_at.slice(0, 10), min: x.time_min, k: 'a', label: x.name, sub: al, ref: a.id, src: 'logged' }); return; }
      const e = estAction(x.name, a.company_id);
      if (e.min) items.push({ d: x.due_date < t ? t : x.due_date, min: e.min, k: 'a', label: x.name, sub: al, ref: a.id, src: e.src === 'history' ? 'estimate' : 'starting guess', over: x.due_date < t }); // overdue work still has to be done, so it lands today
    });
  });
  S.sessions.forEach((s) => {
    const base = { d: s.date, k: 's', label: s.title, sub: client(s.client_id).name, ref: s.id, sref: true };
    if (isFull(s)) items.push({ ...base, min: 0, full: true, src: 'full day' });
    else items.push({ ...base, min: sessionMin(s), src: s.done_at && s.actual_min != null ? 'logged' : 'planned', over: !s.done_at && s.date < t });
  });
  return items;
}
function loadByDay(extra = []) {
  const m = new Map();
  [...workItems(), ...extra].forEach((it) => {
    const r = m.get(it.d) || { a: 0, s: 0, full: false, total: 0 };
    if (it.full) r.full = true;
    r[it.k] += it.min;
    m.set(it.d, r);
  });
  m.forEach((r, d) => { r.total = r.a + r.s + (r.full ? fullDayMin(d) : 0); });
  return m;
}
function weekLoad(mon, byDay) {
  let a = 0, s = 0, cap = 0;
  for (let i = 0; i < 7; i++) {
    const d = addDays(mon, i), r = byDay.get(d);
    cap += dayCap(d);
    if (r) { const full = r.full ? fullDayMin(d) : 0; a += r.a + (r.full && r.a >= r.s ? full : 0); s += r.s + (r.full && r.a < r.s ? full : 0); }
  }
  const total = a + s;
  return { mon, a, s, total, cap, pct: cap ? Math.round((total / cap) * 100) : total ? 999 : 0 };
}
const loadClass = (pct) => (pct > 100 ? 'red' : pct >= 80 ? 'amber' : 'green');

// Warning for the Add forms: which weeks the new work pushes into amber or red
function loadWarning(extra) {
  if (!extra.length) return '';
  const before = loadByDay(), after = loadByDay(extra);
  const weeks = [...new Set(extra.map((e) => mondayOf(e.d)))].sort();
  const rows = weeks.map((w) => ({ w, b: weekLoad(w, before), a: weekLoad(w, after) })).filter((r) => r.a.pct >= 80);
  if (!rows.length) return `<div class="lw green">Workload OK: ${weeks.map((w) => { const l = weekLoad(w, after); return `week of ${fmt(w)} ${fmtH(l.total)} of ${fmtH(l.cap)}`; }).join(' · ')}</div>`;
  return rows.map(({ w, a }) => `<div class="lw ${loadClass(a.pct)}">${a.pct > 100 ? 'Overbooked' : 'Busy'}: week of ${fmt(w)} goes to <b>${fmtH(a.total)}</b> of ${fmtH(a.cap)} (${a.pct}%)</div>`).join('');
}

function loadChartHTML() {
  const by = loadByDay(), mon = mondayOf(today());
  const wk = [...Array(8)].map((_, i) => weekLoad(addDays(mon, i * 7), by));
  const W = 560, H = 170, pl = 30, pb = 22, top = 10, bw = (W - pl) / 8;
  const maxH = Math.max(10, ...wk.map((w) => Math.max(w.total, w.cap) / 60)) * 1.1;
  const y = (h) => top + (H - pb - top) * (1 - h / maxH);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(maxH * f / 5) * 5);
  let g = [...new Set(ticks)].map((h) => `<line class="grid" x1="${pl}" x2="${W}" y1="${y(h)}" y2="${y(h)}"/><text class="ax" x="${pl - 4}" y="${y(h) + 3}" text-anchor="end">${h}</text>`).join('');
  wk.forEach((w, i) => {
    const x = pl + i * bw + bw * 0.18, bwi = bw * 0.64, ha = w.a / 60, hs = w.s / 60, cls = loadClass(w.pct);
    const tipTxt = `Week of ${fmt(w.mon)}: ${fmtH(w.total)} of ${fmtH(w.cap)} (${w.pct}%) · audits ${fmtH(w.a)} · consulting ${fmtH(w.s)}`;
    g += `<g data-tip="${tipTxt}"><rect x="${x}" y="${y(ha)}" width="${bwi}" height="${y(0) - y(ha)}" class="lb-a"/><rect x="${x}" y="${y(ha + hs)}" width="${bwi}" height="${y(ha) - y(ha + hs)}" class="lb-s"/>
      <line x1="${x - 4}" x2="${x + bwi + 4}" y1="${y(w.cap / 60)}" y2="${y(w.cap / 60)}" class="cap-line"/>
      <text x="${x + bwi / 2}" y="${y(Math.max(ha + hs, w.cap / 60)) - 4}" text-anchor="middle" class="pct ${cls}">${w.total ? w.pct + '%' : ''}</text>
      <text x="${x + bwi / 2}" y="${H - 6}" text-anchor="middle" class="ax">${fmt(w.mon)}</text></g>`;
  });
  const now = wk[0];
  return `<div class="panel chart load-chart" data-a="workx" role="button" tabindex="0" title="Open the workload explorer">
    <div class="ch-head"><h3>Workload vs capacity · 8 weeks</h3><div class="ch-legend"><span><i class="lg-a"></i>Audits</span><span><i class="lg-c"></i>Consulting</span><span><i class="lg-cap"></i>Capacity</span></div></div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly hours booked against capacity for the next 8 weeks">${g}</svg>
    <div class="g-sub">This week: <b class="${loadClass(now.pct)}-t">${fmtH(now.total)} of ${fmtH(now.cap)}</b> · Tap the chart to explore and try what-ifs.</div>
  </div>`;
}

/* ---------- Workload explorer (popup from the Overview chart) ---------- */
const WX = { unit: 'week', span: 8, off: 0, a: true, s: true, over: true, cap: null, ifs: [], sel: null };
function openWorkX() {
  WX.cap = [...dayHours()].map(Number); WX.sel = null; WX.off = 0;
  drawWorkX();
}
function wxData() {
  const t = today(), cap = (d) => (isLeave(d) ? 0 : (WX.cap[(toD(d).getUTCDay() + 6) % 7] || 0) * 60);
  const fullMin = (d) => (WX.cap[(toD(d).getUTCDay() + 6) % 7] || 10) * 60;
  const items = [...workItems(), ...WX.ifs.map((w, i) => ({ d: w.d, min: w.full ? 0 : w.min, full: w.full, k: w.k, label: w.label || 'What-if', sub: 'not saved', src: 'what-if', wi: i }))]
    .filter((i) => (i.k === 'a' ? WX.a : WX.s) && (WX.over || !i.over));
  const byDay = new Map();
  items.forEach((i) => { const r = byDay.get(i.d) || { a: 0, s: 0, fullK: null, items: [] }; r.items.push(i); if (i.full) r.fullK ||= i.k; else r[i.k] += i.min; byDay.set(i.d, r); });
  byDay.forEach((r, d) => { if (r.fullK) r[r.fullK] += fullMin(d); r.items.forEach((i) => { if (i.full) i.min = i.k === r.fullK && i === r.items.find((x) => x.full) ? fullMin(d) : 0; }); });
  const n = WX.unit === 'week' ? WX.span : WX.span * 7;
  const start = WX.unit === 'week' ? addDays(mondayOf(t), WX.off * 7 * WX.span) : addDays(t, WX.off * n);
  const buckets = [...Array(n)].map((_, i) => {
    const from = WX.unit === 'week' ? addDays(start, i * 7) : addDays(start, i), len = WX.unit === 'week' ? 7 : 1;
    let a = 0, s = 0, c = 0, its = [];
    for (let j = 0; j < len; j++) { const d = addDays(from, j), r = byDay.get(d); c += cap(d); if (r) { a += r.a; s += r.s; its = its.concat(r.items); } }
    const total = a + s, wi = its.filter((x) => x.src === 'what-if').reduce((n, x) => n + x.min, 0); return { from, len, a, s, total, wi, cap: c, pct: c ? Math.round((total / c) * 100) : total ? 999 : 0, items: its };
  });
  return buckets;
}
function wxChart(b) {
  const W = 760, H = 240, pl = 34, pb = 26, top = 14, bw = (W - pl) / b.length;
  const maxH = Math.max(10, ...b.map((w) => Math.max(w.total, w.cap) / 60)) * 1.12;
  const y = (h) => top + (H - pb - top) * (1 - h / maxH);
  const step = maxH > 60 ? 20 : maxH > 30 ? 10 : 5;
  let g = ''; for (let h = 0; h <= maxH; h += step) g += `<line class="grid" x1="${pl}" x2="${W}" y1="${y(h)}" y2="${y(h)}"/><text class="ax" x="${pl - 4}" y="${y(h) + 3}" text-anchor="end">${h}</text>`;
  const every = Math.ceil(b.length / 12);
  b.forEach((w, i) => {
    const x = pl + i * bw + bw * 0.15, bwi = bw * 0.7, ha = w.a / 60, hs = w.s / 60, cls = loadClass(w.pct);
    const lbl = WX.unit === 'week' ? fmt(w.from) : fmt(w.from, { weekday: 'short' }).slice(0, 2) + ' ' + toD(w.from).getUTCDate();
    g += `<g class="wx-bar ${WX.sel === i ? 'on' : ''}" data-wx="${i}"><rect x="${pl + i * bw}" y="${top}" width="${bw}" height="${H - pb - top}" class="hit"/>
      <rect x="${x}" y="${y(ha)}" width="${bwi}" height="${y(0) - y(ha)}" class="lb-a"/><rect x="${x}" y="${y(ha + hs)}" width="${bwi}" height="${y(ha) - y(ha + hs)}" class="lb-s"/>
      ${w.wi ? `<rect x="${x}" y="${y(ha + hs)}" width="${bwi}" height="${y(ha + hs - w.wi / 60) - y(ha + hs)}" class="lb-if"/>` : ''}
      ${w.cap ? `<line x1="${x - 3}" x2="${x + bwi + 3}" y1="${y(w.cap / 60)}" y2="${y(w.cap / 60)}" class="cap-line"/>` : ''}
      ${b.length <= 16 && w.total ? `<text x="${x + bwi / 2}" y="${y(Math.max(ha + hs, w.cap / 60)) - 4}" text-anchor="middle" class="pct ${cls}">${w.pct > 998 ? '!' : w.pct + '%'}</text>` : ''}
      ${i % every === 0 ? `<text x="${x + bwi / 2}" y="${H - 8}" text-anchor="middle" class="ax">${lbl}</text>` : ''}</g>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" class="wx-svg" role="img" aria-label="Workload against capacity">${g}</svg>`;
}
function drawWorkX() {
  const keep = $('#wx')?.scrollTop || 0, wasOpen = !!$('#wx');
  const b = wxData(), tot = b.reduce((n, w) => n + w.total, 0), cap = b.reduce((n, w) => n + w.cap, 0);
  const red = b.filter((w) => w.pct > 100).length, amber = b.filter((w) => w.pct >= 80 && w.pct <= 100).length;
  const busiest = b.reduce((m, w) => (w.total && (!m || w.total - w.cap > m.total - m.cap) ? w : m), null);
  const unitN = WX.unit === 'week' ? 'week' : 'day';
  const seg = (k, opts) => `<div class="seg">${opts.map(([v, l]) => `<button class="${String(WX[k]) === String(v) ? 'on' : ''}" data-wxs="${k}" data-v="${v}">${l}</button>`).join('')}</div>`;
  const tog = (k, l) => `<button class="opt ${WX[k] ? 'on' : ''}" data-wxt="${k}">${l}</button>`;
  const sel = WX.sel != null ? b[WX.sel] : null;
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], saved = dayHours().map(Number), changed = WX.cap.some((h, i) => h !== saved[i]);
  const range = b.length ? `${fmt(b[0].from, { year: 'numeric' })} to ${fmt(addDays(b[b.length - 1].from, b[b.length - 1].len - 1), { year: 'numeric' })}` : '';
  const itemRow = (i) => `<div class="wx-it k-${i.k}"><span class="kb ${i.k === 's' ? 'c' : ''}">${i.k === 'a' ? 'A' : 'C'}</span><div class="wx-it-t"><b>${esc(i.label)}</b><span class="muted small">${fmt(i.d, { weekday: 'short' })} · ${esc(i.sub || '')} · ${esc(i.src || '')}${i.over ? ' · <span class="red-t">overdue, moved to today</span>' : ''}</span></div><span class="wx-h">${fmtH(i.min)}</span>${i.wi != null ? `<button class="link-btn" data-wxdel="${i.wi}">Remove</button>` : i.ref ? `<button class="link-btn" data-a="${i.sref ? 'opens' : 'open'}" data-id="${i.ref}" data-wxopen="1">Open</button>` : ''}</div>`;
  modal(`<div class="modal-head"><h2>Workload explorer</h2><button class="icon-btn" data-a="closemodal" aria-label="Close">✕</button></div>
  <div class="modal-body wx" id="wx">
    <div class="wx-ctrl">
      ${seg('unit', [['week', 'Weeks'], ['day', 'Days']])}
      ${seg('span', WX.unit === 'week' ? [[4, '4'], [8, '8'], [12, '12'], [26, '26']] : [[1, '1 wk'], [2, '2 wks'], [4, '4 wks']])}
      <div class="wx-nav"><button class="btn" data-wxn="-1" aria-label="Earlier">‹</button><button class="btn" data-wxn="0">Now</button><button class="btn" data-wxn="1" aria-label="Later">›</button></div>
      <div class="opts wx-tog">${tog('a', 'Audits')}${tog('s', 'Consulting')}${tog('over', 'Overdue lands today')}</div>
    </div>
    <div class="muted small" style="margin:6px 0 2px">${range}</div>
    <div class="wx-sum">
      <div><span>Booked</span><b>${fmtH(tot)}</b></div><div><span>Capacity</span><b>${fmtH(cap)}</b></div>
      <div><span>${tot > cap ? 'Over by' : 'Free'}</span><b class="${tot > cap ? 'red-t' : 'green-t'}">${fmtH(Math.abs(cap - tot))}</b></div>
      <div><span>Over / busy ${unitN}s</span><b><span class="red-t">${red}</span> / <span class="amber-t">${amber}</span></b></div>
      <div><span>Busiest ${unitN}</span><b>${busiest ? `${fmt(busiest.from)} · ${busiest.cap ? busiest.pct + '%' : 'day off'}` : '–'}</b></div>
    </div>
    <div class="wx-chart">${wxChart(b)}<div class="ch-legend"><span><i class="lg-a"></i>Audits</span><span><i class="lg-c"></i>Consulting</span><span><i class="lg-if"></i>What-if</span><span><i class="lg-cap"></i>Capacity</span><span class="muted">Tap a bar for what's in it</span></div></div>
    ${sel ? `<div class="wx-detail"><div class="wx-dh"><b>${WX.unit === 'week' ? 'Week of ' + fmtLong(sel.from) : fmtLong(sel.from)}</b><span class="${loadClass(sel.pct)}-t">${fmtH(sel.total)} of ${fmtH(sel.cap)}${sel.cap ? ` (${sel.pct}%)` : ''}</span></div>
      ${sel.items.length ? [...sel.items].sort((p, q) => p.d.localeCompare(q.d) || q.min - p.min).map(itemRow).join('') : '<div class="none">Nothing booked.</div>'}</div>` : ''}
    <div class="wx-grid">
      <div class="wx-box"><h3>Capacity (what-if)</h3><div class="cap-grid wx-cap">${days.map((d, i) => `<div class="field"><label>${d}</label><input type="number" min="0" max="24" step="0.5" data-wxcap="${i}" value="${WX.cap[i]}"></div>`).join('')}</div>
        <div class="wx-foot"><span class="muted small">${WX.cap.reduce((n, h) => n + h, 0)}h a week${changed ? ' (not saved)' : ''}</span>${changed ? '<button class="btn" data-wxcapreset="1">Reset</button><button class="btn btn-green" data-wxcapsave="1">Save as my capacity</button>' : ''}</div></div>
      <div class="wx-box"><h3>Try adding work</h3><p class="muted small" style="margin:0 0 6px">See the effect before saying yes to a job. Nothing is saved.</p>
        <div class="wx-add"><input type="date" id="wx-d" value="${sel ? sel.from : today()}"><input type="number" id="wx-h" min="0.25" step="0.25" placeholder="Hours"><select id="wx-k"><option value="a">Audit</option><option value="s">Consulting</option></select>
          <label class="wx-chk"><input type="checkbox" id="wx-f"> Full day</label><input type="number" id="wx-n" min="1" max="10" value="1" title="Number of days in a row" aria-label="Days in a row"><span class="muted small">day(s)</span><button class="btn btn-green" data-wxadd="1">Add</button></div>
        ${WX.ifs.length ? `<div class="wx-ifs">${WX.ifs.map((w, i) => `<span class="chip">${fmt(w.d)} · ${w.full ? 'full day' : fmtH(w.min)} ${w.k === 'a' ? 'audit' : 'consulting'} <button class="link-btn" data-wxdel="${i}" aria-label="Remove">✕</button></span>`).join('')}<button class="link-btn" data-wxclear="1">Clear all</button></div>` : ''}</div>
    </div>
  </div>`);
  $('#modal-root .modal').classList.add('modal-wide');
  $('#wx').scrollTop = keep;
  setTimeout(() => document.activeElement?.blur(), 40);
}
document.addEventListener('click', async (e) => {
  const wx = e.target.closest('#wx'); if (!wx) return;
  const t = e.target, q = (sel) => t.closest(sel);
  let b;
  if ((b = q('[data-wxs]'))) { WX[b.dataset.wxs] = b.dataset.wxs === 'span' ? Number(b.dataset.v) : b.dataset.v; if (b.dataset.wxs === 'unit') { WX.span = WX.unit === 'week' ? 8 : 2; WX.off = 0; } WX.sel = null; }
  else if ((b = q('[data-wxt]'))) WX[b.dataset.wxt] = !WX[b.dataset.wxt];
  else if ((b = q('[data-wxn]'))) { const n = Number(b.dataset.wxn); WX.off = n ? WX.off + n : 0; WX.sel = null; }
  else if ((b = q('[data-wx]'))) { const i = Number(b.dataset.wx); WX.sel = WX.sel === i ? null : i; }
  else if (q('[data-wxcapreset]')) WX.cap = [...dayHours()].map(Number);
  else if (q('[data-wxcapsave]')) { S.prefs = await db.update('prefs', S.prefs.id, { day_hours: WX.cap }); toast('Capacity saved'); refresh(); }
  else if ((b = q('[data-wxdel]'))) WX.ifs.splice(Number(b.dataset.wxdel), 1);
  else if (q('[data-wxclear]')) WX.ifs = [];
  else if (q('[data-wxadd]')) {
    const d = $('#wx-d').value, h = Number($('#wx-h').value), full = $('#wx-f').checked, n = Math.max(1, Math.min(10, Number($('#wx-n').value) || 1)), k = $('#wx-k').value;
    if (!d || (!full && !h)) return toast('Pick a date and hours (or full day)', true);
    for (let i = 0; i < n; i++) WX.ifs.push({ d: addDays(d, i), min: toMin(h) || 0, full, k, label: `What-if ${k === 'a' ? 'audit' : 'consulting'}` });
  }
  else if (q('[data-wxopen]')) { closeModal(); return; }
  else return;
  drawWorkX();
});
document.addEventListener('change', (e) => { const i = e.target.dataset?.wxcap; if (i == null) return; const v = Number(e.target.value) || 0; if (WX.cap[Number(i)] === v) return; WX.cap[Number(i)] = v; setTimeout(drawWorkX, 0); });

/* ================= Overview ================= */
function overviewHTML() {
  return `
  <div class="ov">
    <div class="metrics" id="ov-metrics"></div>
    <div class="ov-grid">
      <div class="ov-left">${loadChartHTML()}<div class="panel" id="ov-week"></div></div>
      <div class="panel cal-panel" id="cal"></div>
    </div>
  </div>`;
}
function renderOverview() {
  const t = today(), wkEnd = addDays(mondayOf(t), 6);
  const act = activeAudits(), ids = new Set(act.map((a) => a.id));
  const openA = S.actions.filter((x) => ids.has(x.audit_id) && !x.done_at && x.kind === 'dated');
  const overA = openA.filter((x) => x.due_date < t);
  const overS = S.sessions.filter((s) => !s.done_at && s.date < t);
  const wl = weekLoad(mondayOf(t), loadByDay());
  const todayN = openA.filter((x) => x.due_date === t).length + S.sessions.filter((s) => s.date === t && !s.done_at).length;
  const outS = S.sessions.filter((s) => !s.done_at).sort((a, b) => (a.date + (a.start_time || '')).localeCompare(b.date + (b.start_time || '')));
  const li = (main, sub, cls = '') => `<div class="mp-row ${cls}"><span>${main}</span><b>${sub}</b></div>`;
  const pop = (title, rows) => `<div class="mpop" role="tooltip"><div class="mp-title">${title}</div>${rows.length ? rows.slice(0, 12).join('') + (rows.length > 12 ? `<div class="mp-more">+ ${rows.length - 12} more</div>` : '') : '<div class="mp-more">Nothing here.</div>'}</div>`;
  const auditRow = (x) => { const a = S.audits.find((r) => r.id === x.audit_id), c = co(a.company_id); return li(`<span class="co-badge" style="--c:${c.colour}">${esc(c.code)}</span> ${esc(a.audit_no)} · ${esc(x.name)}`, rel(x.due_date)); };
  const sesRow = (s, right) => li(`<span class="kb c">C</span>${esc(s.title)} · ${esc(client(s.client_id).name)}`, right ?? `${fmt(s.date, { weekday: 'short' })}${s.start_time ? ' ' + hm(s.start_time) : ''}`);
  const wkRows = [...Array(7)].map((_, i) => { const d = addDays(mondayOf(t), i), r = loadByDay().get(d), cap = dayCap(d); const tot = r ? r.total : 0;
    return li(`${fmt(d, { weekday: 'short', day: 'numeric', month: undefined })}${isLeave(d) ? ' · day off' : r?.full ? ' · full day' : ''}`, `${fmtH(tot)} / ${fmtH(cap)}`, cap && tot > cap ? 'red' : cap && tot >= cap * 0.8 ? 'amber' : ''); });
  const coCounts = S.companies.map((c) => ({ c, list: act.filter((a) => a.company_id === c.id) }));
  const coSplit = `<div class="co-split">${coCounts.map(({ c, list }) => `<div class="cs" style="--c:${c.colour}"><span class="cs-code">${esc(c.code)}</span><span class="cs-n">${list.length}</span></div>`).join('')}</div>`;
  const card = (l, v, sub, cls, p, extra = '') => `<div class="metric ${cls} ${extra}" tabindex="0"><div class="lbl">${l}</div><div class="val">${v}</div><div class="sub">${sub}</div>${p}</div>`;
  $('#ov-metrics').innerHTML = [
    card('Overdue', overA.length + overS.length, overA.length + overS.length ? `${pl(overA.length, 'audit task')} · ${pl(overS.length, 'session')} to log` : 'All on track', overA.length + overS.length ? 'alert' : '',
      pop('Overdue', [...overA.sort((a, b) => a.due_date.localeCompare(b.due_date)).map(auditRow), ...overS.map((s) => sesRow(s, 'log time'))])),
    card('This week', `${Math.round(wl.total / 60)}<small>/${Math.round(wl.cap / 60)}h</small>`, `${wl.pct}% booked`, wl.pct > 100 ? 'alert' : wl.pct >= 80 ? 'warn' : '',
      pop(`Week of ${fmt(mondayOf(t))} · audits ${fmtH(wl.a)} · consulting ${fmtH(wl.s)}`, wkRows)),
    card('Today', todayN, todayN ? 'tasks and sessions' : 'Clear', '',
      pop(fmtLong(t), [...openA.filter((x) => x.due_date === t).map(auditRow), ...S.sessions.filter((s) => s.date === t && !s.done_at).map((s) => sesRow(s))])),
    card('Active audits', coSplit, `${act.length} in total`, '',
      pop('Active audits by company', coCounts.flatMap(({ c, list }) => list.map((a) => { const i = info(a); return li(`<span class="co-badge" style="--c:${c.colour}">${esc(c.code)}</span> ${esc(a.audit_no)} · ${i.next ? esc(i.next.name) : i.nextTick ? esc(i.nextTick.name) : 'complete'}`, i.next ? rel(i.next.due_date) : ''); }))), 'm-split'),
    card('Outstanding sessions', outS.length, `${outS.filter((s) => s.date < t).length} to log · ${outS.filter((s) => s.date >= t).length} booked`, '',
      pop('Outstanding consulting sessions', outS.map((s) => sesRow(s, s.date < t ? 'log time' : undefined)))),
  ].join('');

  const items = [
    ...openA.filter((x) => x.due_date <= wkEnd).map((x) => ({ d: x.due_date < t ? '' : x.due_date, over: x.due_date < t, k: 'a', x })),
    ...S.sessions.filter((s) => !s.done_at && s.date <= wkEnd).map((s) => ({ d: s.date < t ? '' : s.date, over: s.date < t, k: 's', s })),
  ].map((i) => ({ ...i, raw: i.x ? i.x.due_date : i.s.date })).sort((p, q) => (p.d < q.d ? -1 : p.d > q.d ? 1 : p.raw < q.raw ? -1 : p.raw > q.raw ? 1 : ((p.s?.start_time || '') < (q.s?.start_time || '') ? -1 : 1)));
  const col = (k, label) => {
    const its = items.filter((i) => i.k === k), days = [...new Set(its.map((i) => i.d))];
    return `<div class="wk-col wk-${k}"><div class="wk-h">${label}<span class="count">${its.length}</span></div>${days.length ? days.map((d) => `<div class="wk-day${d ? '' : ' over'}">${d === '' ? 'Overdue' : d === t ? 'Today' : fmt(d, { weekday: 'long' })}</div>` + its.filter((i) => i.d === d).map(weekItem).join('')).join('') : '<div class="none">Nothing this week.</div>'}</div>`;
  };
  $('#ov-week').innerHTML = `<div class="panel-head"><h2>This week</h2><div class="spacer"></div><span class="muted small">${items.length} to do</span></div>
    <div class="wk-list wk-split">${col('a', 'Audits')}${col('s', 'Consulting')}</div>`;
}
function weekItem(i) {
  if (i.k === 's') {
    const s = i.s, c = client(s.client_id);
    return `<div class="todo" style="--c:${c.colour}"><button class="chk" data-a="logsession" data-id="${s.id}" aria-label="Log time for ${esc(s.title)}"></button>
      <div class="txt" data-a="opens" data-id="${s.id}"><b><span class="kb c">C</span>${esc(s.title)}</b><span>${esc(c.name)} · ${s.start_time ? hm(s.start_time) + ' · ' : ''}${fmtH(sessionMin(s))}${i.over ? ' · <span class="due over">log time</span>' : ''}</span></div></div>`;
  }
  const x = i.x, a = S.audits.find((r) => r.id === x.audit_id), c = co(a.company_id), e = estFor(x);
  return `<div class="todo" style="--c:${c.colour}"><button class="chk" data-a="quickdone" data-id="${x.id}" aria-label="Mark ${esc(x.name)} done"></button>
    <div class="txt" data-a="open" data-id="${a.id}"><b><span class="kb">A</span>${esc(x.name)}</b><span><span class="co-badge" style="--c:${c.colour}">${esc(c.code)}</span> ${esc(a.audit_no)}${e.min ? ` · est ${fmtH(e.min)}` : ''}${i.over ? ` · <span class="due over">${rel(x.due_date)}</span>` : ''}</span></div></div>`;
}

/* ================= Consulting ================= */
const isRet = (s) => s.billing === 'retainer'; // billing is chosen per session
const hasRet = (c) => !!(c.retainer_amount || c.retainer_hours);
const defaultBilling = (clientId, typeId) => [...S.sessions].filter((x) => x.client_id === clientId && x.type_id === typeId).sort((a, b) => b.date.localeCompare(a.date))[0]?.billing || 'hourly';
const archivedS = (s) => !!(s.paid_at || (s.done_at && isRet(s))); // retainer sessions need no invoice
const money = (n) => '$' + Number(n).toLocaleString('en-AU', Number.isInteger(+n) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amount = (min, c) => (c.hourly_rate ? money(Math.round((min / 60) * c.hourly_rate * 100) / 100) : '');
const billLabel = (c) => [c.hourly_rate ? `${money(c.hourly_rate)}/hour` : 'no hourly rate', hasRet(c) ? `retainer${c.retainer_amount ? ` ${money(c.retainer_amount)}/month` : ''}${c.retainer_hours ? `, ${c.retainer_hours}h included` : ''}` : ''].filter(Boolean).join(' · ');
const billable = (s) => (s.actual_min ?? s.planned_min) + (s.actual_extra_min ?? s.prep_min + s.follow_min);
function consultHTML() {
  return `
  <div class="dash cdash">
    <section class="col-left">
      <div class="panel list-panel">
        <div class="panel-head"><h2>Consulting sessions</h2><div class="spacer"></div><span class="muted small" id="list-count"></span></div>
        <div class="filters">
          <button class="chip ${S.cfilter === 'all' ? 'on' : ''}" data-a="cfilter" data-v="all">All</button>
          ${S.clients.map((c) => `<button class="chip ${S.cfilter === c.id ? 'on' : ''}" data-a="cfilter" data-v="${c.id}"><span class="dot" style="background:${c.colour}"></span>${esc(c.name)}</button>`).join('')}
        </div>
        <input class="search" id="csearch" type="search" placeholder="Search sessions…" value="${esc(S.cq)}">
        <div class="audit-list" id="slist"></div>
      </div>
    </section>
    <section class="col-right">
      <div class="metrics" id="metrics"></div>
      <div class="lower">
        <div class="panel" id="billing"></div>
        <div class="panel cal-panel" id="cal"></div>
      </div>
    </section>
  </div>`;
}
function sessionGroup(s) {
  const t = today(), wk = addDays(t, 7);
  if (!s.done_at) return s.date < t ? 'log' : s.date === t ? 'today' : s.date <= wk ? 'week' : 'later';
  if (isRet(s)) return 'closed';
  if (!s.invoiced_at) return 'inv';
  if (!s.paid_at) return 'paid';
  return 'closed';
}
function renderConsult() {
  const el = $('#slist'); if (!el) return;
  const q = S.cq.trim().toLowerCase();
  const rows = S.sessions.filter((s) => (S.cfilter === 'all' || s.client_id === S.cfilter) && (!q || `${s.title} ${client(s.client_id).name}`.toLowerCase().includes(q)))
    .sort((a, b) => (a.date + (a.start_time || '')).localeCompare(b.date + (b.start_time || '')));
  const groups = [['log', 'Log time', 'red'], ['today', 'Today', ''], ['week', 'Next 7 days', ''], ['later', 'Upcoming', ''], ['inv', 'To invoice', ''], ['paid', 'Awaiting payment', '']];
  $('#list-count').textContent = `${rows.filter((s) => sessionGroup(s) !== 'closed').length} open`;
  if (!S.clients.length) el.innerHTML = `<div class="empty"><h3>No clients yet</h3><p>Add a client, then book sessions against them.</p><button class="btn btn-green" data-a="newsession">+ New session</button></div>`;
  else if (!rows.length) el.innerHTML = `<div class="empty"><h3>No sessions yet</h3><p>Book a session and its time is estimated for you.</p><button class="btn btn-green" data-a="newsession">+ New session</button></div>`;
  else el.innerHTML = groups.map(([g, label, cls]) => {
    const gr = rows.filter((s) => sessionGroup(s) === g);
    if (g === 'inv' || g === 'paid') gr.reverse();
    return gr.length ? `<div class="group-label ${cls}">${label}<span class="count">${gr.length}</span></div>` + gr.map(sessionCard).join('') : '';
  }).join('');

  // metrics
  const t = today(), mon = mondayOf(t), ms = monthStart(t);
  const wl = weekLoad(mon, loadByDay());
  const wkS = S.sessions.filter((s) => s.date >= mon && s.date <= addDays(mon, 6));
  const logged = S.sessions.filter((s) => s.done_at && s.done_at.slice(0, 7) === ms.slice(0, 7)).reduce((n, s) => n + billable(s), 0);
  const inv = S.sessions.filter((s) => s.done_at && !s.invoiced_at && !isRet(s)), unpaid = S.sessions.filter((s) => s.invoiced_at && !s.paid_at && !isRet(s));
  const amt = (list) => { const n = list.reduce((m, s) => m + (client(s.client_id).hourly_rate || 0) * billable(s) / 60, 0); return n ? ' · ' + money(Math.round(n)) : ''; };
  const toLog = S.sessions.filter((s) => !s.done_at && s.date < t).length;
  $('#metrics').innerHTML = [
    ['To log', toLog, toLog ? 'past sessions with no time' : 'All logged', toLog ? 'alert' : ''],
    ['This week', wkS.length, `sessions · ${fmtH(wl.s)} consulting`, ''],
    ['Logged', fmtH(logged), 'billable this month', ''],
    ['To invoice', fmtH(inv.reduce((n, s) => n + billable(s), 0)), `${pl(inv.length, 'session')}${amt(inv)}`, inv.length ? 'warn' : ''],
    ['Unpaid', fmtH(unpaid.reduce((n, s) => n + billable(s), 0)), `${pl(unpaid.length, 'session')}${amt(unpaid)}`, ''],
  ].map(([l, v, s, cls]) => `<div class="metric ${cls}"><div class="lbl">${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`).join('');

  // billing by client: hourly = invoice from logged time; retainer = usage against the monthly retainer, no invoicing
  const by = S.clients.map((c) => {
    const ss = S.sessions.filter((s) => s.client_id === c.id), hr = ss.filter((s) => !isRet(s)), rs = ss.filter(isRet);
    const inMonth = (s) => s.date.slice(0, 7) === ms.slice(0, 7);
    const used = rs.filter((s) => s.done_at && inMonth(s)).reduce((n, s) => n + billable(s), 0);
    const booked = rs.filter((s) => !s.done_at && inMonth(s)).reduce((n, s) => n + s.planned_min + s.prep_min + s.follow_min, 0);
    const ret = hasRet(c) || used > 0 || booked > 0;
    const toInv = hr.filter((s) => s.done_at && !s.invoiced_at), un = hr.filter((s) => s.invoiced_at && !s.paid_at);
    const trav = toInv.reduce((n, s) => n + (s.actual_travel_min ?? (s.travel ? s.travel_min * 2 : 0)), 0);
    return { c, ret, used, booked, toInv, un, h: toInv.reduce((n, s) => n + billable(s), 0), uh: un.reduce((n, s) => n + billable(s), 0), trav, show: ret || toInv.length || un.length };
  }).filter((r) => r.show);
  const retLine = (r) => {
    const cap = r.c.retainer_hours ? r.c.retainer_hours * 60 : null, pct = cap ? Math.round((r.used / cap) * 100) : null;
    const eff = r.c.retainer_amount && r.used ? ` · works out ${money(Math.round(r.c.retainer_amount / (r.used / 60)))}/h` : '';
    return `<div class="bill-line"><span>Retainer this month: <b>${fmtH(r.used)}</b>${cap ? ` of ${fmtH(cap)}` : ''} used${r.booked ? ` · ${fmtH(r.booked)} booked` : ''}${eff}</span></div>
      ${cap ? `<div class="progress ret-bar ${pct > 100 ? 'over' : ''}" style="--c:${pct > 100 ? 'var(--red)' : r.c.colour}"><i style="width:${Math.min(100, pct)}%"></i></div>${pct > 100 ? `<div class="bill-warn">Over the retainer by ${fmtH(r.used - cap)}. Worth a conversation.</div>` : ''}` : ''}`;
  };
  $('#billing').innerHTML = `<div class="panel-head"><h2>Billing</h2><div class="spacer"></div><span class="muted small">from logged time</span></div>
    <div class="bill">${by.length ? by.map((r) => `
      <div class="bill-row" style="--c:${r.c.colour}"><div class="bill-top"><span class="dot"></span><b>${esc(r.c.name)}</b><span class="bill-type">${esc(billLabel(r.c))}</span><button class="link-btn" data-a="editclient" data-id="${r.c.id}">Edit</button></div>
        ${r.ret ? retLine(r) : ''}
        ${r.toInv.length ? `<div class="bill-line"><span>To invoice: <b>${fmtH(r.h)}</b>${amount(r.h, r.c) ? ` = <b>${amount(r.h, r.c)}</b>` : ''} over ${r.toInv.length} session${r.toInv.length === 1 ? '' : 's'}${r.trav ? ` <span class="muted">+ ${fmtH(r.trav)} travel</span>` : ''}</span><button class="btn" data-a="invoiceclient" data-id="${r.c.id}">Mark invoiced</button></div>` : ''}
        ${r.un.length ? `<div class="bill-line"><span>Awaiting payment: <b>${fmtH(r.uh)}</b>${amount(r.uh, r.c) ? ` = <b>${amount(r.uh, r.c)}</b>` : ''}</span><button class="btn" data-a="paidclient" data-id="${r.c.id}">Mark paid</button></div>` : ''}
        ${!r.c.hourly_rate && (r.toInv.length || r.un.length) ? `<div class="bill-warn">No hourly rate set. <button class="link-btn" data-a="editclient" data-id="${r.c.id}">Set rate</button></div>` : ''}
      </div>`).join('') : '<div class="none" style="padding:0 16px 16px">Nothing to invoice. Logged sessions show up here.</div>'}</div>`;
}
function sessionCard(s) {
  const c = client(s.client_id), ty = stype(s.type_id), e = estSession(s.type_id, s.client_id);
  const g = sessionGroup(s);
  const right = s.done_at ? `<span class="due tick">took ${fmtH(s.actual_min)}</span>` : `<span class="due ${dueClass(s.date)}">${rel(s.date)}</span>`;
  return `
  <button class="audit-card ses-card ${S.sel === s.id ? 'sel' : ''}" style="--c:${c.colour}" data-a="opens" data-id="${s.id}">
    <div class="ac-top"><span class="co-badge">${esc(c.name)}</span><span class="ac-meta">${ty ? esc(ty.name) : 'Session'}</span></div>
    <div class="ac-next"><span class="name"><b>${esc(s.title)}</b></span>${right}</div>
    <div class="ac-foot"><span>${fmt(s.date, { weekday: 'short' })}${s.start_time ? ' · ' + hm(s.start_time) : ''} · ${fmtH(s.planned_min)}${s.travel ? ' · travel ' + fmtH(s.travel_min * 2) : ''}</span><span>${g === 'inv' ? 'to invoice' : g === 'paid' ? 'invoiced' : g === 'closed' ? (isRet(s) ? 'retainer' : 'paid') : e.min ? 'est ' + fmtH(e.min) : ''}</span></div>
  </button>`;
}

function renderSessionDrawer(el) {
  const s = S.sessions.find((x) => x.id === S.sel);
  document.body.classList.toggle('has-drawer', !!s);
  if (!s) { el.classList.remove('open'); syncScrollLock(); return; }
  const c = client(s.client_id), ty = stype(s.type_id), e = estSession(s.type_id, s.client_id);
  el.style.setProperty('--c', c.colour);
  const row = (l, v) => `<div class="kv"><span>${l}</span><b>${v}</b></div>`;
  el.innerHTML = `
    <div class="dr-head">
      <div><div class="sub">${esc(c.name)} · Consulting</div><h2>${esc(s.title)}</h2><div class="sub">${ty ? esc(ty.name) : 'Session'}${isFull(s) ? ' · full day block' : ''}</div></div>
      <button class="icon-btn" data-a="close" aria-label="Close">✕</button>
    </div>
    <div class="dr-body">
      <div class="kvs">
        ${row('When', `${fmtLong(s.date)}${s.start_time ? ' · ' + hm(s.start_time) : ''}`)}
        ${row('Planned', `${fmtH(s.planned_min)}${s.prep_min + s.follow_min ? ` + ${fmtH(s.prep_min + s.follow_min)} prep / write-up` : ''}`)}
        ${row('Travel', s.travel ? `${fmtH(s.travel_min)} each way` : 'None')}
        ${row('Estimate', esc(estLabel(e)))}
        ${s.done_at ? row('Actual', `${fmtH(s.actual_min)} session · ${fmtH(s.actual_extra_min)} prep / write-up · ${fmtH(s.actual_travel_min)} travel`) : ''}
        ${row('Billing', isRet(s) ? 'Covered by retainer' : c.hourly_rate ? `Hourly · ${money(c.hourly_rate)}/hour` : 'Hourly · no rate set')}
        ${s.done_at ? row('Billable', `${fmtH(billable(s))}${!isRet(s) && amount(billable(s), c) ? ' = ' + amount(billable(s), c) : ''}`) : ''}
      </div>
      ${s.done_at ? `
        <div class="done-box">Logged ${fmt(s.done_at.slice(0, 10))}${s.actual_min != null && e.min ? ` · took ${fmtH(s.actual_min)} vs est ${fmtH(e.min)}` : ''}</div>
        ${isRet(s) ? '<div class="steps"><h3>Billing</h3><div class="muted small">Covered by the retainer. No invoice needed.</div></div>' : `<div class="steps"><h3>Billing</h3>
          <div class="step ${s.invoiced_at ? 'is-done' : ''}"><button class="chk" data-a="sinv" data-id="${s.id}">${s.invoiced_at ? '✓' : ''}</button><div><div class="s-name">Invoiced</div><div class="s-sub">${s.invoiced_at ? fmt(s.invoiced_at.slice(0, 10)) : 'Tick when invoiced'}</div></div><div></div></div>
          <div class="step ${s.paid_at ? 'is-done' : ''}"><button class="chk" data-a="spaid" data-id="${s.id}">${s.paid_at ? '✓' : ''}</button><div><div class="s-name">Paid</div><div class="s-sub">${s.paid_at ? fmt(s.paid_at.slice(0, 10)) : 'Tick when paid'}</div></div><div></div></div>
        </div>`}` : `
        <div class="next-box">
          <div class="lbl">Log time</div>
          ${timeFields(s)}
          <button class="btn btn-green" data-a="sdone" data-id="${s.id}">✓ Mark done</button>
        </div>`}
      ${s.note ? `<div class="s-note" style="margin-top:12px">${esc(s.note)}</div>` : ''}
      <div class="dr-actions">
        <button class="btn" data-a="editsession" data-id="${s.id}">Edit</button>
        ${s.done_at ? `<button class="btn" data-a="sundo" data-id="${s.id}">Undo logged time</button>` : ''}
        <button class="btn btn-danger" data-a="delsession" data-id="${s.id}">Delete</button>
      </div>
    </div>`;
  el.classList.add('open');
  syncScrollLock();
}
const timeFields = (s) => `
  <div class="tf"><div class="field"><label>Session (hrs)</label><input type="number" step="0.25" min="0" id="t-ses" value="${toHrs(s.planned_min)}"></div>
  <div class="field"><label>Prep + write-up</label><input type="number" step="0.25" min="0" id="t-ext" value="${toHrs(s.prep_min + s.follow_min)}"></div>
  <div class="field"><label>Travel total</label><input type="number" step="0.25" min="0" id="t-trv" value="${toHrs(s.travel ? s.travel_min * 2 : 0)}"></div></div>`;

async function logSession(s, box = document) {
  const ses = toMin($('#t-ses', box).value), ext = toMin($('#t-ext', box).value) ?? 0, trv = toMin($('#t-trv', box).value) ?? 0;
  if (ses == null) return toast('Enter the session time', true);
  Object.assign(s, await db.update('sessions', s.id, { actual_min: ses, actual_extra_min: ext, actual_travel_min: trv, done_at: new Date().toISOString() }));
  closeModal(); refresh(); toast(`${s.title} logged · ${fmtH(ses + ext)} billable`);
}

function openLogModal(s) {
  modal(`<div class="modal-head"><h2>Log time · ${esc(s.title)}</h2><button class="icon-btn" data-a="closemodal" aria-label="Close">✕</button></div>
    <div class="modal-body"><p class="muted small" style="margin-top:0">${esc(client(s.client_id).name)} · ${fmtLong(s.date)}. Prefilled with what was planned.</p>${timeFields(s)}</div>
    <div class="modal-foot"><button class="btn" data-a="closemodal">Cancel</button><button class="btn btn-green" data-a="sdone" data-id="${s.id}">✓ Mark done</button></div>`);
}

// Audit task time: asked when ticking off from a list
function openTimeModal(x) {
  const a = S.audits.find((r) => r.id === x.audit_id), e = estFor(x);
  modal(`<div class="modal-head"><h2>${esc(x.name)}</h2><button class="icon-btn" data-a="closemodal" aria-label="Close">✕</button></div>
    <div class="modal-body"><div class="field"><label>${e.days > 1 ? `Total time over ${e.days} days (hours)` : 'Time taken (hours)'}</label><input type="number" step="0.25" min="0" id="donetime-modal" data-donetime placeholder="${e.min ? toHrs(e.min) : 'e.g. 1.5'}"></div>
    <p class="muted small">${esc(a.audit_no)} · ${esc(estLabel(e))}</p></div>
    <div class="modal-foot"><button class="btn" data-a="skipdone" data-id="${x.id}">Skip time</button><button class="btn btn-green" data-a="done" data-id="${x.id}">✓ Mark done</button></div>`);
}

/* ---------- One-off (v2.5): add hours lost to the "Time taken" bug. Remove once the HOURS-BACKFILL-COMPLETE feedback row exists. ---------- */
const BF_KEY = 'mg_backfill_done', BF_MARK = 'HOURS-BACKFILL-COMPLETE';
const bfHandled = () => { try { return JSON.parse(localStorage.getItem(BF_KEY)) || {}; } catch { return {}; } }; // { action id: minutes added, or null if not needed }
const bfRows = () => { const h = bfHandled(); return S.actions.filter((x) => x.kind === 'dated' && x.done_at && x.time_min == null && !(x.id in h)).sort((a, b) => a.done_at.localeCompare(b.done_at)); };
async function startBackfill() {
  if (db.DEMO || $('#modal-root').innerHTML || S.feedback.some((f) => f.body.startsWith(BF_MARK))) return;
  if (bfRows().length) return openBackfill();
  // Everything was handled last time but the completion row didn't save: try it again.
  if (Object.keys(bfHandled()).length) try { await finishBackfill(); } catch (e) { console.error(e); }
}
async function finishBackfill() {
  const v = Object.values(bfHandled()), added = v.filter((m) => m != null), skipped = v.length - added.length;
  const summary = `${added.length} hours added (${toHrs(added.reduce((n, m) => n + m, 0))} h total), ${skipped} not needed`;
  const [row] = await db.insert('feedback', { body: `${BF_MARK}: ${summary}`, area: 'System', kind: 'Change', priority: 'Low', author: 'System', status: 'implemented' });
  S.feedback.push(row); localStorage.removeItem(BF_KEY);
}
function openBackfill() {
  const rows = bfRows();
  modal(`<div class="modal-head"><h2>Add missing hours</h2><button class="icon-btn" data-a="closemodal" aria-label="Remind me later">✕</button></div>
    <div class="modal-body"><p class="bf-intro">A bug stopped hours saving when you ticked an action from the list. It's fixed now. These actions were marked done without hours. Add the time each took so your estimates and totals are right, or tap Not needed if no time was spent.</p>
    ${rows.map((x) => { const a = S.audits.find((r) => r.id === x.audit_id), c = co(a?.company_id); return `<div class="bf-row" data-bf="${x.id}">
      <div class="bf-txt"><b>${esc(x.name)}</b><span class="muted small"><span class="co-badge" style="--c:${c.colour}">${esc(c.code)}</span> ${esc(a?.audit_no)} · Done ${fmt(x.done_at.slice(0, 10))}</span></div>
      <input type="number" step="0.25" min="0" inputmode="decimal" placeholder="Hours" aria-label="Hours for ${esc(x.name)}, audit ${esc(a?.audit_no)}">
      <button type="button" class="opt" aria-pressed="false">Not needed</button></div>`; }).join('')}
    <div class="form-err" id="bf-err"></div></div>
    <div class="modal-foot"><button class="btn" data-a="closemodal">Remind me later</button><button class="btn btn-green" id="bf-save">Save</button></div>`);
  document.querySelectorAll('.bf-row').forEach((r) => {
    const inp = $('input', r), b = $('.opt', r);
    const set = (on) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); };
    b.onclick = () => { set(!b.classList.contains('on')); inp.value = ''; };
    inp.oninput = () => set(false);
  });
  $('#bf-save').onclick = saveBackfill;
}
async function saveBackfill() {
  const err = $('#bf-err'), btn = $('#bf-save'); err.textContent = '';
  const picks = [...document.querySelectorAll('.bf-row')].map((r) => ({ id: r.dataset.bf, na: $('.opt', r).classList.contains('on'), inp: $('input', r) }));
  const bad = picks.find((p) => !p.na && (p.inp.validity.badInput || toMin(p.inp.value) < 0));
  if (bad) { err.textContent = 'Hours need to be a number, e.g. 1.5.'; return bad.inp.focus(); }
  const todo = picks.filter((p) => p.na || toMin(p.inp.value) != null);
  if (!todo.length) return (err.textContent = 'Add hours or tap Not needed on at least one action.');
  btn.disabled = true;
  try {
    for (const p of todo) {
      const x = S.actions.find((r) => r.id === p.id), m = p.na ? null : toMin(p.inp.value);
      Object.assign(x, await db.update('actions', x.id, { time_min: m, time_skipped: p.na }));
      localStorage.setItem(BF_KEY, JSON.stringify({ ...bfHandled(), [x.id]: m }));
    }
    const left = bfRows().length;
    if (!left) await finishBackfill();
    refresh();
    if (left) { openBackfill(); toast(`Saved. ${left} still to go`); } else { closeModal(); toast('All hours up to date. Thanks!'); }
  } catch (ex) { err.textContent = `Couldn't save: ${ex.message}`; btn.disabled = false; }
}

function openNewSession(existing) {
  const s = existing || {};
  const f = {
    client_id: s.client_id || (S.cfilter !== 'all' ? S.cfilter : S.clients[0]?.id) || null,
    type_id: s.type_id ?? S.session_types[0]?.id ?? null,
    title: s.title || '', date: s.date || today(), start_time: hm(s.start_time) || '09:00',
    planned: s.planned_min != null ? toHrs(s.planned_min) : '', prep: toHrs(s.prep_min ?? 0), follow: toHrs(s.follow_min ?? 0),
    travel: !!s.travel, travel_h: toHrs(s.travel_min ?? 0), full: existing ? isFull(s) : !!stype(s.type_id ?? S.session_types[0]?.id)?.full_day, note: s.note || '', billing: s.billing || null, touchedBill: !!existing, newClient: '', touchedLen: s.planned_min != null, touchedTitle: !!s.title,
  };
  const opt = (k, v, label, extra = '') => `<button type="button" class="opt ${f[k] === v ? 'on' : ''}" data-opt="${k}" data-v="${v}" ${extra}>${label}</button>`;
  const draw = () => {
    const e = f.client_id && f.type_id ? estSession(f.type_id, f.client_id) : { min: null };
    if (!f.touchedLen && e.min) f.planned = toHrs(e.min);
    if (!f.touchedBill) f.billing = f.client_id && f.client_id !== '__new' ? defaultBilling(f.client_id, f.type_id) : 'hourly';
    const ty = stype(f.type_id);
    if (!f.touchedTitle && ty) f.title = ty.name;
    modal(`
    <div class="modal-head"><h2>${existing ? 'Edit session' : 'New consulting session'}</h2><button class="icon-btn" data-a="closemodal" aria-label="Close">✕</button></div>
    <form id="nsf"><div class="modal-body"><div class="grid2">
      <div class="field full"><label>Client</label><div class="opts">${S.clients.map((c) => opt('client_id', c.id, esc(c.name), `style="--c:${c.colour}"`)).join('')}${opt('client_id', '__new', '+ New client')}</div>
        ${f.client_id === '__new' ? `<input id="ns-newc" placeholder="Client name" value="${esc(f.newClient)}" style="margin-top:6px">` : ''}</div>
      <div class="field full"><label>Session type</label><div class="opts">${S.session_types.map((t) => opt('type_id', t.id, esc(t.name))).join('')}</div></div>
      <div class="field full"><label>Name <span class="muted">(free text)</span></label><input id="ns-title" required maxlength="80" value="${esc(f.title)}"></div>
      <div class="field"><label>Date</label><input id="ns-date" type="date" required value="${f.date}"></div>
      <div class="field"><label>Start time</label><input id="ns-time" type="time" value="${f.start_time}"></div>
      <div class="field"><label>Length (hours)</label><input id="ns-len" type="number" step="0.25" min="0.25" required value="${f.planned}"><div class="muted small">${f.client_id && f.client_id !== '__new' && f.type_id ? esc(estLabel(e)) : ''}</div></div>
      <div class="field"><label>Prep (hours)</label><input id="ns-prep" type="number" step="0.25" min="0" value="${f.prep}"></div>
      <div class="field"><label>Follow-up / write-up (hours)</label><input id="ns-follow" type="number" step="0.25" min="0" value="${f.follow}"></div>
      <div class="field"><label>Full day block out?</label><div class="opts">${stype(f.type_id)?.full_day ? '<button type="button" class="opt on" disabled>Yes, always for this type</button>' : opt('full', true, 'Yes') + opt('full', false, 'No')}</div></div>
      <div class="field"><label>Travel required?</label><div class="opts">${opt('travel', true, 'Yes')}${opt('travel', false, 'No')}</div></div>
      <div class="field full"><label>Billing</label><div class="opts">${opt('billing', 'hourly', 'Hourly')}${opt('billing', 'retainer', 'Covered by retainer')}</div>
        <div class="muted small">${f.billing === 'retainer' ? 'No extra charge and no invoice step. Time still counts toward the retainer hours.' : 'Logged time goes to To invoice.'}</div></div>
      ${f.travel ? `<div class="field"><label>Travel each way (hours)</label><input id="ns-trv" type="number" step="0.25" min="0" value="${f.travel_h}"></div>` : ''}
      <div class="field full"><label>Notes</label><textarea id="ns-note" rows="2">${esc(f.note)}</textarea></div>
    </div>
    <div class="preview" id="ns-warn"></div>
    <div class="form-err" id="ns-err"></div></div>
    <div class="modal-foot"><button type="button" class="btn" data-a="closemodal">Cancel</button><button class="btn btn-green" type="submit">${existing ? 'Save' : 'Add session'}</button></div></form>`);
    const sync = () => {
      f.title = $('#ns-title').value; f.date = $('#ns-date').value; f.start_time = $('#ns-time').value;
      f.planned = $('#ns-len').value; f.prep = $('#ns-prep').value; f.follow = $('#ns-follow').value; f.note = $('#ns-note').value;
      if ($('#ns-trv')) f.travel_h = $('#ns-trv').value;
      if ($('#ns-newc')) f.newClient = $('#ns-newc').value;
      warn();
    };
    const mins = () => (toMin(f.planned) || 0) + (toMin(f.prep) || 0) + (toMin(f.follow) || 0) + (f.travel ? (toMin(f.travel_h) || 0) * 2 : 0);
    const warn = () => {
      if (!f.date) return ($('#ns-warn').innerHTML = '');
      const full = f.full || !!stype(f.type_id)?.full_day;
      const extra = [{ d: f.date, min: full ? 0 : mins(), k: 's', full }];
      const minus = existing ? [{ d: existing.date, min: -(isFull(existing) ? 0 : sessionMin(existing)), k: 's' }] : [];
      $('#ns-warn').innerHTML = `<div style="font-weight:700;margin-bottom:4px">${full ? 'Full day' : fmtH(mins()) + ' total incl. prep, write-up and travel'}</div>` + loadWarning([...extra, ...minus]);
    };
    ['#ns-title', '#ns-date', '#ns-time', '#ns-len', '#ns-prep', '#ns-follow', '#ns-note', '#ns-trv', '#ns-newc'].forEach((q) => $(q)?.addEventListener('input', sync));
    $('#ns-title').addEventListener('input', () => (f.touchedTitle = true));
    $('#ns-len').addEventListener('input', () => (f.touchedLen = true));
    $('#nsf').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-opt]'); if (!b) return;
      sync(); const k = b.dataset.opt; if (k === 'billing') f.touchedBill = true; f[k] = k === 'travel' || k === 'full' ? b.dataset.v === 'true' : b.dataset.v;
      if (k === 'type_id') f.full = !!stype(f.type_id)?.full_day || (f.full && !stype(f.type_id)?.full_day && existing ? f.full : false);
      draw();
      if (k === 'client_id' && f.client_id === '__new') $('#ns-newc')?.focus();
    });
    $('#nsf').onsubmit = async (ev) => {
      ev.preventDefault(); sync();
      const err = $('#ns-err'), btn = ev.target.querySelector('[type=submit]');
      if (!f.client_id) return (err.textContent = 'Pick or add a client.');
      if (f.client_id === '__new' && !f.newClient.trim()) return (err.textContent = 'Enter the new client\'s name.');
      if (!toMin(f.planned)) return (err.textContent = 'Enter the session length.');
      btn.disabled = true;
      try {
        if (f.client_id === '__new') {
          const colour = PALETTE.find((p) => !S.clients.some((c) => c.colour.toLowerCase() === p.toLowerCase())) || PALETTE[S.clients.length % PALETTE.length];
          const [c] = await db.insert('clients', { name: f.newClient.trim(), colour, sort: S.clients.length + 1 });
          S.clients.push(c); f.client_id = c.id;
        }
        const row = { client_id: f.client_id, type_id: f.type_id || null, title: f.title.trim() || 'Session', date: f.date, start_time: f.start_time || null,
          planned_min: toMin(f.planned), prep_min: toMin(f.prep) || 0, follow_min: toMin(f.follow) || 0, travel: f.travel, travel_min: f.travel ? toMin(f.travel_h) || 0 : 0, full_day: f.full || !!stype(f.type_id)?.full_day, billing: f.billing || 'hourly', note: f.note.trim() || null };
        if (existing) Object.assign(existing, await db.update('sessions', existing.id, row));
        else { const [n] = await db.insert('sessions', row); S.sessions.push(n); S.sel = n.id; S.selType = 'session'; }
        closeModal();
        if (!existing && S.view !== 'consult' && S.view !== 'overview') { S.view = 'consult'; renderView(); }
        refresh(); toast(existing ? 'Session saved' : `${row.title} booked`);
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    };
    warn();
  };
  draw();
}

function openNewChooser() {
  modal(`<div class="modal-head"><h2>Add</h2><button class="icon-btn" data-a="closemodal" aria-label="Close">✕</button></div>
    <div class="modal-body"><div class="choose">
      <button class="choose-b" data-a="newaudit"><b>Audit</b><span>Stage 1 and Stage 2 with the deadline template</span></button>
      <button class="choose-b" data-a="newsession"><b>Consulting session</b><span>Meeting, site visit or education session</span></button>
    </div></div>`);
}

/* ---------- Settings: clients, session types, capacity ---------- */
function consultSettingsHTML() {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], dh = dayHours();
  const upcoming = S.leave_days.filter((l) => l.date >= today()).sort((a, b) => a.date.localeCompare(b.date));
  return `
  <div class="panel"><div class="panel-head"><h2>Capacity</h2><div class="spacer"></div><span class="muted small">${dh.reduce((n, h) => n + Number(h), 0)}h a week</span></div>
    <div class="cap-grid">${days.map((d, i) => `<div class="field"><label>${d}</label><input type="number" min="0" max="24" step="0.5" data-cap="${i}" value="${dh[i]}"></div>`).join('')}</div>
    <div class="co-foot"><button class="btn btn-green" data-a="savecap">Save hours</button><span class="muted small">Green under 80%, amber 80 to 100%, red over. Audit and on-site days count as a full day.</span></div>
    <div class="role-list" style="padding-bottom:12px"><div class="muted small" style="padding-top:4px">Days off (add them by tapping a day on the calendar)</div>
      ${upcoming.length ? upcoming.map((l) => `<div class="role-row"><span class="role-name">${fmtLong(l.date)}</span><button class="icon-btn btn-danger" style="width:28px;height:28px" data-a="leave" data-d="${l.date}" aria-label="Remove day off">✕</button></div>`).join('') : '<div class="muted small">None booked.</div>'}
    </div>
  </div>
  <div class="panel"><div class="panel-head"><h2>Consulting clients</h2></div>
    <div class="role-list">${S.clients.map((c) => `
      <div class="role-row"><input type="color" value="${esc(c.colour)}" data-cl-colour="${c.id}" aria-label="Colour for ${esc(c.name)}"><span class="role-name">${esc(c.name)}<span class="muted small" style="font-weight:400;margin-left:8px">${esc(billLabel(c))}</span></span>
        <button class="btn" style="padding:5px 10px" data-a="editclient" data-id="${c.id}">Edit</button>
        ${S.sessions.some((s) => s.client_id === c.id) ? '<span class="muted small">Has sessions</span>' : `<button class="icon-btn btn-danger" style="width:28px;height:28px" data-a="delclient" data-id="${c.id}" aria-label="Remove ${esc(c.name)}">✕</button>`}</div>`).join('') || '<div class="muted small">No clients yet.</div>'}
    </div>
    <div class="co-foot"><button class="btn" data-a="addclient">+ Add client</button></div>
  </div>
  <div class="panel"><div class="panel-head"><h2>Session types</h2><div class="spacer"></div><span class="muted small">Starting guess is used until 3 sessions of that type are logged per client</span></div>
    <div class="role-list">${S.session_types.map((t) => `
      <div class="role-row st-row"><span class="role-name">${esc(t.name)}</span>
        <label class="small muted">Guess (h) <input type="number" step="0.25" min="0" data-st-est="${t.id}" value="${toHrs(t.default_min)}"></label>
        <label class="small muted"><input type="checkbox" data-st-full="${t.id}" ${t.full_day ? 'checked' : ''}> Full day</label>
        ${S.sessions.some((s) => s.type_id === t.id) ? '<span class="muted small">In use</span>' : `<button class="icon-btn btn-danger" style="width:28px;height:28px" data-a="delstype" data-id="${t.id}" aria-label="Remove ${esc(t.name)}">✕</button>`}</div>`).join('')}
    </div>
    <div class="co-foot"><button class="btn" data-a="addstype">+ Add session type</button></div>
  </div>`;
}
function openClientModal(c) {
  const f = { name: c?.name || '', colour: c?.colour || PALETTE.find((p) => !S.clients.some((x) => x.colour.toLowerCase() === p.toLowerCase())) || PALETTE[0],
    rate: c?.hourly_rate ?? '', ret: c?.retainer_amount ?? '', retH: c?.retainer_hours ?? '' };
  const draw = () => {
    modal(`<div class="modal-head"><h2>${c ? 'Edit client' : 'New client'}</h2><button class="icon-btn" data-a="closemodal" aria-label="Close">✕</button></div>
    <form id="clf"><div class="modal-body"><div class="grid2">
      <div class="field"><label>Client name</label><input id="cl-name" required maxlength="60" value="${esc(f.name)}"></div>
      <div class="field"><label>Colour</label><input id="cl-colour" type="color" value="${esc(f.colour)}"></div>
      <div class="field"><label>Hourly rate ($, ex GST)</label><input id="cl-rate" type="number" min="0" step="0.01" value="${esc(f.rate)}"></div>
      <div class="field"></div>
      <div class="field"><label>Retainer per month ($) <span class="muted">(optional)</span></label><input id="cl-ret" type="number" min="0" step="0.01" value="${esc(f.ret)}"></div>
      <div class="field"><label>Hours included per month <span class="muted">(optional)</span></label><input id="cl-reth" type="number" min="0" step="0.5" value="${esc(f.retH)}"></div>
      <div class="field full muted small">Each session is marked Hourly or Covered by retainer when it's booked. Hourly sessions go to To invoice at this rate. Retainer sessions have no invoice step and count toward the monthly hours.</div>
    </div><div class="form-err" id="cl-err"></div></div>
    <div class="modal-foot"><button type="button" class="btn" data-a="closemodal">Cancel</button><button class="btn btn-green" type="submit">${c ? 'Save' : 'Add client'}</button></div></form>`);
    const sync = () => { f.name = $('#cl-name').value; f.colour = $('#cl-colour').value; f.rate = $('#cl-rate').value; f.ret = $('#cl-ret').value; f.retH = $('#cl-reth').value; };
    $('#clf').onsubmit = async (e) => {
      e.preventDefault(); sync();
      const num = (v) => (v === '' || v == null ? null : Number(v));
      const row = { name: f.name.trim(), colour: f.colour, hourly_rate: num(f.rate), retainer_amount: num(f.ret), retainer_hours: num(f.retH) };
      try {
        if (c) Object.assign(c, await db.update('clients', c.id, row));
        else { const [n] = await db.insert('clients', { ...row, sort: S.clients.length + 1 }); S.clients.push(n); }
        closeModal(); refresh(); toast(c ? 'Client saved' : `${row.name} added`);
      } catch (ex) { $('#cl-err').textContent = ex.message; }
    };
  };
  draw();
}

function openAddNamed(title, label, onSave) {
  modal(`<div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-a="closemodal" aria-label="Close">✕</button></div>
    <form id="nnf"><div class="modal-body"><div class="field"><label>${esc(label)}</label><input id="nn-name" required maxlength="60"></div><div class="form-err" id="nn-err"></div></div>
    <div class="modal-foot"><button type="button" class="btn" data-a="closemodal">Cancel</button><button class="btn btn-green" type="submit">Add</button></div></form>`);
  $('#nnf').onsubmit = async (e) => { e.preventDefault(); try { await onSave($('#nn-name').value.trim()); closeModal(); renderView(); } catch (ex) { $('#nn-err').textContent = ex.message; } };
}

boot();
