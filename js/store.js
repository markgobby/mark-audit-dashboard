// Data layer: Supabase when configured, localStorage demo otherwise. Same interface for both.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const DEMO = !SUPABASE_URL || !SUPABASE_ANON_KEY;
const TABLES = ['companies', 'templates', 'audits', 'actions', 'roles', 'audit_types', 'clients', 'session_types', 'sessions', 'leave_days', 'prefs', 'feedback'];
let sb = null;

export async function init() {
  if (DEMO) return;
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
}

/* ---------- Auth ---------- */
export async function getUser() {
  if (DEMO) return localStorage.getItem('mg_demo_user') ? { email: 'demo@local' } : null;
  const { data } = await sb.auth.getSession();
  return data.session?.user ?? null;
}
export async function signIn(email, password) {
  if (DEMO) { localStorage.setItem('mg_demo_user', '1'); return; }
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
}
export async function resetPassword(email) {
  if (DEMO) return;
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.href.split('#')[0] });
  if (error) throw error;
}
export async function updatePassword(password) {
  if (DEMO) return;
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw error;
}
export function onRecovery(cb) {
  if (DEMO) return;
  sb.auth.onAuthStateChange((ev) => { if (ev === 'PASSWORD_RECOVERY') cb(); });
}
export async function signOut() {
  if (DEMO) { localStorage.removeItem('mg_demo_user'); return; }
  await sb.auth.signOut();
}

/* ---------- CRUD ---------- */
const demoDb = () => { const d = JSON.parse(localStorage.getItem('mg_demo_db') || 'null') || {}; TABLES.forEach(t => (d[t] ||= [])); return d; };
const demoSave = (db) => localStorage.setItem('mg_demo_db', JSON.stringify(db));

export async function loadAll() {
  if (DEMO) return demoDb();
  const out = {};
  await Promise.all(TABLES.map(async (t) => {
    let q = sb.from(t).select('*').limit(10000);
    if (!['audits', 'sessions', 'leave_days', 'feedback'].includes(t)) q = q.order('sort');
    const { data, error } = await q;
    if (error) throw error;
    out[t] = data;
  }));
  return out;
}

export async function insert(table, rows) {
  rows = Array.isArray(rows) ? rows : [rows];
  if (DEMO) {
    const db = demoDb();
    const made = rows.map(r => ({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...r }));
    db[table].push(...made); demoSave(db); return made;
  }
  const { data, error } = await sb.from(table).insert(rows).select();
  if (error) throw error;
  return data;
}

export async function update(table, id, patch) {
  if (DEMO) {
    const db = demoDb(); const row = db[table].find(r => r.id === id);
    if (row) Object.assign(row, patch); demoSave(db); return row;
  }
  const { data, error } = await sb.from(table).update(patch).eq('id', id).select().single();
  if (error) throw error;
  return data;
}

export async function remove(table, id) {
  if (DEMO) {
    const db = demoDb(); db[table] = db[table].filter(r => r.id !== id);
    if (table === 'audits') db.actions = db.actions.filter(a => a.audit_id !== id);
    if (table === 'companies') db.templates = db.templates.filter(t => t.company_id !== id);
    if (table === 'session_types') db.sessions.forEach(x => { if (x.type_id === id) x.type_id = null; });
    demoSave(db); return;
  }
  const { error } = await sb.from(table).delete().eq('id', id);
  if (error) throw error;
}
