// Mark Gobby · Audit Dashboard
import * as db from './store.js';

/* ================= Constants & defaults ================= */
const DEFAULT_ROLES = [{ code: 'L', name: 'Lead', sort: 1 }, { code: 'S', name: 'Support', sort: 2 }, { code: 'TR', name: 'Tech Reviewer', sort: 3 }];
let ROLES = Object.fromEntries(DEFAULT_ROLES.map((r) => [r.code, r.name])); // rebuilt from the roles table on load
const roleName = (k) => ROLES[k] || k;
const syncRoles = () => { S.roles.sort((a, b) => a.sort - b.sort); ROLES = Object.fromEntries(S.roles.map((r) => [r.code, r.name])); };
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
  companies: [], templates: [], audits: [], actions: [], roles: [], audit_types: [],
  view: 'dashboard', sel: null, filter: 'all', q: '', archQ: '',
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
    if (!d.companies.length) { await seed(); d = await db.loadAll(); }
    Object.assign(S, d);
    syncRoles(); syncTypes();
    S.companies.sort((a, b) => a.sort - b.sort);
    applyCompanyColours();
    renderShell();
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

/* ================= Shell ================= */
function renderShell() {
  app.innerHTML = `
  <header class="top">
    <div class="brand"><img src="assets/mark.png" alt=""><div class="brand-text"><b>MARK GOBBY</b><span>Audit Dashboard</span></div></div>
    <nav class="nav">
      ${[['dashboard', 'Dashboard'], ['archive', 'Archive'], ['settings', 'Settings']].map(([v, l]) => `<button data-a="view" data-v="${v}" class="${S.view === v ? 'on' : ''}">${l}</button>`).join('')}
    </nav>
    <div class="spacer"></div>
    ${db.DEMO ? '<span class="demo-pill">DEMO</span>' : ''}
    <button class="btn-primary new-btn" data-a="new">+ New audit</button>
    <button class="signout" data-a="signout">Sign out</button>
  </header>
  <main id="view"></main>
  <aside class="drawer" id="drawer" aria-label="Audit detail"></aside>
  <button class="fab" data-a="new" aria-label="New audit">+</button>`;
  renderView();
  renderDrawer();
}

function renderView() {
  document.querySelectorAll('.nav button').forEach((b) => b.classList.toggle('on', b.dataset.v === S.view));
  const v = $('#view');
  if (S.view === 'dashboard') v.innerHTML = dashboardHTML();
  else if (S.view === 'archive') v.innerHTML = archiveHTML();
  else v.innerHTML = settingsHTML();
  if (S.view === 'dashboard') { renderList(); renderMetrics(); renderCharts(); renderCalendar(); }
}

function refresh() { // re-render data-driven parts without losing view state
  if (S.view === 'dashboard') { renderList(); renderMetrics(); renderCharts(); renderCalendar(); }
  else if (S.view === 'archive') $('#view').innerHTML = archiveHTML();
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
  const el = e.target.closest?.('[data-tip]');
  if (!el) { tip.style.opacity = 0; return; }
  tip.textContent = el.dataset.tip; tip.style.opacity = 1;
  const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8);
  tip.style.transform = `translate(${x}px, ${e.clientY + 14}px)`;
});

/* ================= Calendar ================= */
const RANGES = [['W', 'Week'], ['1M', '1M'], ['3M', '3M'], ['6M', '6M'], ['12M', '12M']];

function calEvents() {
  const ids = new Map(activeAudits().map((a) => [a.id, a]));
  const map = {};
  S.actions.forEach((x) => {
    if (!x.due_date || !ids.has(x.audit_id)) return;
    if (S.filter !== 'all' && ids.get(x.audit_id).company_id !== S.filter) return;
    (map[x.due_date] ||= []).push({ x, a: ids.get(x.audit_id) });
  });
  Object.values(map).forEach((l) => l.sort((p, q) => (isS2(q.x) - isS2(p.x)) || (!!p.x.done_at - !!q.x.done_at)));
  return map;
}

// Stage 2 audit days (start to end): highlighted bright yellow across every calendar view
const isS2 = (x) => x.kind === 'dated' && x.anchor === 'S2' && Number(x.offset_days) === 0;
let S2DAYS = new Set();
function s2Days() {
  const set = new Set();
  activeAudits().filter((a) => S.filter === 'all' || a.company_id === S.filter).forEach((a) => {
    for (let d = a.stage2, end = a.stage2_end || a.stage2, n = 0; d <= end && n < 60; d = addDays(d, 1), n++) set.add(d);
  });
  return set;
}
const s2Day = (d) => (S2DAYS.has(d) ? 's2' : '');

function evHTML({ x, a }) {
  const c = co(a.company_id);
  const over = !x.done_at && x.due_date < today();
  return `<button class="ev ${x.done_at ? 'done' : ''} ${over ? 'over' : ''} ${isS2(x) ? 's2' : ''}" style="--c:${c.colour}" data-a="open" data-id="${a.id}" title="${esc(c.code)} ${esc(a.audit_no)} · ${esc(x.name)}"><b>${esc(c.code)}</b><span class="ev-no"> ${esc(a.audit_no)}</span> · ${esc(x.name)}</button>`;
}

function renderCalendar() {
  const el = $('#cal'); if (!el) return;
  const { range, offset } = S.cal;
  const t = today(), ev = calEvents();
  S2DAYS = s2Days();
  let body = '', title = '';

  if (range === 'W') {
    const start = addDays(t, offset * 7);
    title = `${fmt(start)} – ${fmt(addDays(start, 6), { year: 'numeric' })}`;
    body = `<div class="week">${[...Array(7)].map((_, i) => {
      const d = addDays(start, i);
      return `<div class="wday ${d === t ? 'today' : ''} ${s2Day(d)}"><div class="dh">${fmt(d, { weekday: 'short', day: undefined, month: undefined })}<b>${toD(d).getUTCDate()}</b></div>${(ev[d] || []).map(evHTML).join('') || ''}</div>`;
    }).join('')}</div>`;
  } else if (range === '1M') {
    const ms = addMonths(monthStart(t), offset);
    title = fmt(ms, { day: undefined, month: 'long', year: 'numeric' });
    const gridStart = mondayOf(ms);
    const weeks = Math.ceil((diff(addMonths(ms, 1), gridStart)) / 7);
    let cells = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="dow">${d}</div>`).join('');
    for (let i = 0; i < weeks * 7; i++) {
      const d = addDays(gridStart, i), list = ev[d] || [];
      cells += `<div class="mday ${d.slice(0, 7) !== ms.slice(0, 7) ? 'out' : ''} ${d === t ? 'today' : ''} ${s2Day(d)}"><span class="n">${toD(d).getUTCDate()}</span>${list.slice(0, 2).map(evHTML).join('')}${list.length > 2 ? `<button class="more" data-a="pick" data-d="${d}">+${list.length - 2} more</button>` : ''}</div>`;
    }
    body = `<div class="month" style="grid-template-rows:auto repeat(${weeks},minmax(0,1fr))">${cells}</div>`;
  } else {
    const n = parseInt(range, 10);
    const first = addMonths(monthStart(t), offset * n);
    title = `${fmt(first, { day: undefined, month: 'short', year: 'numeric' })} – ${fmt(addMonths(first, n - 1), { day: undefined, month: 'short', year: 'numeric' })}`;
    body = `<div class="months">${[...Array(n)].map((_, m) => miniMonth(addMonths(first, m), ev)).join('')}</div>`;
  }

  el.innerHTML = `
    <div class="panel-head">
      <h2>Calendar</h2>
      <div class="seg">${RANGES.map(([k, l]) => `<button class="${range === k ? 'on' : ''}" data-a="range" data-v="${k}">${l}</button>`).join('')}</div>
      <div class="spacer"></div>
      <span class="cal-title">${title}</span>
      <button class="icon-btn" data-a="calnav" data-v="-1" aria-label="Previous">‹</button>
      <button class="btn" data-a="calnav" data-v="0">Today</button>
      <button class="icon-btn" data-a="calnav" data-v="1" aria-label="Next">›</button>
    </div>
    <div class="cal-body">${body}</div>`;
}

function miniMonth(ms, ev) {
  const lead = (toD(ms).getUTCDay() + 6) % 7, days = diff(addMonths(ms, 1), ms), t = today();
  let cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<div class="dow">${d}</div>`).join('');
  cells += '<span class="md blank"></span>'.repeat(lead);
  for (let i = 0; i < days; i++) {
    const d = addDays(ms, i), list = (ev[d] || []).filter((e) => !e.x.done_at);
    cells += `<button class="md ${list.length ? 'has' : ''} ${s2Day(d)} ${d === t ? 'today' : ''} ${S.cal.pick === d ? 'pick' : ''}" ${ev[d] ? `data-a="pick" data-d="${d}"` : 'tabindex="-1"'}>${i + 1}${list.length ? `<span class="dots">${list.slice(0, 4).map((e) => `<i style="--c:${colourOf(e.a.company_id)}"></i>`).join('')}</span>` : ''}</button>`;
  }
  return `<div class="mini"><h4>${fmt(ms, { day: undefined, month: 'long', year: 'numeric' })}</h4><div class="mini-grid">${cells}</div></div>`;
}

// Floating popover listing a day's actions, anchored to the clicked day
function openDayPop(d, anchor) {
  closeDayPop();
  const list = calEvents()[d]; if (!list) return;
  const pop = document.createElement('div');
  pop.id = 'daypop'; pop.setAttribute('role', 'dialog');
  pop.innerHTML = `<div class="dp-head"><b>${fmtLong(d)}</b><button class="icon-btn" data-a="closepop" aria-label="Close">✕</button></div>${list.map(evHTML).join('')}`;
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
          <textarea id="donenote" placeholder="Optional note…"></textarea>
          <button class="btn btn-green" data-a="done" data-id="${current.id}">✓ Mark done</button>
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
      <div><div class="s-name">${esc(x.name)}</div><div class="s-sub">${isDone ? `Done ${fmt(x.done_at.slice(0, 10))}` : src}</div>${x.note ? `<div class="s-note">${esc(x.note)}</div>` : ''}</div>
      <div>${date}</div>
    </div>`;
}

/* ================= Archive ================= */
function archiveHTML() {
  const q = S.archQ.trim().toLowerCase();
  const rows = S.audits.filter((a) => a.archived_at && (!q || a.audit_no.toLowerCase().includes(q))).sort((a, b) => b.archived_at.localeCompare(a.archived_at));
  return `
  <div class="page">
    <h1>Archive</h1><p class="muted">Audits move here automatically once every action is ticked off.</p>
    <div class="panel">
      <div class="panel-head"><input class="search" style="margin:0;flex:1;max-width:320px" id="archsearch" type="search" placeholder="Search audit number…" value="${esc(S.archQ)}"><div class="spacer"></div><span class="muted small">${rows.length} archived</span></div>
      ${rows.length ? `<div style="overflow-x:auto"><table class="arch-table"><thead><tr><th>Audit</th><th>Type</th><th class="hide-sm">Role</th><th class="hide-sm">Stage 1</th><th class="hide-sm">Stage 2</th><th>Archived</th><th></th></tr></thead><tbody>
        ${rows.map((a) => { const c = co(a.company_id); return `<tr><td><span class="co-badge" style="--c:${c.colour}">${esc(c.code)}</span> <b>${esc(a.audit_no)}</b></td><td>${esc(a.audit_type)}</td><td class="hide-sm">${esc(roleName(a.role))}</td><td class="hide-sm">${fmt(a.stage1, { year: 'numeric' })}</td><td class="hide-sm">${s2Label(a, { year: 'numeric' })}</td><td>${fmt(a.archived_at.slice(0, 10), { year: 'numeric' })}</td><td style="text-align:right;white-space:nowrap"><button class="btn" data-a="open" data-id="${a.id}">View</button> <button class="btn" data-a="restore" data-id="${a.id}">Restore</button></td></tr>`; }).join('')}
      </tbody></table></div>` : `<div class="empty"><h3>Nothing archived yet</h3><p>Finished audits will land here.</p></div>`}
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
    <h1>Settings</h1>
    <p class="muted">Each company has its own deadline template. Changes apply to audits added from now on; existing audits keep their dates.</p>
    ${S.companies.map(companyCard).join('')}
    <div class="add-co"><button class="btn btn-green" data-a="addco">+ Add company</button></div>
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
      <thead><tr><th></th><th>Action</th><th>Type</th><th>From</th><th>Days</th><th>Done by</th><th class="when">Lands</th><th></th></tr></thead>
      <tbody>${d.rows.map((r, idx) => `
        <tr data-row="${idx}">
          <td style="white-space:nowrap"><button class="icon-btn" style="width:26px;height:26px" data-a="tplmove" data-v="-1" ${idx === 0 ? 'disabled' : ''} aria-label="Move up">↑</button> <button class="icon-btn" style="width:26px;height:26px" data-a="tplmove" data-v="1" ${idx === d.rows.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button></td>
          <td><input type="text" data-r="name" value="${esc(r.name)}"></td>
          <td><select data-r="kind"><option value="dated" ${r.kind === 'dated' ? 'selected' : ''}>Dated</option><option value="tick" ${r.kind === 'tick' ? 'selected' : ''}>Tick only</option></select></td>
          <td>${r.kind === 'dated' ? `<select data-r="anchor"><option value="S1" ${r.anchor === 'S1' ? 'selected' : ''}>Stage 1</option><option value="S2" ${r.anchor === 'S2' ? 'selected' : ''}>Stage 2</option></select>` : '<span class="muted">–</span>'}</td>
          <td>${r.kind === 'dated' ? `<input type="number" data-r="offset_days" value="${r.offset_days}">` : ''}</td>
          <td><div class="roles">${Object.keys(ROLES).map((k) => `<button class="role-t ${r.roles.includes(k) ? 'on' : ''}" data-a="tplrole" data-v="${k}" title="${esc(ROLES[k])}">${esc(k)}</button>`).join('')}</div></td>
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
    const row = { name: r.name.trim(), kind: r.kind, anchor: r.anchor || 'S1', offset_days: Number(r.offset_days) || 0, roles: r.roles, sort: i + 1 };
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
      p.innerHTML = `<div style="font-weight:700;margin-bottom:4px">${rows.length} actions will be created</div>` + rows.sort(actionOrder).map((r) => `<div class="row"><span>${esc(r.name)}</span><span class="muted">${r.due_date ? fmt(r.due_date, { weekday: 'short' }) : 'tick'}</span></div>`).join('');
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
async function setDone(actionId, done, note) {
  const x = S.actions.find((r) => r.id === actionId); if (!x) return;
  const patch = { done_at: done ? new Date().toISOString() : null };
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
document.addEventListener('click', async (e) => {
  if (!e.target.closest('#daypop') && !e.target.closest('[data-a=pick]')) closeDayPop();
  const el = e.target.closest('[data-a]'); if (!el) return;
  if (el.closest('#daypop') && el.dataset.a === 'open') closeDayPop();
  const a = el.dataset.a, id = el.dataset.id, v = el.dataset.v;
  const sel = () => S.audits.find((x) => x.id === S.sel);
  try {
    switch (a) {
      case 'view': S.view = v; S.edit = {}; if (v === 'settings') { S.sel = null; renderDrawer(); } renderView(); window.scrollTo(0, 0); break;
      case 'new': openNewAudit(); break;
      case 'signout': await db.signOut(); location.reload(); break;
      case 'filter': S.filter = v; renderView(); break;
      case 'open': S.sel = id; S.editingDate = null; renderDrawer(); if (S.view === 'dashboard') renderList(); break;
      case 'close': S.sel = null; renderDrawer(); if (S.view === 'dashboard') renderList(); break;
      case 'range': S.cal.range = v; S.cal.offset = 0; closeDayPop(); renderCalendar(); break;
      case 'calnav': S.cal.offset = v === '0' ? 0 : S.cal.offset + Number(v); closeDayPop(); renderCalendar(); break;
      case 'pick': if (S.cal.pick === el.dataset.d) closeDayPop(); else openDayPop(el.dataset.d, el); break;
      case 'closepop': closeDayPop(); break;
      case 'quickdone': el.disabled = true; await setDone(id, true); break;
      case 'done': el.disabled = true; await setDone(id, true, $('#donenote')?.value.trim()); break;
      case 'toggle': { const x = S.actions.find((r) => r.id === id); el.disabled = true; await setDone(id, !x.done_at); break; }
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
        const blob = new Blob([JSON.stringify({ exported: new Date().toISOString(), companies: S.companies, roles: S.roles, audit_types: S.audit_types, templates: S.templates, audits: S.audits, actions: S.actions }, null, 2)], { type: 'application/json' });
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
  if (t.closest('[data-co]') && t.dataset.r === 'kind') rerenderCo(t.closest('[data-co]').dataset.co);
  if (t.dataset.dateinput && t.value) {
    const x = S.actions.find((r) => r.id === t.dataset.dateinput);
    try { Object.assign(x, await db.update('actions', x.id, { due_date: t.value, manual: true })); S.editingDate = null; refresh(); toast('Date changed'); }
    catch (ex) { toast(ex.message, true); }
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (document.getElementById('daypop')) return closeDayPop();
  if ($('#modal-root').innerHTML) closeModal();
  else if (S.editingDate) { S.editingDate = null; renderDrawer(); }
  else if (S.sel) { S.sel = null; renderDrawer(); if (S.view === 'dashboard') renderList(); }
});

let toastT;
function toast(msg, err = false) {
  const t = $('#toast'); t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toastT); toastT = setTimeout(() => (t.className = ''), 2600);
}

boot();
