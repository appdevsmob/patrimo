// Patrimo - accounts on this device: username + password, recovery question, data encrypted in the browser.
// Nothing here talks to a server. The wallet is stored only as AES-GCM ciphertext; the key that opens it is
// itself encrypted twice: once with a key derived from the password and once from the recovery answer
// (PBKDF2-SHA256, 600 000 rounds, random salt). Forgetting both means the data cannot be opened by anyone.
import * as C from './core.js';

const ITER = 600000;
const PFX = 'patrimo:acct:';
const SESS = 'patrimo:sess';
const IDLE_MIN = 30;
export const USER_RE = /^[a-z0-9._-]{3,32}$/;
const enc = new TextEncoder(), dec = new TextDecoder();

function b64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
function unb64(s) { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
const rnd = n => crypto.getRandomValues(new Uint8Array(n));
const normUser = u => String(u || '').trim().toLowerCase();
const normAns = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const aad = u => enc.encode('patrimo:' + u);

async function kek(secret, salt, iter) {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const dataKey = raw => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
async function seal(key, bytes, ad) { const iv = rnd(12); return { iv: b64(iv), ct: b64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: ad }, key, bytes))) }; }
async function unseal(key, box, ad) { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv), additionalData: ad }, key, unb64(box.ct))); }

function readAcct(u) {
  try {
    const r = JSON.parse(localStorage.getItem(PFX + u));
    if (!r || r.v !== 1 || r.u !== u || !r.wp || !r.wr || !r.d || !r.sp || !r.sr) return null;
    return r;
  } catch (e) { return null; }
}
function writeAcct(r) { localStorage.setItem(PFX + r.u, JSON.stringify(r)); }
export const exists = u => !!readAcct(normUser(u));
export function question(u) { const r = readAcct(normUser(u)); return r ? r.q : null; }

// ---- session (this tab only) ----
let cur = null; // { u, raw, key }
export const user = () => (cur ? cur.u : null);

let timer = null;
function persistFn() {
  return () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!cur) return;
      const r = readAcct(cur.u); if (!r) return;
      r.d = await seal(cur.key, enc.encode(JSON.stringify(C.store)), aad(cur.u));
      r.at = new Date().toISOString();
      try { writeAcct(r); } catch (e) { console.warn('save', e); }
    }, 300);
  };
}
async function enter(u, raw, data) {
  cur = { u, raw, key: await dataKey(raw) };
  C.setPersist(persistFn());
  C.loadInto(data);
  try { sessionStorage.setItem(SESS, JSON.stringify({ u, k: b64(raw) })); } catch (e) { }
  armIdle();
}

// failed attempts slow down the next ones (PBKDF2 already costs ~1 s per guess)
function waitFor(u) { try { const f = JSON.parse(localStorage.getItem('patrimo:fail:' + u) || 'null'); if (f && f.n >= 3) return Math.max(0, f.t + Math.min(300, 2 ** (f.n - 2)) * 1000 - Date.now()); } catch (e) { } return 0; }
function fail(u) { let f = { n: 0 }; try { f = JSON.parse(localStorage.getItem('patrimo:fail:' + u) || '{"n":0}'); } catch (e) { } localStorage.setItem('patrimo:fail:' + u, JSON.stringify({ n: (f.n || 0) + 1, t: Date.now() })); }
const okFail = u => localStorage.removeItem('patrimo:fail:' + u);
function guard(u) { const w = waitFor(u); if (w > 0) throw new Error('Muitas tentativas. Tente de novo em ' + Math.ceil(w / 1000) + ' s.'); }

export function checkPass(p) {
  if (typeof p !== 'string' || p.length < 8) return 'A senha precisa ter pelo menos 8 caracteres.';
  if (p.length > 200) return 'Senha longa demais.';
  if (/^(.)\1+$/.test(p) || /^(12345678|123456789|87654321|senha123|password|qwerty12)/i.test(p)) return 'Senha fácil demais de adivinhar.';
  return '';
}

export async function create(u, pass, q, ans, bringCurrent) {
  u = normUser(u);
  if (!USER_RE.test(u)) throw new Error('Usuário: 3 a 32 letras minúsculas, números, ponto, traço ou _.');
  if (readAcct(u)) throw new Error('Esse usuário já existe neste aparelho.');
  const pe = checkPass(pass); if (pe) throw new Error(pe);
  q = String(q || '').trim().slice(0, 120); ans = normAns(ans);
  if (q.length < 5) throw new Error('Escreva a pergunta de recuperação.');
  if (ans.length < 2) throw new Error('Escreva a resposta de recuperação.');
  const raw = rnd(32), sp = rnd(16), sr = rnd(16);
  const [kp, kr] = await Promise.all([kek(pass, sp, ITER), kek(ans, sr, ITER)]);
  const data = bringCurrent ? JSON.parse(JSON.stringify(C.store)) : null;
  const key = await dataKey(raw);
  const r = { v: 1, u, it: ITER, sp: b64(sp), sr: b64(sr), q, wp: await seal(kp, raw, aad(u)), wr: await seal(kr, raw, aad(u)), d: await seal(key, enc.encode(JSON.stringify(C.sanitize(data))), aad(u)), at: new Date().toISOString() };
  writeAcct(r);
  if (bringCurrent) localStorage.removeItem('patrimo:v1'); // the plain copy goes away once it is inside the account
  await enter(u, raw, data);
}

async function openWith(r, secret, salt, box) {
  const k = await kek(secret, unb64(salt), r.it || ITER);
  return unseal(k, box, aad(r.u));
}
export async function login(u, pass) {
  u = normUser(u); const r = readAcct(u);
  if (!r) throw new Error('Usuário ou senha incorretos.');
  guard(u);
  let raw;
  try { raw = await openWith(r, pass, r.sp, r.wp); } catch (e) { fail(u); throw new Error('Usuário ou senha incorretos.'); }
  okFail(u);
  const data = JSON.parse(dec.decode(await unseal(await dataKey(raw), r.d, aad(u))));
  await enter(u, raw, data);
}
export async function recover(u, ans, newPass) {
  u = normUser(u); const r = readAcct(u);
  if (!r) throw new Error('Usuário não encontrado neste aparelho.');
  const pe = checkPass(newPass); if (pe) throw new Error(pe);
  guard(u);
  let raw;
  try { raw = await openWith(r, normAns(ans), r.sr, r.wr); } catch (e) { fail(u); throw new Error('Resposta incorreta.'); }
  okFail(u);
  const sp = rnd(16);
  r.sp = b64(sp); r.wp = await seal(await kek(newPass, sp, ITER), raw, aad(u)); r.it = ITER;
  writeAcct(r);
  const data = JSON.parse(dec.decode(await unseal(await dataKey(raw), r.d, aad(u))));
  await enter(u, raw, data);
}
export async function changePass(oldPass, newPass) {
  if (!cur) throw new Error('Entre na conta primeiro.');
  const r = readAcct(cur.u);
  const pe = checkPass(newPass); if (pe) throw new Error(pe);
  try { await openWith(r, oldPass, r.sp, r.wp); } catch (e) { throw new Error('Senha atual incorreta.'); }
  const sp = rnd(16);
  r.sp = b64(sp); r.wp = await seal(await kek(newPass, sp, ITER), cur.raw, aad(cur.u));
  writeAcct(r);
}
export async function changeRecovery(pass, q, ans) {
  if (!cur) throw new Error('Entre na conta primeiro.');
  const r = readAcct(cur.u);
  try { await openWith(r, pass, r.sp, r.wp); } catch (e) { throw new Error('Senha incorreta.'); }
  q = String(q || '').trim().slice(0, 120); ans = normAns(ans);
  if (q.length < 5 || ans.length < 2) throw new Error('Escreva a pergunta e a resposta.');
  const sr = rnd(16);
  r.sr = b64(sr); r.q = q; r.wr = await seal(await kek(ans, sr, ITER), cur.raw, aad(cur.u));
  writeAcct(r);
}
export function lock() { try { sessionStorage.removeItem(SESS); } catch (e) { } cur = null; location.reload(); }
export function removeHere(pass) {
  if (!cur) return Promise.reject(new Error('Entre na conta primeiro.'));
  const r = readAcct(cur.u);
  return openWith(r, pass, r.sp, r.wp).then(() => { localStorage.removeItem(PFX + cur.u); lock(); }, () => { throw new Error('Senha incorreta.'); });
}

// ---- move to another device: the file is the encrypted account itself ----
export function exportFile() {
  if (!cur) return null;
  const r = readAcct(cur.u);
  return new Blob([JSON.stringify({ patrimoAccount: 1, acct: r })], { type: 'application/json' });
}
export async function importFile(text) {
  let o; try { o = JSON.parse(text); } catch (e) { throw new Error('Arquivo inválido.'); }
  const r = o && o.patrimoAccount === 1 && o.acct;
  const box = b => b && typeof b.iv === 'string' && typeof b.ct === 'string' && b.iv.length < 40 && b.ct.length < 50e6;
  if (!r || r.v !== 1 || !USER_RE.test(r.u || '') || !box(r.wp) || !box(r.wr) || !box(r.d) || typeof r.sp !== 'string' || typeof r.sr !== 'string' || !(r.it >= 100000 && r.it <= 5e6)) throw new Error('Arquivo inválido.');
  const clean = { v: 1, u: r.u, it: r.it, sp: r.sp.slice(0, 40), sr: r.sr.slice(0, 40), q: String(r.q || '').slice(0, 120), wp: { iv: r.wp.iv, ct: r.wp.ct }, wr: { iv: r.wr.iv, ct: r.wr.ct }, d: { iv: r.d.iv, ct: r.d.ct }, at: String(r.at || '').slice(0, 30) };
  const old = readAcct(clean.u);
  if (old && old.at > clean.at && !confirm('Este aparelho já tem uma versão mais nova da conta "' + clean.u + '". Substituir mesmo assim?')) throw new Error('Cancelado.');
  writeAcct(clean);
  return clean.u;
}

// ---- lock after inactivity ----
let lastAct = Date.now();
function armIdle() {
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(ev => addEventListener(ev, () => { lastAct = Date.now(); }, { passive: true }));
  setInterval(() => { if (cur && Date.now() - lastAct > IDLE_MIN * 60000) lock(); }, 30000);
}

// ---- resume the session after a reload in the same tab ----
export async function boot() {
  let s = null; try { s = JSON.parse(sessionStorage.getItem(SESS) || 'null'); } catch (e) { }
  if (!s || !USER_RE.test(s.u || '') || typeof s.k !== 'string') return;
  const r = readAcct(s.u); if (!r) { sessionStorage.removeItem(SESS); return; }
  try {
    const raw = unb64(s.k);
    const data = JSON.parse(dec.decode(await unseal(await dataKey(raw), r.d, aad(s.u))));
    await enter(s.u, raw, data);
  } catch (e) { sessionStorage.removeItem(SESS); }
}
