/* =====================================================================
   HSA MRB STORAGE · app.js
   Repair line HSA MRB, the room next to HSA Resonance. Same tools as Resonance Store,
   plus every field of the MRB WIP Storage system (SerialNum, Product, PartNum, Commodity,
   DefectCode, Location, AgingDays, EngStatus, EngComment, FY / WW).
   Layout (change here if the floor changes):
     16 racks named by number, 3 shelves each named A/B/C  →  1A, 1B, 1C … 16C
     Floor: 4 rows of 4 racks · rows 1+2 back to back = island 1 · rows 3+4 back to back = island 2
     Numbering runs as a U on each island: row 1 = 1→4, row 2 = 5→8 coming back (4 is back to back with 5, 1 with 8);
     row 3 = 9→12, row 4 = 13→16 coming back · door 1 at the head of island 2 (racks 9 / 16), door 2 at its tail (12 / 13)
     each shelf holds ONE row of 7 stacks, each stack 6 blue trays (8 pockets in 2 rows × 4, top-left corner cut)
     each tray has 8 pockets, pocket 5 is always left empty  →  7 HSA per tray
   Every HSA is tracked by its own HSA Serial Number (Scan IN / Scan OUT).
   Target: out of MRB within 24 h (sold on to the Drive area). Over Aging (MRB system) = more than 7 days.
   Shared data (sync.js sends these to the server):
     mrbUnitsV1 { SN: unit }   mrbLogV1 [ {_id,t,a,sn,…} ]   mrbListsV1   mrbClaimsV1
     mrbHoldV1 { SN: {by,reason,t} }   mrbZoneV1 { '1A': {hold,products,defects,note} }
     mrbCycleV1  mrbHoldAuditV1  mrbKaizenV1  mrbTrainV1  mrbMailV1 { product: e-mail }
   ===================================================================== */
'use strict';
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const DAY = 864e5;

/* ---------- layout ---------- */
const RACKS = 16, SHELVES = ['A', 'B', 'C'], STACKS = 7, TRAYS = 6, POCKETS = 8, SKIP_POCKET = 5;
const SHELF_A_AT_BOTTOM = true;                 /* A = bottom shelf, C = top shelf */
const USE_POCKETS = Array.from({ length: POCKETS }, (_, i) => i + 1).filter(p => p !== SKIP_POCKET);
const PER_TRAY = USE_POCKETS.length, PER_STACK = PER_TRAY * TRAYS, PER_SHELF = PER_STACK * STACKS;
const CAPACITY = PER_SHELF * SHELVES.length * RACKS;
const SLA_H = 24, NEAR_H = 16;                   /* green < 16 h · amber 16–24 h · red > 24 h */
const OVER_AGING_D = 7;                          /* MRB system: Over Aging = more than 7 days */
const KEEP_DAYS = 90;                            /* scanned-out units and the log are kept this long */
const PER_ROW = 4, ROWS = RACKS / PER_ROW;
/* where rack r stands: row 0–3 (top → bottom of the floor plan) and column 0–3 (door-1 end → door-2 end) */
function rackPos(r){ const row = Math.floor((r - 1) / PER_ROW), k = (r - 1) % PER_ROW; return { row, col: row % 2 ? PER_ROW - 1 - k : k, island: row < 2 ? 1 : 2 }; }
const rackAt = (row, col) => row * PER_ROW + (row % 2 ? PER_ROW - col : col + 1);
const SHELF_KEYS = []; for (let r = 1; r <= RACKS; r++) for (const s of SHELVES) SHELF_KEYS.push(`${r}${s}`);
const K = { units:'mrbUnitsV1', log:'mrbLogV1', lists:'mrbListsV1', claims:'mrbClaimsV1', tray:'mrbInTrayV1', hold:'mrbHoldV1', zone:'mrbZoneV1',
  cycle:'mrbCycleV1', holdAudit:'mrbHoldAuditV1', kaizen:'mrbKaizenV1', train:'mrbTrainV1', mail:'mrbMailV1', editor:'resEditorV1', theme:'resThemeV1' };
const DEFAULT_LISTS = {
  products: ['DORADO_19HD', 'DORADO_20H', 'DORADO_20HD', 'MARLINBP_MASS_20HD'],
  parts: [],                                       /* 'PRODUCT = PART' lines, filled in by the line */
  commodities: ['HSA'],
  defects: ['HOLD SSO', 'MRB Confirm', 'Scrap Hook up', 'Scrap MRB Confirm', 'Scrap Units'],
  symptoms: ['Flex / FOS damaged', 'Contamination', 'Head damaged', 'Arm bent / twisted', 'Scratches', 'Incomplete solder', 'Missing part', 'Electrical fail', 'Other'],
  team: [], teams: '',
};
const DESTS = ['Drive area', 'Return TD', 'Scrap'];
const DEST_TXT = { 'Drive area':'Repaired → Drive area', 'Return TD':'Return TD', 'Scrap':'Scrap' };
const SEVERITY = ['Minor', 'Moderate', 'Major'], REPAIR = ['Pending review', 'Repairable', 'Not repairable'];
/* Eng status codes = the MRB WIP Storage system's codes, plus repaired_drive for the Drive-area flow of this line */
const ST = { wait_eng:'Pending Update Status', repaired_drive:'Repaired → Drive area', return_td:'Return TD', scrap_approved:'Scrap Approved', scan_out:'Scan OUT' };
const DEST_CODE = { 'Drive area':'repaired_drive', 'Return TD':'return_td', 'Scrap':'scrap_approved' };
const AGING_BUCKETS = ['0-3', '4-6', '7', '>7'];

/* every pocket in fill order: rack 1→10, shelf A→C, stack left→right, tray bottom→top, pocket 1→8 (skip 5) */
const ALL = [];
for (let r = 1; r <= RACKS; r++) for (const s of SHELVES) for (let st = 1; st <= STACKS; st++) for (let t = 1; t <= TRAYS; t++)
  for (const p of USE_POCKETS) ALL.push({ r, s, st, t, p, id: `${r}${s}-${st}-${t}-${p}`, tk: `${r}${s}-${st}-${t}`, sk: `${r}${s}` });
const ORDER = new Map(ALL.map((x, i) => [x.id, i]));
const TRAY_KEYS = [...new Set(ALL.map(x => x.tk))];

function parseLoc(id){
  const m = /^(\d+)([A-Z])-(\d+)-(\d+)(?:-(\d+))?$/.exec(String(id || '').trim().toUpperCase());
  if (!m) return null;
  const r = +m[1], st = +m[3], t = +m[4], p = m[5] ? +m[5] : 0;
  if (r < 1 || r > RACKS || !SHELVES.includes(m[2]) || st < 1 || st > STACKS || t < 1 || t > TRAYS || (p && (p > POCKETS || p === SKIP_POCKET))) return null;
  return { r, s: m[2], st, t, p, tk: `${r}${m[2]}-${st}-${t}`, sk: `${r}${m[2]}`, id: p ? `${r}${m[2]}-${st}-${t}-${p}` : '' };
}
function locTxt(id, short){
  const l = parseLoc(id); if (!l) return id ? String(id) : '-';
  return short ? `${l.r}${l.s}·${l.st}-${l.t}${l.p ? '-' + l.p : ''}` : `${l.r}${l.s} · Stack ${l.st} · Tray ${l.t}${l.p ? ` · Pocket ${l.p}` : ''}`;
}
const shelfName = s => SHELF_A_AT_BOTTOM ? { A:'bottom', B:'middle', C:'top' }[s] : s;

/* ---------- data ---------- */
const db = { units: {}, log: [], lists: DEFAULT_LISTS };
let holdData = {}, zones = {}, ownerMail = {};
function readJSON(k, d){ try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } }
function writeJSON(k, v){ try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { toast('Cannot save', 'Browser storage is full · export old data, then clear it', 'error'); return false; } }
function load(){
  db.units = readJSON(K.units, {}) || {};
  db.log = readJSON(K.log, []) || [];
  const l = readJSON(K.lists, null) || {};
  db.lists = Object.fromEntries(Object.keys(DEFAULT_LISTS).map(k => [k, l[k] !== undefined ? l[k] : DEFAULT_LISTS[k]]));
  /* 2026-12-14: the app went English · map values saved by the Thai version */
  const TH_EN = { 'เบา':'Minor', 'ปานกลาง':'Moderate', 'หนัก':'Major', 'รอประเมิน':'Pending review', 'ซ่อมได้':'Repairable', 'ซ่อมไม่ได้':'Not repairable',
    'Flex / FOS เสียหาย':'Flex / FOS damaged', 'ปนเปื้อน (Contamination)':'Contamination', 'หัวอ่านเสียหาย':'Head damaged', 'แขนงอ / บิด':'Arm bent / twisted', 'รอยขีดข่วน':'Scratches',
    'บัดกรีไม่สมบูรณ์':'Incomplete solder', 'ชิ้นส่วนหาย':'Missing part', 'ไฟฟ้าไม่ผ่าน':'Electrical fail', 'อื่น ๆ':'Other' };
  for (const u of Object.values(db.units)) ['severity', 'repair', 'symptom'].forEach(k => { if (TH_EN[u[k]]) u[k] = TH_EN[u[k]]; });
  if (Array.isArray(db.lists.symptoms)) db.lists.symptoms = db.lists.symptoms.map(x => TH_EN[x] || x);
  holdData = readJSON(K.hold, {}) || {};
  zones = readJSON(K.zone, {}) || {};
  ownerMail = readJSON(K.mail, {}) || {};
}
function saveUnits(){
  const cut = Date.now() - KEEP_DAYS * DAY;
  for (const [sn, u] of Object.entries(db.units)) if (u.outAt && Date.parse(u.outAt) < cut) delete db.units[sn];
  writeJSON(K.units, db.units);
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function addLog(a, sn, info){
  const cut = Date.now() - KEEP_DAYS * DAY;
  db.log.push(Object.assign({ _id: newId(), t: new Date().toISOString(), a, sn, by: editor() }, info || {}));
  db.log = db.log.filter(x => Date.parse(x.t) >= cut).slice(-8000);
  writeJSON(K.log, db.log);
}
const editor = () => ($('editorName').value || '').trim();
const now = () => new Date().toISOString();
const ageH = (u, at) => (((u.outAt && (!at || Date.parse(u.outAt) <= at)) ? Date.parse(u.outAt) : (at || Date.now())) - Date.parse(u.inAt)) / 36e5;
const ageBand = h => h < NEAR_H ? 1 : h <= SLA_H ? 2 : 3;
const agingDays = u => Math.max(0, Math.floor(ageH(u) / 24));
const agingBucket = d => d <= 3 ? '0-3' : d <= 6 ? '4-6' : d === 7 ? '7' : '>7';
const wip = () => Object.values(db.units).filter(u => !u.outAt);
const isHeld = sn => !!holdData[sn];
function statusCode(u){ if (u.outAt) return 'scan_out'; if (!u.dest) return 'wait_eng'; return DEST_CODE[u.dest] || 'wait_eng'; }
const statusOf = u => ST[statusCode(u)];
function stBadge(u){ const c = statusCode(u), held = isHeld(u.sn); return `<span class="status-badge st-${c}">${c === 'wait_eng' ? 'Pending Status' : esc(ST[c])}</span>${held ? ' <span class="status-badge st-hold">HOLD</span>' : ''}`; }
/* both locations: the real MRB system's code (e.g. S34) and ours (rack-shelf·stack-tray-pocket) */
function locBoth(u){ return `${u.mrbLoc ? `<b class="mrbloc" title="MRB system location">${esc(u.mrbLoc)}</b> ` : ''}<span title="Rack-Shelf · Stack-Tray-Pocket">${esc(locTxt(u.loc, true))}</span>`; }
function hm(h){
  const neg = h < 0; h = Math.abs(h);
  const H = Math.floor(h), M = Math.floor((h - H) * 60);
  return `${neg ? '-' : ''}${H ? H + ' h ' : ''}${M} min`;
}
function ageTxt(u){ const h = ageH(u); return h < 1 ? `${Math.max(0, Math.round(h * 60))} min` : h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} days`; }
const LOC_DT = document.documentElement.lang === 'th' ? 'th-TH' : 'en-GB';
const fmtT = iso => iso ? new Date(iso).toLocaleString(LOC_DT, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-';
const fmtTime = iso => iso ? new Date(iso).toLocaleTimeString(LOC_DT, { hour: '2-digit', minute: '2-digit' }) : '-';
const fmt = n => Number(n || 0).toLocaleString('en-US');
const fmtStamp = iso => { const d = new Date(iso); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');

/* ---------- Seagate fiscal year / work week (same as the MRB system's FY / WW filters) ----------
   FY starts on the Saturday after the Friday nearest 30 June; weeks run Saturday → Friday.
   e.g. FY27 starts Sat 4 Jul 2026, and 11 Dec 2026 is FY27 WW23. */
function fyStart(y){
  const j30 = new Date(y, 5, 30), dow = j30.getDay();
  let diff = (5 - dow + 7) % 7; if (diff > 3) diff -= 7;     /* nearest Friday */
  return new Date(y, 5, 30 + diff + 1);
}
function fyww(t){
  const d = new Date(t); d.setHours(0, 0, 0, 0);
  let y = d.getFullYear(), s = fyStart(y);
  if (d < s){ y -= 1; s = fyStart(y); }
  const ww = Math.floor(Math.round((d - s) / DAY) / 7) + 1;
  return { fy: `FY${String((y + 1) % 100).padStart(2, '0')}`, ww: `WW${String(ww).padStart(2, '0')}` };
}

/* occupancy: pocket id → SN for everything still in MRB (two SNs on one pocket = a clash to show) */
let occ = new Map(), clashes = [];
function buildOcc(){
  occ = new Map(); clashes = [];
  for (const u of wip()){ if (occ.has(u.loc)) clashes.push(u.loc); else occ.set(u.loc, u.sn); }
}
function trayUnits(tk){ const out = []; for (const p of USE_POCKETS){ const sn = occ.get(`${tk}-${p}`); if (sn && db.units[sn]) out.push(db.units[sn]); } return out; }
function shelfUnits(sk){ const out = []; for (let st = 1; st <= STACKS; st++) for (let t = 1; t <= TRAYS; t++) out.push(...trayUnits(`${sk}-${st}-${t}`)); return out; }

/* ---------- zones: each shelf may accept only some products / defects, or only HOLD work ---------- */
const splitList = v => String(v || '').split(/[,;\n]/).map(s => s.trim()).filter(s => s && s !== '*');
function zoneOf(sk){ const z = zones[sk] || {}; return { hold: !!z.hold, products: splitList(z.products), defects: splitList(z.defects), note: z.note || '' }; }
/* stack plan (user 2026-12-14): each stack can be set to one Product · kept in zones[sk].stacks so it syncs with the zones */
const stackPlan = (sk, st) => String(((zones[sk] || {}).stacks || {})[st] || '').trim();
const anyStackPlan = () => SHELF_KEYS.some(sk => Object.values((zones[sk] || {}).stacks || {}).some(v => String(v).trim()));
const anyHoldZone = () => SHELF_KEYS.some(k => zoneOf(k).hold);
/* why spec {product, defect, held} may not go on shelf sk ('' = fine) */
function zoneWhy(spec, sk){
  const z = zoneOf(sk);
  if (z.hold && !spec.held) return `Shelf ${sk} is a HOLD zone: only units on Hold`;
  if (spec.held && anyHoldZone() && !z.hold) return `Hold units must be in a HOLD zone (${SHELF_KEYS.filter(k => zoneOf(k).hold).join(', ')})`;
  if (z.products.length && !z.products.includes(spec.product)) return `Shelf ${sk} accepts Product: ${z.products.join(', ')}`;
  if (z.defects.length && !z.defects.includes(spec.defect)) return `Shelf ${sk} accepts Defect: ${z.defects.join(', ')}`;
  return '';
}
/* zones only warn now: the person may place anywhere after confirming, and the wrong-zone placement is logged */
function zoneOk(why, where){
  if (!why) return true;
  if (confirm(`Wrong zone: ${why}\n\nPlace at ${where} anyway?\n(Allowed · the system logs it as a wrong-zone placement)`)) return true;
  kzBlock('zone', `${where} · ${why}`); return false;
}
function zoneViolations(){ return wip().map(u => ({ u, why: zoneWhy({ product: u.product, defect: u.defect, held: isHeld(u.sn) }, parseLoc(u.loc)?.sk || '') })).filter(x => x.why); }

/* next empty pocket for a unit spec (zone-aware), starting from a tray, skipping trays other PCs are filling */
function nextFree(fromTk, skip, spec, noPlan){
  if (spec && spec.product && !noPlan && anyStackPlan()){ const r = nextFree(fromTk, skip, Object.assign({}, spec, { _plan: true }), true); if (r) return r; }
  let start = 0;
  if (fromTk){ const i = ALL.findIndex(x => x.tk === fromTk); if (i >= 0) start = i; }
  const okShelf = new Map();
  for (let k = 0; k < ALL.length; k++){
    const x = ALL[(start + k) % ALL.length];
    if (occ.has(x.id) || (skip && skip.has(x.tk))) continue;
    if (spec){ if (!okShelf.has(x.sk)) okShelf.set(x.sk, !zoneWhy(spec, x.sk)); if (!okShelf.get(x.sk)) continue; }
    if (spec && spec._plan){ const pl = stackPlan(x.sk, parseLoc(x.tk).st); if (pl && pl !== spec.product) continue; }
    return x;
  }
  return skip ? nextFree(fromTk, null, spec, noPlan) : null;
}

/* several Scan IN PCs: each PC "claims" the tray it is filling (shared key), the others skip that tray,
   so two PCs never send people to the same pocket. A claim older than 30 min no longer counts. */
const PC_ID = (() => { let v = localStorage.getItem('mrbPcIdV1'); if (!v){ v = Math.random().toString(36).slice(2, 10); localStorage.setItem('mrbPcIdV1', v); } return v; })();
const CLAIM_MS = 30 * 60000;
function claims(){ return readJSON(K.claims, {}) || {}; }
function otherClaims(){
  const c = claims(), mine = c[PC_ID], out = new Set();
  for (const [id, x] of Object.entries(c)){
    if (id === PC_ID || !x || Date.now() - Date.parse(x.t) > CLAIM_MS) continue;
    if (mine && mine.tk === x.tk && Date.parse(mine.t) <= Date.parse(x.t)) continue;   /* I claimed this tray first */
    out.add(x.tk);
  }
  return out;
}
function claimTray(tk){
  const c = claims(), mine = c[PC_ID];
  if (mine && mine.tk === tk && Date.now() - Date.parse(mine.t) < CLAIM_MS / 3) return;
  for (const [id, x] of Object.entries(c)) if (!x || Date.now() - Date.parse(x.t) > DAY) delete c[id];
  c[PC_ID] = { tk, t: now(), by: editor() };
  writeJSON(K.claims, c);
}

/* ---------- feedback ---------- */
/* line icon from the sprite in the page (replaces emoji) */
const ic = (n, cls) => `<svg class="ic${cls ? ' ' + cls : ''}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
function toast(title, message, type){
  const box = document.createElement('div');
  box.className = `toast ${type || 'success'}`;
  box.innerHTML = `<b>${esc(title)}</b><span>${esc(message || '')}</span>`;
  $('toastContainer').appendChild(box);
  setTimeout(() => box.remove(), 4200);
}
window.showToast = toast;
const showToast = toast;
let actx = null;
function beep(ok){
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = ok ? 'sine' : 'square'; o.frequency.value = ok ? 1320 : 220;
    g.gain.value = ok ? 0.08 : 0.12; o.connect(g); g.connect(actx.destination);
    o.start(); o.stop(actx.currentTime + (ok ? 0.09 : 0.35));
  } catch {}
}
/* three-tone alarm used by desktop notifications */
function alarm(){
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    [[880, 0], [660, 0.18], [880, 0.36]].forEach(([f, at]) => {
      const o = actx.createOscillator(), g = actx.createGain(); o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, actx.currentTime + at); g.gain.exponentialRampToValueAtTime(0.25, actx.currentTime + at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + at + 0.16);
      o.connect(g).connect(actx.destination); o.start(actx.currentTime + at); o.stop(actx.currentTime + at + 0.18);
    });
  } catch {}
}
function msg(box, type, title, sub){
  const el = $(box); if (!el) return;
  el.className = `scan-msg-box ${type}`;
  el.innerHTML = `<b>${title}</b>${sub ? `<span>${sub}</span>` : ''}`;
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
}
const cleanSn = v => String(v || '').trim().toUpperCase().replace(/\s+/g, '');
const SN_RE = /^[A-Z0-9][A-Z0-9\-_.]{3,29}$/;
function canWrite(){ return !document.body.classList.contains('role-viewer'); }
function needWrite(box){
  if (canWrite()) return true;
  if (box) msg(box, 'bad', 'Viewer role is read-only', 'ask an admin for the User role'); else toast('Viewer role is read-only', 'ask an admin for the User role', 'warn');
  beep(false); return false;
}
/* Admin-only tools (Undo / Redo, file import). Opened as a file there are no accounts, so they stay open;
   on the server only role "admin" may use them (sync.js sets body.role-admin after log-in). */
const SRV_MODE = location.protocol !== 'file:';
if (SRV_MODE) document.body.classList.add('srv-mode');
function isAdmin(){ return !SRV_MODE || document.body.classList.contains('role-admin'); }
function needAdmin(what){
  if (isAdmin()) return true;
  toast(`${what}: Admins only`, 'ask an admin to do it for you', 'warn');
  beep(false); return false;
}
function needEditor(box){
  if (editor()) return true;
  if (box) msg(box, 'bad', 'Enter the operator name first', 'field "Operator" at the top · used in the history'); else toast('Enter the operator name first', 'field "Operator" at the top', 'error');
  beep(false); $('editorName').focus(); return false;
}
function csvCell(v){ const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }
function toCSV(cols, rows){ return '﻿' + [cols.map(csvCell).join(','), ...rows.map(r => (Array.isArray(r) ? r : cols.map(c => r[c])).map(csvCell).join(','))].join('\r\n'); }
function downloadFile(name, text, type){
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/csv;charset=utf-8' })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function copyText(text){
  try { await navigator.clipboard.writeText(text); return true; }
  catch { try { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok; } catch { return false; } }
}
function segVal(id){ const b = $(id).querySelector('[aria-checked="true"]'); return b ? b.dataset.v : ''; }
function setSeg(id, v){ $(id).querySelectorAll('button[data-v]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === v))); }
document.querySelectorAll('.seg').forEach(g => g.addEventListener('click', e => {
  const b = e.target.closest('button[data-v]'); if (!b || !g.id) return;
  setSeg(g.id, b.dataset.v); g.dispatchEvent(new Event('change'));
}));
function fillSelect(el, items, val, blank){
  const opts = items.map(x => Array.isArray(x) ? x : [x, x]);
  $(el).innerHTML = (blank !== undefined ? `<option value="">${esc(blank)}</option>` : '') + opts.map(([v, t]) => `<option value="${esc(v)}"${v === val ? ' selected' : ''}>${esc(t)}</option>`).join('');
  if (val !== undefined && val !== null && ![...$(el).options].some(o => o.value === val) && $(el).options.length) $(el).selectedIndex = 0;
}
const partOf = product => { const line = (db.lists.parts || []).find(l => String(l).split('=')[0].trim() === product); return line ? String(line).split('=').slice(1).join('=').trim() : ''; };

/* ===================== UNDO / REDO =====================
   Every change goes through commit(): it remembers the before / after of the units (and holds) it touched.
   Undo puts back only those units, and only if nobody changed them since (another PC may have). */
const undo = { stack: [], redo: [] };
const snap = sns => Object.fromEntries([...sns].map(sn => [sn, { u: db.units[sn] ? structuredClone(db.units[sn]) : null, h: holdData[sn] ? structuredClone(holdData[sn]) : null }]));
function commit(label, sns, fn, opt){
  sns = [...new Set(sns)];
  const before = snap(sns);
  const res = fn();
  if (res === false) return false;
  const after = snap(sns);
  if (JSON.stringify(before) === JSON.stringify(after)) return res;
  saveUnits(); writeJSON(K.hold, holdData);
  if (!(opt && opt.noUndo)){ undo.stack.push({ label, before, after }); if (undo.stack.length > 60) undo.stack.shift(); undo.redo = []; }
  updateUndoUI();
  return res;
}
function updateUndoUI(){
  const u = $('undoBtn'), r = $('redoBtn'); if (!u) return;
  u.disabled = !undo.stack.length; r.disabled = !undo.redo.length;
  u.title = undo.stack.length ? `Undo: ${undo.stack[undo.stack.length - 1].label} (Ctrl+Z)` : 'Nothing to undo';
  r.title = undo.redo.length ? `Redo: ${undo.redo[undo.redo.length - 1].label} (Ctrl+Y)` : 'Nothing to redo';
}
function applyUndo(from, to, title){
  if (!needAdmin(title)) return;
  if (entry.dirty){ toast('There are unsaved edits', 'Press Save changes first, then Undo / Redo', 'warn'); return; }
  const s = from[from.length - 1]; if (!s){ toast(title, 'No items', 'info'); return; }
  if (!needWrite()) return;
  const isUndo = from === undo.stack, want = isUndo ? s.before : s.after, expect = isUndo ? s.after : s.before;
  const changed = Object.keys(want).filter(sn => JSON.stringify({ u: db.units[sn] || null, h: holdData[sn] || null }) !== JSON.stringify(expect[sn]));
  if (changed.length){ from.pop(); updateUndoUI(); toast(`${title}not possible`, `${changed.slice(0, 3).join(', ')} was changed again (maybe on another PC) · fix it by hand`, 'error'); return; }
  buildOcc();
  for (const [sn, x] of Object.entries(want)){
    if (!x.u || x.u.outAt) continue;
    const other = occ.get(x.u.loc);
    if (other && other !== sn){ toast(`${title}not possible`, `Pocket ${locTxt(x.u.loc)} already has ${other} in it`, 'error'); return; }
  }
  const heldHit = Object.keys(want).find(sn => (isHeld(sn) || (want[sn].h)) && JSON.stringify(want[sn].u && want[sn].u.outAt) !== JSON.stringify(db.units[sn] && db.units[sn].outAt));
  if (heldHit){ holdBlock(heldHit, isUndo ? 'Undo' : 'Redo'); return; }
  from.pop();
  for (const [sn, x] of Object.entries(want)){
    if (x.u) db.units[sn] = structuredClone(x.u); else delete db.units[sn];
    if (x.h) holdData[sn] = structuredClone(x.h); else delete holdData[sn];
    addLog(isUndo ? 'undo' : 'redo', sn, { info: s.label, loc: x.u ? x.u.loc : (expect[sn].u || {}).loc });
  }
  to.push(s);
  saveUnits(); writeJSON(K.hold, holdData);
  updateUndoUI(); refresh();
  toast(isUndo ? 'Undone' : 'Redone', s.label, 'info');
}
const doUndo = () => applyUndo(undo.stack, undo.redo, 'Undo');
const doRedo = () => applyUndo(undo.redo, undo.stack, 'Redo');

/* ---------- tray pictures (8 pockets, 5 blocked) ---------- */
/* one HSA as seen from above in its pocket: E-block hub + voice-coil yoke, arm with lightening hole, slider at the tip, flex cable */
const HSA_SVG = '<svg class="hsa" viewBox="0 0 40 64" aria-hidden="true"><path d="M11 53Q20 62 29 53L29 57Q20 66 11 57Z" fill="#59656e"/><path d="M27 48C34 46 35 38 32.5 29" stroke="#c98a3a" stroke-width="2.2" fill="none" stroke-linecap="round"/><path d="M15 47L18.4 10H21.6L25 47Z" fill="#d3dae0" stroke="#7d8992" stroke-width=".8"/><path d="M18.7 38L19.4 22H20.6L21.3 38Z" fill="#8d99a2"/><rect x="18" y="4.5" width="4" height="5.5" rx=".7" fill="#39424a"/><circle cx="20" cy="50" r="7.5" fill="#bcc5cc" stroke="#7d8992" stroke-width=".8"/><circle cx="20" cy="50" r="3" fill="#6b7680"/></svg>';
function trayPicHTML(tk, hi){
  const cells = [];
  for (let p = 1; p <= POCKETS; p++){
    if (p === SKIP_POCKET){ cells.push(`<div class="pk skip" title="Pocket ${p} · always empty"><i>${p}</i><b>✕</b></div>`); continue; }
    const sn = occ.get(`${tk}-${p}`), u = sn && db.units[sn];
    const cls = u ? `full ag${ageBand(ageH(u))}${isHeld(sn) ? ' held' : ''}` : 'free';
    const cc = u ? cbCat(u) : null;
    cells.push(`<div class="pk ${cls}${hi && hi === p ? ' hi' : ''}${cc && colorFocus && colorFocus !== cc.k ? ' cb-off' : ''}" data-p="${p}" ${u ? `data-sn="${esc(sn)}" style="--ac:${cc.c}"` : ''} ${u ? `data-hsn="${esc(sn)}"` : `title="Pocket ${p} · empty"`}><i>${p}</i>${u ? `${HSA_SVG}<b>${esc(sn.slice(-5))}</b>` : ''}</div>`);
  }
  return `<div class="tray8">${cells.join('')}</div>`;
}
/* ===== hover card (user 2026-12-14): same unit fields as the real MRB WIP Storage (Top 10 table):
   Serial No. · Product / Part · Commodity · Defect · Location · Aging (from Scan IN = DEPOSIT_DATE) · Status · Comment ===== */
const hcAge = (u, T) => { const d = ageH(u, T) / 24; return `<span class="aging-pill ${agingCls(d)}">${d.toFixed(1)}d</span>`; };
const hcCmt = u => (u.engComment ? `<span class="comment-preview">${esc(u.engComment)}</span>` : '') + (isHeld(u.sn) ? `<span class="hc-hold">${ic('lock')} ${esc(holdData[u.sn].reason || 'HOLD')}</span>` : '');
function hcTable(us, T, posOf){
  const max = 8, rows = us.slice(0, max).map(u => { const c = hcCmt(u); return `<tr${isHeld(u.sn) ? ' class="held"' : ''}><td class="mono">${posOf(u)}</td><td class="mono"><b>${esc(u.sn)}</b></td><td>${esc(u.product)}<small class="sub">${esc(u.partNum || '')}</small></td><td>${esc(u.commodity || '')}</td><td>${esc(u.defect)}</td><td class="c">${hcAge(u, T)}</td><td>${stBadge(u)}</td></tr>${c ? `<tr class="hc-c${isHeld(u.sn) ? ' held' : ''}"><td></td><td colspan="6">${c}</td></tr>` : ''}`; }).join('');
  return `<table class="hc-t"><thead><tr><th>Pos</th><th>Serial No.</th><th>Product / Part</th><th>Commodity</th><th>Defect</th><th>Aging</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>${us.length > max ? `<div class="hc-more">+${us.length - max} more units · click to see all</div>` : ''}`;
}
function hcHead(title, us, cap, T){
  const codes = uniq(us.map(u => u.mrbLoc).filter(Boolean)), old = us.length ? Math.max(...us.map(u => ageH(u, T))) / 24 : 0, nh = us.filter(u => isHeld(u.sn)).length, over = us.filter(u => ageH(u, T) / 24 > 7).length;
  return `<div class="hc-h"><b>${title}</b><span class="hc-n">${us.length}/${cap} units</span></div><div class="hc-s">${codes.length ? `MRB location <b class="mrbloc">${codes.map(esc).join('</b> <b class="mrbloc">')}</b> · ` : ''}${us.length ? `oldest <span class="aging-pill ${agingCls(old)}">${old.toFixed(1)}d</span>` : 'empty'}${over ? ` · <b class="bad-txt">${over} over aging</b>` : ''}${nh ? ` · <span class="status-badge st-hold">HOLD ${nh}</span>` : ''}</div>`;
}
function trayCardHTML(tk, us, T, foot){
  const l = parseLoc(tk);
  return hcHead(`Rack ${l.r} · Shelf ${l.s} · Stack ${l.st} · Tray ${l.t}`, us, PER_TRAY, T) + (us.length ? hcTable(us, T, u => 'P' + parseLoc(u.loc).p) : '') + (foot ? `<div class="hc-f">${foot}</div>` : '');
}
function stackCardHTML(sk, st){
  const us = []; for (let t = 1; t <= TRAYS; t++) us.push(...trayUnits(`${sk}-${st}-${t}`));
  const pr = stackPlan(sk, st);
  return hcHead(`Rack ${sk.slice(0, -1)} · Shelf ${sk.slice(-1)} · Stack ${st}`, us, PER_TRAY * TRAYS) + (pr ? `<div class="hc-s">Stack label Product <b>${esc(pr)}</b></div>` : '') + (us.length ? hcTable(us, undefined, u => { const x = parseLoc(u.loc); return `T${x.t}-P${x.p}`; }) : '') + '<div class="hc-f">Click to open the shelf</div>';
}
function unitCardHTML(u){
  const f = (k, v) => v ? `<dt>${k}</dt><dd>${v}</dd>` : '';
  return `<div class="hc-h"><b class="mono">${esc(u.sn)}</b><span>${stBadge(u)}</span></div><dl class="hc-d">${f('Product / Part', `${esc(u.product)}${u.partNum ? ` <small class="sub">${esc(u.partNum)}</small>` : ''}`)}${f('Commodity', esc(u.commodity || ''))}${f('Defect', esc(u.defect))}${f('Symptom', esc(u.symptom || ''))}${f('Severity', esc([u.severity, u.repair].filter(Boolean).join(' · ')))}${f('Location', locBoth(u))}${f('Aging', `${hcAge(u)} <small class="sub">Scan IN ${esc(fmtT(u.inAt))}${u.inBy ? ' · ' + esc(u.inBy) : ''}</small>`)}${f('Comment', hcCmt(u))}</dl>`;
}
const hcEl = (() => { const d = document.createElement('div'); d.id = 'hoverCard'; d.className = 'hover-card'; d.hidden = true; d.setAttribute('role', 'tooltip'); document.body.appendChild(d); return d; })();
let hcCur = null, hcTitle = null;
function hcHide(){ hcEl.hidden = true; if (hcTitle){ hcTitle.el.setAttribute('title', hcTitle.t); hcTitle = null; } hcCur = null; }
function hcPlace(e){ const w = hcEl.offsetWidth, h = hcEl.offsetHeight; let x = e.clientX + 18, y = e.clientY + 16; if (x + w > innerWidth - 8) x = Math.max(8, e.clientX - 18 - w); if (y + h > innerHeight - 8) y = Math.max(8, innerHeight - h - 8); hcEl.style.left = x + 'px'; hcEl.style.top = y + 'px'; }
document.addEventListener('mouseover', e => {
  const t = e.target.closest && e.target.closest('[data-hsn],[data-htk],[data-hsk]');
  if (!t){ if (hcCur) hcHide(); return; }
  if (t === hcCur) return;
  hcHide();
  let html = '';
  if (t.dataset.hsn){ const u = db.units[t.dataset.hsn]; if (u) html = unitCardHTML(u); }
  else if (t.dataset.htk){ const us = trayUnits(t.dataset.htk); html = trayCardHTML(t.dataset.htk, us); }
  else if (t.dataset.hsk){ html = stackCardHTML(t.dataset.hsk, +t.dataset.hst); }
  if (!html) return;
  const tt = t.closest('[title]'); if (tt){ hcTitle = { el: tt, t: tt.getAttribute('title') }; tt.removeAttribute('title'); }
  const host = t.closest('dialog[open]') || document.body; if (hcEl.parentNode !== host) host.appendChild(hcEl);   /* a modal dialog is on the top layer: the card must live inside it */
  hcCur = t; hcEl.innerHTML = html; hcEl.hidden = false; hcPlace(e);
});
document.addEventListener('mousemove', e => { if (hcCur) hcPlace(e); }, { passive: true });
document.addEventListener('scroll', () => { if (hcCur) hcHide(); }, { passive: true, capture: true });
document.addEventListener('mousedown', () => { if (hcCur) hcHide(); });
/* side view of one stack: 6 trays, tray 6 on top */
function stackPicHTML(tk){
  const l = parseLoc(tk); if (!l) return '';
  const rows = [];
  for (let t = TRAYS; t >= 1; t--){
    const k = `${l.r}${l.s}-${l.st}-${t}`, n = trayUnits(k).length;
    rows.push(`<div class="sp-tray${k === tk ? ' cur' : ''}${n ? '' : ' empty'}" data-tk="${k}" data-htk="${k}"><span>Tray ${t}</span><i style="width:${(n / PER_TRAY) * 100}%"></i><b>${n}/${PER_TRAY}</b></div>`);
  }
  return `<div class="sp-head">${l.r}${l.s} · Stack ${l.st} <small>(front view, tray 1 at the bottom)</small></div>${rows.join('')}`;
}

/* ===================== FILTERS (MRB WIP Storage filters + Resonance tick-box chips + search) ===================== */
const STATUS_OPTS = [['ALL', 'All'], ['wait_eng', 'Pending Update Status'], ['waiting_scan_out', 'Waiting Scan OUT'], ['repaired_drive', 'Repaired → Drive area'], ['return_td', 'Return TD'], ['scrap_approved', 'Scrap Approved'], ['hold', 'HOLD']];
const AGING_OPTS = [['ALL', 'All'], ['0_3', '0–3 Days'], ['4_6', '4–6 Days'], ['7', '7 Days'], ['over_7', '>7 Days (Over Aging)'], ['near_24', '16–24 h'], ['over_24', '> 24 h']];
function matchStatus(u, s){
  if (!s || s === 'ALL') return true;
  if (s === 'waiting_scan_out') return !u.outAt && !!u.dest;
  if (s === 'hold') return isHeld(u.sn);
  return statusCode(u) === s;
}
function matchAging(u, a){
  if (!a || a === 'ALL') return true;
  const d = agingDays(u), h = ageH(u);
  return { '0_3': d <= 3, '4_6': d >= 4 && d <= 6, '7': d === 7, over_7: d > OVER_AGING_D, near_24: h >= NEAR_H && h <= SLA_H, over_24: h > SLA_H }[a] ?? true;
}
const FILTER_DEFS = [
  { id:'rack', label:'Rack', get: () => Array.from({ length: RACKS }, (_, i) => String(i + 1)), of: u => String(parseLoc(u.loc)?.r || '') },
  { id:'shelf', label:'Shelf', get: () => SHELVES, of: u => parseLoc(u.loc)?.s || '' },
  { id:'commodity', label:'Commodity', get: () => uniq(wip().map(u => u.commodity || '')), of: u => u.commodity || '' },
  { id:'part', label:'Part No.', get: () => uniq(wip().map(u => u.partNum || '')), of: u => u.partNum || '' },
  { id:'symptom', label:'Symptom', get: () => uniq(wip().map(u => u.symptom || '')), of: u => u.symptom || '' },
  { id:'severity', label:'Severity', get: () => SEVERITY, of: u => u.severity || '' },
  { id:'repair', label:'Repairable?', get: () => REPAIR, of: u => u.repair || '' },
  { id:'inBy', label:'Scanned by', get: () => uniq(wip().map(u => u.inBy || '')), of: u => u.inBy || '' },
];
const uniq = a => [...new Set(a.filter(Boolean))].sort();
const chipState = Object.fromEntries(FILTER_DEFS.map(d => [d.id, new Set()]));
const F = () => ({ product: $('fProduct').value, defect: $('fDefect').value, status: $('fStatus').value, aging: $('fAging').value, fy: $('fFy').value, ww: $('fWw').value, q: $('searchBox').value.trim().toUpperCase() });
const unitText = u => [u.sn, u.product, u.partNum, u.commodity, u.defect, u.symptom, u.engComment, u.note, u.dest, statusOf(u), u.mrbLoc, u.loc, locTxt(u.loc, true), u.srcLoc, u.inBy, u.outBy].join(' ').toUpperCase();
function passes(u, f){
  if (f.product && f.product !== 'ALL' && u.product !== f.product) return false;
  if (f.defect && f.defect !== 'ALL' && u.defect !== f.defect) return false;
  if (!matchStatus(u, f.status)) return false;
  if (!matchAging(u, f.aging)) return false;
  if ((f.fy && f.fy !== 'ALL') || (f.ww && f.ww !== 'ALL')){ const w = fyww(u.inAt); if (f.fy && f.fy !== 'ALL' && w.fy !== f.fy) return false; if (f.ww && f.ww !== 'ALL' && w.ww !== f.ww) return false; }
  for (const d of FILTER_DEFS) if (chipState[d.id].size && chipState[d.id].has(d.of(u))) return false;
  if (f.q && !unitText(u).includes(f.q)) return false;
  return true;
}
function filteredWip(){ const f = F(); return wip().filter(u => passes(u, f)); }
function filtersActive(){ const f = F(); return ['product', 'defect', 'status', 'aging', 'fy', 'ww'].some(k => f[k] && f[k] !== 'ALL') || !!f.q || FILTER_DEFS.some(d => chipState[d.id].size); }
function buildFilterSelects(){
  const keep = id => $(id).value || 'ALL';
  const all = Object.values(db.units);
  const fys = uniq(all.map(u => fyww(u.inAt).fy)), wws = uniq(all.filter(u => { const fy = $('fFy').value; return !fy || fy === 'ALL' || fyww(u.inAt).fy === fy; }).map(u => fyww(u.inAt).ww));
  fillSelect('fProduct', [['ALL', 'All'], ...uniq([...db.lists.products, ...wip().map(u => u.product)])], keep('fProduct'));
  fillSelect('fDefect', [['ALL', 'All'], ...uniq([...db.lists.defects, ...wip().map(u => u.defect)])], keep('fDefect'));
  fillSelect('fStatus', STATUS_OPTS, keep('fStatus'));
  fillSelect('fAging', AGING_OPTS, keep('fAging'));
  fillSelect('fFy', [['ALL', 'All'], ...fys], keep('fFy'));
  fillSelect('fWw', [['ALL', 'All'], ...wws], keep('fWw'));
}
function buildFilterBar(barId, state, onChange){
  const bar = $(barId); if (!bar) return;
  bar.innerHTML = FILTER_DEFS.map(def => {
    const ex = state[def.id].size;
    return `<div class="filter-chip" data-id="${def.id}"><button type="button" class="chip-btn ${ex ? 'active' : ''}" data-toggle="${def.id}">${def.label}${ex ? `<span class="chip-count">-${ex}</span>` : ''}</button><div class="chip-panel" data-panel="${def.id}"></div></div>`;
  }).join('');
  FILTER_DEFS.forEach(def => renderChipPanel(bar, def, state, onChange));
  bar.onclick = e => {
    const b = e.target.closest('[data-toggle]'); if (!b) return;
    e.stopPropagation();
    const p = bar.querySelector(`[data-panel="${b.dataset.toggle}"]`), open = p.classList.contains('open');
    document.querySelectorAll('.chip-panel').forEach(x => x.classList.remove('open'));
    if (!open) p.classList.add('open');
  };
}
function renderChipPanel(bar, def, state, onChange){
  const values = def.get(), ex = state[def.id], panel = bar.querySelector(`[data-panel="${def.id}"]`), wasOpen = panel.classList.contains('open');
  panel.innerHTML = `<label class="all-row"><input type="checkbox" data-all ${ex.size ? '' : 'checked'}/> All</label>` + (values.map(v => `<label><input type="checkbox" value="${esc(v)}" ${ex.has(v) ? '' : 'checked'}/> ${esc(def.id === 'rack' ? 'Rack ' + v : v)}</label>`).join('') || '<p class="hint-small">No data</p>');
  if (wasOpen) panel.classList.add('open');
  panel.onchange = e => {
    if (e.target.matches('[data-all]')){ if (e.target.checked) ex.clear(); else values.forEach(v => ex.add(v)); }
    else if (e.target.checked) ex.delete(e.target.value); else ex.add(e.target.value);
    renderChipPanel(bar, def, state, onChange);
    const btn = bar.querySelector(`[data-toggle="${def.id}"]`);
    btn.classList.toggle('active', ex.size > 0); btn.innerHTML = `${def.label}${ex.size ? `<span class="chip-count">-${ex.size}</span>` : ''}`;
    onChange();
  };
  panel.onclick = e => e.stopPropagation();
}
document.addEventListener('click', e => { if (!e.target.closest('.filter-chip')) document.querySelectorAll('.chip-panel').forEach(p => p.classList.remove('open')); });
function renderActiveFilterText(){
  const f = F(), parts = [];
  const lbl = (opts, v) => (opts.find(o => o[0] === v) || [v, v])[1];
  if (f.product !== 'ALL') parts.push(`Product = ${f.product}`);
  if (f.defect !== 'ALL') parts.push(`Defect = ${f.defect}`);
  if (f.status !== 'ALL') parts.push(`Status = ${lbl(STATUS_OPTS, f.status)}`);
  if (f.aging !== 'ALL') parts.push(`Aging = ${lbl(AGING_OPTS, f.aging)}`);
  if (f.fy !== 'ALL') parts.push(`FY = ${f.fy}`);
  if (f.ww !== 'ALL') parts.push(`WW = ${f.ww}`);
  FILTER_DEFS.forEach(d => { if (chipState[d.id].size) parts.push(`${d.label} excludes ${chipState[d.id].size}`); });
  if (f.q) parts.push(`Search = ${f.q}`);
  $('activeFilterText').textContent = parts.length ? `Active Filter: ${parts.join(' | ')}` : 'Active Filter: All data';
  document.querySelectorAll('[data-quick]').forEach(c => { const [s, a] = c.dataset.quick.split('|'); c.classList.toggle('active-filter', parts.length > 0 && f.status === s && f.aging === a && f.product === 'ALL' && f.defect === 'ALL'); });
}
function quickFilter(status, aging){
  /* same as the real system: clicking the active KPI again clears it */
  const cs = $('fStatus').value || 'ALL', ca = $('fAging').value || 'ALL';
  if ((status !== 'ALL' && cs === status && ca === aging) || (status === 'ALL' && aging !== 'ALL' && ca === aging && cs === 'ALL')){ status = 'ALL'; aging = 'ALL'; }
  $('fStatus').value = status; $('fAging').value = aging; $('fProduct').value = 'ALL'; $('fDefect').value = 'ALL';
  renderOverview();
}
function resetFilters(){
  ['fProduct', 'fDefect', 'fStatus', 'fAging', 'fFy', 'fWw'].forEach(id => { $(id).value = 'ALL'; });
  $('searchBox').value = ''; Object.values(chipState).forEach(s => s.clear());
  buildFilterBar('filterBar', chipState, renderOverview); renderOverview();
}

/* ===================== DASHBOARD ===================== */
/* 2026-12-14 charts: one validated 8-slot categorical palette for every chart (light + dark steps live in mrb.css as --s1..--s8),
   assigned in fixed order; a 9th+ series folds into grey "Others". */
const PALETTE = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s7)', 'var(--s8)'];
/* status colours of the real system (Wait Engineer amber, Scrap Approved rose, Return TD indigo) + ours */
const ST_COLOR = { wait_eng:'#f59e0b', repaired_drive:'#0d9488', return_td:'#4f46e5', scrap_approved:'#e11d48', scan_out:'#64748b', hold:'#b45309' };
const AGING_COLOR = { '0-3':'#16a34a', '4-6':'#ca8a04', '7':'#ea580c', '>7':'#dc2626' };
const agingCls = d => d > 7 ? 'aging-over-7' : d > 6 ? 'aging-7' : d > 3 ? 'aging-4-6' : 'aging-0-3';
function donutSVG(rows, total, colorOf){
  const R0 = 52, C = 2 * Math.PI * R0; let off = 0;
  const gap = rows.length > 1 ? 2 : 0;
  const arcs = total ? rows.map((r, i) => { const len = r.n / total * C, vis = Math.max(0.5, len - gap), a = `<circle class="dn-seg" r="${R0}" cx="70" cy="70" fill="none" stroke="${colorOf(r, i)}" stroke-width="20" stroke-dasharray="${vis} ${C - vis}" stroke-dashoffset="${-off}" transform="rotate(-90 70 70)"><title>${esc(r.k)} · ${r.n} (${(r.n / total * 100).toFixed(1)}%)</title></circle>`; off += len; return a; }).join('') : `<circle r="${R0}" cx="70" cy="70" fill="none" stroke="var(--line)" stroke-width="22"/>`;
  return `<svg viewBox="0 0 140 140" role="img" aria-label="Total ${total}">${arcs}<text x="70" y="64" text-anchor="middle" class="dn-l">Total</text><text x="70" y="86" text-anchor="middle" class="dn-n">${fmt(total)}</text></svg>`;
}
const OTHER_C = 'var(--s-other)';
/* colour follows the entity, never its rank in the filtered view: the slot comes from the rank over ALL units in MRB (no filters),
   so filtering never repaints a product / defect; only a change in the real data can move it */
const stableOrder = f => countBy(wip(), f).map(x => x.k);
function productColor(p, order){ const i = (order || stableOrder(u => u.product)).indexOf(p); return i >= 0 && i < PALETTE.length ? PALETTE[i] : OTHER_C; }
function countBy(list, f){ const m = new Map(); list.forEach(u => { const k = f(u) || '(blank)'; m.set(k, (m.get(k) || 0) + 1); }); return [...m].map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n); }
let lastUpdated = 0;
function renderOverview(){
  renderActiveFilterText();
  const all = wip(), w = filteredWip(), f = F(), todayStart = new Date().setHours(0, 0, 0, 0);
  const pending = w.filter(u => !u.dest), waiting = w.filter(u => u.dest);
  const near = w.filter(u => ageBand(ageH(u)) === 2), over = w.filter(u => ageBand(ageH(u)) === 3), overAging = w.filter(u => agingDays(u) > OVER_AGING_D);
  const by = (list, d) => list.filter(u => (u.dest || u.outTo) === d).length;
  /* Scan OUT: in the chosen FY / WW, else this work week */
  const cur = fyww(Date.now()), wantFy = f.fy !== 'ALL' ? f.fy : cur.fy, wantWw = f.fy === 'ALL' && f.ww === 'ALL' ? cur.ww : f.ww;
  const outs = Object.values(db.units).filter(u => u.outAt && (() => { const x = fyww(u.outAt); return x.fy === wantFy && (wantWw === 'ALL' || x.ww === wantWw); })()
    && (f.product === 'ALL' || u.product === f.product) && (f.defect === 'ALL' || u.defect === f.defect));
  const outToday = Object.values(db.units).filter(u => u.outAt && Date.parse(u.outAt) >= todayStart);
  $('kWip').textContent = fmt(w.length);
  $('kPending').textContent = fmt(pending.length);
  $('kWaitOut').textContent = fmt(waiting.length);
  $('kWaitOutSub').textContent = `Scrap ${by(waiting, 'Scrap')} · Return TD ${by(waiting, 'Return TD')} · Drive ${by(waiting, 'Drive area')}`;
  $('kScanOut').textContent = fmt(outs.length);
  $('kScanOutSub').textContent = `${wantFy} ${wantWw === 'ALL' ? 'whole year' : wantWw} · Scrap ${by(outs, 'Scrap')} · Return ${by(outs, 'Return TD')} · Drive ${by(outs, 'Drive area')}`;
  $('kOverAging').textContent = fmt(overAging.length);
  $('kNear').textContent = fmt(near.length);
  $('kOver').textContent = fmt(over.length);
  $('kOver').closest('.kpi').classList.toggle('zero', !over.length);
  $('kNear').closest('.kpi').classList.toggle('zero', !near.length);
  $('kOverAging').closest('.kpi').classList.toggle('zero', !overAging.length);
  $('kCapN').textContent = `${((all.length / CAPACITY) * 100).toFixed(1)}%`;
  $('kCap').textContent = `${fmt(all.length)} / ${fmt(CAPACITY)} field`;
  $('kCapBar').style.width = `${Math.min(100, (all.length / CAPACITY) * 100)}%`;
  $('kHold').textContent = Object.keys(holdData).filter(sn => db.units[sn] && !db.units[sn].outAt).length;
  $('kOutToday').textContent = outToday.length;
  $('kOutTodaySub').textContent = `Drive ${by(outToday, 'Drive area')} · Return ${by(outToday, 'Return TD')} · Scrap ${by(outToday, 'Scrap')}`;
  $('qsSetting').textContent = `${$('inProduct').value || '-'} · ${$('inDefect').value || '-'}${$('inHold').checked ? ' · HOLD' : ''}`;
  updateTabCounts();
  renderRackGrid(new Set(w.map(u => u.sn)), { units: w });
  renderTopShelves(); renderHoldList(); renderAlerts(w); renderDispoSummary(w);
  renderAgingChart(w); renderStatusChart(w); renderTrends(w); renderCcBar(w); renderGroupTable('tProduct', w, u => u.product, 'fProduct', 'prodCount'); renderGroupTable('tDefect', w, u => u.defect, 'fDefect', 'defCount');
  renderOldest(w);
  renderTeamAlert();
  if (S3.ready()) S3.update();
}
function updateTabCounts(){
  const w = wip();
  $('tabPending').textContent = w.filter(u => !u.dest).length || '';
  $('tabWaitOut').textContent = w.filter(u => u.dest).length || '';
  const me = editor(); $('tabMine').textContent = me ? (w.filter(u => mine(u, me)).length || '') : '';
}
function shelfStats(r, s, match){
  const stacks = []; let n = 0, oldest = 0, hit = 0;
  for (let st = 1; st <= STACKS; st++){
    let c = 0, o = 0;
    for (let t = 1; t <= TRAYS; t++) for (const u of trayUnits(`${r}${s}-${st}-${t}`)){ c++; o = Math.max(o, ageH(u)); if (!match || match.has(u.sn)) hit++; }
    stacks.push({ c, o }); n += c; oldest = Math.max(oldest, o);
  }
  return { stacks, n, oldest, hit };
}
/* ---------- Color by: every unit gets the colour of its own Status / Aging / age (used by the 2D rack layouts + tray pictures) ---------- */
const COLOR_BY = {
  status: { label: 'Status', cats: [
    { k: 'wait_eng', t: 'Pending Update Status', c: '#f59e0b' },
    { k: 'repaired_drive', t: 'Repaired → Drive area', c: '#0d9488' },
    { k: 'return_td', t: 'Return TD', c: '#4f46e5' },
    { k: 'scrap_approved', t: 'Scrap Approved', c: '#e11d48' },
    { k: 'hold', t: 'HOLD', c: '#1f2937', stripe: true },
  ], of: u => isHeld(u.sn) ? 'hold' : statusCode(u) },
  aging: { label: 'Aging (days)', cats: [
    { k: '0-3', t: '0–3 Days', c: '#16a34a' },
    { k: '4-6', t: '4–6 Days', c: '#ca8a04' },
    { k: '7', t: '7 Days', c: '#ea580c' },
    { k: '>7', t: '>7 Days (Over Aging)', c: '#dc2626' },
  ], of: u => agingBucket(agingDays(u)) },
  age: { label: 'Hours in store (SLA 24 h)', cats: [
    { k: 'a1', t: '< 16 h', c: 'var(--brand)' },
    { k: 'a2', t: '16–24 h', c: 'var(--warn)' },
    { k: 'a3', t: '> 24 h', c: 'var(--danger)' },
  ], of: u => 'a' + ageBand(ageH(u)) },
};
let colorBy = COLOR_BY[localStorage.getItem('mrbColorByV1')] ? localStorage.getItem('mrbColorByV1') : 'status', colorFocus = '';
const cbCat = u => { const m = COLOR_BY[colorBy], k = m.of(u); return m.cats.find(c => c.k === k) || m.cats[0]; };
function colorBarHTML(units){
  const m = COLOR_BY[colorBy], cnt = {}; units.forEach(u => { const k = m.of(u); cnt[k] = (cnt[k] || 0) + 1; });
  const modes = Object.entries(COLOR_BY).map(([k, x]) => `<button type="button" data-cbmode="${k}" aria-checked="${k === colorBy}">${x.label}</button>`).join('');
  const chips = m.cats.map(c => `<button type="button" class="cb-chip${colorFocus === c.k ? ' on' : ''}${colorFocus && colorFocus !== c.k ? ' off' : ''}" data-cbfocus="${esc(c.k)}" title="Click = show only this group · click again = show all"><i class="${c.stripe ? 'stripe' : ''}" style="--cc:${c.c}"></i>${esc(c.t)}<b>${fmt(cnt[c.k] || 0)}</b></button>`).join('');
  return `<div class="cb-bar"><span class="cb-lbl">Color by</span><span class="seg sm cb-modes" role="radiogroup">${modes}</span><span class="cb-chips">${chips}${colorFocus ? '<button type="button" class="cb-clear" data-cbfocus="">Clear ✕</button>' : ''}</span></div>`;
}
document.addEventListener('click', e => {
  const md = e.target.closest('[data-cbmode]');
  if (md){ colorBy = md.dataset.cbmode; colorFocus = ''; localStorage.setItem('mrbColorByV1', colorBy); render(); return; }
  const fc = e.target.closest('[data-cbfocus]');
  if (fc){ colorFocus = fc.dataset.cbfocus === colorFocus ? '' : fc.dataset.cbfocus; render(); }
});
/* opts: el (grid id), barEl (Color-by bar id), units (what the legend counts), pickIn (Scan In: click = choose place), target ({sk, st}) */
function renderRackGrid(match, opts){
  opts = opts || {};
  const shelfOrder = SHELF_A_AT_BOTTOM ? [...SHELVES].reverse() : SHELVES;
  const filt = !opts.pickIn && filtersActive(), lit = lightMap(), cards = {}, mode = COLOR_BY[colorBy];
  const tgt = opts.target || null;
  for (let r = 1; r <= RACKS; r++){
    let tot0 = 0;
    const rows = shelfOrder.map(s => {
      const sk = `${r}${s}`, z = zoneOf(sk);
      let n = 0;
      const cells = [], tot = new Map();
      for (let st = 1; st <= STACKS; st++){
        const by = new Map(); let c = 0;
        for (let t = 1; t <= TRAYS; t++) for (const u of trayUnits(`${sk}-${st}-${t}`)){
          if (filt && match && !match.has(u.sn)) continue;
          const k = mode.of(u); if (colorFocus && k !== colorFocus) continue;   /* focus = show only that group */
          c++; by.set(k, (by.get(k) || 0) + 1); tot.set(k, (tot.get(k) || 0) + 1);
        }
        n += c;
        /* one cell per stack: filled with the colours of its units in proportion (hard stops) + the count */
        let acc = 0; const stops = [];
        mode.cats.filter(x => by.get(x.k)).forEach(x => { const a0 = acc / c * 100; acc += by.get(x.k); stops.push(`${x.c} ${a0.toFixed(1)}% ${(acc / c * 100).toFixed(1)}%`); });
        const tip = `Stack ${st}: ${c} unit${c === 1 ? '' : 's'}` + mode.cats.filter(x => by.get(x.k)).map(x => ` · ${x.t} ${by.get(x.k)}`).join('');
        const isT = tgt && tgt.sk === sk && tgt.st === st;
        const striped = mode.cats.some(x => x.stripe && by.get(x.k));   /* HOLD inside = dashed outline */
        cells.push(`<i class="rg-cell${c ? '' : ' empty'}${isT ? ' tgt' : ''}${striped ? ' has-hold' : ''}" style="${c ? `background:linear-gradient(90deg,${stops.join(',')})` : ''}" data-hsk="${sk}" data-hst="${st}" aria-label="${esc(tip)}">${c || (isT ? '▼' : '')}</i>`);
      }
      const pills = mode.cats.filter(x => tot.get(x.k)).map(x => `<em class="${x.stripe ? 'stripe' : ''}" style="--cc:${x.c}" title="${esc(x.t)}">${tot.get(x.k)}</em>`).join('');
      tot0 += n;
      const dim = (colorFocus && !n) || (filt && !n);
      const l = Object.entries(lit).find(([k]) => k.startsWith(sk + '-'));
      return `<button type="button" class="rg-shelf rg2${z.hold ? ' zone-hold' : ''}${dim ? ' dim' : ''}${l ? ' lit-' + l[1].kind : ''}${tgt && tgt.sk === sk ? ' rg-target' : ''}" ${opts.pickIn ? 'data-inshelf' : 'data-shelf'}="${sk}" title="${sk} · ${n} unit${n === 1 ? '' : 's'}${filt ? ' (matching filter)' : ''}${z.products.length || z.defects.length ? ` · zone ${[...z.products, ...z.defects].join(', ')}` : ''}${z.hold ? ' · HOLD zone' : ''}${opts.pickIn ? ' · click = choose the place on this shelf' : ''}"><span class="rg-name">${sk}</span><span class="rg-pills">${pills || '<small>empty</small>'}</span><span class="rg-n">${n || ''}</span><span class="rg-cells">${cells.join('')}</span></button>`;
    }).join('');
    cards[r] = (`<div class="rg-rack ${rackPos(r).row % 2 ? 'face-down' : 'face-up'}"><div class="rg-head"><b>Rack ${r}</b><span>${tot0}</span></div>${rows}</div>`);
  }
  if (opts.barEl || !opts.el) $(opts.barEl || 'rgColorBar').innerHTML = colorBarHTML(opts.units || wip());
  /* floor plan as seen from above: island 1 (rows 1+2), centre aisle, island 2 (rows 3+4) with door 1 / door 2 at its ends */
  const row = i => `<div class="rg-row">${Array.from({ length: PER_ROW }, (_, c) => cards[rackAt(i, c)]).join('')}</div>`;
  const html = [
    `<div class="rg-aisle">Aisle · pick from row 1</div>`,
    `<div class="rg-island"><div class="rg-isl-h">Island 1 · row 1 + row 2 back to back</div>${row(0)}<div class="rg-back" title="Racks back to back"></div>${row(1)}</div>`,
    `<div class="rg-aisle">Centre aisle · pick from rows 2 and 3</div>`,
    `<div class="rg-island isl2"><div class="rg-isl-h"><span class="rg-door">${ic('door')} Door 1</span><span>Island 2 · row 3 + row 4 back to back</span><span class="rg-door">Door 2 ${ic('door')}</span></div>${row(2)}<div class="rg-back" title="Racks back to back"></div>${row(3)}</div>`,
    `<div class="rg-aisle">Aisle · pick from row 4</div>`,
  ];
  $(opts.el || 'rackGrid').innerHTML = html.join('');
}
function renderTopShelves(){
  const list = SHELF_KEYS.map(sk => ({ sk, n: shelfUnits(sk).length })).filter(x => x.n).sort((a, b) => b.n - a.n).slice(0, 5);
  $('topItems').innerHTML = list.length ? list.map((x, i) => `<button type="button" class="top-row" data-shelf="${x.sk}"><span class="top-rank">${i + 1}</span><span class="top-main"><b>Shelf ${x.sk}</b><span class="bar"><span style="width:${x.n / PER_SHELF * 100}%"></span></span></span><b class="top-n">${x.n}<small>/${PER_SHELF}</small></b></button>`).join('') : '<p class="empty-note">No units in the store yet</p>';
}
function renderHoldList(){
  const list = Object.entries(holdData).filter(([sn]) => db.units[sn] && !db.units[sn].outAt);
  $('holdList').innerHTML = list.length ? list.map(([sn, h]) => { const u = db.units[sn], why = zoneWhy({ product: u.product, defect: u.defect, held: true }, parseLoc(u.loc)?.sk || ''); return `<div class="hold-row">
    <button type="button" class="link mono" data-unit="${esc(sn)}">${esc(sn)}</button><span>${esc(locTxt(u.loc, true))}</span><small>${esc(h.reason)} · ${esc(h.by)} · ${fmtT(h.t)}</small>
    ${why ? `<small class="warn-txt">${ic('alert')} ${esc(why)}</small>` : ''}<button type="button" class="btn ghost sm" data-release="${esc(sn)}">Release Hold</button></div>`; }).join('') : '<p class="empty-note">No units on Hold</p>';
}
function renderAlerts(w){
  const over = w.filter(u => ageH(u) > SLA_H).sort((a, b) => Date.parse(a.inAt) - Date.parse(b.inAt));
  const viol = zoneViolations();
  const items = [
    ...clashes.map(c => `<div class="alert-row bad"><b>Duplicate location ${esc(locTxt(c, true))}</b><small>2 serials in one pocket · check the shelf and move one</small></div>`),
    ...over.slice(0, 10).map(u => `<button type="button" class="alert-row ${agingDays(u) > OVER_AGING_D ? 'bad' : 'warn'}" data-unit="${esc(u.sn)}"><b>${esc(u.sn)}</b><span>${esc(locTxt(u.loc, true))}</span><small>${agingDays(u) > OVER_AGING_D ? 'Over Aging ' : ''}${ageTxt(u)} · ${esc(statusOf(u))}</small></button>`),
    ...viol.slice(0, 5).map(x => `<button type="button" class="alert-row warn" data-unit="${esc(x.u.sn)}"><b>Wrong zone ${esc(x.u.sn)}</b><small>${esc(x.why)}</small></button>`),
  ];
  $('alerts').innerHTML = items.length ? items.join('') + (over.length > 10 ? `<button type="button" class="link" data-over>View all ${over.length} units →</button>` : '') : '<p class="empty-note">No units over 24 h</p>';
}
function renderDispoSummary(w){
  const row = (k, n, cls, quick) => `<button type="button" class="sum-row ${cls || ''}" ${quick ? `data-quick-row="${quick}"` : ''}><span>${k}</span><b>${n}</b></button>`;
  const c = s => w.filter(u => matchStatus(u, s)).length;
  $('jobSummary').innerHTML = `<div class="sum-title">Status</div>
    ${row(ST.wait_eng, c('wait_eng'), 'pend', 'wait_eng|ALL')}${row(ST.repaired_drive, c('repaired_drive'), 'drive', 'repaired_drive|ALL')}${row(ST.return_td, c('return_td'), 'ret', 'return_td|ALL')}${row(ST.scrap_approved, c('scrap_approved'), 'scrap', 'scrap_approved|ALL')}
    <div class="sum-title">Repairable?</div>${REPAIR.map(r => row(r, w.filter(u => u.repair === r).length)).join('')}
    <div class="sum-title">Severity</div>${SEVERITY.map(r => row(r, w.filter(u => u.severity === r).length)).join('')}`;
}
/* WIP by Aging: one column per bucket, stacked by product (top 8 products keep their colour, the rest = Others) */
/* ===================== DASHBOARD CONTROL-ROOM BAR / DRAWERS / TABS ===================== */
function renderCcBar(w){
  if (!$('ccStats')) return;
  const all = wip(), today = new Date().setHours(0, 0, 0, 0);
  const outT = Object.values(db.units).filter(u => u.outAt && Date.parse(u.outAt) >= today), ok = outT.filter(u => Date.parse(u.outAt) - Date.parse(u.inAt) <= SLA_H * 3600e3).length;
  const over = all.filter(u => ageBand(ageH(u)) === 3).length, near = all.filter(u => ageBand(ageH(u)) === 2).length;
  const chip = (lbl, val, cls, tip) => `<span class="cc-stat ${cls || ''}" title="${esc(tip || '')}"><small>${lbl}</small><b>${val}</b></span>`;
  $('ccStats').innerHTML = chip('WIP', fmt(all.length), '', 'Units in the store now (ignores filters)')
    + chip('Over 24 h', fmt(over), over ? 'bad' : 'good', 'In the store more than 24 h')
    + chip('Near 24 h', fmt(near), near ? 'warn' : '', '16–24 h in store')
    + chip('Out today · within 24 h', outT.length ? `${ok}/${outT.length} · ${Math.round(ok / outT.length * 100)}%` : '-', outT.length && ok < outT.length ? 'warn' : '', 'Units scanned OUT today that left within 24 h')
    + chip('Capacity', `${(all.length / CAPACITY * 100).toFixed(1)}%`, '', `${fmt(all.length)} / ${fmt(CAPACITY)} field`);
  const f = F(), n = ['product', 'defect', 'status', 'aging', 'fy', 'ww'].filter(k => f[k] && f[k] !== 'ALL').length + (f.q ? 1 : 0) + FILTER_DEFS.reduce((a, d) => a + chipState[d.id].size, 0);
  $('ccFilterN').hidden = !n; $('ccFilterN').textContent = n;
  $('ccFilterBtn').classList.toggle('on', !!n);
  const nA = $('alerts').querySelectorAll('button, .alert-row').length, nH = Object.keys(holdData).filter(sn => db.units[sn] && !db.units[sn].outAt).length;
  const tabs = $('ccQueueTabs');
  tabs.querySelector('[data-q="alerts"]').innerHTML = `Alerts${nA ? ` <em>${nA}</em>` : ''}`;
  tabs.querySelector('[data-q="hold"]').innerHTML = `Hold${nH ? ` <em>${nH}</em>` : ''}`;
}
function sparkline(id, vals){
  const el = $(id); if (!el || !vals.length) return;
  const W = 96, H = 30, mx = Math.max(1, ...vals), mn = Math.min(...vals), rng = Math.max(1, mx - mn);
  const X = i => 2 + i * (W - 6) / Math.max(1, vals.length - 1), Y = v => H - 3 - (v - mn) / rng * (H - 8);
  const d = vals.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('');
  el.setAttribute('viewBox', `0 0 ${W} ${H}`); el.setAttribute('width', W); el.setAttribute('height', H);
  el.innerHTML = `<path d="${d}L${X(vals.length - 1)},${H}L${X(0)},${H}Z" fill="currentColor" opacity=".1"/><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="${X(vals.length - 1)}" cy="${Y(vals[vals.length - 1])}" r="2.6" fill="currentColor"/>`;
}
const ccToggle = (btn, drawer, focus) => $(btn).addEventListener('click', () => {
  const open = $(drawer).hidden; $(drawer).hidden = !open; $(btn).setAttribute('aria-expanded', String(open)); $(btn).classList.toggle('open', open);
  if (open && focus) setTimeout(() => $(focus).focus(), 30);
});
if ($('ccFilterBtn')){
  $('ccFilterBtn').addEventListener('click', () => $('filterPanel').scrollIntoView({ behavior: 'smooth', block: 'start' })); ccToggle('ccQsBtn', 'ccQsDrawer', 'qsScan');
  /* More views: remember open / closed; the 3D stage needs a resize when it becomes visible */
  $('dashMore').open = localStorage.getItem('mrbDashMoreV1') === '1';
  $('dashMore').addEventListener('toggle', () => { localStorage.setItem('mrbDashMoreV1', $('dashMore').open ? '1' : '0'); if ($('dashMore').open){ renderOverview(); setTimeout(() => window.dispatchEvent(new Event('resize')), 60); } });
  $('ccNotify').addEventListener('click', () => $('notifyTeamBtn').click());
  $('cc3dFull').addEventListener('click', () => setTab('3d'));
  const tabsOf = (bar, attr, cls) => $(bar).addEventListener('click', e => {
    const b = e.target.closest(`[data-${attr}]`); if (!b) return;
    $(bar).querySelectorAll(`[data-${attr}]`).forEach(x => x.setAttribute('aria-checked', String(x === b)));
    b.closest('.cc-card').querySelectorAll('.' + cls).forEach(x => { x.hidden = x.dataset[attr] !== b.dataset[attr]; });
  });
  tabsOf('ccQueueTabs', 'q', 'cc-q');
}
/* ===================== TREND CHARTS (dashboard) =====================
   Plain SVG, one y-axis each, thin marks with rounded data ends, recessive grid, legend for 2+ series,
   hover tooltip on every mark, and a table view under each chart (colour is never the only way to read it). */
const VZD = 86400000;
const dayStart = t => new Date(t).setHours(0, 0, 0, 0);
const dLbl = t => new Date(t).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
function niceMax(v){ if (v <= 0) return 4; const e = Math.pow(10, Math.floor(Math.log10(v))), f = v / e; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * e; }
function barD(x, y, w, h, r){ if (h <= 0) return ''; r = Math.min(r, w / 2, h); return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`; }
function vzFrame(W, H, max, fmtY){
  const L = 38, R = 10, T = 14, B = 24, ih = H - T - B, iw = W - L - R;
  /* round tick steps (1 / 2 / 5 × 10ⁿ, never below 1 unit), and the top of the axis sits on a tick */
  const raw = max / 4, e = Math.pow(10, Math.floor(Math.log10(raw || 1))), fr = raw / e, step = Math.max(1, (fr <= 1 ? 1 : fr <= 2 ? 2 : fr <= 5 ? 5 : 10) * e);
  max = Math.max(step, Math.ceil(max / step - 1e-9) * step);
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const y = v => T + ih - v / max * ih;
  const grid = ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="vz-grid${v ? '' : ' base'}"/><text x="${L - 6}" y="${y(v) + 3.5}" class="vz-ax" text-anchor="end">${(fmtY || fmt)(v)}</text>`).join('');
  return { L, R, T, B, ih, iw, y, grid, max };
}
const vzLegend = items => `<div class="chart-legend vz-legend">${items.map(([c, t]) => `<span><i style="background:${c}"></i>${esc(t)}</span>`).join('')}</div>`;
const vzTable = (head, rows) => `<details class="vz-table"><summary>View as table</summary><div class="table-wrap"><table><thead><tr>${head.map((h, i) => `<th${i ? ' class="n"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${i ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
/* columns of (stacked or grouped) bars; cols = [{ label, tip, segs: [{ v, c, name }] }] */
function vzBars(id, cols, opt){
  const el = $(id); if (!el) return;
  const W = Math.max(300, el.clientWidth - 32), H = opt.h || 210, group = opt.group;
  const tot = c => group ? Math.max(0, ...c.segs.map(s => s.v)) : c.segs.reduce((a, s) => a + s.v, 0);
  const max = opt.max || niceMax(Math.max(...cols.map(tot)));
  const f = vzFrame(W, H, max, opt.fmtY), n = cols.length, slot = f.iw / n, bw = Math.max(4, Math.min(group ? 12 : 26, slot * (group ? 0.32 : 0.6)));
  let marks = '', hits = '', lbl = '';
  const every = Math.ceil(n / Math.floor(f.iw / 46));
  cols.forEach((c, i) => {
    const x0 = f.L + slot * i; marks += `<g class="vz-col">`;
    if (group){
      const gw = bw * c.segs.length + 2 * (c.segs.length - 1), gx = x0 + (slot - gw) / 2;
      c.segs.forEach((s, j) => { const h = f.ih * s.v / f.max; marks += `<path d="${barD(gx + j * (bw + 2), f.y(s.v), bw, h, 3)}" fill="${s.c}" class="vz-mark"/>`; });
    } else {
      let acc = 0; const bx = x0 + (slot - bw) / 2, segs = c.segs.filter(s => s.v > 0);
      segs.forEach((s, j) => {
        const top = j === segs.length - 1, y1 = f.y(acc + s.v), h = f.ih * s.v / f.max - (top ? 0 : 2);
        marks += top ? `<path d="${barD(bx, y1, bw, h, 4)}" fill="${s.c}" class="vz-mark"/>` : `<rect x="${bx}" y="${y1 + 2}" width="${bw}" height="${Math.max(0, h)}" fill="${s.c}" class="vz-mark"/>`;
        acc += s.v;
      });
      /* selective labels: a value sits above its bar only when it fits the column; otherwise only the latest column keeps one (hover / table for the rest) */
      const tv = opt.totals && acc ? String(opt.totalFmt ? opt.totalFmt(c, acc) : acc) : '';
      if (tv && (tv.length * 7 <= slot - 2 || i === n - 1)) marks += `<text x="${bx + bw / 2}" y="${f.y(acc) - 5}" class="vz-val" text-anchor="${i === n - 1 && tv.length * 7 > slot - 2 ? 'end' : 'middle'}" dx="${i === n - 1 && tv.length * 7 > slot - 2 ? bw / 2 : 0}">${tv}</text>`;
    }
    if ((i % every === 0 && n - 1 - i >= every * 0.75) || i === n - 1) lbl += `<text x="${x0 + slot / 2}" y="${H - 7}" class="vz-ax" text-anchor="middle">${esc(c.label)}</text>`;
    marks += `<rect x="${x0}" y="${f.T}" width="${slot}" height="${f.ih}" class="vz-hit" data-tip="${esc(c.tip)}"/></g>`;
  });
  const ref = opt.ref != null ? `<line x1="${f.L}" x2="${W - f.R}" y1="${f.y(opt.ref)}" y2="${f.y(opt.ref)}" class="vz-ref"/><text x="${f.L + 6}" y="${f.y(opt.ref) - 5}" class="vz-ax vz-reftxt" text-anchor="start">${esc(opt.refTxt || '')}</text>` : '';
  el.innerHTML = (opt.legend ? vzLegend(opt.legend) : '') + `<svg class="vz-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opt.aria || '')}">${f.grid}${hits}${marks}${ref}${lbl}</svg>` + (opt.table || '');
}
function vzLine(id, pts, opt){
  const el = $(id); if (!el) return;
  const W = Math.max(300, el.clientWidth - 32), H = opt.h || 210, max = niceMax(Math.max(...pts.map(p => p.v)) * 1.08);
  const f = vzFrame(W, H, max), n = pts.length, step = f.iw / Math.max(1, n - 1), X = i => f.L + step * i;
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${f.y(p.v).toFixed(1)}`).join('');
  const area = `${line}L${X(n - 1)},${f.y(0)}L${X(0)},${f.y(0)}Z`;
  const every = Math.ceil(n / Math.floor(f.iw / 52));
  let lbl = '', hits = '';
  pts.forEach((p, i) => {
    if ((i % every === 0 && n - 1 - i >= every * 0.75) || i === n - 1) lbl += `<text x="${X(i)}" y="${H - 7}" class="vz-ax" text-anchor="${i === n - 1 ? 'end' : i ? 'middle' : 'start'}">${esc(p.label)}</text>`;
    hits += `<g class="vz-pt"><rect x="${X(i) - step / 2}" y="${f.T}" width="${step}" height="${f.ih}" class="vz-hit" data-tip="${esc(p.tip)}"/><line x1="${X(i)}" x2="${X(i)}" y1="${f.T}" y2="${f.y(0)}" class="vz-cross"/><circle cx="${X(i)}" cy="${f.y(p.v)}" r="4.5" class="vz-dot" fill="${opt.c}"/></g>`;
  });
  const last = pts[n - 1], gid = 'vzg_' + id;
  el.innerHTML = `<svg class="vz-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opt.aria || '')}"><defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${opt.c}" stop-opacity=".28"/><stop offset="1" stop-color="${opt.c}" stop-opacity="0"/></linearGradient></defs>${f.grid}<path d="${area}" fill="url(#${gid})"/><path d="${line}" fill="none" stroke="${opt.c}" stroke-width="2" stroke-linejoin="round"/>
    <circle cx="${X(n - 1)}" cy="${f.y(last.v)}" r="9" fill="${opt.c}" opacity=".18" class="vz-pulse"/><circle cx="${X(n - 1)}" cy="${f.y(last.v)}" r="4.5" fill="${opt.c}" stroke="var(--surface)" stroke-width="2"/><text x="${X(n - 1) - 8}" y="${f.y(last.v) - 9}" class="vz-val" text-anchor="end">${fmt(last.v)}</text>${lbl}${hits}</svg>` + (opt.table || '');
}
function renderTrends(w){
  if (!$('chInOut')) return;
  const f = F(), C1 = 'var(--vz-1)', C2 = 'var(--vz-2)', C3 = 'var(--vz-3)';
  const units = Object.values(db.units).filter(u => (f.product === 'ALL' || u.product === f.product) && (f.defect === 'ALL' || u.defect === f.defect));
  const today = dayStart(Date.now()), days = n => Array.from({ length: n }, (_, i) => today - (n - 1 - i) * VZD);
  const filt = f.product !== 'ALL' || f.defect !== 'ALL' ? ` · filter ${[f.product, f.defect].filter(x => x !== 'ALL').join(' / ')}` : '';
  /* 1 · IN / OUT per day, 14 days */
  const d14 = days(14), inN = new Map(), outN = new Map(), slaOk = new Map();
  units.forEach(u => {
    const a = dayStart(u.inAt); inN.set(a, (inN.get(a) || 0) + 1);
    if (u.outAt){ const b = dayStart(u.outAt); outN.set(b, (outN.get(b) || 0) + 1); if (Date.parse(u.outAt) - Date.parse(u.inAt) <= SLA_H * 3600e3) slaOk.set(b, (slaOk.get(b) || 0) + 1); }
  });
  const io = d14.map(d => ({ d, i: inN.get(d) || 0, o: outN.get(d) || 0 }));
  vzBars('chInOut', io.map(r => ({ label: dLbl(r.d), tip: `${dLbl(r.d)}<br>IN ${r.i} · OUT ${r.o}<br>net ${r.i - r.o >= 0 ? '+' : ''}${r.i - r.o}`, segs: [{ v: r.i, c: C1 }, { v: r.o, c: C2 }] })),
    { group: true, legend: [[C1, 'Scan IN'], [C2, 'Scan OUT']], aria: 'Daily Scan IN and Scan OUT, 14 days',
      table: vzTable(['days', 'IN', 'OUT', 'Net'], io.map(r => [dLbl(r.d), r.i, r.o, (r.i - r.o >= 0 ? '+' : '') + (r.i - r.o)])) });
  $('chInOutSub').textContent = `14-day total · IN ${io.reduce((a, r) => a + r.i, 0)} · OUT ${io.reduce((a, r) => a + r.o, 0)}${filt}`;
  /* 2 · WIP at the end of each day, 30 days */
  const d30 = days(30), spans = units.map(u => [Date.parse(u.inAt), u.outAt ? Date.parse(u.outAt) : Infinity]);
  const wipAt = d30.map(d => { const T = Math.min(Date.now(), d + VZD - 1); return { d, v: spans.filter(([a, b]) => a <= T && b > T).length }; });
  vzLine('chWip30', wipAt.map(r => ({ label: dLbl(r.d), v: r.v, tip: `${dLbl(r.d)} (end of day)<br>WIP ${fmt(r.v)} units · ${(r.v / CAPACITY * 100).toFixed(1)}% of ${fmt(CAPACITY)} field` })),
    { c: C1, aria: 'End-of-day WIP, 30 days', table: vzTable(['days', 'WIP', '% capacity'], wipAt.map(r => [dLbl(r.d), fmt(r.v), (r.v / CAPACITY * 100).toFixed(1) + '%'])) });
  sparkline('sp_kWip', wipAt.slice(-14).map(r => r.v));
  const atEnd = (d, minAge) => { const T = Math.min(Date.now(), d + VZD - 1); return spans.filter(([a, b]) => a <= T - minAge && b > T).length; };
  sparkline('sp_kOver', d14.map(d => atEnd(d, SLA_H * 3600e3))); sparkline('sp_kOverAging', d14.map(d => atEnd(d, OVER_AGING_D * VZD)));
  const w0 = wipAt[0].v, w1 = wipAt[wipAt.length - 1].v;
  $('chWip30Sub').textContent = `Now ${fmt(w1)} units (${(w1 / CAPACITY * 100).toFixed(1)}% of capacity) · 30 days ago ${fmt(w0)}${filt}`;
  /* 3 · share scanned out within 24 h, per day of Scan OUT */
  const sla = d14.map(d => ({ d, n: outN.get(d) || 0, ok: slaOk.get(d) || 0 }));
  vzBars('chSla', sla.map(r => ({ label: dLbl(r.d), tip: r.n ? `${dLbl(r.d)}<br>Out within 24 h ${r.ok}/${r.n} units (${Math.round(r.ok / r.n * 100)}%)` : `${dLbl(r.d)}<br>No units out`, segs: [{ v: r.n ? r.ok / r.n * 100 : 0, c: C1 }] })),
    { max: 100, fmtY: v => v + '%', totals: true, totalFmt: (c, v) => Math.round(v) + '%', ref: 100, refTxt: 'SLA = every unit out within 24 h', aria: 'Daily % of units out within 24 hours',
      table: vzTable(['Out date', 'Out', 'Within 24 h', '%'], sla.map(r => [dLbl(r.d), r.n, r.ok, r.n ? Math.round(r.ok / r.n * 100) + '%' : '-'])) });
  const sn = sla.reduce((a, r) => a + r.n, 0), so = sla.reduce((a, r) => a + r.ok, 0);
  $('chSlaSub').textContent = sn ? `14 days · on time ${so}/${sn} units (${Math.round(so / sn * 100)}%) · time = Scan OUT − Scan IN${filt}` : `No units out in these 14 days${filt}`;
  /* 4 · Scan OUT by destination, last 8 work weeks */
  const DST = [['Drive area', C1, 'Drive area (repaired)'], ['Return TD', C2, 'Return TD'], ['Scrap', C3, 'Scrap']];
  const wk = Array.from({ length: 8 }, (_, i) => fyww(Date.now() - (7 - i) * 7 * VZD)).map(x => ({ key: x.fy + ' ' + x.ww, ww: x.ww, by: {} }));
  const wkMap = new Map(wk.map(x => [x.key, x]));
  units.forEach(u => { if (!u.outAt) return; const x = fyww(u.outAt), r = wkMap.get(x.fy + ' ' + x.ww); if (r) r.by[u.outTo] = (r.by[u.outTo] || 0) + 1; });
  vzBars('chDest', wk.map(r => ({ label: r.ww, tip: `${r.key}<br>${DST.map(([k, , t]) => `${t} ${r.by[k] || 0}`).join('<br>')}`, segs: DST.map(([k, c]) => ({ v: r.by[k] || 0, c })) })),
    { totals: true, legend: DST.map(([, c, t]) => [c, t]), aria: 'Scan OUT by destination, 8 weeks',
      table: vzTable(['Week', ...DST.map(d => d[2]), 'Total'], wk.map(r => [r.key, ...DST.map(([k]) => r.by[k] || 0), DST.reduce((a, [k]) => a + (r.by[k] || 0), 0)])) });
  /* 5 · how full each rack is (shelf A / B / C) — current WIP after filters */
  const SH = [['A', C1], ['B', C2], ['C', C3]], rk = Array.from({ length: RACKS }, (_, i) => ({ r: i + 1, A: 0, B: 0, C: 0 }));
  w.forEach(u => { const l = parseLoc(u.loc); if (l) rk[l.r - 1][l.s]++; });
  const capR = PER_SHELF * SHELVES.length;
  vzBars('chRack', rk.map(x => { const t = x.A + x.B + x.C; return { label: String(x.r), tip: `Rack ${x.r} · ${t}/${fmt(capR)} pockets (${(t / capR * 100).toFixed(1)}%)<br>Shelf A ${x.A} · B ${x.B} · C ${x.C}`, segs: SH.map(([s, c]) => ({ v: x[s], c })) }; }),
    { totals: true, legend: SH.map(([s, c]) => [c, `Shelf ${s} (${shelfName(s)})`]), aria: 'Units per rack by shelf',
      table: vzTable(['Rack', 'A', 'B', 'C', 'Total', '% capacity'], rk.map(x => { const t = x.A + x.B + x.C; return [x.r, x.A, x.B, x.C, t, (t / capR * 100).toFixed(1) + '%']; })) });
  /* 6 · Pareto of defects in WIP: biggest first, cumulative share; the defects that make up the first 80% are in full colour */
  const pr = countBy(w, u => u.defect), tot = w.length || 1; let cum = 0;
  const rows = pr.map(r => { const prev = cum; cum += r.n; return { ...r, cum: cum / tot * 100, top: prev / tot < 0.8 }; });
  const mx = Math.max(1, ...rows.map(r => r.n));
  const cut = rows.findIndex(r => !r.top);
  $('chPareto').innerHTML = rows.length ? `<div class="pareto">${rows.map((r, i) => `${i && i === cut ? '<div class="pa-cut"><span>80%</span></div>' : ''}<button type="button" class="pa-row${r.top ? ' top' : ''}" data-group="fDefect" data-val="${esc(r.k)}" data-tip="${esc(r.k)}<br>${r.n} units · ${(r.n / tot * 100).toFixed(1)}%<br>Cumulative ${r.cum.toFixed(1)}%">
      <span class="pa-k">${esc(r.k)}</span><span class="pa-bar"><i style="width:${r.n / mx * 100}%"></i></span><b>${r.n}</b><small>${r.cum.toFixed(0)}%</small></button>`).join('')}</div>
    <p class="hint-small pa-note">Dark = the groups that make the first 80% (fix these first) · right number = cumulative % · click to filter</p>`
    : '<p class="empty-note">No data for these filters</p>';
}
/* one tooltip for every chart mark */
(() => {
  const tip = document.createElement('div'); tip.className = 'vz-tip'; tip.hidden = true; document.body.appendChild(tip);
  document.addEventListener('mousemove', e => {
    const t = e.target.closest && e.target.closest('.vz-hit[data-tip], .pa-row[data-tip]');
    if (!t){ tip.hidden = true; return; }
    tip.innerHTML = t.dataset.tip; tip.hidden = false;
    const r = tip.getBoundingClientRect(), x = Math.min(window.innerWidth - r.width - 8, e.clientX + 14), y = e.clientY - r.height - 12 < 4 ? e.clientY + 16 : e.clientY - r.height - 12;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  });
  let rt = 0; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (tab === 'overview') renderTrends(filteredWip()); }, 200); });
})();
function renderAgingChart(w){
  const stable = stableOrder(u => u.product), order = countBy(w, u => u.product).map(x => x.k);
  const top = order.filter(p => { const i = stable.indexOf(p); return i >= 0 && i < PALETTE.length; });
  const key = u => top.includes(u.product) ? u.product : 'Others';
  const series = [...top, ...(order.length > top.length ? ['Others'] : [])];
  const data = AGING_BUCKETS.map(b => { const l = w.filter(u => agingBucket(agingDays(u)) === b); return { b, n: l.length, by: Object.fromEntries(series.map(s => [s, l.filter(u => key(u) === s).length])) }; });
  const mx = Math.max(1, ...data.map(d => d.n));
  const col = s => s === 'Others' ? OTHER_C : productColor(s, stable);
  $('chAging').innerHTML = w.length ? `<div class="vbars">${data.map(d => `<div class="vb-col" data-aging="${{ '0-3': '0_3', '4-6': '4_6', '7': '7', '>7': 'over_7' }[d.b]}">
      <b class="vb-n">${d.n || ''}</b><div class="vb-stack">${series.filter(s => d.by[s]).map(s => `<i style="height:${d.by[s] / mx * 100}%;background:${col(s)}" title="${esc(s)} · ${d.b} days · ${d.by[s]} units"></i>`).join('')}</div><span class="vb-l ${d.b === '>7' ? 'bad-txt' : ''}">${d.b} days</span></div>`).join('')}</div>
    <div class="chart-legend sq">${series.map(s => `<span><i style="background:${col(s)}"></i>${esc(s)}</span>`).join('')}</div>` : '<p class="empty-note">No data for these filters</p>';
}
function renderStatusChart(w){
  const rows = [['wait_eng', ST.wait_eng], ['repaired_drive', ST.repaired_drive], ['return_td', ST.return_td], ['scrap_approved', ST.scrap_approved]].map(([k, t]) => ({ k, t, n: w.filter(u => statusCode(u) === k).length }));
  const mx = Math.max(1, ...rows.map(r => r.n)), tot = w.length || 1;
  $('chStatus').innerHTML = w.length ? rows.map(r => `<button type="button" class="hb" data-quick-row="${r.k}|ALL" title="${esc(r.t)} · ${r.n} units"><span class="hb-l"><i class="dot" style="background:${ST_COLOR[r.k]}"></i>${esc(r.t)}</span><span class="hb-t"><i style="width:${r.n / mx * 100}%;background:${ST_COLOR[r.k]}"></i></span><b>${r.n}</b><small>${Math.round(r.n / tot * 100)}%</small></button>`).join('') : '<p class="empty-note">No data for these filters</p>';
}
function renderGroupTable(id, w, f, selId, countId){
  const rows = countBy(w, f), tot = w.length || 1, kind = id === 'tProduct' ? 'Product' : 'Defect';
  const stable = stableOrder(f), col = r => { const i = stable.indexOf(r.k); return i >= 0 && i < PALETTE.length ? PALETTE[i] : OTHER_C; };
  $(countId).textContent = `${rows.length} ${kind}${rows.length === 1 ? '' : 's'}`;
  const dn = $(id === 'tProduct' ? 'dnProduct' : 'dnDefect');
  if (dn){ const top = rows.slice(0, 8), rest = rows.slice(8).reduce((a, r) => a + r.n, 0); dn.innerHTML = donutSVG(rest ? [...top, { k: 'Others', n: rest }] : top, w.length, r => r.k === 'Others' ? OTHER_C : col(r)); }
  $(id).innerHTML = `<thead><tr><th>${kind}</th><th class="n">Qty</th><th class="n">&gt;7d</th><th class="n">%</th></tr></thead><tbody>${rows.map((r, i) => {
    const o = w.filter(u => f(u) === r.k && agingDays(u) > OVER_AGING_D).length;
    return `<tr class="clickable" data-group="${selId}" data-val="${esc(r.k)}"><td><span class="color-dot" style="background:${col(r)}"></span><b>${esc(r.k)}</b></td><td class="n"><b>${fmt(r.n)}</b></td><td class="n">${o ? `<span class="over7-chip">${fmt(o)}</span>` : '<span class="muted">0</span>'}</td><td class="n muted">${(r.n / tot * 100).toFixed(1)}%</td></tr>`;
  }).join('') || '<tr><td colspan="4" class="empty-note">No matching WIP items.</td></tr>'}</tbody>`;
}
function renderOldest(w){
  const list = [...w].sort((a, b) => Date.parse(a.inAt) - Date.parse(b.inAt)).slice(0, 10);
  $('tOldest').innerHTML = `<thead><tr><th>Rank</th><th>Serial No.</th><th>Product / Part</th><th>Commodity</th><th>Defect</th><th>Location</th><th>Aging</th><th>Status</th><th>Comment</th></tr></thead><tbody>${list.map((u, i) => `<tr class="clickable" data-unit="${esc(u.sn)}">
    <td>${i + 1}</td><td class="mono"><b>${esc(u.sn)}</b>${isHeld(u.sn) ? ' <span class="hold-tag">' + ic('lock') + '</span>' : ''}</td><td>${esc(u.product)}<small class="sub">${esc(u.partNum || '')}</small></td><td>${esc(u.commodity || '')}</td><td>${esc(u.defect)}</td>
    <td class="mono loc2">${locBoth(u)}</td><td class="c"><span class="aging-pill ${agingCls(ageH(u) / 24)}">${(ageH(u) / 24).toFixed(1)}d</span></td><td>${stBadge(u)}</td><td>${u.dest ? `<span class="direction-text">${esc(statusOf(u))}</span>` : '<span class="muted">&mdash;</span>'}${u.engComment ? `<span class="comment-preview" title="${esc(u.engComment)}">${esc(u.engComment)}</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="9" class="empty-note">No open WIP items match the selected filters.</td></tr>'}</tbody>`;
}
/* View All → Disposition with the same status / aging / FY / WW / search */
function viewAll(){
  const f = F();
  setTab('dispo');
  $('dpStatus').value = f.status; $('dpAging').value = f.aging; $('dpFy').value = f.fy; $('dpWw').value = f.ww;
  $('dpSearch').value = f.q || (f.product !== 'ALL' ? f.product : '') || (f.defect !== 'ALL' ? f.defect : '');
  renderDispo();
}

/* ---------- team alert ---------- */
function teamAlertInfo(){
  const w = wip(), over = w.filter(u => ageH(u) > SLA_H), oa = w.filter(u => agingDays(u) > OVER_AGING_D), viol = zoneViolations();
  if (!over.length && !clashes.length && !viol.length) return null;
  const parts = [];
  if (over.length) parts.push(`${over.length} units in MRB over 24 h${oa.length ? ` (Over Aging >7 days ${oa.length})` : ''}`);
  if (clashes.length) parts.push(`Duplicate location ${clashes.length} field`);
  if (viol.length) parts.push(`Wrong zone ${viol.length} units`);
  const message = `[HSA MRB STORAGE] ${parts.join(' · ')}\nOldest: ${over.slice().sort((a, b) => Date.parse(a.inAt) - Date.parse(b.inAt)).slice(0, 8).map(u => `${u.sn} ${locTxt(u.loc, true)} ${ageTxt(u)} (${statusOf(u)})`).join(', ') || '-'}\nPlease repair / disposition / Scan OUT within 24 h.`;
  return { parts, message, over };
}
function renderTeamAlert(){
  const info = teamAlertInfo();
  $('teamAlertBanner').hidden = !info;
  if (info) $('teamAlertMessage').innerHTML = `<b>${esc(info.parts.join(' · '))}</b> · repair / disposition and ship out now`;
  if ($('ccAlert')){ $('ccAlert').hidden = !info; if (info){ $('ccAlertText').innerHTML = `<b>${esc(info.parts[0])}</b>${info.parts.length > 1 ? ` +${info.parts.length - 1}` : ''}`; $('ccAlert').title = info.parts.join(' · '); } }   /* the dashboard status bar carries the same alert */
}
function notifyTeam(){
  const info = teamAlertInfo(); if (!info) return;
  const to = (db.lists.team || []).join(';');
  if (!to) toast('Team email not set yet', '⋯ → List settings → Team email · opening a blank email for now', 'warn');
  location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent('[HSA MRB STORAGE] Units over 24 h alert')}&body=${encodeURIComponent(info.message)}`;
  kzBlock('mail', 'team');
}

/* ===================== SHELF DIALOG ===================== */
let shelfPick = null, shelfCur = null;
function openShelf(sk, opts){
  opts = opts || {};
  shelfPick = opts.pick || null;
  shelfCur = { sk, hiTk: opts.hiTk || '', hiSn: opts.hiSn || '', why: opts.why || null };
  renderShelf();
  const d = $('shelfDlg'); d.toggleAttribute('data-pick', !!shelfPick); if (!d.open) d.showModal();
}
function renderShelf(){
  const { sk, hiTk, hiSn } = shelfCur;
  const l = parseLoc(`${sk}-1-1`), ss = shelfStats(l.r, l.s), z = zoneOf(sk);
  $('shelfEyebrow').textContent = shelfPick ? 'Choose the place · click an empty pocket or a tray header' : `Rack ${l.r} · Shelf ${l.s} (${shelfName(l.s)})`;
  const rackBtns = Array.from({ length: RACKS }, (_, i) => `<button type="button" data-sk="${i + 1}${l.s}" aria-checked="${i + 1 === l.r}">${i + 1}</button>`).join('');
  const shelfBtns = SHELVES.map(s => `<button type="button" data-sk="${l.r}${s}" aria-checked="${s === l.s}">${s}</button>`).join('');
  $('shelfTitle').innerHTML = `Shelf ${esc(sk)} <span class="seg sm sh-nav">${rackBtns}</span> <span class="seg sm sh-nav">${shelfBtns}</span>`;
  const w = shelfUnits(sk);
  $('shelfStats').innerHTML = `<div class="dlg-stat"><span>On this shelf</span><b>${ss.n} / ${PER_SHELF}</b></div>
    <div class="dlg-stat"><span>Waiting Disposition</span><b>${w.filter(u => !u.dest).length}</b></div>
    <div class="dlg-stat"><span>Oldest</span><b>${ss.n ? hm(ss.oldest) : '-'}</b></div>
    <div class="dlg-stat"><span>HOLD</span><b>${w.filter(u => isHeld(u.sn)).length}</b></div>`;
  $('shelfZone').innerHTML = z.hold || z.products.length || z.defects.length || z.note
    ? `<div class="zone-line ${z.hold ? 'hold' : ''}">${ic('folder')} Zone: ${z.hold ? '<b>HOLD only</b> · ' : ''}${z.products.length ? 'Product ' + esc(z.products.join(', ')) : 'Any Product'} · ${z.defects.length ? 'Defect ' + esc(z.defects.join(', ')) : 'Any Defect'}${z.note ? ' · ' + esc(z.note) : ''}</div>`
    : `<div class="zone-line">${ic('folder')} Zone: accepts everything</div>`;
  const cols = [], lit = lightMap();
  for (let st = 1; st <= STACKS; st++){
    const trays = [];
    for (let t = TRAYS; t >= 1; t--){
      const tk = `${sk}-${st}-${t}`, n = trayUnits(tk).length;
      let hiP = 0; if (hiSn && db.units[hiSn] && parseLoc(db.units[hiSn].loc)?.tk === tk) hiP = parseLoc(db.units[hiSn].loc).p;
      const lt = Object.entries(lit).find(([k]) => k === tk);
      trays.push(`<div class="sv-tray${tk === hiTk ? ' cur' : ''}${n ? '' : ' empty'}${lt ? ' lit-' + lt[1].kind : ''}" data-tk="${tk}"><span class="sv-t">Tray ${t}<b>${n}</b></span>${trayPicHTML(tk, hiP)}</div>`);
    }
    cols.push(`<div class="sv-stack"><div class="sv-h"><b>${sk}</b> · Stack ${st}</div>${trays.join('')}</div>`);
  }
  $('shelfView').innerHTML = cols.join(''); $('shelfDlg').dataset.shcol = l.s;
  $('shelfDetail').innerHTML = shelfPick ? '<p class="dlg-note"><b>Click an empty pocket</b> = place it there · <b>Click a tray header</b> = the system picks the first empty pocket of that tray · any rack, any shelf · a wrong zone asks first · pocket 5 is always empty</p>'
    : `<p class="dlg-note">Click a filled pocket for details · number in the pocket = last 5 characters of the serial · red border = HOLD</p><div class="ud-acts"><button type="button" class="btn ghost sm" data-shelf3d="${sk}">View in 3D</button><button type="button" class="btn ghost sm" data-shelfqr="${sk}">${ic('qr')}Print tray QR labels for this shelf</button></div>`;
}
$('shelfDlg').addEventListener('click', e => {
  if (e.target.closest('[data-close]')){ $('shelfDlg').close(); return; }
  const nav = e.target.closest('[data-sk]'); if (nav){ shelfCur.sk = nav.dataset.sk; shelfCur.hiTk = ''; renderShelf(); return; }
  const s3 = e.target.closest('[data-shelf3d]'); if (s3){ $('shelfDlg').close(); setTab('3d'); setTimeout(() => S3.flyTo(`${s3.dataset.shelf3d}-4-1`), 80); return; }
  const sq = e.target.closest('[data-shelfqr]'); if (sq){ $('shelfDlg').close(); openQR('tray', sq.dataset.shelfqr); return; }
  const pk = e.target.closest('.pk[data-sn]');
  if (pk && !shelfPick){ openUnit(pk.dataset.sn); return; }
  const tray = e.target.closest('.sv-tray');
  if (tray && shelfPick){
    const tk = tray.dataset.tk, pc = e.target.closest('.pk[data-p]'), p = pc ? +pc.dataset.p : 0;
    if (pc && pc.dataset.sn){ toast('This pocket is taken', 'Click an empty pocket or a tray header', 'warn'); return; }
    if (p === SKIP_POCKET){ toast('Pocket 5 is always empty', 'Choose another pocket', 'warn'); return; }
    if (trayUnits(tk).length >= PER_TRAY){ toast('This tray is full', 'Choose another tray', 'warn'); return; }
    const why = shelfCur.why ? shelfCur.why(parseLoc(tk).sk) : '';
    if (why && !zoneOk(why, locTxt(p ? `${tk}-${p}` : tk))){ beep(false); return; }
    const cb = shelfPick; shelfPick = null; $('shelfDlg').close(); cb(tk, p, true);
  }
});

/* ===================== UNIT DIALOG ===================== */
const ACT_TXT = { in:'Scan IN', out:'Scan OUT', dispo:'Edit / Disposition', move:'Move', del:'Delete (wrong scan)', undoout:'Cancel Scan OUT', undo:'Undo', redo:'Redo', hold:'Put on Hold', release:'Release Hold', block:'System block', import:'File import', entry:'Data Entry', edit:'Edit' };
function openUnit(sn){
  const u = db.units[sn]; if (!u) return;
  $('unitTitle').innerHTML = `${esc(sn)}${isHeld(sn) ? ' <span class="hold-tag">' + ic('lock') + ' HOLD</span>' : ''}`;
  const hist = db.log.filter(x => x.sn === sn).slice(-40).reverse();
  const row = (k, v) => `<div><span>${k}</span><b>${v}</b></div>`;
  const l = parseLoc(u.loc), w = fyww(u.inAt), h = holdData[sn];
  $('unitBody').innerHTML = `
    <div class="ud-top">
      <div class="ud-loc ${u.outAt ? 'out' : 'ag' + ageBand(ageH(u))}"><span>${u.outAt ? 'Left MRB · was at' : 'Location'}</span><b>${esc(locTxt(u.loc))}</b><small>${u.outAt ? `${esc(DEST_TXT[u.outTo] || u.outTo)} · ${fmtT(u.outAt)}` : `In MRB ${ageTxt(u)} (Aging ${agingDays(u)} days) · ${SLA_H - ageH(u) >= 0 ? 'left ' + hm(SLA_H - ageH(u)) : 'over 24 h by ' + hm(ageH(u) - SLA_H)}`}</small></div>
      ${l ? `<div class="ud-tray">${trayPicHTML(l.tk, l.p)}</div>` : ''}
    </div>
    ${h ? `<div class="hold-now">${ic('lock')} <b>HOLD</b> · ${esc(h.reason)} · by ${esc(h.by)} · ${fmtT(h.t)} · no Scrap / Scan OUT / delete</div>` : ''}
    <div class="ud-grid">
      ${row('Product', esc(u.product))}${row('Part No.', esc(u.partNum || '-'))}${row('Commodity', esc(u.commodity || '-'))}
      ${row('Defect Code', esc(u.defect))}${row('Reject symptom', esc(u.symptom || '-'))}${row('Severity', esc(u.severity || '-'))}
      ${row('Repairable?', esc(u.repair || '-'))}${row('Destination', esc(u.dest ? DEST_TXT[u.dest] : 'Not decided'))}${row('Eng Status', `${esc(statusOf(u))} <small>(${statusCode(u)})</small>`)}
      ${row('Eng Comment', esc(u.engComment || '-'))}${row('FY / WW (Scan IN)', `${w.fy} ${w.ww}`)}${row('Aging', `${agingDays(u)} days · ${ageTxt(u)}`)}
      ${row('Scan IN', `${fmtT(u.inAt)} · ${esc(u.inBy || '')}`)}${row('Disposition', u.dispoAt ? `${fmtT(u.dispoAt)} · ${esc(u.dispoBy || '')}` : '-')}${row('Scan OUT', u.outAt ? `${fmtT(u.outAt)} · ${esc(u.outBy || '')}` : '-')}
      ${row('MRB Location', esc(u.mrbLoc || '-'))}${u.srcLoc ? row('Old location (MRB system)', esc(u.srcLoc)) : ''}${u.note ? row('Note', esc(u.note)) : ''}${u.reentry ? row('Re-entered MRB', `Time ${u.reentry + 1}`) : ''}
    </div>
    <div class="ud-acts">
      ${u.outAt ? '' : `<button class="btn primary sm" type="button" data-ua="out">${ic('out')}Scan OUT this unit</button>
      <button class="btn ghost sm" type="button" data-ua="dispo">${ic('edit')}Disposition</button>
      <button class="btn ghost sm" type="button" data-ua="move">${ic('swap')}Move</button>
      <button class="btn ${h ? 'soft' : 'ghost'} sm" type="button" data-ua="hold">${h ? ic('unlock') + 'Release Hold' : ic('lock') + 'Put on Hold'}</button>`}
      <button class="btn ghost sm" type="button" data-ua="3d">View in 3D</button>
      <button class="btn ghost sm" type="button" data-ua="qr">${ic('qr')}QR label</button>
    </div>
    <div class="ud-hist"><b>History</b>${hist.length ? hist.map(x => `<div><span>${fmtT(x.t)}</span><span>${esc(ACT_TXT[x.a] || x.a)}</span><span>${esc(x.loc ? locTxt(x.loc, true) : '')}${x.to ? ' → ' + esc(DEST_TXT[x.to] || x.to) : ''}${x.info ? ' ' + esc(x.info) : ''}</span><span>${esc(x.by || '')}</span></div>`).join('') : '<div>-</div>'}</div>`;
  $('unitDlg').dataset.sn = sn;
  if (!$('unitDlg').open) $('unitDlg').showModal();
}
function moveUnit(sn){
  const u = db.units[sn]; if (!u || u.outAt) return;
  if (!needWrite() || !needEditor()) return;
  const spec = { product: u.product, defect: u.defect, held: isHeld(sn) };
  openShelf(parseLoc(u.loc)?.sk || '1A', { hiSn: sn, why: sk => zoneWhy(spec, sk), pick: (tk, pp) => {
    const x = ALL.find(p => (pp ? p.id === `${tk}-${pp}` : p.tk === tk) && !occ.has(p.id)); if (!x) return;
    const from = u.loc;
    commit(`Move ${sn}`, [sn], () => { u.loc = x.id; u.upAt = now(); u.upBy = editor(); });
    addLog('move', sn, { loc: x.id, info: `from ${locTxt(from, true)}` }); refresh();
    toast('Moved', `${sn} → ${locTxt(x.id)}`);
  } });
}
$('unitDlg').addEventListener('click', e => {
  if (e.target.closest('[data-close]')){ $('unitDlg').close(); return; }
  const a = e.target.closest('[data-ua]'); if (!a) return;
  const sn = $('unitDlg').dataset.sn, u = db.units[sn]; if (!u) return;
  $('unitDlg').close();
  const act = a.dataset.ua;
  if (act === 'out'){ setTab('out'); scanOut(sn); }
  else if (act === 'dispo'){ setTab('dispo'); $('dpStatus').value = 'ALL'; $('dpAging').value = 'ALL'; $('dpFy').value = 'ALL'; $('dpWw').value = 'ALL'; $('dpSearch').value = sn; renderDispo(); }
  else if (act === '3d'){ setTab('3d'); setTimeout(() => S3.flyTo(u.loc), 80); }
  else if (act === 'move') moveUnit(sn);
  else if (act === 'hold') openHold([sn], isHeld(sn) ? 'release' : 'hold');
  else if (act === 'qr') openQR('unit', null, [sn]);
});

/* ===================== HOLD (no Scrap) =====================
   A held unit cannot be scrapped, scanned out, picked or deleted. Setting needs a name + reason;
   releasing needs the approver's name + reason. Every step goes in the log. */
let holdCtx = null;
function openHold(sns, mode){
  sns = sns.filter(sn => db.units[sn] && !db.units[sn].outAt && (mode === 'hold' ? !isHeld(sn) : isHeld(sn)));
  if (!sns.length){ toast(mode === 'hold' ? 'All are on Hold already' : 'None are on Hold', '', 'info'); return; }
  if (!needWrite()) return;
  holdCtx = { sns, mode };
  $('holdEyebrow').textContent = mode === 'hold' ? 'No Scrap / no Scan OUT / no delete' : 'Releasing a Hold needs an approver';
  $('holdTitle').textContent = `${mode === 'hold' ? 'Put on Hold' : 'Release Hold'} · ${sns.length === 1 ? sns[0] : sns.length + ' units'}`;
  $('holdWhoLbl').textContent = mode === 'hold' ? 'Put on Hold by *' : 'Release approved by *';
  $('holdWho').value = mode === 'hold' ? editor() : ''; $('holdReason').value = '';
  const h = sns.length === 1 && holdData[sns[0]];
  $('holdNow').hidden = !h; if (h) $('holdNow').innerHTML = `On Hold: <b>${esc(h.reason)}</b> · by ${esc(h.by)} · ${fmtT(h.t)}`;
  $('holdOk').innerHTML = mode === 'hold' ? ic('lock') + 'Put on Hold' : ic('unlock') + 'Release Hold';
  $('holdOk').className = `btn ${mode === 'hold' ? 'danger' : 'primary'}`;
  $('holdDialog').showModal();
  setTimeout(() => $(mode === 'hold' && editor() ? 'holdReason' : 'holdWho').focus(), 50);
}
$('holdForm').addEventListener('submit', e => {
  e.preventDefault();
  const who = $('holdWho').value.trim(), reason = $('holdReason').value.trim();
  if (!who || !reason){ toast('Enter name and reason', '', 'warn'); return; }
  if (!needEditor()) return;
  const { sns, mode } = holdCtx;
  commit(`${mode === 'hold' ? 'Hold' : 'Release'} Hold ${sns.length} units`, sns, () => {
    sns.forEach(sn => { if (mode === 'hold') holdData[sn] = { by: who, reason, t: now() }; else delete holdData[sn]; });
  });
  sns.forEach(sn => addLog(mode, sn, { info: `${reason} · ${mode === 'hold' ? 'by' : 'approved by'} ${who}` }));
  $('holdDialog').close();
  toast(mode === 'hold' ? 'Put on Hold' : 'Hold released', `${sns.join(', ').slice(0, 80)}`);
  /* held work belongs in the HOLD zone (and released work out of it) */
  const wrong = sns.filter(sn => zoneWhy({ product: db.units[sn].product, defect: db.units[sn].defect, held: isHeld(sn) }, parseLoc(db.units[sn].loc)?.sk || ''));
  if (wrong.length) setTimeout(() => { if (confirm(`${wrong.length} units are in the wrong zone now (${mode === 'hold' ? 'Hold units must be in a HOLD zone' : 'Released units must leave the HOLD zone'})\nMove them now? (choose a new tray)`)) moveUnit(wrong[0]); }, 200);
  refresh();
});
$('holdDialog').addEventListener('click', e => { if (e.target.closest('[data-close]')) $('holdDialog').close(); });
function holdBlock(sn, what){
  const h = holdData[sn] || {};
  kzBlock('hold', `${sn} · ${what}`);
  addLog('block', sn, { info: `Hold ${what} (HOLD: ${h.reason || '-'})` });
  toast(`${sn} On HOLD · ${what} not possible`, `${h.reason || ''} · by ${h.by || '-'} · release the Hold first (needs an approver)`, 'error');
  beep(false);
}

/* ===================== SCAN IN ===================== */
const inState = { recent: [], tray: localStorage.getItem(K.tray) || '', poka: new Set() };
let pokaPending = null, scrapPending = null;
function renderLists(){
  const p = $('inProduct').value || localStorage.getItem('mrbInProductV1') || db.lists.products[0];
  const d = $('inDefect').value || localStorage.getItem('mrbInDefectV1') || db.lists.defects[0];
  fillSelect('inProduct', db.lists.products, p);
  fillSelect('inDefect', db.lists.defects, d);
  $('symptomList').innerHTML = db.lists.symptoms.map(s => `<option value="${esc(s)}">`).join('');
  $('commodityList').innerHTML = (db.lists.commodities || []).map(s => `<option value="${esc(s)}">`).join('');
  $('partList').innerHTML = uniq([...(db.lists.parts || []).map(l => String(l).split('=').slice(1).join('=').trim()), ...Object.values(db.units).map(u => u.partNum)]).map(s => `<option value="${esc(s)}">`).join('');
  if (!$('inPart').value) $('inPart').value = partOf($('inProduct').value);
  buildFilterSelects();
  ['dpStatus', 'dpAging', 'dpFy', 'dpWw'].forEach((id, i) => { const v = $(id).value || 'ALL'; fillSelect(id, i === 0 ? STATUS_OPTS : i === 1 ? AGING_OPTS : [...$(['fFy', 'fWw'][i - 2]).options].map(o => [o.value, o.text]), v); });
}
const inSpec = () => ({ product: $('inProduct').value, defect: $('inDefect').value, held: $('inHold').checked });
function currentTarget(spec){
  spec = spec || inSpec();
  const others = otherClaims();
  let tk = inState.tray;
  if (tk && (trayUnits(tk).length >= PER_TRAY || (others.has(tk) && inState.pickedTk !== tk) || (zoneWhy(spec, parseLoc(tk)?.sk || '') && inState.zoneOk !== tk))) tk = '';
  if (tk){
    if (inState.pocket){ const c = ALL.find(x => x.id === `${tk}-${inState.pocket}`); if (c && !occ.has(c.id)) return c; }
    const c = ALL.find(x => x.tk === tk && !occ.has(x.id)); if (c) return c;
  }
  return nextFree(inState.tray, others, spec) || nextFree(inState.tray, others, null);
}
function setTray(tk, how, p, zoneChecked){
  if (p && occ.has(`${tk}-${p}`)){ toast('This pocket is taken', 'Choose an empty pocket', 'warn'); return false; }
  if (p === SKIP_POCKET){ toast('Pocket 5 is always empty', 'Choose another pocket', 'warn'); return false; }
  const why = zoneWhy(inSpec(), parseLoc(tk)?.sk || '');
  if (why && !zoneChecked && inState.zoneOk !== tk && !zoneOk(why, locTxt(p ? `${tk}-${p}` : tk))){ beep(false); return false; }
  inState.tray = tk; inState.pocket = p || 0; inState.pickedTk = tk; inState.zoneOk = why ? tk : '';
  localStorage.setItem(K.tray, tk); claimTray(tk); renderIn(); $('inScan').focus();
  if (how) toast(p ? 'Pocket chosen' : 'Tray chosen', `${locTxt(p ? `${tk}-${p}` : tk)}${how === 'scan' ? ' · from the tray label scan' : ''}${why ? ' · wrong zone (confirmed)' : ''}`);
  return true;
}
function renderIn(){
  const spec = inSpec(), x = currentTarget(spec);
  $('inHoldReason').hidden = !$('inHold').checked;
  $('inPokaTip').textContent = $('inPoka').checked ? (x && inState.poka.has(x.tk) ? `Tray ${locTxt(x.tk, true)} confirmed` : 'A new tray needs its QR label scanned before saving') : '';
  if (!x){ $('inTarget').textContent = 'No empty pocket'; $('inTargetSub').textContent = 'The store is full'; $('inTrayPic').innerHTML = ''; $('inStackPic').innerHTML = ''; }
  else {
    $('inTarget').textContent = locTxt(x.id);
    const n = trayUnits(x.tk).length, oc = otherClaims();
    $('inTargetSub').textContent = (x.tk === inState.tray ? `This tray already has ${n}/${PER_TRAY}` : `New tray (already has ${n}/${PER_TRAY})`) + (oc.size ? ` · another PC is filling ${[...oc].map(t => locTxt(t, true)).join(', ')}` : '');
    { const zw = zoneWhy(spec, x.sk); if (zw) $('inTargetSub').textContent += ` · wrong zone: ${zw}`; if (inState.pocket && x.tk === inState.tray && x.p === inState.pocket) $('inTargetSub').textContent += ' · pocket chosen by hand'; $('inTarget').closest('.target-row').classList.toggle('off-zone', !!zw); }
    $('inTrayName').textContent = `Tray being filled · ${locTxt(x.tk)}`;
    $('inTrayCount').textContent = `${n}/${PER_TRAY}`;
    $('inTrayPic').innerHTML = trayPicHTML(x.tk, x.p); $('inTrayPic').dataset.tk = x.tk;
    $('inStackPic').innerHTML = stackPicHTML(x.tk);
  }
  renderRackGrid(null, { el: 'inRackGrid', barEl: 'inColorBar', pickIn: true, units: wip(), target: x ? { sk: x.sk, st: x.st } : null });
  renderInCheck();
  $('inUndo').disabled = !inState.recent[0];
  $('inRecent').innerHTML = inState.recent.length ? inState.recent.map((r, i) => {
    const u = db.units[r.sn];
    return `<tr data-unit="${esc(r.sn)}"><td>${inState.recent.length - i}</td><td class="mono"><b>${esc(r.sn)}</b>${isHeld(r.sn) ? ' ' + ic('lock', 'held-ic') : ''}</td><td>${esc(u ? u.product : '')}</td><td>${esc(u ? u.partNum || '' : '')}</td><td>${esc(u ? u.defect : '')}</td><td>${esc(u ? u.symptom : '')}</td><td class="mono">${esc(locTxt(r.loc, true))}</td><td>${fmtTime(r.t)}</td><td>${esc(u ? u.inBy : '')}</td></tr>`;
  }).join('') : '<tr><td colspan="9" class="empty-note">None yet · scan a serial in the box above</td></tr>';
}
function scanIn(raw, box, opt){
  box = box || 'inMsg';
  const sn = cleanSn(raw);
  $('inScan').value = ''; $('qsScan').value = '';
  if (!sn) return;
  if (!needWrite(box) || !needEditor(box)) return;
  if (!SN_RE.test(sn)){ msg(box, 'bad', `Serial "${esc(sn)}" has a wrong format`, 'Use letters A–Z / digits, 4–30 characters · scan again'); beep(false); return; }
  const ex = db.units[sn];
  if (ex && !ex.outAt){ msg(box, 'bad', `${esc(sn)} is already in MRB`, `Location <b>${esc(locTxt(ex.loc))}</b> · scanned in at ${fmtT(ex.inAt)} by ${esc(ex.inBy)} · do not scan twice`); beep(false); return; }
  { const miss = inMissing(); if (miss.length){ msg(box, 'bad', `Fill every field first · ${miss.length} missing`, `${miss.map(x => esc(x.t)).join(' · ')}${box === 'qsMsg' ? ' · on the Scan In page' : ''}`); beep(false); renderInCheck(); return; } }
  const spec = inSpec();
  if (!spec.product || !spec.defect){ msg(box, 'bad', 'Choose Product and Defect first', 'Scan In page'); beep(false); return; }
  const holdReason = $('inHoldReason').value.trim();
  if (spec.held && !holdReason){ msg(box, 'bad', 'Enter the Hold reason first', 'field "Hold reason" on the Scan In page'); beep(false); $('inHoldReason').focus(); return; }
  const x = currentTarget(spec);
  if (!x){ msg(box, 'bad', 'No empty pocket in a matching zone', `Store full (${fmt(CAPACITY)} pockets) or no shelf accepts ${esc(spec.product)} / ${esc(spec.defect)}${spec.held ? ' / HOLD' : ''}`); beep(false); return; }
  if ($('inPoka').checked && !inState.poka.has(x.tk) && !(opt && opt.pokaOk)){
    pokaPending = { sn, tk: x.tk, box };
    msg(box, 'warn', `Poka-yoke · scan the QR label of tray ${esc(locTxt(x.tk))} first`, `${esc(sn)} not saved yet`);
    openScan('poka'); return;
  }
  const zw = zoneWhy(spec, x.sk);
  if (zw && inState.zoneOk !== x.tk){ if (!zoneOk(zw, locTxt(x.id))){ beep(false); return; } inState.zoneOk = x.tk; }
  const u = { sn, product: spec.product, partNum: $('inPart').value.trim() || partOf(spec.product), commodity: $('inCommodity').value.trim() || 'HSA', defect: spec.defect,
    symptom: $('inSymptom').value.trim(), severity: segVal('inSeverity'), repair: segVal('inRepair'), engComment: $('inComment').value.trim(),
    mrbLoc: $('inMrbLoc').value.trim().toUpperCase(), note: $('inNote').value.trim(), dest: '', loc: x.id, inAt: now(), inBy: editor() };
  if (ex){ u.reentry = (ex.reentry || 0) + 1; u.prevOut = ex.outAt; u.prevTo = ex.outTo; }
  const prev = ex ? structuredClone(ex) : null;
  commit(`Scan IN ${sn}`, [sn], () => { db.units[sn] = u; if (spec.held) holdData[sn] = { by: editor(), reason: holdReason, t: u.inAt }; });
  occ.set(x.id, sn);
  inState.tray = x.tk; inState.pocket = 0; localStorage.setItem(K.tray, x.tk); claimTray(x.tk);
  addLog('in', sn, { loc: x.id, info: [ex ? 'Re-entered MRB' : '', zw ? 'Wrong-zone placement (confirmed): ' + zw : ''].filter(Boolean).join(' · ') });
  if (spec.held) addLog('hold', sn, { info: `${holdReason} · by ${editor()}` });
  inState.recent.unshift({ sn, loc: x.id, t: u.inAt, prev });
  inState.recent = inState.recent.slice(0, 200);
  lightPut(x.tk, sn);
  S3.guide('put', [{ loc: x.id, sn }]);
  kzAddDone();
  const full = trayUnits(x.tk).length >= PER_TRAY;
  msg(box, 'ok', `${ic('check')} ${esc(sn)} → ${esc(locTxt(x.id))}`, `${ex ? `<b>Re-entered MRB</b> (was out ${esc(DEST_TXT[ex.outTo] || ex.outTo || '')}) · ` : ''}${spec.held ? `<b>${ic('lock')} HOLD</b> · ` : ''}${full ? '<b>This tray is full</b> · stack the next tray on top; the next unit goes into a new tray' : `This tray ${trayUnits(x.tk).length}/${PER_TRAY}`}`);
  beep(true);
  refresh();
}
/* ✦ Smart: up to 3 trays — trays already holding the same Product + Defect first (keeps like work together), then the first empty tray nearest the door */
function smartTrays(){
  const spec = inSpec(), others = otherClaims(), out = [];
  for (const tk of TRAY_KEYS){
    const l = parseLoc(tk), us = trayUnits(tk);
    if (us.length >= PER_TRAY || others.has(tk) || zoneWhy(spec, l.sk)) continue;
    if (us.length && us.every(u => u.product === spec.product && u.defect === spec.defect)) out.push({ tk, why: `already has ${esc(spec.product)} / ${esc(spec.defect)} already ${us.length}/${PER_TRAY}`, score: 100 + us.length });
  }
  out.sort((a, b) => b.score - a.score);
  /* an empty tray goes on top of a stack (or starts one): the tray below it must already be in use */
  const emptyOk = (tk, want) => { const l = parseLoc(tk), pl = stackPlan(l.sk, l.st); return !trayUnits(tk).length && !others.has(tk) && !zoneWhy(spec, l.sk) && (want ? pl === spec.product : !pl || pl === spec.product) && (l.t === 1 || trayUnits(`${l.sk}-${l.st}-${l.t - 1}`).length); };
  const planned = spec.product ? TRAY_KEYS.find(tk => emptyOk(tk, true)) : null;
  if (planned) out.push({ tk: planned, why: `Stack labelled ${esc(spec.product)}` });
  const empty = TRAY_KEYS.find(tk => tk !== planned && emptyOk(tk, false));
  if (empty) out.push({ tk: empty, why: 'Empty tray nearest the door in this zone' });
  return out.slice(0, 3);
}
function showSmart(){
  const list = smartTrays(), el = $('inSuggest');
  el.hidden = false;
  el.innerHTML = list.length ? `<span class="hint-small">${ic('spark')} Suggested:</span>${list.map(s => `<button type="button" class="btn soft sm" data-smart="${s.tk}"><b>${esc(locTxt(s.tk, true))}</b> <small>${s.why}</small></button>`).join('')}` : '<span class="hint-small">No suitable tray in this zone</span>';
}
$('inSuggest').addEventListener('click', e => { const b = e.target.closest('[data-smart]'); if (b && setTray(b.dataset.smart, 'smart')){ kzBlock('smart', b.dataset.smart); $('inSuggest').hidden = true; } });
$('inSmart').addEventListener('click', showSmart);
$('inScan').addEventListener('keydown', e => { kzAddStart(); if (e.key === 'Enter'){ e.preventDefault(); scanIn($('inScan').value); } });
$('qsScan').addEventListener('keydown', e => { kzAddStart(); if (e.key === 'Enter'){ e.preventDefault(); scanIn($('qsScan').value, 'qsMsg'); } });
$('inProduct').addEventListener('change', () => { localStorage.setItem('mrbInProductV1', $('inProduct').value); $('inPart').value = partOf($('inProduct').value); renderIn(); });
$('inDefect').addEventListener('change', () => { localStorage.setItem('mrbInDefectV1', $('inDefect').value); renderIn(); });
['inHold', 'inPoka'].forEach(id => $(id).addEventListener('change', renderIn));
$('inAutoTray').addEventListener('click', () => { inState.tray = ''; localStorage.removeItem(K.tray); renderIn(); $('inScan').focus(); });
$('inRackGrid').addEventListener('click', e => { const b = e.target.closest('[data-inshelf]'); if (b) pickInShelf(b.dataset.inshelf); });
$('inPickTray').addEventListener('click', () => pickInShelf());
function pickInShelf(sk){
  const x = currentTarget(), spec = inSpec();
  openShelf(sk || (x ? x.sk : '1A'), { hiTk: x ? x.tk : '', why: sk => zoneWhy(spec, sk), pick: (tk, p, zc) => setTray(tk, 'pick', p, zc) });
}
$('inTrayPic').addEventListener('click', e => {   /* click any empty pocket of the tray shown = put the next scan there */
  const c = e.target.closest('.pk[data-p]'), tk = $('inTrayPic').dataset.tk; if (!c || !tk) return;
  if (c.dataset.sn){ openUnit(c.dataset.sn); return; }
  setTray(tk, 'pick', +c.dataset.p);
});
$('inStackPic').addEventListener('click', e => {
  const t = e.target.closest('[data-tk]'); if (!t) return;
  if (trayUnits(t.dataset.tk).length >= PER_TRAY) return toast('This tray is full', '', 'warn');
  setTray(t.dataset.tk);
});
$('inUndo').addEventListener('click', () => {
  const r = inState.recent[0]; if (!r) return;
  const u = db.units[r.sn];
  if (!u || u.outAt || u.inAt !== r.t){ inState.recent.shift(); renderIn(); return; }
  if (isHeld(r.sn)) return holdBlock(r.sn, 'Delete');
  if (!needWrite('inMsg')) return;
  if (!confirm(`Delete ${r.sn} from MRB (wrong scan)?\nLocation ${locTxt(r.loc)}`)) return;
  commit(`Delete ${r.sn} (wrong scan)`, [r.sn], () => { if (r.prev) db.units[r.sn] = r.prev; else delete db.units[r.sn]; });
  addLog('del', r.sn, { loc: r.loc });
  confirmPut(parseLoc(r.loc).tk, r.sn, 'auto');
  inState.recent.shift();
  inState.tray = parseLoc(r.loc).tk; localStorage.setItem(K.tray, inState.tray);
  msg('inMsg', 'info', `Delete ${esc(r.sn)} confirmed`, `Pocket ${esc(locTxt(r.loc))} is empty now`);
  refresh(); $('inScan').focus();
});

/* ===================== DISPOSITION ===================== */
const dpSel = new Set();
function dispoRows(){
  const q = $('dpSearch').value.trim().toUpperCase(), f = { status: $('dpStatus').value, aging: $('dpAging').value, fy: $('dpFy').value, ww: $('dpWw').value };
  return wip().filter(u => matchStatus(u, f.status) && matchAging(u, f.aging) && (() => { const w = fyww(u.inAt); return (!f.fy || f.fy === 'ALL' || w.fy === f.fy) && (!f.ww || f.ww === 'ALL' || w.ww === f.ww); })() && (!q || unitText(u).includes(q)))
    .sort((a, b) => Date.parse(a.inAt) - Date.parse(b.inAt));
}
function renderDispo(){
  const list = dispoRows();
  for (const sn of [...dpSel]) if (!list.some(u => u.sn === sn)) dpSel.delete(sn);
  const opt = (items, v, blank, txt) => (blank !== undefined ? `<option value="">${blank}</option>` : '') + items.map(x => `<option value="${esc(x)}"${x === v ? ' selected' : ''}>${esc(txt ? txt[x] || x : x)}</option>`).join('');
  const withCur = (items, v) => v && !items.includes(v) ? [...items, v] : items;
  const shown = list.slice(0, 500);
  $('dpBody').innerHTML = shown.length ? shown.map(u => {
    const held = isHeld(u.sn), clash = u.repair === 'Not repairable' && u.dest === 'Drive area';
    return `<tr data-sn="${esc(u.sn)}" class="${dpSel.has(u.sn) ? 'sel' : ''}${held ? ' held' : ''}">
      <td><input type="checkbox" data-pick ${dpSel.has(u.sn) ? 'checked' : ''} aria-label="Choose ${esc(u.sn)}"></td>
      <td class="mono"><button type="button" class="link" data-open>${esc(u.sn)}</button></td>
      <td class="mono loc2">${locBoth(u)}</td>
      <td><span class="age-pill ag${ageBand(ageH(u))}">${agingDays(u)}d · ${ageTxt(u)}</span></td>
      <td><select data-f="product">${opt(withCur(db.lists.products, u.product), u.product)}</select></td>
      <td><input data-f="partNum" list="partList" value="${esc(u.partNum || '')}" size="9"></td>
      <td><select data-f="defect">${opt(withCur(db.lists.defects, u.defect), u.defect)}</select></td>
      <td><input data-f="symptom" list="symptomList" value="${esc(u.symptom || '')}"></td>
      <td><select data-f="severity">${opt(SEVERITY, u.severity)}</select></td>
      <td><select data-f="repair">${opt(REPAIR, u.repair)}</select></td>
      <td><input data-f="engComment" value="${esc(u.engComment || '')}" placeholder="Comment"></td>
      <td><select data-f="dest" class="dest-sel d-${esc((u.dest || 'none').replace(/\s/g, ''))}">${opt(DESTS, u.dest, '— Not decided —', DEST_TXT)}</select>${clash ? '<small class="warn-txt">Not repairable but sent to Drive?</small>' : ''}</td>
      <td><span class="st-pill ${u.dest ? 'wait' : 'pend'}">${esc(statusOf(u))}</span></td>
      <td><button type="button" class="btn ${held ? 'soft' : 'ghost'} sm" data-holdbtn title="${held ? esc(holdData[u.sn].reason) : 'Put on Hold'}">${held ? ic('unlock') + 'Release' : ic('lock') + 'Hold'}</button></td>
    </tr>`;
  }).join('') : '<tr><td colspan="14" class="empty-note">No items found</td></tr>';
  if (list.length > shown.length) $('dpBody').insertAdjacentHTML('beforeend', `<tr><td colspan="14" class="empty-note">Showing 500 of ${list.length} · use the filters to narrow down</td></tr>`);
  { const nh = shown.filter(u => isHeld(u.sn)).length, nd = shown.filter(u => u.dest).length;
    $('dpFoot').innerHTML = list.length ? `<b>${shown.length}</b> of <b>${list.length}</b> units · <b>${nd}</b> decided · <b>${shown.length - nd}</b> not decided${nh ? ` · <b class="bad-txt">${nh}</b> on Hold` : ''}` : 'No units'; }
  dpEdges();
  $('dpAll').checked = shown.length > 0 && shown.every(u => dpSel.has(u.sn));
  $('dpBulk').hidden = !dpSel.size;
  $('dpSelCount').textContent = dpSel.size;
}
/* Disposition table: frozen header + frozen Serial / Location columns; shadows show only when content is scrolled under them */
function dpEdges(){ const w = $('dpWrap'); if (!w) return; w.classList.toggle('sx', w.scrollLeft > 2); w.classList.toggle('sy', w.scrollTop > 2); w.classList.toggle('more-r', w.scrollLeft + w.clientWidth < w.scrollWidth - 2); }
$('dpWrap').addEventListener('scroll', dpEdges, { passive: true });
addEventListener('resize', dpEdges);
/* one field of one unit; Scrap on a HOLD unit is refused */
function setField(sn, f, v, label){
  const u = db.units[sn]; if (!u || u.outAt) return false;
  if (!needWrite() || !needEditor()) return false;
  if ((u[f] || '') === v) return false;
  if (f === 'dest' && v === 'Scrap' && isHeld(sn)){ holdBlock(sn, 'Scrap'); return false; }
  const old = u[f] || '';
  commit(label || `Edit ${f} ${sn}`, [sn], () => {
    u[f] = v; u.upAt = now(); u.upBy = editor();
    if (f === 'dest'){ u.dispoAt = v ? now() : ''; u.dispoBy = v ? editor() : ''; }
  });
  addLog('dispo', sn, { info: `${f}: ${old || '-'} → ${v || '-'}` });
  return true;
}
$('dpBody').addEventListener('change', e => {
  const tr = e.target.closest('tr[data-sn]'); if (!tr) return;
  const sn = tr.dataset.sn;
  if (e.target.matches('[data-pick]')){ e.target.checked ? dpSel.add(sn) : dpSel.delete(sn); tr.classList.toggle('sel', e.target.checked); $('dpBulk').hidden = !dpSel.size; $('dpSelCount').textContent = dpSel.size; return; }
  const f = e.target.dataset.f; if (!f) return;
  const v = e.target.value.trim();
  /* Scrap: scan the unit's own label first, so the wrong row is never scrapped */
  if (f === 'dest' && v === 'Scrap'){
    if (isHeld(sn)){ holdBlock(sn, 'Scrap'); renderDispo(); return; }
    scrapPending = sn; openScan('scrap'); return;
  }
  if (setField(sn, f, v) && f === 'dest' && v) toast('Dispositioned', `${sn} → ${DEST_TXT[v]} · waiting Scan OUT`, 'info');
  refresh();
});
$('dpBody').addEventListener('click', e => {
  const tr = e.target.closest('tr[data-sn]'); if (!tr) return;
  if (e.target.closest('[data-open]')) openUnit(tr.dataset.sn);
  if (e.target.closest('[data-holdbtn]')) openHold([tr.dataset.sn], isHeld(tr.dataset.sn) ? 'release' : 'hold');
});
$('dpAll').addEventListener('change', e => {
  document.querySelectorAll('#dpBody tr[data-sn]').forEach(tr => { e.target.checked ? dpSel.add(tr.dataset.sn) : dpSel.delete(tr.dataset.sn); });
  renderDispo();
});
$('dpBulk').addEventListener('click', e => {
  const b = e.target.closest('[data-bulk]'); if (!b) return;
  const v = b.dataset.bulk, sns = [...dpSel]; if (!sns.length) return;
  if (!needWrite() || !needEditor()) return;
  const held = v === 'Scrap' ? sns.filter(isHeld) : [];
  if (held.length) holdBlock(held[0], `Scrap (${held.length} units on Hold · skipped)`);
  const ok = sns.filter(sn => !held.includes(sn));
  if (!ok.length) return;
  if (!confirm(`Set destination ${ok.length} units to "${v ? DEST_TXT[v] : 'Not decided (Pending)'}"?${v === 'Scrap' ? '\n\nScrap of several units: check every serial before you press OK' : ''}`)) return;
  commit(`Disposition ${ok.length} units → ${v || 'Pending'}`, ok, () => ok.forEach(sn => { const u = db.units[sn]; if (!u) return; u.dest = v; u.upAt = now(); u.upBy = editor(); u.dispoAt = v ? now() : ''; u.dispoBy = v ? editor() : ''; }));
  ok.forEach(sn => addLog('dispo', sn, { info: `dest → ${v || '-'} (several units)` }));
  dpSel.clear();
  toast('Destination set', `${ok.length} units → ${v ? DEST_TXT[v] : 'Pending'}`);
  refresh();
});
$('dpBulkComment').addEventListener('click', () => {
  const sns = [...dpSel]; if (!sns.length || !needWrite() || !needEditor()) return;
  const c = prompt(`Eng Comment for ${sns.length} units`); if (c === null) return;
  commit(`Eng Comment ${sns.length} units`, sns, () => sns.forEach(sn => { const u = db.units[sn]; if (u){ u.engComment = c.trim(); u.upAt = now(); u.upBy = editor(); } }));
  sns.forEach(sn => addLog('dispo', sn, { info: `engComment → ${c.trim()}` }));
  refresh();
});
$('dpBulkHold').addEventListener('click', () => openHold([...dpSel], 'hold'));
['dpStatus', 'dpAging', 'dpFy', 'dpWw'].forEach(id => $(id).addEventListener('change', renderDispo));
$('dpSearch').addEventListener('input', renderDispo);
$('dpSearch').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  const sn = cleanSn($('dpSearch').value), u = db.units[sn];
  if (u && !u.outAt){
    ['dpStatus', 'dpAging', 'dpFy', 'dpWw'].forEach(id => { $(id).value = 'ALL'; });
    renderDispo();
    const sel = document.querySelector(`#dpBody tr[data-sn="${CSS.escape(sn)}"] select[data-f="dest"]`);
    if (sel){ sel.focus(); sel.closest('tr').classList.add('flash-row'); }
  }
});

/* ===================== SCAN OUT ===================== */
const outState = { recent: [], cur: '', done: '' };
function showOutCard(u){
  const card = $('outCard'); card.hidden = false;
  const l = parseLoc(u.loc), held = isHeld(u.sn);
  const destBtns = DESTS.map(d => `<button type="button" class="btn ${u.dest === d ? 'primary' : 'ghost'} dest-${d === 'Drive area' ? 'drive' : d === 'Return TD' ? 'return' : 'scrap'}" data-out="${esc(d)}" ${held ? 'disabled' : ''}>${esc(DEST_TXT[d])}</button>`).join('');
  card.innerHTML = `<div class="oc-loc"><span>Pick from</span><b>${esc(locTxt(u.loc))}</b></div>
    <div class="oc-info"><b>${esc(u.sn)}</b> · ${esc(u.product)}${u.partNum ? ' · ' + esc(u.partNum) : ''} · ${esc(u.defect)}${u.symptom ? ' · ' + esc(u.symptom) : ''} · in MRB ${ageTxt(u)}</div>
    ${held ? `<div class="oc-dest warn">${ic('lock')} On HOLD: ${esc(holdData[u.sn].reason)} · no Scan OUT until the Hold is released</div>` : u.dest ? `<div class="oc-dest">Decided destination: <b>${esc(DEST_TXT[u.dest])}</b></div>` : `<div class="oc-dest warn">${ic('alert')} No Disposition yet · choose a destination to confirm out</div>`}
    <div class="oc-acts">${destBtns}</div>`;
  if (l){
    $('outTrayName').textContent = `Unit location · ${locTxt(l.tk)}`;
    $('outTrayCount').textContent = `${trayUnits(l.tk).length}/${PER_TRAY}`;
    $('outTrayPic').innerHTML = trayPicHTML(l.tk, l.p);
    $('outStackPic').innerHTML = stackPicHTML(l.tk);
  }
}
function scanOut(raw){
  const sn = cleanSn(raw);
  $('outScan').value = '';
  if (!sn) return;
  if (!needEditor('outMsg')){ renderOutCheck(); return; }
  outState.done = '';
  const u = db.units[sn];
  if (!u){ msg('outMsg', 'bad', `Not found ${esc(sn)} in MRB`, 'Never scanned in · check the serial again'); beep(false); $('outCard').hidden = true; return; }
  if (u.outAt){ msg('outMsg', 'bad', `${esc(sn)} has already left MRB`, `${esc(DEST_TXT[u.outTo] || u.outTo)} · ${fmtT(u.outAt)} by ${esc(u.outBy)}`); beep(false); $('outCard').hidden = true; return; }
  outState.cur = sn;
  showOutCard(u); renderOutCheck();
  S3.guide(isHeld(sn) ? 'hold' : 'pick', [{ loc: u.loc, sn }]);
  if (isHeld(sn)){ msg('outMsg', 'bad', `${ic('lock')} ${esc(sn)} On HOLD`, `No Scan OUT · ${esc(holdData[sn].reason)}`); holdBlock(sn, 'Scan OUT'); return; }
  if (u.dest && $('outAuto').checked) doOut(sn, u.dest);
  else { msg('outMsg', u.dest ? 'info' : 'warn', `${esc(sn)} At ${esc(locTxt(u.loc))}`, u.dest ? 'Press a destination button to confirm out' : 'No Disposition yet · choose a destination before out'); beep(!!u.dest); }
}
function doOut(sn, dest, quiet){
  const u = db.units[sn]; if (!u || u.outAt) return false;
  if (isHeld(sn)){ holdBlock(sn, 'Scan OUT'); return false; }
  if (!needWrite(quiet ? null : 'outMsg') || !needEditor(quiet ? null : 'outMsg')) return false;
  if (u.dest && u.dest !== dest && !confirm(`${sn} was dispositioned as "${DEST_TXT[u.dest]}"\nChange to "${DEST_TXT[dest]}" and send out?`)) return false;
  commit(`Scan OUT ${sn}`, [sn], () => {
    if (!u.dest || u.dest !== dest){ u.dispoAt = now(); u.dispoBy = editor(); }
    u.dest = dest; u.outAt = now(); u.outBy = editor(); u.outTo = dest;
  });
  addLog('out', sn, { loc: u.loc, to: dest });
  outState.recent.unshift({ sn, t: u.outAt }); outState.done = sn;
  outState.recent = outState.recent.slice(0, 200);
  confirmPut(parseLoc(u.loc)?.tk, sn, 'auto');
  if (!quiet){
    msg('outMsg', 'ok', `${ic('check')} ${esc(sn)} Out → ${esc(DEST_TXT[dest])}`, `Pick from <b>${esc(locTxt(u.loc))}</b> · in MRB ${ageTxt(u)}${ageH(u) > SLA_H ? ' <b class="bad-txt">(over 24 h)</b>' : ''}`);
    beep(true);
    $('outCard').hidden = true;
  }
  refresh();
  const l = parseLoc(u.loc);
  if (!quiet && l){ $('outTrayName').textContent = `Pick from · ${locTxt(l.tk)}`; $('outTrayPic').innerHTML = trayPicHTML(l.tk, 0); $('outStackPic').innerHTML = stackPicHTML(l.tk); $('outScan').focus(); }
  return true;
}
/* Scan Out checklist: numbered steps with live ticks (user 2026-12-14: say which fields, 1 2 3, all required) */
function renderOutCheck(){
  const sn = outState.cur, u = sn && db.units[sn], done = outState.done && outState.done === sn;
  const steps = [
    ['Operator name', !!editor(), editor() || 'enter at the top', 'editorName'],
    ['Scan HSA Serial Number', !!u, u ? sn : 'scan into box 1', 'outScan'],
    ['Pick the unit from the location', !!u && (done || !!u.dest), u ? locTxt(u.loc, true) : '-', ''],
    ['Destination', !!u && !!(u.dest || done), u ? (u.dest ? DEST_TXT[u.dest] : (done ? DEST_TXT[u.outTo] : 'choose on the card')) : '-', ''],
    ['Recorded OUT', !!done, done ? 'done ✓' : '-', ''],
  ];
  const left = steps.filter(x => !x[1]).length;
  $('outCheck').innerHTML = `<b class="rc-h">${left ? `Scan Out · ${steps.length} steps, all required` : 'Unit is out ✓ · scan the next serial'}</b>` + steps.map(([t, ok, v, f], i) => `<button type="button" class="rc ${ok ? 'ok' : 'todo'}" ${f ? `data-focus="${f}"` : ''}><i>${ok ? '✓' : i + 1}</i>${t}<small>${esc(v)}</small></button>`).join('');
  $('outCheck').classList.toggle('done', !left);
}
/* Scan In: every field is required (user 2026-12-14) */
const IN_REQ = [['inProduct', 'Product'], ['inPart', 'Part No.'], ['inCommodity', 'Commodity'], ['inDefect', 'Defect'], ['inSymptom', 'Reject symptom'], ['inComment', 'Eng Comment'], ['inSeverity', 'Severity'], ['inRepair', 'Repairable?'], ['inMrbLoc', 'MRB Location'], ['inNote', 'Note']];
const reqVal = id => $(id).classList.contains('seg') ? segVal(id) : String($(id).value || '').trim();
function inMissing(){
  const m = [];
  if (!editor()) m.push({ id: 'editorName', t: 'Operator name' });
  IN_REQ.forEach(([id, t]) => { if (!reqVal(id)) m.push({ id, t }); });
  if ($('inHold').checked && !$('inHoldReason').value.trim()) m.push({ id: 'inHoldReason', t: 'Hold reason' });
  return m;
}
function renderInCheck(){
  const miss = new Set(inMissing().map(x => x.id));
  const items = [['editorName', 'Operator name', 'Op'], ...IN_REQ.map(([id, t], i) => [id, t, i + 1]), ...($('inHold').checked ? [['inHoldReason', 'Hold reason', 'H']] : [])];
  $('inCheck').innerHTML = `<b class="rc-h">${miss.size ? `Missing ${miss.size} · fill these before scanning` : 'All fields filled · ready to scan (step 3)'}</b>` + items.map(([id, t, n]) => `<button type="button" class="rc ${miss.has(id) ? 'todo' : 'ok'}" data-focus="${id}"><i>${miss.has(id) ? n : '✓'}</i>${esc(t)}</button>`).join('');
  $('inCheck').classList.toggle('done', !miss.size);
  document.querySelectorAll('#view-in [data-req]').forEach(l => l.classList.toggle('missing', miss.has(l.dataset.req)));
}
document.addEventListener('click', e => { const f = e.target.closest('.req-check [data-focus]'); if (f && $(f.dataset.focus)){ const el = $(f.dataset.focus); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); (el.querySelector('button') || el).focus(); } });
['input', 'change', 'click'].forEach(ev => $('view-in').addEventListener(ev, () => setTimeout(renderInCheck, 0)));
$('editorName').addEventListener('input', () => { renderInCheck(); renderOutCheck(); });
function renderOut(){
  renderOutCheck();
  const waiting = wip().filter(u => u.dest).sort((a, b) => ORDER.get(a.loc) - ORDER.get(b.loc));
  $('pickBody').innerHTML = waiting.length ? waiting.slice(0, 400).map(u => `<tr data-outsn="${esc(u.sn)}" class="${isHeld(u.sn) ? 'held' : ''}"><td class="mono"><b>${esc(locTxt(u.loc, true))}</b></td><td class="mono">${esc(u.sn)}${isHeld(u.sn) ? ' ' + ic('lock', 'held-ic') : ''}</td><td><span class="dest-pill d-${esc(u.dest.replace(/\s/g, ''))}">${esc(DEST_TXT[u.dest])}</span></td><td><span class="age-pill ag${ageBand(ageH(u))}">${ageTxt(u)}</span></td></tr>`).join('') : '<tr><td colspan="4" class="empty-note">No units waiting for Scan OUT</td></tr>';
  $('outUndo').disabled = !outState.recent.length;
  $('outRecent').innerHTML = outState.recent.length ? outState.recent.map(r => { const u = db.units[r.sn]; if (!u) return ''; return `<tr data-unit="${esc(r.sn)}"><td class="mono"><b>${esc(r.sn)}</b></td><td>${esc(DEST_TXT[u.outTo] || (u.outAt ? u.outTo : 'Cancelled'))}</td><td class="mono">${esc(locTxt(u.loc, true))}</td><td>${u.outAt ? ageTxt(u) : '-'}</td><td>${fmtTime(r.t)}</td></tr>`; }).join('') : '<tr><td colspan="5" class="empty-note">None yet</td></tr>';
}
$('outScan').addEventListener('keydown', e => { if (e.key === 'Enter'){ e.preventDefault(); scanOut($('outScan').value); } });
$('outCard').addEventListener('click', e => { const b = e.target.closest('[data-out]'); if (b && outState.cur) doOut(outState.cur, b.dataset.out); });
$('pickBody').addEventListener('click', e => { const t = e.target.closest('[data-outsn]'); if (t) scanOut(t.dataset.outsn); });
$('outUndo').addEventListener('click', () => {
  const r = outState.recent[0]; if (!r) return;
  const u = db.units[r.sn];
  if (!u || !u.outAt || u.outAt !== r.t){ outState.recent.shift(); renderOut(); return; }
  if (!needWrite('outMsg')) return;
  if (occ.has(u.loc)) return toast('Cannot cancel', `Pocket ${locTxt(u.loc)} has another unit now · scan this unit in again instead`, 'error');
  if (!confirm(`Cancel Scan OUT of ${r.sn}?\nThe unit goes back to ${locTxt(u.loc)}`)) return;
  commit(`Cancel Scan OUT ${r.sn}`, [r.sn], () => { delete u.outAt; delete u.outBy; delete u.outTo; });
  addLog('undoout', r.sn, { loc: u.loc });
  outState.recent.shift();
  msg('outMsg', 'info', `Cancelled · ${esc(r.sn)} Back in MRB`, esc(locTxt(u.loc)));
  refresh();
});
$('printPick').addEventListener('click', () => {
  const waiting = wip().filter(u => u.dest).sort((a, b) => ORDER.get(a.loc) - ORDER.get(b.loc));
  printTable('Pick List · units waiting for Scan OUT', ['Location', 'Serial No.', 'Product', 'Destination', 'Age', 'HOLD', 'Picked'], waiting.map(u => [locTxt(u.loc), u.sn, u.product, DEST_TXT[u.dest], ageTxt(u), isHeld(u.sn) ? 'Do not pick' : '', '']));
});

/* ===================== WIP / HISTORY TABLE (Jobs table: chips + search + inline edit + export) ===================== */
const jobChip = Object.fromEntries(FILTER_DEFS.map(d => [d.id, new Set()]));
function listRows(){
  const mode = segVal('listMode'), q = $('lsSearch').value.trim().toUpperCase();
  let list = Object.values(db.units);
  if (mode === 'wip') list = list.filter(u => !u.outAt);
  else { const days = +$('lsDays').value, cut = days === 1 ? new Date().setHours(0, 0, 0, 0) : Date.now() - days * DAY; list = list.filter(u => u.outAt && Date.parse(u.outAt) >= cut); }
  list = list.filter(u => FILTER_DEFS.every(d => !jobChip[d.id].size || !jobChip[d.id].has(d.of(u))) && (!q || unitText(u).includes(q)));
  list.sort(mode === 'wip' ? (a, b) => Date.parse(a.inAt) - Date.parse(b.inAt) : (a, b) => Date.parse(b.outAt) - Date.parse(a.outAt));
  return list;
}
const LIST_COLS = {
  wip: [['sn', 'Serial No.'], ['product', 'Product'], ['partNum', 'Part'], ['commodity', 'Commodity'], ['defect', 'Defect'], ['symptom', 'Symptom'], ['severity', 'Severity'], ['repair', 'Repairable?'], ['loc', 'Location'], ['inAt', 'Scan IN'], ['fyww', 'FY / WW'], ['age', 'Aging'], ['status', 'Eng Status'], ['engComment', 'Eng Comment'], ['note', 'Note'], ['inBy', 'Scanned by']],
  out: [['sn', 'Serial No.'], ['product', 'Product'], ['partNum', 'Part'], ['defect', 'Defect'], ['symptom', 'Symptom'], ['outTo', 'Destination'], ['loc', 'From location'], ['inAt', 'Scan IN'], ['outAt', 'Scan OUT'], ['age', 'Time in MRB'], ['engComment', 'Eng Comment'], ['outBy', 'Scanned out by']],
};
function cellVal(u, k){
  switch (k){
    case 'loc': return locTxt(u.loc, true);
    case 'inAt': case 'outAt': return fmtT(u[k]);
    case 'fyww': { const w = fyww(u.inAt); return `${w.fy} ${w.ww}`; }
    case 'age': return `${agingDays(u)}d · ${ageTxt(u)}`;
    case 'status': return statusOf(u);
    case 'outTo': return DEST_TXT[u.outTo] || u.outTo || '';
    default: return u[k] || '';
  }
}
function renderList(){
  const mode = segVal('listMode'), cols = LIST_COLS[mode];
  $('listTitle').textContent = mode === 'wip' ? 'WIP Currently in MRB' : 'Scan OUT history';
  $('lsDaysWrap').hidden = mode === 'wip';
  const list = listRows(), shown = list.slice(0, 800);
  $('lsTable').innerHTML = `<thead><tr>${cols.map(c => `<th>${esc(c[1])}</th>`).join('')}</tr></thead><tbody>${shown.map(u => `<tr data-sn="${esc(u.sn)}" class="${isHeld(u.sn) ? 'held' : ''}">${cols.map(([k]) => {
    if (k === 'age') return `<td><span class="age-pill ag${ageBand(ageH(u))}">${esc(cellVal(u, k))}</span></td>`;
    if (mode === 'wip' && (k === 'engComment' || k === 'note')) return `<td><input class="cell-edit" data-edit="${k}" value="${esc(u[k] || '')}"></td>`;
    if (k === 'sn') return `<td class="mono"><button type="button" class="link" data-unit="${esc(u.sn)}">${esc(u.sn)}</button>${isHeld(u.sn) ? ' ' + ic('lock', 'held-ic') : ''}</td>`;
    return `<td${k === 'loc' ? ' class="mono"' : ''}>${esc(cellVal(u, k))}</td>`;
  }).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}" class="empty-note">No items found</td></tr>`}</tbody>`;
  let foot = `${fmt(list.length)} items${list.length > shown.length ? ' (first 800 shown · export to see all)' : ''}`;
  if (mode === 'out' && list.length){
    const over = list.filter(u => ageH(u) > SLA_H).length, avg = list.reduce((s, u) => s + ageH(u), 0) / list.length;
    foot += ` · average time in MRB ${avg.toFixed(1)} h · out within 24 h ${(((list.length - over) / list.length) * 100).toFixed(0)}%`;
  }
  $('lsFoot').textContent = foot;
}
$('lsTable').addEventListener('change', e => {
  const i = e.target.closest('[data-edit]'); if (!i) return;
  const sn = i.closest('tr').dataset.sn;
  if (setField(sn, i.dataset.edit, i.value.trim())) toast('Saved', `${sn} · ${i.dataset.edit}`, 'info');
  refresh();
});
$('lsSearch').addEventListener('input', renderList);
$('lsDays').addEventListener('change', renderList);
$('listMode').addEventListener('change', renderList);
function listExport(csv){
  const mode = segVal('listMode'), cols = LIST_COLS[mode], list = listRows();
  const head = cols.map(c => c[1].replace(' ✎', '')), rows = list.map(u => cols.map(([k]) => cellVal(u, k)));
  if (csv) downloadFile(`HSA_MRB_${mode}_${stamp()}.csv`, toCSV(head, rows)); else exportXlsx(`HSA_MRB_${mode}`, [{ name: mode, head, rows }]);
}
$('lsExport').addEventListener('click', () => listExport(false));
$('lsExportCsv').addEventListener('click', () => listExport(true));

/* ===================== DATA ENTRY (editable table of everything in MRB) ===================== */
const entry = { rows: null, dirty: false, q: '' };
const ENTRY_COLS = [['sn', 'Serial No.'], ['product', 'Product'], ['partNum', 'Part'], ['commodity', 'Commodity'], ['defect', 'Defect'], ['symptom', 'Symptom'], ['severity', 'Severity'], ['repair', 'Repairable?'], ['engComment', 'Eng Comment'], ['dest', 'Destination'], ['loc', 'Location'], ['inAt', 'Scan IN'], ['note', 'Note']];
const toLocalInput = iso => { if (!iso) return ''; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
function entryLoad(){ entry.rows = wip().sort((a, b) => ORDER.get(a.loc) - ORDER.get(b.loc)).map(u => ({ ...structuredClone(u), _orig: u.sn, _del: false })); setDirty(false); }
function setDirty(v){ entry.dirty = v; $('dirtyDot').hidden = !v; $('saveBtn').hidden = !v; }
function renderEntry(){
  if (!entry.rows || !entry.dirty) entryLoad();
  const sel = (k, items, v, txt) => `<select data-ef="${k}"><option value=""></option>${(v && !items.includes(v) ? [...items, v] : items).map(x => `<option value="${esc(x)}"${x === v ? ' selected' : ''}>${esc(txt ? txt[x] : x)}</option>`).join('')}</select>`;
  const shown = entry.rows.slice(0, 1500);
  $('entryTable').innerHTML = `<thead><tr><th>#</th>${ENTRY_COLS.map(c => `<th>${c[1]}</th>`).join('')}<th>Delete</th></tr></thead><tbody>${shown.map((r, i) => `<tr data-i="${i}" class="${r._del ? 'del' : ''}${r._orig ? '' : ' new'}${isHeld(r._orig) ? ' held' : ''}"><td>${i + 1}</td>${ENTRY_COLS.map(([k]) => {
    if (k === 'product') return `<td>${sel(k, db.lists.products, r[k])}</td>`;
    if (k === 'defect') return `<td>${sel(k, db.lists.defects, r[k])}</td>`;
    if (k === 'severity') return `<td>${sel(k, SEVERITY, r[k])}</td>`;
    if (k === 'repair') return `<td>${sel(k, REPAIR, r[k])}</td>`;
    if (k === 'dest') return `<td>${sel(k, DESTS, r[k], DEST_TXT)}</td>`;
    if (k === 'inAt') return `<td><input type="datetime-local" data-ef="inAt" value="${toLocalInput(r.inAt)}"></td>`;
    if (k === 'sn') return `<td><input data-ef="sn" class="mono" value="${esc(r.sn || '')}" ${r._orig ? 'readonly title="Serial cannot be edited · delete it, then Scan IN again"' : 'placeholder="New serial"'}></td>`;
    return `<td><input data-ef="${k}" value="${esc(r[k] || '')}" ${k === 'loc' ? 'class="mono" size="10" placeholder="3B-4-2-6"' : k === 'symptom' ? 'list="symptomList"' : k === 'partNum' ? 'list="partList" size="9"' : ''}></td>`;
  }).join('')}<td><input type="checkbox" data-ef="_del" ${r._del ? 'checked' : ''} aria-label="Delete row"></td></tr>`).join('') || `<tr><td colspan="${ENTRY_COLS.length + 2}" class="empty-note">No units in MRB · press + to add a row</td></tr>`}</tbody>`;
  $('entryTip').textContent = `${entry.rows.length} rows${entry.rows.length > shown.length ? ' (first 1,500 shown)' : ''} · edit, then press Save changes (Ctrl+S) · Location like 3B-4-2-6 = shelf 3B, stack 4, tray 2, pocket 6 (no pocket 5)`;
}
$('entryTable').addEventListener('input', e => {
  const f = e.target.dataset.ef; if (!f) return;
  const r = entry.rows[+e.target.closest('tr').dataset.i]; if (!r) return;
  r[f] = f === '_del' ? e.target.checked : f === 'inAt' ? (e.target.value ? new Date(e.target.value).toISOString() : '') : f === 'sn' || f === 'loc' ? e.target.value.trim().toUpperCase() : e.target.value;
  if (f === '_del') e.target.closest('tr').classList.toggle('del', e.target.checked);
  setDirty(true);
});
function addRow(){
  if (!needWrite()) return;
  setTab('entry');
  if (!entry.rows) entryLoad();
  const x = nextFree(null, otherClaims());
  entry.rows.unshift({ sn: '', product: db.lists.products[0], partNum: partOf(db.lists.products[0]), commodity: 'HSA', defect: db.lists.defects[0], symptom: '', severity: 'Minor', repair: 'Pending review', engComment: '', dest: '', loc: x ? x.id : '', inAt: now(), note: '', _orig: '', _del: false });
  setDirty(true); renderEntry();
  setTimeout(() => { const i = $('entryTable').querySelector('tr[data-i="0"] [data-ef="sn"]'); if (i) i.focus(); }, 30);
}
function saveEntry(){
  if (!entry.dirty) return;
  if (!needWrite() || !needEditor()) return;
  const errs = [], seen = new Map(), changes = [], zoneNote = [];
  buildOcc();
  entry.rows.forEach((r, i) => {
    const n = `Row ${i + 1}`;
    if (r._del){ if (!r._orig) return; if (isHeld(r._orig)) errs.push(`${n}: ${r._orig} On HOLD, cannot delete`); else changes.push({ del: r._orig }); return; }
    const sn = cleanSn(r.sn);
    if (!SN_RE.test(sn)){ errs.push(`${n}: Serial "${r.sn}" is not valid`); return; }
    if (!r._orig && db.units[sn] && !db.units[sn].outAt){ errs.push(`${n}: ${sn} is already in MRB`); return; }
    const l = parseLoc(r.loc);
    if (!l || !l.p){ errs.push(`${n}: Location "${r.loc}" is not valid (e.g. 3B-4-2-6 · no pocket 5)`); return; }
    if (seen.has(l.id)){ errs.push(`${n}: Location ${l.id} duplicates ${seen.get(l.id)}`); return; }
    seen.set(l.id, sn);
    if (!r.product || !r.defect){ errs.push(`${n}: needs Product and Defect`); return; }
    if (r.dest === 'Scrap' && isHeld(sn) && (db.units[sn] || {}).dest !== 'Scrap'){ errs.push(`${n}: ${sn} On HOLD, cannot set Scrap`); return; }
    const why = zoneWhy({ product: r.product, defect: r.defect, held: isHeld(sn) }, l.sk);
    if (why) zoneNote.push(`${sn} Wrong zone · ${why}`);
    const o = r._orig ? db.units[r._orig] : null;
    const nu = { ...(o || {}), sn, product: r.product, partNum: (r.partNum || '').trim(), commodity: (r.commodity || '').trim(), defect: r.defect, symptom: (r.symptom || '').trim(), severity: r.severity, repair: r.repair, engComment: (r.engComment || '').trim(), dest: r.dest || '', loc: l.id, inAt: r.inAt || now(), note: (r.note || '').trim() };
    if (!o){ nu.inBy = editor(); }
    if (o && JSON.stringify(o) === JSON.stringify(nu)) return;
    if (o && (o.dest || '') !== nu.dest){ nu.dispoAt = nu.dest ? now() : ''; nu.dispoBy = nu.dest ? editor() : ''; }
    nu.upAt = now(); nu.upBy = editor();
    changes.push({ sn, nu, old: o });
  });
  /* a new location must not sit on a unit that is not in this table (e.g. added by another PC meanwhile) */
  const inTable = new Set(entry.rows.filter(r => r._orig).map(r => r._orig));
  changes.filter(c => c.nu).forEach(c => { const other = occ.get(c.nu.loc); if (other && other !== c.sn && !inTable.has(other)) errs.push(`${c.sn}: pocket ${c.nu.loc} already has ${other} already`); });
  if (errs.length){ kzBlock('entry', errs[0]); toast(`Cannot save ${errs.length} issues`, errs.slice(0, 3).join(' · '), 'error'); return; }
  if (!changes.length){ setDirty(false); renderEntry(); toast('Nothing changed', '', 'info'); return; }
  commit(`Data Entry ${changes.length} rows`, changes.map(c => c.del || c.sn), () => changes.forEach(c => { if (c.del) delete db.units[c.del]; else db.units[c.sn] = c.nu; }));
  changes.forEach(c => addLog(c.del ? 'del' : 'entry', c.del || c.sn, { loc: c.nu ? c.nu.loc : '', info: c.del ? 'Deleted in Data Entry' : c.old ? 'Edited in Data Entry' : 'Added in Data Entry' }));
  setDirty(false); refresh();
  toast('Saved', `${changes.length} rows · press Undo if wrong${zoneNote.length ? ` · wrong zone ${zoneNote.length} units (see Alerts)` : ''}`, zoneNote.length ? 'warn' : undefined);
}
$('saveBtn').addEventListener('click', saveEntry);
$('entryAddBtn').addEventListener('click', addRow);
$('addRowBtn').addEventListener('click', addRow);
window.addEventListener('beforeunload', e => { if (entry.dirty){ e.preventDefault(); e.returnValue = ''; } });

/* ===================== MY REQUEST ===================== */
const mine = (u, me) => [u.inBy, u.dispoBy, u.outBy, u.upBy].includes(me);
function renderMine(){
  const me = editor();
  if (!me){ $('myKpis').innerHTML = ''; $('myTable').innerHTML = '<tbody><tr><td class="empty-note">Enter the operator name at the top (or log in) to see your work</td></tr></tbody>'; return; }
  const mode = segVal('mySeg'), cut = Date.now() - 7 * DAY;
  const list = Object.values(db.units).filter(u => mine(u, me) && (mode === 'open' ? !u.outAt : Math.max(...[u.inAt, u.dispoAt, u.outAt, u.upAt].filter(Boolean).map(Date.parse)) >= cut))
    .sort((a, b) => Date.parse(a.inAt) - Date.parse(b.inAt));
  const today = new Date().setHours(0, 0, 0, 0), all = Object.values(db.units);
  const k = (t, n, s, cls) => `<article class="kpi ${cls || ''}"><span>${t}</span><b>${n}</b><small>${s}</small></article>`;
  $('myKpis').innerHTML = k('Scan IN today', all.filter(u => u.inBy === me && Date.parse(u.inAt) >= today).length, 'by me', 'accent')
    + k('Dispositioned today', all.filter(u => u.dispoBy === me && u.dispoAt && Date.parse(u.dispoAt) >= today).length, 'Disposition')
    + k('Scan OUT today', all.filter(u => u.outBy === me && u.outAt && Date.parse(u.outAt) >= today).length, 'by me')
    + k('My units over 24 h', wip().filter(u => mine(u, me) && ageH(u) > SLA_H).length, 'Still in MRB', 'bad');
  $('myTable').innerHTML = `<thead><tr><th>Serial No.</th><th>Product</th><th>Defect</th><th>Location</th><th>Aging</th><th>Status</th><th>Eng Comment</th><th>I did</th></tr></thead><tbody>${list.slice(0, 600).map(u => `<tr class="clickable" data-unit="${esc(u.sn)}">
    <td class="mono"><b>${esc(u.sn)}</b>${isHeld(u.sn) ? ' ' + ic('lock', 'held-ic') : ''}</td><td>${esc(u.product)}</td><td>${esc(u.defect)}</td><td class="mono loc2">${locBoth(u)}</td>
    <td><span class="age-pill ag${ageBand(ageH(u))}">${ageTxt(u)}</span></td><td>${esc(statusOf(u))}</td><td>${esc(u.engComment || '')}</td>
    <td>${[u.inBy === me && 'Scan IN', u.dispoBy === me && 'Disposition', u.outBy === me && 'Scan OUT', u.upBy === me && u.dispoBy !== me && 'Edit'].filter(Boolean).join(' · ')}</td></tr>`).join('') || '<tr><td colspan="8" class="empty-note">No items</td></tr>'}</tbody>`;
  $('myTip').textContent = `${me} · ${list.length} items · units I scanned in / dispositioned / scanned out / edited`;
}
$('mySeg').addEventListener('change', renderMine);

/* ===================== IMPORT (MRB WIP Storage export, or this app's own export) ===================== */
const IMPORT_MAP = {
  sn: ['serialnum', 'serialno', 'serial', 'hsaserial', 'hsaserialnumber', 'sn', 'serialnumber'],
  product: ['product'], partNum: ['partnum', 'partno', 'part', 'partnumber'], commodity: ['commodity'],
  defect: ['defectcode', 'defect'], loc: ['location', 'loc'], mrbLoc: ['mrblocation', 'mrbloc', 'storagelocation'], agingDays: ['agingdays', 'aging'], engStatus: ['engstatus', 'status', 'disposition', 'dest'],
  engComment: ['engcomment', 'comment'], inAt: ['depositdate', 'scanin', 'scanintime', 'inat', 'datein', 'date'], inBy: ['inby', 'scaninby'],
  symptom: ['symptom', 'Symptom'], severity: ['severity'], repair: ['repairable', 'repair'], note: ['note', 'remark'],
  outAt: ['scanout', 'outat'], outTo: ['outto'], outBy: ['outby'],
};
const normH = h => String(h || '').toLowerCase().replace(/[^a-z0-9ก-๙]/g, '');
function destFromStatus(s){
  const t = normH(s);
  if (/scrap/.test(t)) return 'Scrap';
  if (/returntd|return/.test(t)) return 'Return TD';
  if (/drive|repaired/.test(t)) return 'Drive area';
  return '';
}
function parseDate(v){
  if (v === undefined || v === null || v === '') return '';
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * DAY) + new Date().getTimezoneOffset() * 60000).toISOString();
  const s = String(v).trim();
  let m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})(?:[ T](\d{1,2}):(\d{2}))?/.exec(s);
  if (m) return new Date(+m[3] > 2400 ? +m[3] - 543 : +m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)).toISOString();
  const d = Date.parse(s); return isNaN(d) ? '' : new Date(d).toISOString();
}
async function importFile(file){
  if (!needAdmin('Import') || !needWrite() || !needEditor()) return;
  let rows = [];
  try {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array', cellDates: false });
    rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
  } catch (err){ toast('Cannot read the file', String(err.message || err), 'error'); return; }
  if (!rows.length){ toast('Empty file', '', 'warn'); return; }
  const heads = Object.keys(rows[0]), col = {};
  for (const [k, names] of Object.entries(IMPORT_MAP)){ const h = heads.find(x => names.includes(normH(x))); if (h) col[k] = h; }
  if (!col.sn){ toast('No Serial column found', `Needs a header SerialNum / HSA_SERIAL / Serial · found: ${heads.slice(0, 8).join(', ')}`, 'error'); return; }
  buildOcc();
  const plan = [], skipped = [];
  const taken = new Set(occ.keys());
  for (const r of rows){
    const g = k => col[k] ? String(r[col[k]] ?? '').trim() : '';
    const sn = cleanSn(g('sn'));
    if (!SN_RE.test(sn)){ if (sn) skipped.push(sn); continue; }
    const ex = db.units[sn], out = parseDate(col.outAt ? r[col.outAt] : '');
    let inAt = parseDate(col.inAt ? r[col.inAt] : '');
    if (!inAt && g('agingDays') !== '' && !isNaN(+g('agingDays'))) inAt = new Date(Date.now() - (+g('agingDays')) * DAY).toISOString();
    const statusRaw = g('engStatus');
    const u = { ...(ex || {}), sn,
      product: g('product') || (ex && ex.product) || db.lists.products[0], partNum: g('partNum') || (ex && ex.partNum) || '', commodity: g('commodity') || (ex && ex.commodity) || 'HSA',
      defect: g('defect') || (ex && ex.defect) || db.lists.defects[0], symptom: g('symptom') || (ex && ex.symptom) || '', severity: g('severity') || (ex && ex.severity) || 'Minor',
      repair: g('repair') || (ex && ex.repair) || 'Pending review', engComment: g('engComment') || (ex && ex.engComment) || '', note: g('note') || (ex && ex.note) || '',
      dest: destFromStatus(statusRaw) || (ex && ex.dest) || '', engStatus: statusRaw || (ex && ex.engStatus) || '',
      inAt: inAt || (ex && ex.inAt) || now(), inBy: g('inBy') || (ex && ex.inBy) || editor() };
    const l = parseLoc(g('loc'));
    /* the real MRB system's own location code (e.g. S34) is kept next to ours */
    if (g('mrbLoc')) u.mrbLoc = g('mrbLoc'); else if (g('loc') && !l) u.mrbLoc = g('loc');
    if (ex && !ex.outAt && !out){ if (l && l.p && (!taken.has(l.id) || occ.get(l.id) === sn)) u.loc = l.id; plan.push({ sn, u, kind: 'update' }); continue; }
    if (out){ u.outAt = out; u.outTo = g('outTo') || u.dest || ''; u.outBy = g('outBy') || ''; u.loc = l && l.p ? l.id : (ex && ex.loc) || ''; if (!l || !l.p) u.srcLoc = g('loc'); plan.push({ sn, u, kind: 'history' }); continue; }
    if (l && l.p && !taken.has(l.id)) u.loc = l.id;
    else {
      if (g('loc') && !(l && l.p)) u.srcLoc = g('loc');
      let x = null; for (const p of ALL){ if (!taken.has(p.id) && !zoneWhy({ product: u.product, defect: u.defect, held: isHeld(sn) }, p.sk)){ x = p; break; } }
      if (!x){ skipped.push(`${sn} (no empty pocket)`); continue; }
      u.loc = x.id;
    }
    taken.add(u.loc);
    plan.push({ sn, u, kind: ex ? 'reentry' : 'new' });
  }
  const c = k => plan.filter(p => p.kind === k).length;
  if (!plan.length){ toast('No rows can be imported', skipped.slice(0, 5).join(', '), 'warn'); return; }
  if (!confirm(`Import ${file.name}\n\nNew ${c('new') + c('reentry')} units (the system finds a pocket if Location is not like 1A-1-1-1)\nUpdate units in MRB ${c('update')} units\nScan OUT history ${c('history')} units\nSkip ${skipped.length} rows\n\nImport now? (Undo is possible)`)) return;
  commit(`Import ${plan.length} rows`, plan.map(p => p.sn), () => plan.forEach(p => { db.units[p.sn] = p.u; }));
  plan.forEach(p => addLog('import', p.sn, { loc: p.u.loc, info: `${file.name} · ${p.kind}` }));
  refresh();
  toast('Import done', `${plan.length} rows${skipped.length ? ` · skipped ${skipped.length}` : ''} · see new locations in Data Entry`);
}
$('importFile').addEventListener('change', e => { const f = e.target.files[0]; $('moreMenu').open = false; if (f) importFile(f); e.target.value = ''; });

/* ---------- export / print ---------- */
const UNIT_HEAD = ['HSA_SERIAL', 'PRODUCT', 'PART_NUM', 'COMMODITY', 'DEFECT_CODE', 'SYMPTOM', 'SEVERITY', 'REPAIRABLE', 'DISPOSITION', 'ENG_STATUS', 'ENG_COMMENT', 'HOLD', 'LOCATION', 'RACK_SHELF', 'STACK', 'TRAY', 'POCKET', 'SCAN_IN', 'FY', 'WW', 'IN_BY', 'SCAN_OUT', 'OUT_TO', 'OUT_BY', 'AGING_DAYS', 'AGING_H', 'REMARK'];
function unitRow(u){ const l = parseLoc(u.loc) || {}, w = fyww(u.inAt); return [u.sn, u.product, u.partNum || '', u.commodity || '', u.defect, u.symptom || '', u.severity || '', u.repair || '', u.dest || '', statusOf(u), u.engComment || '', isHeld(u.sn) ? holdData[u.sn].reason : '', u.loc, l.sk || '', l.st || '', l.t || '', l.p || '', u.inAt, w.fy, w.ww, u.inBy || '', u.outAt || '', u.outTo || '', u.outBy || '', agingDays(u), +ageH(u).toFixed(2), u.note || '']; }
function exportXlsx(name, sheets){
  if (window.XLSX){
    const wb = XLSX.utils.book_new();
    sheets.forEach(s => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([s.head, ...s.rows]), s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31)));
    XLSX.writeFile(wb, `${name}_${stamp()}.xlsx`);
  } else downloadFile(`${name}_${stamp()}.csv`, toCSV(sheets[0].head, sheets[0].rows));
}
$('exportWipBtn').addEventListener('click', () => { $('moreMenu').open = false; exportXlsx('HSA_MRB_WIP', [{ name: 'WIP', head: UNIT_HEAD, rows: wip().sort((a, b) => ORDER.get(a.loc) - ORDER.get(b.loc)).map(unitRow) }]); });
$('exportCsvBtn').addEventListener('click', () => { $('moreMenu').open = false; downloadFile(`HSA_MRB_WIP_${stamp()}.csv`, toCSV(UNIT_HEAD, wip().sort((a, b) => ORDER.get(a.loc) - ORDER.get(b.loc)).map(unitRow))); });
$('exportAllBtn').addEventListener('click', () => {
  $('moreMenu').open = false;
  exportXlsx('HSA_MRB_ALL', [
    { name: 'ALL_UNITS', head: UNIT_HEAD, rows: Object.values(db.units).map(unitRow) },
    { name: 'LOG', head: ['TIME', 'ACTION', 'HSA_SERIAL', 'LOCATION', 'TO', 'INFO', 'BY'], rows: db.log.map(x => [x.t, x.a, x.sn, x.loc || '', x.to || '', x.info || '', x.by || '']) },
    { name: 'HOLD', head: ['HSA_SERIAL', 'REASON', 'BY', 'TIME'], rows: Object.entries(holdData).map(([sn, h]) => [sn, h.reason, h.by, h.t]) },
  ]);
});
/* one standard header + footer for every printed document (reports, labels, forms) */
function stampPrint(w, title, opts = {}){
  try {
    const d = w.document, now = new Date(), f = fyww(now), who = editor() || '-';
    const st = d.createElement('style');
    st.textContent = `@page{margin-bottom:14mm;@bottom-left{content:"HSA MRB STORAGE · ${title.replace(/"/g, "'")}";font:9px Tahoma,sans-serif;color:#666}@bottom-right{content:"Page " counter(page) " / " counter(pages);font:9px Tahoma,sans-serif;color:#666}}
      .rs-doc-head{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;border-bottom:2px solid #6EBE49;padding:0 0 6px;margin:0 0 12px;font-family:Tahoma,sans-serif;color:#111}
      .rs-doc-head .l b{display:block;font-size:10px;letter-spacing:.08em;color:#3d7a26;text-transform:uppercase}
      .rs-doc-head .l span{font-size:15px;font-weight:700}
      .rs-doc-head .r{font-size:10px;color:#444;text-align:right;line-height:1.5}
      .rs-doc-foot{margin-top:14px;padding-top:6px;border-top:1px solid #ccc;font:9.5px Tahoma,sans-serif;color:#666;display:flex;justify-content:space-between}
      @media screen{body{max-width:1100px;margin-left:auto;margin-right:auto}}`;
    (d.head || d.body).appendChild(st);
    const meta = `${f.fy} ${f.ww} · printed ${now.toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })}<br>Printed by: ${esc(who)}`;
    if (!opts.compact){
      const h = d.createElement('div'); h.className = 'rs-doc-head';
      h.innerHTML = `<div class="l"><b>HSA MRB STORAGE · MRB WIP Storage</b><span>${esc(title)}</span></div><div class="r">${meta}</div>`;
      const first = d.body.firstElementChild;
      if (first && first.tagName === 'H1') first.remove(); /* the standard header already carries the title */
      d.body.insertBefore(h, d.body.firstChild);
    }
    const ft = d.createElement('div'); ft.className = 'rs-doc-foot';
    ft.innerHTML = `<span>Printed from HSA MRB STORAGE · controlled document when printed, check against the system before use</span><span>${f.fy} ${f.ww} · ${esc(who)}</span>`;
    d.body.appendChild(ft);
  } catch (e) { /* print still works without the header */ }
}
function printTable(title, head, rows){
  const w = window.open('', '_blank'); if (!w) return toast('Cannot open the print page', 'Allow pop-ups for this site first', 'error');
  w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:12px/1.4 "Segoe UI",Tahoma,sans-serif;margin:16px}h1{font-size:16px;margin:0 0 4px}h2{font-size:13px;margin:12px 0 4px}p{margin:0 0 10px;color:#555}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:3px 6px;text-align:left}th{background:#eee}tr{page-break-inside:avoid}</style>
    <h1>${esc(title)}</h1><p>${rows.length} items</p>
    <table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
  w.document.close(); stampPrint(w, title); setTimeout(() => w.print(), 300);
}
/* paper fallback: every shelf with its pockets, plus a blank IN / OUT sheet to fill by hand while the system is down */
$('paperBtn').addEventListener('click', () => {
  $('moreMenu').open = false;
  const w = window.open('', '_blank'); if (!w) return toast('Cannot open the print page', 'Allow pop-ups for this site first', 'error');
  const shelves = SHELF_KEYS.map(sk => ({ sk, us: shelfUnits(sk).sort((a, b) => ORDER.get(a.loc) - ORDER.get(b.loc)) })).filter(x => x.us.length);
  w.document.write(`<!doctype html><meta charset="utf-8"><title>HSA MRB backup sheet</title><style>@page{size:A4;margin:10mm}body{font:11px/1.35 Tahoma,sans-serif}h1{font-size:16px;margin:0}h2{font-size:12.5px;margin:10px 0 3px;border-left:4px solid #6EBE49;padding-left:6px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:2px 5px;text-align:left}th{background:#eee}.pb{page-break-before:always}</style>
    <h1>HSA MRB backup sheet (for system down)</h1><p>Printed ${new Date().toLocaleString('th-TH')} · ${wip().length} units in store · pocket 5 of every tray is empty</p>
    ${shelves.map(s => `<h2>Shelf ${s.sk} · ${s.us.length} units</h2><table><tr><th>Stack-Tray-Pocket</th><th>Serial No.</th><th>Product</th><th>Defect</th><th>Destination</th><th>Scan IN</th><th>HOLD</th></tr>${s.us.map(u => `<tr><td>${esc(locTxt(u.loc, true))}</td><td>${esc(u.sn)}</td><td>${esc(u.product)}</td><td>${esc(u.defect)}</td><td>${esc(u.dest ? DEST_TXT[u.dest] : 'Waiting Disposition')}</td><td>${fmtT(u.inAt)}</td><td>${isHeld(u.sn) ? 'HOLD' : ''}</td></tr>`).join('')}</table>`).join('') || '<p>No units in the store</p>'}
    <h1 class="pb">Manual IN / OUT record (key into the system later)</h1><table><tr><th>Time</th><th>IN / OUT</th><th>Serial No.</th><th>Product</th><th>Defect / Destination</th><th>Shelf-Stack-Tray-Pocket</th><th>Name</th></tr>${'<tr><td>&nbsp;</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>'.repeat(32)}</table>
    <script>window.onload=function(){setTimeout(function(){print()},300)}<\/script>`);
  w.document.close(); stampPrint(w, 'Backup sheet (for system down)');
});

/* ---------- settings (lists) ---------- */
function openSettings(){
  $('moreMenu').open = false;
  $('setProducts').value = db.lists.products.join('\n');
  $('setParts').value = (db.lists.parts || []).join('\n');
  $('setCommodities').value = (db.lists.commodities || []).join('\n');
  $('setDefects').value = db.lists.defects.join('\n');
  $('setSymptoms').value = db.lists.symptoms.join('\n');
  $('setTeam').value = (db.lists.team || []).join('\n');
  $('setTeamsLink').value = db.lists.teams || '';
  $('setDlg').showModal();
}
$('settingsBtn').addEventListener('click', openSettings);
$('setDlg').addEventListener('click', e => { if (e.target.closest('[data-close]')) $('setDlg').close(); });
$('setSave').addEventListener('click', () => {
  if (!needWrite()) return;
  const lines = id => [...new Set($(id).value.split(/\r?\n/).map(s => s.trim()).filter(Boolean))];
  const link = $('setTeamsLink').value.trim();
  if (link && !/^https:\/\//i.test(link)) return toast('The Teams link must start with https://', '', 'error');
  const l = { products: lines('setProducts'), parts: lines('setParts'), commodities: lines('setCommodities'), defects: lines('setDefects'), symptoms: lines('setSymptoms'), team: lines('setTeam'), teams: link };
  if (!l.products.length || !l.defects.length) return toast('Needs at least 1 Product and 1 Defect', '', 'error');
  db.lists = l; writeJSON(K.lists, l); renderLists();
  $('setDlg').close(); toast('Lists saved', 'works on every PC'); refresh();
});

/* ---------- zones ---------- */
function openZones(){
  $('moreMenu').open = false;
  $('zoneBody').innerHTML = SHELF_KEYS.map(sk => { const z = zones[sk] || {}, us = shelfUnits(sk); return `<tr data-sk="${sk}"><td><b>${sk}</b> <small>${shelfName(sk.slice(-1))}</small></td>
    <td><input type="checkbox" data-z="hold" ${z.hold ? 'checked' : ''} aria-label="HOLD zone ${sk}"></td>
    <td><input data-z="products" value="${esc(z.products || '')}" list="zProdList" placeholder="* any Product"></td>
    <td><input data-z="defects" value="${esc(z.defects || '')}" list="zDefList" placeholder="* any Defect"></td>
    <td><input data-z="note" value="${esc(z.note || '')}"></td>
    <td><small>${us.length} units${us.length ? ' · ' + esc(uniq(us.map(u => u.product)).join(', ')) : ''}</small></td></tr>`; }).join('')
    + `<datalist id="zProdList">${db.lists.products.map(p => `<option value="${esc(p)}">`).join('')}</datalist><datalist id="zDefList">${db.lists.defects.map(p => `<option value="${esc(p)}">`).join('')}</datalist>`;
  $('zoneDialog').showModal();
}
$('zoneBtn').addEventListener('click', openZones);
$('zoneDialog').addEventListener('click', e => { if (e.target.closest('[data-close]')) $('zoneDialog').close(); });
$('zoneClear').addEventListener('click', () => { if (confirm('Clear the zones of every shelf? (every shelf accepts everything)')) $('zoneBody').querySelectorAll('input').forEach(i => { if (i.type === 'checkbox') i.checked = false; else i.value = ''; }); });
$('zoneSave').addEventListener('click', () => {
  if (!needWrite() || !needEditor()) return;
  const z = {};
  $('zoneBody').querySelectorAll('tr[data-sk]').forEach(tr => {
    const g = k => tr.querySelector(`[data-z="${k}"]`), v = { hold: g('hold').checked, products: g('products').value.trim(), defects: g('defects').value.trim(), note: g('note').value.trim() };
    const keep = (zones[tr.dataset.sk] || {}).stacks; if (keep && Object.keys(keep).length) v.stacks = keep;
    if (v.hold || v.products || v.defects || v.note || v.stacks) z[tr.dataset.sk] = v;
  });
  zones = z; writeJSON(K.zone, zones);
  addLog('edit', '-', { info: `Zone settings ${Object.keys(z).length} Shelf` });
  $('zoneDialog').close();
  const v = zoneViolations().length;
  toast('Zone plan saved', v ? `Units in a wrong zone now: ${v} units · see the Alerts panel` : 'works on every PC', v ? 'warn' : 'success');
  refresh();
});
$('zonePrint').addEventListener('click', () => {
  const w = window.open('', '_blank'); if (!w) return;
  const signs = SHELF_KEYS.map(sk => { const z = zoneOf(sk); return `<div class="s ${z.hold ? 'h' : ''}">${qrSVG('MRB:SHELF:' + sk)}<div><small>HSA MRB · Shelf</small><b>${sk}</b>${z.hold ? '<span>HOLD ONLY · no Scrap</span>' : ''}<em>Product: ${esc(z.products.join(', ') || 'Any Product')}</em><em>Defect: ${esc(z.defects.join(', ') || 'Any Defect')}</em>${z.note ? `<em>${esc(z.note)}</em>` : ''}</div></div>`; }).join('');
  w.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>HSA MRB zone labels</title><style>@page{size:A4;margin:8mm}body{font-family:Tahoma,sans-serif;margin:0}.g{display:grid;grid-template-columns:1fr 1fr;gap:4mm}.s{display:flex;gap:3mm;border:1.5px solid #222;border-left:6px solid #6EBE49;border-radius:2mm;padding:3mm;page-break-inside:avoid}.s.h{border-color:#C62828;background:#FDECEA}.s svg{width:24mm;height:24mm;flex:none}small{font-size:9pt;color:#444}b{display:block;font-size:20pt}span{display:block;font-size:9pt;font-weight:700;color:#C62828}em{display:block;font-style:normal;font-size:8.5pt}</style></head><body><div class="g">${signs}</div><script>window.onload=function(){setTimeout(function(){print()},300)}<\/script></body></html>`);
  w.document.close(); stampPrint(w, 'Shelf zone labels', { compact: true });
});

/* ===================== STACK LABELS (user 2026-12-14): 1 label per stack · Rack · Shelf · Stack · Product · A4 strips ===================== */
function openStackLabels(){
  $('moreMenu').open = false;
  fillSelect('slRack', ['All', ...Array.from({ length: 16 }, (_, i) => String(i + 1))], $('slRack').value || 'All');
  renderStackPlan();
  if (!$('stackDialog').open) $('stackDialog').showModal();
}
const slShelves = () => { const r = $('slRack').value; return SHELF_KEYS.filter(sk => r === 'All' || sk.slice(0, -1) === r); };
const slNow = (sk, st) => { const c = {}; for (let t = 1; t <= TRAYS; t++) for (const u of trayUnits(`${sk}-${st}-${t}`)) c[u.product] = (c[u.product] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1]); };
function renderStackPlan(){
  const head = `<tr><th>Shelf</th>${Array.from({ length: STACKS }, (_, i) => `<th>Stack ${i + 1}</th>`).join('')}</tr>`;
  $('slBody').innerHTML = head + slShelves().map(sk => `<tr data-sk="${sk}"><td><b>${sk}</b> <small>${shelfName(sk.slice(-1))}</small></td>${Array.from({ length: STACKS }, (_, i) => { const st = i + 1, now = slNow(sk, st); return `<td><input data-st="${st}" value="${esc(stackPlan(sk, st))}" list="slProdList" placeholder="any" aria-label="Product ${sk} stack ${st}"><small class="sl-now">${now.length ? esc(now.map(([p, n]) => `${p} ${n}`).join(' · ')) : 'empty'}</small></td>`; }).join('')}</tr>`).join('')
    + `<datalist id="slProdList">${db.lists.products.map(p => `<option value="${esc(p)}">`).join('')}</datalist>`;
  renderStackPreview();
}
function slCollect(){ const plan = {}; $('slBody').querySelectorAll('tr[data-sk]').forEach(tr => { plan[tr.dataset.sk] = {}; tr.querySelectorAll('input[data-st]').forEach(i => { if (i.value.trim()) plan[tr.dataset.sk][i.dataset.st] = i.value.trim(); }); }); return plan; }
function slLabels(){
  const plan = slCollect(), only = $('slOnly').checked, out = [];
  for (const sk of slShelves()) for (let st = 1; st <= STACKS; st++){
    const pr = (plan[sk] || {})[st] || '';
    if (only && !pr) continue;
    out.push({ sk, st, pr, hold: zoneOf(sk).hold });
  }
  return out;
}
function stackLabelHTML(l){
  return `<div class="sl ${l.hold ? 'h' : ''}"><div class="sl-code"><b>${l.sk}-${l.st}</b><small>RACK-SHELF-STACK</small></div><div class="sl-mid"><div class="sl-where"><span>RACK <b>${l.sk.slice(0, -1)}</b></span><span>SHELF <b>${l.sk.slice(-1)}</b>${shelfName(l.sk.slice(-1)) !== l.sk.slice(-1) ? ` <i>(${shelfName(l.sk.slice(-1))})</i>` : ''}</span><span>STACK <b>${l.st}</b></span></div><div class="sl-pr ${l.pr ? '' : 'any'}"><small>PRODUCT</small>${esc(l.pr || 'ANY PRODUCT')}</div>${l.hold ? '<em>HOLD ONLY · no Scrap</em>' : ''}</div><div class="sl-qr">${qrSVG(`MRB:STACK:${l.sk}-${l.st}`)}<small>HSA MRB</small></div></div>`;
}
const STACK_LABEL_CSS = `.sl{display:flex;align-items:stretch;gap:4mm;height:33mm;box-sizing:border-box;border:.5mm solid #111;border-radius:2mm;padding:2mm 3mm;font-family:Arial,Tahoma,sans-serif;color:#111;break-inside:avoid;background:#fff}.sl.h{border:1mm dashed #111;background:repeating-linear-gradient(45deg,#fff 0 6px,#fef3c7 6px 12px)}.sl-code{display:flex;flex-direction:column;justify-content:center;align-items:center;min-width:42mm;background:#111;color:#fff;border-radius:1.5mm}.sl-code b{font-size:15mm;line-height:1;letter-spacing:-.5mm}.sl-code small{font-size:2.3mm;letter-spacing:.4mm;opacity:.75;margin-top:1mm}.sl-mid{flex:1;display:flex;flex-direction:column;justify-content:center;gap:1.5mm;min-width:0}.sl-where{display:flex;gap:4mm;font-size:3.4mm;letter-spacing:.3mm;color:#333}.sl-where b{font-size:5mm;color:#111}.sl-where i{font-style:normal;font-size:3mm;color:#555}.sl-pr{font-size:9mm;font-weight:800;line-height:1.05;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.sl-pr small{display:block;font-size:2.6mm;font-weight:600;letter-spacing:.5mm;color:#555}.sl-pr.any{color:#888;font-size:7mm}.sl-mid em{font-style:normal;font-weight:800;font-size:3.4mm}.sl-qr{display:flex;flex-direction:column;align-items:center;justify-content:center;width:27mm}.sl-qr svg{width:25mm;height:25mm}.sl-qr small{font-size:2.3mm;color:#555}`;
function renderStackPreview(){
  const l = slLabels();
  $('slCount').textContent = `${l.length} labels · ${Math.ceil(l.length / 8)} A4 pages`;
  $('slPreview').innerHTML = l.slice(0, 8).map(stackLabelHTML).join('') || '<p class="hint-small">No labels · set a Product or untick “only stacks with a Product”</p>';
}
$('stackBtn').addEventListener('click', openStackLabels);
let slRackWas = 'All';
$('slRack').addEventListener('change', () => { if ($('slBody').dataset.dirty && !confirm('Changes on this rack are not saved yet.\nSwitch rack and drop them?')){ $('slRack').value = slRackWas; return; } delete $('slBody').dataset.dirty; slRackWas = $('slRack').value; renderStackPlan(); });
$('slBody').addEventListener('input', () => { $('slBody').dataset.dirty = '1'; renderStackPreview(); });
$('slOnly').addEventListener('change', renderStackPreview);
$('stackDialog').addEventListener('click', e => { if (e.target.closest('[data-close]')) $('stackDialog').close(); });
$('slFromNow').addEventListener('click', () => { $('slBody').querySelectorAll('tr[data-sk]').forEach(tr => tr.querySelectorAll('input[data-st]').forEach(i => { if (!i.value.trim()){ const n = slNow(tr.dataset.sk, +i.dataset.st); if (n.length) i.value = n[0][0]; } })); $('slBody').dataset.dirty = '1'; renderStackPreview(); });
$('slSave').addEventListener('click', () => {
  if (!needWrite() || !needEditor()) return;
  const plan = slCollect(), z = JSON.parse(JSON.stringify(zones));
  for (const sk of Object.keys(plan)){ const v = z[sk] || {}; if (Object.keys(plan[sk]).length) v.stacks = plan[sk]; else delete v.stacks; if (Object.keys(v).length) z[sk] = v; else delete z[sk]; }
  zones = z; writeJSON(K.zone, zones); delete $('slBody').dataset.dirty;
  addLog('edit', '-', { info: `Stack Product plan · ${Object.values(plan).reduce((a, p) => a + Object.keys(p).length, 0)} stacks (rack ${$('slRack').value})` });
  toast('Stack plan saved', 'Scan In suggests the stack labelled with the same Product · works on every PC', 'success');
  refresh();
});
$('slPrint').addEventListener('click', () => {
  const l = slLabels(); if (!l.length) return toast('No labels to print', 'Set a Product first', 'warn');
  const w = window.open('', '_blank'); if (!w) return toast('Cannot open the print page', 'Allow pop-ups first', 'error');
  const pages = []; for (let i = 0; i < l.length; i += 8) pages.push(l.slice(i, i + 8));
  w.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>HSA MRB stack labels</title><style>@page{size:A4;margin:8mm}body{margin:0}.pg{display:flex;flex-direction:column;gap:2mm;page-break-after:always}.pg:last-child{page-break-after:auto}.cut{border-top:.3mm dashed #999;margin:0}${STACK_LABEL_CSS}</style></head><body>${pages.map(p => `<div class="pg">${p.map(stackLabelHTML).join('<hr class="cut">')}</div>`).join('')}</body></html>`);
  w.document.close(); stampPrint(w, 'Stack labels', { compact: true });
});

/* ===================== QR LABELS ===================== */
const qrSVG = text => { if (!window.qrcode) return '<div class="hint-small">QR library not found</div>'; const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 1, scalable: true }); };
let qrUnits = null;
function openQR(kind, sk, sns){
  $('moreMenu').open = false;
  qrUnits = sns || null;
  setSeg('qrSeg', kind || 'shelf');
  fillSelect('qrShelf', SHELF_KEYS, sk || $('qrShelf').value || '1A');
  renderQR();
  if (!$('qrDialog').open) $('qrDialog').showModal();
}
function qrLabels(){
  const kind = segVal('qrSeg');
  if (kind === 'shelf') return SHELF_KEYS.map(sk => ({ code: `MRB:SHELF:${sk}`, big: sk, sub: `Rack ${sk.slice(0, -1)} · Shelf ${sk.slice(-1)} (${shelfName(sk.slice(-1))})`, hold: zoneOf(sk).hold }));
  if (kind === 'tray'){ const sk = $('qrShelf').value; const out = []; for (let st = 1; st <= STACKS; st++) for (let t = 1; t <= TRAYS; t++) out.push({ code: `MRB:TRAY:${sk}-${st}-${t}`, big: `${sk}-${st}-${t}`, sub: `Shelf ${sk} · Stack ${st} · Tray ${t} · pocket 5 skipped` }); return out; }
  const list = (qrUnits ? qrUnits.map(sn => db.units[sn]).filter(Boolean) : filteredWip()).slice(0, 300);
  return list.map(u => ({ code: u.sn, big: u.sn, sub: `${u.product} · ${u.defect} · ${locTxt(u.loc, true)}`, hold: isHeld(u.sn) }));
}
function renderQR(){
  const kind = segVal('qrSeg'), labels = qrLabels();
  $('qrShelfWrap').hidden = kind !== 'tray';
  $('qrPreview').innerHTML = labels.slice(0, 60).map(l => `<div class="qr-label ${l.hold ? 'hold' : ''}">${qrSVG(l.code)}<div><b>${esc(l.big)}</b><small>${esc(l.sub)}</small>${l.hold ? '<span class="hold-tag">HOLD · no Scrap</span>' : ''}</div></div>`).join('') + (labels.length > 60 ? `<p class="hint-small">Preview 60 of ${labels.length} labels · press Print to print all</p>` : labels.length ? '' : '<p class="hint-small">No labels</p>');
}
$('qrSeg').addEventListener('change', () => { qrUnits = null; renderQR(); });
$('qrShelf').addEventListener('change', renderQR);
$('qrBtn').addEventListener('click', () => openQR('shelf'));
$('qrDialog').addEventListener('click', e => { if (e.target.closest('[data-close]')) $('qrDialog').close(); });
$('qrPrint').addEventListener('click', () => {
  const labels = qrLabels(), w = window.open('', '_blank'); if (!w) return toast('Cannot open the print page', 'Allow pop-ups first', 'error');
  w.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>HSA MRB QR labels</title><style>@page{size:A4;margin:8mm}body{font-family:Tahoma,sans-serif;margin:0}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm}.l{display:flex;gap:2.5mm;align-items:center;border:1px solid #444;border-radius:2mm;padding:2.5mm;page-break-inside:avoid}.l.h{border:2px solid #C62828;background:#FDECEA}.l svg{width:20mm;height:20mm;flex:none}b{display:block;font-size:12.5pt;word-break:break-all}small{font-size:7.5pt;color:#333}span{display:block;color:#C62828;font-weight:700;font-size:8pt}</style></head><body><div class="g">${labels.map(l => `<div class="l ${l.hold ? 'h' : ''}">${qrSVG(l.code)}<div><b>${esc(l.big)}</b><small>${esc(l.sub)}</small>${l.hold ? '<span>HOLD · no Scrap</span>' : ''}</div></div>`).join('')}</div><script>window.onload=function(){setTimeout(function(){print()},300)}<\/script></body></html>`);
  w.document.close(); stampPrint(w, 'QR label', { compact: true });
});

/* ===================== SCAN (camera QR or USB barcode gun) ===================== */
const scan = { target: 'in', stream: null, raf: 0 };
async function openScan(target){
  scan.target = target;
  if (target === 'fly') kzFindStart();
  $('scanTitle').textContent = target === 'poka' ? `Poka-yoke · scan tray label ${locTxt(pokaPending && pokaPending.tk)}` : target === 'scrap' ? `Confirm Scrap · scan the label / serial of ${scrapPending}` : 'Scan QR / barcode';
  $('scanInput').value = '';
  if (!$('scanDialog').open) $('scanDialog').showModal();
  setTimeout(() => $('scanInput').focus(), 50);
  $('scanMsg').textContent = 'Opening camera…'; $('scanMsg').hidden = false;
  try {
    if (!window.jsQR) throw new Error('nolib');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('nocam');
    scan.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const v = $('scanVideo'); v.srcObject = scan.stream; await v.play();
    $('scanMsg').hidden = true;
    const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    const tick = () => {
      if (!scan.stream) return;
      if (v.readyState >= 2 && v.videoWidth){
        c.width = Math.min(640, v.videoWidth); c.height = Math.round(c.width * v.videoHeight / v.videoWidth);
        g.drawImage(v, 0, 0, c.width, c.height);
        const res = jsQR(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: 'dontInvert' });
        if (res && res.data){ handleScan(res.data); return; }
      }
      scan.raf = requestAnimationFrame(tick);
    };
    tick();
  } catch {
    $('scanMsg').textContent = 'No camera found or camera not allowed · use a USB barcode scanner or type in the box below';
    $('scanMsg').hidden = false;
  }
}
function stopScan(){
  cancelAnimationFrame(scan.raf);
  if (scan.stream){ scan.stream.getTracks().forEach(t => t.stop()); scan.stream = null; }
  $('scanVideo').srcObject = null;
}
function handleScan(raw){
  const code = String(raw || '').trim(); if (!code) return;
  const target = scan.target;
  scan.target = '';
  if ($('scanDialog').open) $('scanDialog').close();
  const shelf = /^MRB:SHELF:(\d+[A-C])$/i.exec(code), tray = /^MRB:TRAY:(\d+[A-C]-\d+-\d+)$/i.exec(code), stack = /^MRB:STACK:(\d+[A-C])-(\d+)$/i.exec(code);
  const tk = tray ? tray[1].toUpperCase() : null, sk = shelf ? shelf[1].toUpperCase() : stack ? stack[1].toUpperCase() : tk ? parseLoc(tk)?.sk : null;
  const stFly = stack ? `${sk}-${stack[2]}-1` : '';
  if (target === 'poka'){
    const want = pokaPending; pokaPending = null; if (!want) return;
    if (tk && tk === want.tk){ inState.poka.add(tk); toast('Poka-yoke ✓ correct tray', locTxt(tk)); scanIn(want.sn, want.box, { pokaOk: true }); }
    else { kzBlock('poka', `${want.tk} ≠ ${tk || code}`); msg(want.box, 'bad', 'Poka-yoke ✗ wrong tray · not saved', `Must be placed at ${esc(locTxt(want.tk))} but scanned ${esc(tk ? locTxt(tk) : code)} · scan the serial again`); beep(false); }
    return;
  }
  if (target === 'scrap'){
    const want = scrapPending; scrapPending = null; if (!want) return;
    if (cleanSn(code) !== want){ kzBlock('scrap', `${want} ≠ ${code}`); beep(false); toast('Scrap ✗ label does not match · not saved', `Must scan ${want} but got ${code}`, 'error'); renderDispo(); return; }
    if (setField(want, 'dest', 'Scrap', `Scrap ${want}`)) toast('Scrap Approved ✓', `${want} · scan confirmed · waiting Scan OUT`);
    refresh(); return;
  }
  if (tk || sk){
    if (tk && plight.put[tk] && confirmPut(tk, null, 'scan')) return;
    if ((target === 'in' || target === 'qs') && tk){ setTray(tk, 'scan'); return; }
    if (target === 'in' || target === 'qs'){ openShelf(sk, { why: s => zoneWhy(inSpec(), s), pick: (t, p, zc) => setTray(t, 'pick', p, zc) }); return; }
    if (target === 'out'){ openShelf(sk, { hiTk: tk || '' }); return; }
    setTab(tab === 'overview' ? 'overview' : '3d');
    setTimeout(() => { S3.flyTo(tk || stFly || `${sk}-4-1`); kzFindDone('scan'); }, 120);
    toast('Location scanned', tk ? locTxt(tk) : `Shelf ${sk}`, 'info');
    return;
  }
  const sn = cleanSn(code);
  if (target === 'in') return scanIn(sn);
  if (target === 'qs') return scanIn(sn, 'qsMsg');
  if (target === 'out') return scanOut(sn);
  $('flyBox').value = sn; flySearch(sn, 'scan');
  if (isHeld(sn)) toast(`${sn} On HOLD`, `No Scrap / no pick · ${holdData[sn].reason}`, 'warn');
}
$('scanDialog').addEventListener('close', () => { if ($('scanDialog').open) return; /* already reopened for the next scan: this close belongs to the previous one */ stopScan(); if (scan.target === 'poka' && pokaPending){ msg(pokaPending.box, 'warn', 'Poka-yoke cancelled · not saved', esc(pokaPending.sn)); pokaPending = null; } if (scan.target === 'scrap'){ scrapPending = null; renderDispo(); } });
$('scanDialog').addEventListener('click', e => { if (e.target.closest('[data-close]')) $('scanDialog').close(); });
$('scanInput').addEventListener('keydown', e => { if (e.key === 'Enter'){ e.preventDefault(); handleScan($('scanInput').value); } });
document.addEventListener('click', e => { const b = e.target.closest('[data-scan]'); if (b) openScan(b.dataset.scan); });

/* ---------- demo data / clear ---------- */
$('demoBtn').addEventListener('click', () => {
  $('moreMenu').open = false;
  if (!needWrite()) return;
  if (!confirm('Add sample (made-up) data, ~180 units, to try the system?\nSample serials start with DEMO · can be deleted "Clear data"')) return;
  const rnd = a => a[Math.floor(Math.random() * a.length)], sns = [];
  buildOcc();
  const mk = () => 'DEMO' + Math.random().toString(36).slice(2, 7).toUpperCase();
  const base = () => { const product = rnd(db.lists.products); return { demo: true, product, partNum: partOf(product) || String(210400000 + Math.floor(Math.random() * 90000)), commodity: 'HSA', defect: rnd(db.lists.defects), symptom: rnd(db.lists.symptoms), severity: rnd(SEVERITY), repair: rnd(REPAIR), note: '', engComment: Math.random() < 0.3 ? rnd(['Waiting for engineer', 'Sent for FA', 'Flex repair', 'Waiting MRB meeting']) : '' }; };
  for (let i = 0; i < 160; i++){
    const x = nextFree(ALL[Math.floor(Math.random() * SHELF_KEYS.length) * PER_SHELF].tk); if (!x) break;
    const h = Math.random() < 0.12 ? 24 * (7 + Math.random() * 6) : Math.random() * 30, inAt = new Date(Date.now() - h * 36e5).toISOString();
    const sn = mk(), dest = h > 6 && Math.random() < 0.55 ? rnd(DESTS) : '';
    db.units[sn] = { ...base(), sn, dest, dispoAt: dest ? now() : '', dispoBy: dest ? 'Sample' : '', loc: x.id, inAt, inBy: 'Sample' };
    occ.set(x.id, sn); sns.push(sn);
  }
  for (let i = 0; i < 60; i++){
    const h = 2 + Math.random() * 26, outAt = new Date(Date.now() - Math.random() * 20 * 36e5), inAt = new Date(outAt - h * 36e5);
    const sn = mk(), d = rnd(DESTS);
    db.units[sn] = { ...base(), sn, dest: d, outTo: d, loc: rnd(ALL).id, inAt: inAt.toISOString(), inBy: 'Sample', outAt: outAt.toISOString(), outBy: 'Sample' };
    sns.push(sn);
  }
  saveUnits(); addLog('in', 'DEMO', { info: 'Add sample data' }); refresh();
  toast('Sample data added', 'Made-up data, not real units', 'info');
});
$('resetBtn').addEventListener('click', () => {
  $('moreMenu').open = false;
  if (!needWrite()) return;
  const n = Object.keys(db.units).length, demo = Object.values(db.units).filter(u => u.demo).length;
  if (demo && demo < n){
    if (!confirm(`Delete only the sample (DEMO) data ${demo} units?\nReal units are not deleted`)) return;
    for (const [sn, u] of Object.entries(db.units)) if (u.demo){ delete db.units[sn]; delete holdData[sn]; }
  } else {
    if (!confirm(`Delete ALL MRB data ${n} units and the history?\nThis cannot be undone (with a server there is an hourly backup)`)) return;
    if (!['DELETE', 'ลบ'].includes(String(prompt('Type DELETE to confirm') || '').trim().toUpperCase())) return;
    db.units = {}; db.log = []; holdData = {}; writeJSON(K.log, []);
  }
  undo.stack = []; undo.redo = []; updateUndoUI();
  saveUnits(); writeJSON(K.hold, holdData); entry.rows = null; refresh(); toast('Cleared', '', 'info');
});

/* ===================== GUIDE LIGHT ON SCREEN (pick-to-light idea, on the 3D / 2D map only: the real shelves have no lamps) =====================
   Put-away: the tray a unit was just scanned into glows GREEN until "✓ Placed" (or the tray QR is scanned).
   Pick: every stop of the Pick List glows AMBER with its stop number; a stop whose units are all on HOLD shows RED. */
const plight = { put: {} };               /* tk -> [sn] waiting to be placed */
function lightPut(tk, sn){ (plight.put[tk] ||= []).push(sn); syncLights(); }
function confirmPut(tk, sn, how){
  const l = plight.put[tk]; if (!l) return false;
  plight.put[tk] = sn ? l.filter(x => x !== sn) : [];
  if (!plight.put[tk].length) delete plight.put[tk];
  syncLights();
  if (how !== 'auto') toast('✓ Placed · light off', `${locTxt(tk)}${how === 'scan' ? ' · confirmed by the tray label scan' : ''}`);
  return true;
}
function lightMap(){
  const m = {};
  Object.entries(plight.put).forEach(([tk, l]) => {
    const live = l.filter(sn => db.units[sn] && !db.units[sn].outAt && parseLoc(db.units[sn].loc)?.tk === tk);
    if (!live.length){ delete plight.put[tk]; return; }
    plight.put[tk] = live;
    m[tk] = { kind: 'put', text: `Place +${live.length}`, sns: live.join(', ') };
  });
  if (pick.open && pick.stops) pick.stops.forEach(s => {
    const left = s.units.filter(u => !pick.done.has(u.sn) && db.units[u.sn] && !db.units[u.sn].outAt); if (!left.length) return;
    const ok = left.filter(u => !isHeld(u.sn));
    m[s.tk] = ok.length ? { kind: 'pick', text: `${s.i + 1} · pick ${ok.length}`, sns: ok.map(u => u.sn).join(', ') } : { kind: 'hold', text: `${s.i + 1} · do not pick HOLD`, sns: left.map(u => u.sn).join(', ') };
  });
  return m;
}
function syncLights(){
  const m = lightMap();
  if (S3.ready()) S3.setLights(m);
  const el = $('plightPanel'), list = Object.entries(m);
  el.hidden = !list.length;
  el.innerHTML = list.length ? `<div class="pl-h">${ic('pin')} On-screen guide lights · ${list.length} issues</div>` + list.map(([tk, l]) => `<div class="pl-row ${l.kind}"><i></i><span><b>${esc(locTxt(tk, true))}</b><small>${esc(l.text)} · ${esc(l.sns)}</small></span>
    ${l.kind === 'put' ? `<button type="button" class="mini-btn" data-plok="${tk}">✓ Placed</button>` : `<small class="pl-hint">${l.kind === 'hold' ? 'Do not pick' : 'Tick in Pick List'}</small>`}</div>`).join('') : '';
  if (tab === 'overview' || tab === 'in') document.querySelectorAll('#rackGrid .rg-shelf, #inRackGrid .rg-shelf').forEach(b => { const l = list.find(([tk]) => tk.startsWith((b.dataset.shelf || b.dataset.inshelf) + '-')); ['put', 'pick', 'hold'].forEach(k => b.classList.toggle('lit-' + k, !!l && l[1].kind === k)); });
}
$('plightPanel').addEventListener('click', e => { const b = e.target.closest('[data-plok]'); if (b) confirmPut(b.dataset.plok, null, 'button'); });

/* ===================== TIME MACHINE (WIP at any past moment, from Scan IN / OUT times) ===================== */
const tm = { active: false, T: 0, play: 0 };
function unitsAt(T){ return Object.values(db.units).filter(u => Date.parse(u.inAt) <= T && (!u.outAt || Date.parse(u.outAt) > T)); }
function tmRangeStart(){ const ins = Object.values(db.units).map(u => Date.parse(u.inAt)).filter(Boolean); return Math.max(Date.now() - 14 * DAY, Math.min(Date.now() - 3600e3, ...ins)); }
function tmSet(v){
  const s = tmRangeStart(), T = s + (Date.now() - s) * v / 1000;
  tm.active = v < 1000; tm.T = T;
  $('tmTime').textContent = tm.active ? new Date(T).toLocaleString('th-TH', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Now (Live)';
  $('tmLive').hidden = !tm.active;
  $('tmBadge').hidden = !tm.active;
  if (tm.active) $('tmBadge').textContent = `Time Machine · ${$('tmTime').textContent} · ${unitsAt(T).length} units in store`;
  S3.update();
}
function tmLive(){ cancelAnimationFrame(tm.play); tm.play = 0; $('tmPlay').innerHTML = ic('play') + 'Play'; $('tmRange').value = 1000; tmSet(1000); }
function tmPlay(){
  if (tm.play){ cancelAnimationFrame(tm.play); tm.play = 0; $('tmPlay').innerHTML = ic('play') + 'Play'; return; }
  let v = +$('tmRange').value >= 1000 ? 0 : +$('tmRange').value, last = performance.now();
  $('tmPlay').innerHTML = ic('pause') + 'Stop';
  const step = t => { v = Math.min(1000, v + (t - last) / 12); last = t; $('tmRange').value = v; tmSet(v); if (v < 1000) tm.play = requestAnimationFrame(step); else { tm.play = 0; $('tmPlay').innerHTML = ic('play') + 'Play'; } };
  tm.play = requestAnimationFrame(step);
}
$('tmRange').addEventListener('input', e => { if (tm.play){ cancelAnimationFrame(tm.play); tm.play = 0; $('tmPlay').innerHTML = ic('play') + 'Play'; } tmSet(+e.target.value); });
$('tmPlay').addEventListener('click', tmPlay);
$('tmLive').addEventListener('click', tmLive);

/* ===================== 3D ROOM ===================== */
const S3 = (() => {
  let renderer, scene, camera, controls, trays, strips, raf = 0, built = false, slots = [], hemi, sun, fill, beacons = [], lightGroup, routeGroup, matchGroup, rackMats = [];
  const TW = 0.30, TD = 0.22, TH = 0.034, GAP = 0.07;                  /* tray size (m) and gap between stacks */
  const PITCH = TW + GAP, RACK_L = STACKS * PITCH + 0.12, SHELF_Y = [0.32, 0.82, 1.32], DEPTH = 0.34;
  /* 2 islands of 2 back-to-back rows; racks run along z (door 1 at +z, door 2 at -z), rows stand side by side along x */
  const AISLE = 1.4, AISLE_OUT = 1.1, SPAN = RACK_L + 0.25, END = 3.88;   /* END: island end → hall wall (doors in the hall walls, ROOM_L / 2 = 9.8 m) */
  const HALF = PER_ROW * SPAN / 2, ISL = AISLE / 2 + DEPTH;                          /* half island length · |x| of an island centre */
  const ROW_X = [-(AISLE / 2 + 1.5 * DEPTH), -(AISLE / 2 + DEPTH / 2), AISLE / 2 + DEPTH / 2, AISLE / 2 + 1.5 * DEPTH], ROW_FACE = [-1, 1, -1, 1];
  const AISLE_X = [-(ISL + DEPTH + AISLE_OUT / 2), 0, ISL + DEPTH + AISLE_OUT / 2], ROW_AISLE = [0, 1, 1, 2];
  const ROOM_L = 2 * HALF + 2 * END, ROOM_W = AISLE + 4 * DEPTH + 2 * AISLE_OUT, DOOR_Z = ROOM_L / 2, END_Z = HALF + 0.65;
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const st = { spin: false, amb: localStorage.getItem('mrbAmbV1') !== '0', people: localStorage.getItem('mrbPeopleV1') !== '0', walk: null, match: null, fly: null };
  /* rack r: its row gives x and the side it faces (the aisle it is picked from), its column gives z (column 0 at the door-1 end) */
  function rackFrame(r){
    const { row, col } = rackPos(r);
    return { x: ROW_X[row], z: HALF - (col + 0.5) * SPAN, face: ROW_FACE[row], aisle: ROW_AISLE[row] };
  }
  function slotPos(r, s, stk, t){
    const f = rackFrame(r), si = SHELVES.indexOf(s);
    const along = -RACK_L / 2 + 0.06 + (stk - 0.5) * PITCH;
    return new THREE.Vector3(f.x, SHELF_Y[si] + 0.025 + (t - 0.5) * TH, f.z - along * f.face);
  }
  function label(text, size, color, bg, w){
    const c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = w || 256; c.height = 128;
    if (bg){ g.fillStyle = bg; g.beginPath(); g.roundRect ? g.roundRect(8, 24, c.width - 16, 80, 22) : g.rect(8, 24, c.width - 16, 80); g.fill(); }
    g.fillStyle = color; g.font = `800 ${size}px Inter, "IBM Plex Sans Thai", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, c.width / 2, 66);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthWrite: false, transparent: true }));
    sp.scale.set(0.62 * c.width / 256, 0.31, 1); return sp;
  }
  /* ===== the whole HSA MRB AREA, drawn from the floor plan "วาดภาพในไลน์ HSA MRB.pptx" =====
     store zone (bottom of the plan) + 4 lines (3 × HSA MRB repair line, 1 × HSA LINE PRIME) with MH / Supervisor desks + Resonance Lab.
     Top view: screen-up = -x (the lines), screen-left = +z (door 1 · Building 3). People show one shift as a simulation, not attendance. */
  const HALL_X0 = -12.0, HALL_X1 = ROOM_W / 2 + 0.35;
  const LINE_X0 = -11.6, LINE_X1 = -4.7, LINE_N = 7, LINE_P = (LINE_X1 - LINE_X0) / LINE_N, DESK_X = -4.05, WALK_X = -2.95;
  const LINES = [
    { z: 6.59, kind: 'mrb', name: 'HSA MRB repair line 1' },
    { z: 2.33, kind: 'prime', name: 'HSA LINE PRIME' },
    { z: -2.05, kind: 'mrb', name: 'HSA MRB repair line 2' },
    { z: -6.59, kind: 'mrb', name: 'HSA MRB repair line 3' },
  ];
  const CREW = { op: 40, mh: 4, sup: 1 };                                  /* per shift: operators (white suit), material handlers, supervisor (blue suit) */
  const LAB = { x0: HALL_X0, x1: HALL_X0 + 9.6, z0: DOOR_Z + 0.7, z1: DOOR_Z + 0.7 + 16 };   /* HSA Resonance Lab at real size (16 × 9.6 m, same as the Resonance Store 3D), long side along z */
  const themed = [];                                                       /* [material, light colour, dark colour] */
  let peopleGroup, supLabel, G, MT;
  const UP = new THREE.Vector3(0, 1, 0), ONE = new THREE.Vector3(1, 1, 1), tm4 = new THREE.Matrix4();
  const V = a => new THREE.Vector3(a[0], a[1], a[2]);
  const lam = (c, dark) => { const m = new THREE.MeshLambertMaterial({ color: c }); if (dark != null) themed.push([m, c, dark]); return m; };
  function part(g, m, pos, rot, scl){ return { g, m, M: new THREE.Matrix4().compose(V(pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rot || [0, 0, 0]))), scl ? V(scl) : ONE) }; }
  /* a tapered cylinder from point a (radius r0) to point b (radius r1): arms, legs, torso */
  function limb(m, a, b, r0, r1){
    const A = V(a), B = V(b), d = B.clone().sub(A), L = d.length();
    return { g: new THREE.CylinderGeometry(r1, r0, L, 10), m, M: new THREE.Matrix4().compose(A.add(B).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()), ONE) };
  }
  const at = (x, z, ry, y) => new THREE.Matrix4().compose(new THREE.Vector3(x, y || 0, z), new THREE.Quaternion().setFromAxisAngle(UP, ry || 0), ONE);
  /* one InstancedMesh per part: 56 tables or 40 people cost a few draw calls, not thousands */
  function kit(parts, list, parent, cols){
    if (!list.length) return;
    parts.forEach(p => {
      const im = new THREE.InstancedMesh(p.g, p.m, list.length);
      list.forEach((M, i) => { im.setMatrixAt(i, tm4.multiplyMatrices(M, p.M)); if (p.skin && cols) im.setColorAt(i, cols[i]); });
      im.frustumCulled = false; im.instanceMatrix.needsUpdate = true; parent.add(im);
    });
  }
  const BX = (w, h, d, p, m) => part(G.box, m, p, null, [w, h, d]);
  function kitAssets(){
    const bc = document.createElement('canvas'); bc.width = bc.height = 64;
    const bg = bc.getContext('2d'), gr = bg.createRadialGradient(32, 32, 2, 32, 32, 31);
    gr.addColorStop(0, 'rgba(0,0,0,.30)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); bg.fillStyle = gr; bg.fillRect(0, 0, 64, 64);
    G = { pelvis: new THREE.CylinderGeometry(0.165, 0.165, 0.16, 12), shoulder: new THREE.SphereGeometry(0.16, 14, 10), drape: new THREE.CylinderGeometry(0.085, 0.17, 0.13, 12),
      hood: new THREE.SphereGeometry(0.13, 16, 12), glove: new THREE.SphereGeometry(0.046, 8, 6), boot: new THREE.BoxGeometry(0.22, 0.1, 0.12), band: new THREE.CylinderGeometry(0.18, 0.18, 0.05, 14),
      blob: new THREE.PlaneGeometry(1, 1), box: new THREE.BoxGeometry(1, 1, 1), cyl: new THREE.CylinderGeometry(1, 1, 1, 14) };
    MT = { suit: lam(0xf4f7f9), shade: lam(0xdbe3ea), sup: lam(0x3f8fd8), supShade: lam(0x2c74bd),
      visor: new THREE.MeshPhongMaterial({ color: 0x1c2630, shininess: 90, specular: 0x8fa3b5 }), glove: lam(0x7b8ce0), boot: lam(0xd0d8de), band: lam(0x6EBE49),
      metal: lam(0x8d969a), dark: lam(0x2b3136), top: lam(0xd3dbd8), esd: lam(0x2f7d6d), esdP: lam(0x5d6a85), tray: lam(0x1a6a8f), binB: lam(0x3b82c4), binY: lam(0xe3a008),
      spine: lam(0xb9c4c1, 0x59645f), lamp: new THREE.MeshBasicMaterial({ color: 0xfff6dc }), screen: new THREE.MeshBasicMaterial({ color: 0x2a7fa0 }), seat: lam(0x2f3539),
      panel: new THREE.MeshBasicMaterial({ color: 0xa9cbe0, transparent: true, opacity: 0.45, depthWrite: false }),
      blob: new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(bc), transparent: true, depthWrite: false }) };
  }
  /* ESD repair table, worker side at -x: mat, blue HSA tray, microscope, monitor, parts shelf with bins and lamp, stool */
  function tableParts(esd){
    return [BX(0.6, 0.035, 0.9, [0, 0.745, 0], MT.top), BX(0.5, 0.006, 0.78, [-0.03, 0.766, 0], esd),
      ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, b]) => BX(0.035, 0.73, 0.035, [a * 0.26, 0.365, b * 0.41], MT.metal)),
      BX(0.03, 0.03, 0.84, [0.26, 0.14, 0], MT.metal),
      BX(0.03, 0.5, 0.03, [0.27, 1.01, -0.42], MT.metal), BX(0.03, 0.5, 0.03, [0.27, 1.01, 0.42], MT.metal),
      BX(0.2, 0.02, 0.88, [0.19, 1.16, 0], MT.metal), BX(0.05, 0.015, 0.72, [0.14, 1.145, 0], MT.lamp),
      BX(0.12, 0.07, 0.15, [0.2, 1.205, -0.26], MT.binB), BX(0.12, 0.07, 0.15, [0.2, 1.205, 0], MT.binY), BX(0.12, 0.07, 0.15, [0.2, 1.205, 0.26], MT.binB),
      BX(0.14, 0.02, 0.12, [0.06, 0.78, 0.24], MT.dark), part(G.cyl, MT.dark, [0.11, 0.88, 0.24], null, [0.015, 0.2, 0.015]),
      part(G.cyl, MT.dark, [0.05, 0.96, 0.24], [0, 0, 1.0], [0.035, 0.13, 0.035]),
      BX(0.025, 0.19, 0.3, [0.22, 0.93, -0.22], MT.dark), BX(0.005, 0.16, 0.27, [0.206, 0.93, -0.22], MT.screen),
      BX(0.22, 0.03, 0.3, [-0.1, 0.785, -0.08], MT.tray),
      part(G.cyl, MT.seat, [-0.55, 0.44, 0], null, [0.2, 0.05, 0.2]), part(G.cyl, MT.metal, [-0.55, 0.22, 0], null, [0.028, 0.4, 0.028]), part(G.cyl, MT.dark, [-0.55, 0.02, 0], null, [0.22, 0.03, 0.22]),
      part(G.blob, MT.blob, [-0.15, 0.003, 0], [-Math.PI / 2, 0, 0], [1.35, 1.2, 1])];
  }
  /* MH / Supervisor desk (long along z, user at the -z end): monitor, keyboard, tray stacks, stool */
  function deskParts(){
    return [BX(1.0, 0.04, 1.8, [0, 0.745, 0], MT.top),
      ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, b]) => BX(0.04, 0.73, 0.04, [a * 0.46, 0.365, b * 0.86], MT.metal)),
      BX(0.92, 0.36, 0.02, [0, 0.5, 0.88], MT.metal),
      BX(0.42, 0.26, 0.025, [0, 1.0, -0.35], MT.dark), BX(0.38, 0.22, 0.005, [0, 1.0, -0.364], MT.screen), BX(0.04, 0.2, 0.03, [0, 0.86, -0.33], MT.dark),
      BX(0.32, 0.012, 0.1, [0, 0.772, -0.62], MT.dark),
      ...[0, 1, 2, 3, 4].map(i => BX(0.3, 0.03, 0.22, [0.17, 0.785 + i * 0.034, 0.45], MT.tray)), ...[0, 1, 2].map(i => BX(0.3, 0.03, 0.22, [-0.2, 0.785 + i * 0.034, 0.5], MT.tray)),
      part(G.cyl, MT.seat, [0, 0.44, -1.2], null, [0.2, 0.05, 0.2]), part(G.cyl, MT.metal, [0, 0.22, -1.2], null, [0.028, 0.4, 0.028]), part(G.cyl, MT.dark, [0, 0.02, -1.2], null, [0.22, 0.03, 0.22]),
      part(G.blob, MT.blob, [0, 0.003, -0.2], [-Math.PI / 2, 0, 0], [1.4, 2.6, 1])];
  }
  /* tray cart pushed by the walking MH (in front of him, along +x) */
  function cartParts(){
    return [...[[0.5, -0.22], [0.5, 0.22], [1.0, -0.22], [1.0, 0.22]].map(([x, z]) => BX(0.025, 0.85, 0.025, [x, 0.5, z], MT.metal)),
      BX(0.56, 0.025, 0.5, [0.75, 0.25, 0], MT.metal), BX(0.56, 0.025, 0.5, [0.75, 0.68, 0], MT.metal),
      BX(0.025, 0.12, 0.025, [0.48, 0.95, -0.22], MT.metal), BX(0.025, 0.12, 0.025, [0.48, 0.95, 0.22], MT.metal),
      part(G.cyl, MT.dark, [0.47, 1.01, 0], [Math.PI / 2, 0, 0], [0.016, 0.5, 0.016]),
      ...[0, 1, 2, 3].map(i => BX(0.3, 0.03, 0.22, [0.75, 0.71 + i * 0.034, 0], MT.tray)), ...[0, 1].map(i => BX(0.3, 0.03, 0.22, [0.75, 0.28 + i * 0.034, 0], MT.tray)),
      ...[[0.52, -0.22], [0.52, 0.22], [0.98, -0.22], [0.98, 0.22]].map(([x, z]) => part(G.cyl, MT.dark, [x, 0.05, z], [Math.PI / 2, 0, 0], [0.05, 0.03, 0.05])),
      part(G.blob, MT.blob, [0.6, 0.003, 0], [-Math.PI / 2, 0, 0], [1.5, 0.8, 1])];
  }
  /* ===== PEOPLE · simulation of one shift (not attendance) =====
     every figure is one rig: pelvis → spine → neck/head, shoulders → elbows → hands, hips → knees → boots, all facing +x.
     Seated operators that never move are instanced copies of the same rig posed once; the others walk:
     · Supervisor (blue suit) walks the lines with a tablet, stops behind operators to check work, visits MH desks / store / own desk
     · MH (green band) take turns: one pushes the tray cart (store picks → deliver to a line), then hands the cart over at the next MH desk
     · a few operators now and then stand up, carry a finished tray to their line's MH desk and come back */
  let PM, cart, supAgent, opBusy = null, opNext = 8;
  const agents = [], geoCache = {};
  const SKIN = [0xeac7a8, 0xdcae8c, 0xcd9c79, 0xbb8764, 0xf1d2b6];
  const lerp = (a, b, k) => a + (b - a) * k, rnd = (a, b) => a + Math.random() * (b - a), pick = arr => arr[Math.floor(Math.random() * arr.length)];
  const GEO = (key, make) => geoCache[key] || (geoCache[key] = make());
  const yawTo = (dx, dz) => Math.atan2(-dz, dx);
  function peopleAssets(){
    const c = document.createElement('canvas'); c.width = 64; c.height = 128; const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 128);
    for (let i = 0; i < 1100; i++){ const v = 232 + Math.random() * 23 | 0; g.fillStyle = `rgb(${v},${v},${v + 2})`; g.fillRect(Math.random() * 64, Math.random() * 128, 1, 1); }
    for (let i = 0; i < 8; i++){ const x = Math.random() * 64; g.strokeStyle = 'rgba(140,152,165,.16)'; g.lineWidth = 1 + Math.random() * 2.5; g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + 7, 40, x - 7, 85, x + 3, 128); g.stroke(); }
    const fab = new THREE.CanvasTexture(c); fab.wrapS = fab.wrapT = THREE.RepeatWrapping;
    const L = (col, o) => new THREE.MeshLambertMaterial(Object.assign({ color: col }, o || {}));
    PM = { lab: L(0x2b3f78, { map: fab }), labShade: L(0x223566, { map: fab }), suit: L(0xf7f9fb, { map: fab }), shade: L(0xe1e7ed, { map: fab }), sup: L(0x4d99de, { map: fab }), supShade: L(0x3b83c9, { map: fab }),
      glove: L(0x7d8ee2), boot: L(0xe9edf0), sole: L(0x56606a), zip: L(0xb4bec7), band: L(0x6EBE49), mask: L(0xdbeaf5), skin: L(0xffffff),
      goggle: new THREE.MeshPhongMaterial({ color: 0x2b3640, shininess: 80, specular: 0x8899aa }), eye: L(0x2a2420),
      lens: new THREE.MeshPhongMaterial({ color: 0xa9d3ea, shininess: 140, specular: 0xffffff, transparent: true, opacity: 0.38, depthWrite: false }),
      badgeOp: L(0x3b82c4), badgeMh: L(0x3a8a28), badgeSup: L(0xffffff), tablet: L(0x22292f), screenT: new THREE.MeshBasicMaterial({ color: 0x67b8de }) };
  }
  const torsoGeo = () => new THREE.LatheGeometry([[0.001, -0.1], [0.12, -0.095], [0.166, -0.04], [0.169, 0.06], [0.156, 0.17], [0.158, 0.27], [0.175, 0.38], [0.186, 0.44], [0.166, 0.5], [0.1, 0.545], [0.062, 0.575], [0.001, 0.58]].map(([r, y]) => new THREE.Vector2(r, y)), 28);
  function makeRig(kind, skinMat){
    const suit = kind === 'sup' ? PM.sup : kind === 'lab' ? PM.lab : PM.suit, shade = kind === 'sup' ? PM.supShade : kind === 'lab' ? PM.labShade : PM.shade;
    const root = new THREE.Group(), J = {};
    const grp = (parent, pos) => { const g = new THREE.Group(); if (pos) g.position.set(...pos); parent.add(g); return g; };
    const mesh = (g, m, parent, pos, scl, rot) => { const o = new THREE.Mesh(g, m); if (pos) o.position.set(...pos); if (scl) o.scale.set(...scl); if (rot) o.rotation.set(...rot); parent.add(o); return o; };
    const seg = (parent, len, r0, r1, m) => mesh(GEO(`c${len}_${r0}_${r1}`, () => new THREE.CylinderGeometry(r0, r1, len, 12)), m, parent, [0, -len / 2, 0]);
    const ball = r => GEO('s' + r, () => new THREE.SphereGeometry(r, 14, 10));
    J.pelvis = grp(root, [0, 0.9, 0]);
    J.spine = grp(J.pelvis, [0, 0.04, 0]);
    mesh(GEO('torso', torsoGeo), suit, J.spine, null, [0.72, 1, 1]);
    mesh(GEO('zip', () => new THREE.BoxGeometry(0.006, 0.42, 0.012)), PM.zip, J.spine, [0.118, 0.27, 0]);
    mesh(GEO('badge', () => new THREE.BoxGeometry(0.008, 0.055, 0.042)), kind === 'sup' ? PM.badgeSup : kind === 'mh' ? PM.badgeMh : PM.badgeOp, J.spine, [0.124, 0.37, -0.075]);
    if (kind === 'mh') mesh(GEO('band', () => new THREE.CylinderGeometry(0.173, 0.173, 0.05, 24)), PM.band, J.spine, [0, 0.3, 0], [0.74, 1, 1]);
    mesh(GEO('drape', () => new THREE.CylinderGeometry(0.075, 0.19, 0.1, 18)), shade, J.spine, [0, 0.52, 0], [0.78, 1, 1]);
    J.neck = grp(J.spine, [0.005, 0.56, 0]);
    J.head = grp(J.neck, [0, 0.11, 0]);
    mesh(ball(0.112), suit, J.head, null, [1, 1.12, 0.9]);
    const face = mesh(ball(0.07), skinMat, J.head, [0.082, -0.005, 0], [0.5, 0.78, 0.85]); face.userData.skin = true;
    [-1, 1].forEach(s => mesh(ball(0.011), PM.eye, J.head, [0.109, 0.03, s * 0.03]));                     /* eyes behind clear safety glasses */
    mesh(GEO('lens', () => new THREE.BoxGeometry(0.006, 0.036, 0.13)), PM.lens, J.head, [0.122, 0.03, 0]);
    mesh(GEO('frame', () => new THREE.BoxGeometry(0.01, 0.007, 0.134)), PM.goggle, J.head, [0.123, 0.05, 0]);
    mesh(GEO('strap', () => new THREE.TorusGeometry(0.105, 0.005, 6, 28)), PM.goggle, J.head, [0.0, 0.035, 0], [1, 1, 0.88], [Math.PI / 2, 0, 0]);
    mesh(ball(0.06), PM.mask, J.head, [0.09, -0.042, 0], [0.5, 0.55, 0.8]);
    [-1, 1].forEach(s => {
      const sh = J['sh' + s] = grp(J.spine, [0, 0.45, s * 0.205]);
      mesh(ball(0.07), suit, sh, null, [0.9, 1, 1]);
      seg(sh, 0.29, 0.058, 0.05, suit);
      const el = J['el' + s] = grp(sh, [0, -0.29, 0]);
      mesh(ball(0.051), suit, el);
      seg(el, 0.235, 0.05, 0.043, suit);
      mesh(GEO('cuff', () => new THREE.CylinderGeometry(0.046, 0.044, 0.07, 12)), PM.glove, el, [0, -0.24, 0]);
      const hd = J['hd' + s] = grp(el, [0, -0.3, 0]);
      mesh(ball(0.044), PM.glove, hd, null, [0.7, 1.45, 0.92]);
      const hip = J['hip' + s] = grp(J.pelvis, [0, -0.02, s * 0.095]);
      seg(hip, 0.42, 0.088, 0.07, suit);
      const kn = J['kn' + s] = grp(hip, [0, -0.42, 0]);
      mesh(ball(0.068), suit, kn);
      seg(kn, 0.3, 0.066, 0.062, suit);
      mesh(GEO('boot', () => new THREE.CylinderGeometry(0.07, 0.067, 0.27, 12)), PM.boot, kn, [0, -0.285, 0]);
      mesh(GEO('foot', () => new THREE.BoxGeometry(0.24, 0.065, 0.105)), PM.boot, kn, [0.055, -0.405, 0]);
      mesh(GEO('sole', () => new THREE.BoxGeometry(0.245, 0.014, 0.11)), PM.sole, kn, [0.055, -0.442, 0]);
    });
    if (kind === 'sup'){
      mesh(GEO('tab', () => new THREE.BoxGeometry(0.012, 0.22, 0.16)), PM.tablet, J['hd-1'], [0.03, -0.05, 0]);
      mesh(GEO('tabs', () => new THREE.BoxGeometry(0.003, 0.19, 0.135)), PM.screenT, J['hd-1'], [0.037, -0.05, 0]);
    }
    const tray = mesh(GEO('ctray', () => new THREE.BoxGeometry(0.24, 0.03, 0.32)), MT.tray, root, [0.42, 1.08, 0]); tray.visible = false;
    mesh(G.blob, MT.blob, root, [0.05, 0.004, 0], [0.75, 0.62, 1], [-Math.PI / 2, 0, 0]);
    return { root, J, tray };
  }
  /* arm poses: [shoulder swing, abduction, elbow] for left (-z) and right (+z) · keep = hold while walking · wig = small working motion */
  const ARMS = {
    idle: { l: [0.05, 0.08, 0.18], r: [0.05, 0.08, 0.18] },
    push: { l: [0.62, 0.02, 0.62], r: [0.62, 0.02, 0.62], keep: true },
    carry: { l: [0.3, -0.14, 1.25], r: [0.3, -0.14, 1.25], keep: true },
    work: { l: [0.5, -0.05, 1.05], r: [0.5, -0.05, 1.05], wig: true },
    scope: { l: [0.78, -0.04, 1.0], r: [0.78, -0.04, 1.0], wig: true },
    tablet: { l: [0.45, -0.2, 1.45], r: [0.05, 0.08, 0.2], keep: true },
    point: { l: [0.45, -0.2, 1.45], r: [1.2, 0.05, 0.12] },
    reach: { l: [1.45, 0.05, 0.35], r: [1.45, 0.05, 0.35] },
  };
  function poseRig(a, t){
    const J = a.R.J, s = a.sit, w = a.w, ph = a.ph, A = ARMS[a.arms] || ARMS.idle;
    J.pelvis.position.y = lerp(0.9, 0.56, s) + w * Math.cos(2 * ph) * 0.012;
    J.pelvis.rotation.y = w * Math.sin(ph) * 0.06;
    J.spine.rotation.y = -w * Math.sin(ph) * 0.1;
    J.spine.rotation.z = -(a.lean || 0) - w * 0.04;
    [-1, 1].forEach(side => {
      const p = side < 0 ? ph : ph + Math.PI;
      J['hip' + side].rotation.z = lerp(Math.sin(p) * 0.45 * w, 1.37, s);
      J['kn' + side].rotation.z = lerp(-(Math.max(0, Math.cos(p)) * 0.8 + 0.05) * w, -1.25, s);
      let [uz, ab, el] = side < 0 ? A.l : A.r;
      if (!A.keep && w > 0.01){ const q = p + Math.PI; uz = lerp(uz, Math.sin(q) * 0.38, w); el = lerp(el, 0.3 + Math.max(0, Math.sin(q)) * 0.25, w); ab = lerp(ab, 0.06, w); }
      if (A.wig){ uz += Math.sin(t * 2.1 + a.seed + side) * 0.05; el += Math.sin(t * 2.9 + a.seed * 2 + side * 1.7) * 0.11; }
      J['sh' + side].rotation.z = uz; J['sh' + side].rotation.x = -side * ab; J['el' + side].rotation.z = el;
    });
    J.head.rotation.z = (a.look || 0) + (A.wig ? Math.sin(t * 0.7 + a.seed) * 0.04 : 0);
    J.head.rotation.y = a.turn || 0;
  }
  /* ---- walking spots: p = where the person stands, chain = the way out to the hall corridor (x = WALK_X) ---- */
  const AZ = [8.95, 4.46, 0.14, -4.32, -8.95];   /* aisle centres: outside line 1 / between the lines / outside line 3 */
  const nearAZ = z => AZ.reduce((b, v) => Math.abs(v - z) < Math.abs(b - z) ? v : b);
  const MRB = LINES.filter(l => l.kind === 'mrb'), PRIME = LINES.find(l => l.kind === 'prime');
  const tableX = i => LINE_X0 + (i + 0.5) * LINE_P;
  const spotSeat = (l, i, s) => { const x = tableX(i), za = nearAZ(l.z + s * 2.1); return { p: [x, l.z + s * 1.0], chain: [[x, za], [WALK_X, za]], aisle: za, face: s * Math.PI / 2 }; };
  const spotBehind = (l, i, s) => { const x = tableX(i), za = nearAZ(l.z + s * 2.1); return { p: [x, l.z + s * 1.62], chain: [[x, za], [WALK_X, za]], aisle: za, face: yawTo(0, -s) }; };
  const spotMhSeat = l => ({ p: [DESK_X, l.z - 1.2], chain: [[WALK_X, l.z - 1.2]], face: yawTo(0, 1) });
  const spotDeskFront = (l, dz) => ({ p: [-3.32, l.z + dz], chain: [[WALK_X, l.z + dz]], face: yawTo(-1, 0) });
  const spotSupDesk = () => ({ p: [DESK_X + 0.45, PRIME.z - 1.3], chain: [[WALK_X, PRIME.z - 1.3]], face: yawTo(0, 1) });
  const spotLineEnd = l => { const za = nearAZ(l.z + (Math.random() < 0.5 ? 2.1 : -2.1)); return { p: [LINE_X1 - 0.55, za], chain: [[WALK_X, za]], aisle: za, face: yawTo(-1, 0) }; };
  const spotCorr = (z, face) => ({ p: [WALK_X, z], chain: [], face });
  function spotStore(){
    const r = 1 + Math.floor(Math.random() * RACKS), tk = `${r}${pick(SHELVES)}-${1 + Math.floor(Math.random() * STACKS)}-1`, ap = accessPt(tk);
    const rev = path([WALK_X, ap[1]], ap).reverse();
    return { p: ap, chain: rev.slice(1), store: true, face: yawTo(rackFrame(r).x - ap[0], 0) };
  }
  const same = (a, b) => Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01;
  function route(A, B){
    let pts;
    if (A.store && B.store) pts = path(A.p, B.p);
    else if (A.aisle != null && A.aisle === B.aisle) pts = [A.p, A.chain[0], B.chain[0], B.p];
    else pts = [A.p, ...A.chain, ...B.chain.slice().reverse(), B.p];
    return pts.filter((p, i) => !i || !same(p, pts[i - 1]));
  }
  /* keep to the right of the path, so two people pass instead of walking into each other */
  function lane(pts, off){
    return pts.map((p, i) => {
      if (!i || i === pts.length - 1) return p;
      const n = [pts[i - 1], pts[i + 1]].map((q, j) => { const a = j ? p : q, b = j ? q : p, d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / d, (b[0] - a[0]) / d]; });
      const nx = n[0][0] + n[1][0], nz = n[0][1] + n[1][1], L = Math.hypot(nx, nz) || 1, k = off / Math.max(0.5, (nx * n[0][0] + nz * n[0][1]) / L);
      return [p[0] + nx / L * k, p[1] + nz / L * k];
    });
  }
  function goTo(a, B, speed){ a.q.push({ k: 'walk', pts: lane(route(a.spot, B), 0.2), speed }); a.spot = B; }
  function makeAgent(kind, spot, opts){
    const skin = new THREE.MeshLambertMaterial({ color: pick(SKIN) });
    const R = makeRig(kind, skin), sc = rnd(0.97, 1.03); R.root.scale.setScalar(sc);
    peopleGroup.add(R.root);
    const a = Object.assign({ kind, R, x: spot.p[0], z: spot.p[1], yaw: spot.face || 0, sit: 0, w: 0, ph: 0, arms: 'idle', look: 0, turn: 0, lean: 0, q: [], seed: Math.random() * 10, speed: rnd(1.0, 1.15), hold: 0, spot }, opts || {});
    agents.push(a); return a;
  }
  function blockedAhead(a, fx, fz, d){
    if (a.ghost) return false;
    const obst = agents.filter(b => b !== a).map(b => [b.x, b.z]); if (cart) obst.push([cart.position.x, cart.position.z]);
    return obst.some(([x, z]) => { const dx = x - a.x, dz = z - a.z, along = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx); return along > 0.2 && along < Math.min(a.cartOn ? 1.45 : 0.75, d + (a.cartOn ? 0.9 : 0.1)) && side < 0.36 && !(a.cartOn && Math.hypot(x - cart.position.x, z - cart.position.z) < 0.01); });
  }
  function stepAgent(a, dt, t){
    if (!a.q.length) a.brain(a);
    const act = a.q[0]; let moving = false;
    if (act) switch (act.k){
      case 'walk': {
        if (act.i == null) act.i = 1;
        const tg = act.pts[act.i]; if (!tg){ a.q.shift(); break; }
        const dx = tg[0] - a.x, dz = tg[1] - a.z, d = Math.hypot(dx, dz);
        if (d < 0.03){ act.i++; break; }
        let e = yawTo(dx, dz) - a.yaw; e = Math.atan2(Math.sin(e), Math.cos(e)); a.yaw += e * Math.min(1, dt * 8);
        if (blockedAhead(a, dx / d, dz / d, act.i === act.pts.length - 1 ? d : 9)){ a.hold += dt; if (a.hold < 2.5) break; } else a.hold = 0;
        const v = (act.speed || a.speed) * (Math.abs(e) > 0.9 ? 0.3 : 1), st = Math.min(d, v * dt);
        a.x += dx / d * st; a.z += dz / d * st; a.ph += st / 1.4 * Math.PI * 2; moving = true;
        a.look = lerp(a.look, 0.02, Math.min(1, dt * 3)); a.lean = lerp(a.lean, 0, Math.min(1, dt * 3)); a.turn = lerp(a.turn, 0, Math.min(1, dt * 3));
        break; }
      case 'wait':
        act.t -= dt; if (act.arms) a.arms = act.arms;
        a.look = lerp(a.look, act.look || 0, Math.min(1, dt * 3)); a.lean = lerp(a.lean, act.lean || 0, Math.min(1, dt * 3)); a.turn = lerp(a.turn, act.turn || 0, Math.min(1, dt * 2));
        if (act.yaw != null){ let e = act.yaw - a.yaw; e = Math.atan2(Math.sin(e), Math.cos(e)); a.yaw += e * Math.min(1, dt * 5); }
        if (act.t <= 0) a.q.shift(); break;
      case 'face': { let e = act.yaw - a.yaw; e = Math.atan2(Math.sin(e), Math.cos(e)); a.yaw += e * Math.min(1, dt * 7); if (Math.abs(e) < 0.04) a.q.shift(); break; }
      case 'sit': a.sit = Math.min(1, a.sit + dt / 0.9); if (a.sit >= 1) a.q.shift(); break;
      case 'stand': a.sit = Math.max(0, a.sit - dt / 0.8); a.lean = lerp(a.lean, 0, Math.min(1, dt * 4)); a.look = lerp(a.look, 0, Math.min(1, dt * 4)); if (a.sit <= 0) a.q.shift(); break;
      case 'call': a.q.shift(); act.fn(a); break;
    }
    a.w = lerp(a.w, moving ? 1 : 0, Math.min(1, dt * 7));
    a.R.root.position.set(a.x, 0, a.z); a.R.root.rotation.y = a.yaw;
    poseRig(a, t);
    if (a.cartOn && moving){
      const fx = Math.cos(a.yaw), fz = -Math.sin(a.yaw), k = Math.min(1, dt * 9);
      cart.position.x = lerp(cart.position.x, a.x + fx * 0.78, k); cart.position.z = lerp(cart.position.z, a.z + fz * 0.78, k);
      let e = a.yaw - cart.rotation.y; e = Math.atan2(Math.sin(e), Math.cos(e)); cart.rotation.y += e * k;
    }
  }
  /* ---- brains ---- */
  function supBrain(a){
    const r = Math.random();
    if (r < 0.6){
      const l = pick(MRB), B = spotBehind(l, Math.floor(Math.random() * LINE_N), pick([1, -1]));
      goTo(a, B, 0.95);
      a.q.push({ k: 'wait', t: rnd(2.5, 4), arms: 'tablet', look: -0.42, lean: 0.14, yaw: B.face }, { k: 'wait', t: rnd(1.2, 2), arms: 'point', look: -0.3, lean: 0.1, yaw: B.face }, { k: 'wait', t: rnd(1.5, 3), arms: 'tablet', look: -0.38, yaw: B.face });
    } else if (r < 0.74){ const B = spotDeskFront(pick(MRB), -0.25); goTo(a, B, 0.95); a.q.push({ k: 'wait', t: rnd(3, 5), arms: 'tablet', look: -0.2, yaw: B.face }); }
    else if (r < 0.88){ const B = spotStore(); goTo(a, B, 0.95); a.q.push({ k: 'wait', t: rnd(2.5, 4), arms: 'tablet', look: 0.18, yaw: B.face }, { k: 'wait', t: 1.2, arms: 'tablet', look: -0.3, yaw: B.face }); }
    else { const B = spotSupDesk(); goTo(a, B, 0.95); a.q.push({ k: 'wait', t: rnd(5, 8), arms: 'tablet', look: -0.45, lean: 0.12, yaw: B.face }); }
  }
  /* MH rotation: desks 0..2 (lines 1..3); the runner hands the cart to whoever sits at the next desk */
  const MHS = { seats: [], sitter: [], next: 0 };
  function grabSpot(){ const fx = Math.cos(cart.rotation.y), fz = -Math.sin(cart.rotation.y); return { p: [cart.position.x - fx * 0.78, cart.position.z - fz * 0.78], chain: [], face: cart.rotation.y }; }
  function mhRunBrain(a){
    if (!a.cartOn){ const B = grabSpot(); goTo(a, B); a.q.push({ k: 'face', yaw: B.face }, { k: 'call', fn: x => { x.cartOn = true; x.arms = 'push'; } }); return; }
    const n = 2 + (Math.random() < 0.5 ? 1 : 0);
    for (let i = 0; i < n; i++){ const B = spotStore(); goTo(a, B, 0.8); a.q.push({ k: 'wait', t: rnd(2.2, 3.4), arms: 'reach', look: 0.25, yaw: B.face }, { k: 'wait', t: 0.6, arms: 'push', look: 0 }); }
    const D = spotLineEnd(pick(MRB)); goTo(a, D, 0.8); a.q.push({ k: 'wait', t: rnd(2.5, 3.5), arms: 'reach', look: -0.25, yaw: D.face }, { k: 'wait', t: 0.5, arms: 'push' });
    const k = MHS.next; MHS.next = (k + 1) % MRB.length;
    const seat = MHS.seats[k], sz = seat.p[1];
    goTo(a, spotCorr(sz - 0.25), 0.8); goTo(a, spotCorr(sz + 0.95), 0.8);   /* arrive heading +z so the parked cart stands clear of the desk */
    a.q.push({ k: 'call', fn: x => { x.cartOn = false; x.arms = 'idle'; } });
    const Q = { p: [WALK_X + 0.42, sz + 0.25], chain: [[WALK_X, sz + 0.25]], face: yawTo(-1, 0) };
    goTo(a, Q);
    a.q.push({ k: 'face', yaw: Q.face }, { k: 'call', fn: () => handOver(k) }, { k: 'wait', t: 3.4, arms: 'idle', look: -0.05 });
    goTo(a, seat);
    a.q.push({ k: 'face', yaw: seat.face }, { k: 'sit' }, { k: 'call', fn: x => { MHS.sitter[k] = x; x.brain = mhDeskBrain; } });
  }
  function handOver(k){
    const s = MHS.sitter[k]; if (!s) return;
    MHS.sitter[k] = null;
    s.q = [{ k: 'wait', t: 0.4, arms: 'idle', look: 0 }, { k: 'stand' }];
    s.brain = mhRunBrain;
  }
  function mhDeskBrain(a){ a.q.push({ k: 'wait', t: rnd(5, 11), arms: 'work', look: -0.35, lean: 0.1, turn: Math.random() < 0.25 ? rnd(-0.5, 0.5) : 0 }); }
  function opBrain(a){
    if (!opBusy && performance.now() / 1000 > opNext && Math.random() < 0.35){
      opBusy = a; const D = spotDeskFront(a.line, 0.25), H = a.home;
      a.q.push({ k: 'wait', t: 0.5, arms: 'idle', look: 0 }, { k: 'stand' }, { k: 'call', fn: x => { x.R.tray.visible = true; x.arms = 'carry'; } });
      goTo(a, D);
      a.q.push({ k: 'wait', t: 1.4, arms: 'carry', look: -0.35, yaw: D.face }, { k: 'call', fn: x => { x.R.tray.visible = false; x.arms = 'idle'; } }, { k: 'wait', t: 0.7, arms: 'idle', look: 0 });
      goTo(a, H);
      a.q.push({ k: 'face', yaw: H.face }, { k: 'sit' }, { k: 'call', fn: () => { opBusy = null; opNext = performance.now() / 1000 + rnd(12, 30); } });
      return;
    }
    const scope = Math.random() < 0.3;
    a.q.push({ k: 'wait', t: rnd(5, 12), arms: scope ? 'scope' : 'work', look: scope ? -0.62 : -0.45, lean: scope ? 0.3 : 0.12, yaw: a.home.face });
  }
  function rigParts(R){
    R.root.updateMatrixWorld(true);
    const out = []; R.root.traverse(o => { if (o.isMesh && o.visible) out.push({ g: o.geometry, m: o.material, M: o.matrixWorld.clone(), skin: o.userData.skin }); });
    return out;
  }
  function crewText(){ const s = shiftInfo(); return s ? `Shift ${s.crew}` : ''; }
  function updateCrew(){
    if (!supAgent) return;
    const t = `Supervisor${crewText() ? ' · ' + crewText() : ''}`;
    if (supLabel && supLabel.userData.t === t) return;
    if (supLabel) supAgent.R.root.remove(supLabel);
    supLabel = label(t, 40, '#fff', 'rgba(44,116,189,.95)', 512); supLabel.userData.t = t; supLabel.scale.multiplyScalar(0.62); supLabel.position.set(0, 2.05, 0); supAgent.R.root.add(supLabel);
  }
  function tag(a, text, bg){ const s = label(text, 48, '#fff', bg, 128); s.scale.set(0.22, 0.22, 1); s.position.set(0, 1.98, 0); a.R.root.add(s); }
  function buildPeople(){
    peopleAssets();
    peopleGroup = new THREE.Group(); scene.add(peopleGroup);
    /* 40 operators fill the 3 repair lines from the store end; the 2 far tables of line 3 stay empty (42 tables) */
    const seats = []; let left = CREW.op;
    MRB.forEach(l => { for (let i = LINE_N - 1; i >= 0; i--) [1, -1].forEach(s => { if (left-- > 0) seats.push({ l, i, s }); }); });
    const live = [[MRB[0], 6, -1], [MRB[1], 4, 1], [MRB[2], 5, -1], [MRB[0], 3, 1]];
    const isLive = o => live.some(([l, i, s]) => l === o.l && i === o.i && s === o.s);
    /* still operators: 3 posed variants of the same rig, instanced, each with its own height and skin tone */
    const base = { R: makeRig('op', PM.skin), sit: 1, w: 0, ph: 0, look: -0.45, lean: 0.12, turn: 0, seed: 1 };
    const variants = [['work', -0.45, 0.12, 0], ['scope', -0.62, 0.3, 0], ['work', -0.35, 0.08, 0.3]].map(([arms, look, lean, turn]) => { Object.assign(base, { arms, look, lean, turn }); poseRig(base, 0); return rigParts(base.R); });
    const lists = [[], [], []], cols = [[], [], []];
    seats.filter(o => !isLive(o)).forEach((o, n) => {
      const v = n % 3, sc = rnd(0.97, 1.03), x = tableX(o.i), z = o.l.z + o.s * 1.0;
      lists[v].push(new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromAxisAngle(UP, o.s * Math.PI / 2), new THREE.Vector3(sc, sc, sc)));
      cols[v].push(new THREE.Color(pick(SKIN)));
    });
    variants.forEach((parts, v) => kit(parts, lists[v], peopleGroup, cols[v]));
    /* operators that sometimes get up */
    live.forEach(([l, i, s]) => { const H = spotSeat(l, i, s); const a = makeAgent('op', H, { home: H, line: l, sit: 1, brain: opBrain }); a.arms = 'work'; });
    /* tray cart (parked in the corridor at the start) */
    cart = new THREE.Group(); const off = new THREE.Matrix4().makeTranslation(-0.75, 0, 0);
    cartParts().forEach(p => { const m = new THREE.Mesh(p.g, p.m); m.matrixAutoUpdate = false; m.matrix.multiplyMatrices(off, p.M); cart.add(m); });
    cart.position.set(WALK_X, 0, 1.2); cart.rotation.y = yawTo(0, 1); peopleGroup.add(cart);
    /* MH: 3 at the desks + 1 runner with the cart; they take turns */
    MRB.forEach((l, k) => { const S = spotMhSeat(l); MHS.seats[k] = S; const a = makeAgent('mh', S, { sit: 1, arms: 'work', brain: mhDeskBrain }); MHS.sitter[k] = a; tag(a, 'MH', 'rgba(58,138,40,.95)'); });
    const run = makeAgent('mh', grabSpot(), { brain: mhRunBrain }); run.yaw = cart.rotation.y; tag(run, 'MH', 'rgba(58,138,40,.95)');
    supAgent = makeAgent('sup', spotSupDesk(), { arms: 'tablet', brain: supBrain, speed: 0.95 });
    updateCrew();
    peopleGroup.visible = st.people;
  }
  /* ===== HSA RESONANCE LAB (simulated picture, same layout as the Resonance Store 3D) =====
     Same plan as the Resonance Store 3D, turned (not mirrored) so its entrance end faces z0: walking in you pass T3 → T2 → T1,
     benches and rack A stand along the +x wall (Resonance's -z wall), rack B towards the middle, racks at the far end.
     Racks: 3 floors, each split L / R by depth (L = the wall side) and OUT / IN by length (OUT = the bench end), 4 tray stacks per zone.
     Tray counts here are a fixed simulation, NOT Resonance data: the real numbers live in the Resonance Store web (click the lab). */
  const LABR = { W: 3.6, D: 1.2, H: 2.8, LY: [0.32, 1.22, 2.12], z: LAB.z0 + 12.8, x: { A: LAB.x1 - 1.35, B: LAB.x1 - 4.45 } };
  const LAB_TX = { TW: 0.36, TD: 0.48, TH: 0.05, SP: (3.6 / 2 - 0.14) / 4 };
  const LAB_BENCH = [['T1', LAB.z0 + 6.85], ['T2', LAB.z0 + 4.55], ['T3', LAB.z0 + 2.25]];
  const LAB_AX = { 'A|L': LAB.x1 - 0.38, 'A|R': LAB.x1 - 2.9, 'B|L': LAB.x1 - 2.9, 'B|R': LAB.x1 - 5.65 };
  const LAB_BX = LAB.x1 - 0.45, LAB_SEAT = LAB_BX - 0.75;   /* bench centre / chair (Resonance BENCH_Z, SEAT_Z) */
  let labPick = [], labBusy = null, labNext = 6;
  function labZone(rk, sd, f, cell){ return { x: LABR.x[rk] + (sd === 'L' ? 1 : -1) * LABR.D / 4, z: LABR.z + (cell === 'IN' ? 1 : -1) * LABR.W / 4, y: LABR.LY[f - 1] }; }
  function benchParts(){   /* Resonance test bench (1.9 m): 2 angled monitors, tester on the left, PC tower under the desk, keyboard + mouse, chair with a back */
    return [BX(0.75, 0.04, 1.9, [0, 0.74, 0], MT.benchTop),
      ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, b]) => BX(0.05, 0.72, 0.05, [a * 0.33, 0.36, b * 0.88], MT.benchLeg)),
      ...[-1, 1].flatMap(sx => [BX(0.05, 0.16, 0.05, [0.22, 0.84, sx * 0.3], MT.dark),
        part(G.box, MT.dark, [0.2, 1.09, sx * 0.3], [0, -sx * 0.18, 0], [0.03, 0.34, 0.56]), part(G.box, MT.screen, [0.183, 1.09, sx * 0.3 - sx * 0.003], [0, -sx * 0.18, 0], [0.004, 0.3, 0.52])]),
      BX(0.44, 0.44, 0.2, [-0.05, 0.22, 0.7], MT.dark),
      BX(0.42, 0.3, 0.46, [0.06, 0.91, -0.62], MT.tester), BX(0.004, 0.08, 0.18, [-0.153, 0.96, -0.54], MT.testerPnl), BX(0.006, 0.02, 0.02, [-0.153, 0.97, -0.77], MT.led),
      BX(0.14, 0.02, 0.44, [-0.2, 0.75, 0], MT.dark), BX(0.1, 0.025, 0.06, [-0.24, 0.752, 0.3], MT.dark),
      BX(0.44, 0.06, 0.46, [-0.75, 0.46, 0], MT.chair), BX(0.05, 0.46, 0.44, [-0.99, 0.76, 0], MT.chair),
      part(G.cyl, MT.metal, [-0.75, 0.22, 0], null, [0.025, 0.4, 0.025]), BX(0.5, 0.03, 0.5, [-0.75, 0.03, 0], MT.dark),
      part(G.blob, MT.blob, [-0.2, 0.003, 0], [-Math.PI / 2, 0, 0], [1.5, 2.3, 1])];
  }
  function buildLab(){
    Object.assign(MT, { benchTop: lam(0x9fb3c2, 0x4d5c68), benchLeg: lam(0x8d99a4), chair: lam(0x3b4652), testerPnl: new THREE.MeshBasicMaterial({ color: 0x1f3b2a }), led: new THREE.MeshBasicMaterial({ color: 0x35d07f }), tester: lam(0xd9dee3, 0x55606a), labTray: lam(0x22272b), up: lam(0x2f5da8), beam: lam(0xe07a1e), deck: lam(0xb8c0c6, 0x4a5258) });
    const grp = new THREE.Group(); scene.add(grp);
    const bx = (w, h, d, x, y, z, m, pick) => { const o = new THREE.Mesh(G.box, m); o.scale.set(w, h, d); o.position.set(x, y, z); grp.add(o); if (pick) labPick.push(o); return o; };
    const { W, D, H, LY } = LABR, P = 0.08;
    /* yellow tape around each rack */
    const tapeM = new THREE.MeshBasicMaterial({ color: 0xE3B416 });
    const tape = (w, d, x, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), tapeM); m.rotation.x = -Math.PI / 2; m.position.set(x, 0.006, z); grp.add(m); };
    const hw = D / 2 + 0.16, hl = W / 2 + 0.16;
    ['A', 'B'].forEach(rk => {
      const x = LABR.x[rk], z = LABR.z;
      tape(hw * 2, 0.06, x, z - hl); tape(hw * 2, 0.06, x, z + hl); tape(0.06, hl * 2, x - hw, z); tape(0.06, hl * 2, x + hw, z);
      /* blue uprights (corners + the middle one that splits OUT / IN), orange beams, steel decks */
      [-1, 0, 1].forEach(k => [-1, 1].forEach(s => bx(P, H, P, x + s * D / 2, H / 2, z + k * W / 2, MT.up, true)));
      LY.forEach(y => {
        [-1, 1].forEach(s => bx(0.06, 0.1, W, x + s * D / 2, y - 0.05, z, MT.beam, true));
        bx(D, 0.025, W, x, y - 0.012, z, MT.deck, true);
      });
      [-1, 1].forEach(s => bx(0.06, 0.1, W, x + s * D / 2, H - 0.05, z, MT.beam));   /* top beams only (no roof) */
      const rl = label(`RACK ${rk}`, 44, '#fff', 'rgba(47,93,168,.95)', 256); rl.scale.multiplyScalar(0.7); rl.position.set(x, H + 0.35, z - W / 2 - 0.1); grp.add(rl);
    });
    /* zone plates on the beam, facing the side people pick from: "A-L-3 · OUT" */
    const plate = (text, x, y, z, ry) => {
      const c = document.createElement('canvas'); c.width = 256; c.height = 56; const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 56); g.fillStyle = '#E07A1E'; g.fillRect(0, 0, 256, 6);
      g.fillStyle = '#1F2D55'; g.font = '800 30px Inter, "IBM Plex Sans Thai", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 128, 32);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.092), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c) }));
      m.position.set(x, y, z); m.rotation.y = ry; grp.add(m);
    };
    /* trays: black bodies + a coloured label strip on the top tray (IM blue / FOF purple) · fixed simulated counts */
    let seed = 20271;
    const rnd1 = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const list = [], strips = [];
    ['A', 'B'].forEach(rk => ['L', 'R'].forEach(sd => [1, 2, 3].forEach(f => ['OUT', 'IN'].forEach(cell => {
      const Z = labZone(rk, sd, f, cell), sgn = cell === 'IN' ? 1 : -1, face = sd === 'L' ? 1 : -1;   /* L = wall side (+x) */
      plate(`${rk}-${sd}-${f} · ${cell}`, LABR.x[rk] + face * (D / 2 + 0.035), Z.y - 0.05, Z.z, face < 0 ? -Math.PI / 2 : Math.PI / 2);
      for (let k = 0; k < 4; k++){
        const n = Math.floor(rnd1() * (f === 1 ? 9 : 6)), zz = LABR.z + sgn * (0.07 + (k + 0.5) * LAB_TX.SP);
        for (let i = 0; i < n; i++) list.push([Z.x, Z.y + 0.016 + LAB_TX.TH / 2 + i * (LAB_TX.TH + 0.004), zz]);
        if (n) strips.push([Z.x + face * (LAB_TX.TD / 2 + 0.002), Z.y + 0.016 + (n - 0.5) * (LAB_TX.TH + 0.004), zz, rnd1() < 0.65 ? 0 : 1]);
      }
    }))));
    const tIM = new THREE.InstancedMesh(G.box, MT.labTray, list.length);
    list.forEach(([x, y, z], i) => tIM.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(LAB_TX.TD, LAB_TX.TH, LAB_TX.TW))));
    tIM.instanceMatrix.needsUpdate = true; grp.add(tIM); labPick.push(tIM);
    [[0, 0x2f6fd6], [1, 0x7c4ddb]].forEach(([kind, c]) => {
      const L = strips.filter(s => s[3] === kind); if (!L.length) return;
      const im = new THREE.InstancedMesh(G.box, new THREE.MeshBasicMaterial({ color: c }), L.length);
      L.forEach(([x, y, z], i) => im.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(0.006, 0.03, LAB_TX.TW * 0.8))));
      im.instanceMatrix.needsUpdate = true; grp.add(im);
    });
    /* test benches T1–T3 against the +x wall (same wall as rack A), operator faces the monitors (+x) */
    kit(benchParts(), LAB_BENCH.map(([, z]) => at(LAB_BX, z, 0)), grp);
    LAB_BENCH.forEach(([t, z]) => { const s = label(t, 44, '#fff', 'rgba(31,45,85,.95)', 128); s.scale.multiplyScalar(0.55); s.position.set(LAB_BX, 1.5, z); grp.add(s); });
    const sg = label('LAB ENTRANCE', 34, '#fff', 'rgba(31,45,85,.95)', 384); sg.scale.multiplyScalar(0.7); sg.position.set(LAB.x1 + 0.05, 2.75, LAB.z0 + 0.8); grp.add(sg);
    /* staff: one at each bench (simulation); now and then one carries a tray to a rack zone and comes back */
    LAB_BENCH.forEach(([, z]) => {
      const H = { p: [LAB_SEAT, z], chain: [], face: yawTo(1, 0) };
      const a = makeAgent('lab', H, { home: H, sit: 1, arms: 'work', brain: labBrain }); tag(a, 'LAB', 'rgba(36,54,106,.95)');
    });
  }
  function labBrain(a){
    const now = performance.now() / 1000;
    if (!labBusy && now > labNext && Math.random() < 0.4){
      labBusy = a;
      const rk = pick(['A', 'B']), sd = pick(['L', 'R']), f = 1 + Math.floor(Math.random() * 3), cell = pick(['OUT', 'IN']);
      const Z = labZone(rk, sd, f, cell), ax = LAB_AX[rk + '|' + sd], aisle = LAB_SEAT - 0.8, H = a.home;
      const zz = Z.z + rnd(-0.5, 0.5), faceRack = yawTo(Math.sign(LABR.x[rk] - ax), 0);
      const out = [H.p, [aisle, H.p[1]], [ax, LABR.z - LABR.W / 2 - 0.55], [ax, zz]];
      a.q.push({ k: 'wait', t: 0.5, arms: 'idle', look: 0 }, { k: 'stand' }, { k: 'call', fn: x => { x.R.tray.visible = true; x.arms = 'carry'; } });
      a.q.push({ k: 'walk', pts: out.filter((p, i) => !i || !same(p, out[i - 1])) });
      a.q.push({ k: 'wait', t: 1.6, arms: 'reach', look: f === 3 ? 0.35 : f === 1 ? -0.45 : 0, yaw: faceRack }, { k: 'call', fn: x => { x.R.tray.visible = false; x.arms = 'idle'; } }, { k: 'wait', t: 0.6, arms: 'idle', look: 0 });
      const back = out.slice().reverse();
      a.q.push({ k: 'walk', pts: back.filter((p, i) => !i || !same(p, back[i - 1])) });
      a.q.push({ k: 'face', yaw: H.face }, { k: 'sit' }, { k: 'call', fn: () => { labBusy = null; labNext = performance.now() / 1000 + rnd(10, 25); } });
      return;
    }
    a.q.push({ k: 'wait', t: rnd(5, 11), arms: 'work', look: -0.3, lean: 0.1, yaw: a.home.face });
  }
  function stepPeople(dt, t){ agents.forEach(a => stepAgent(a, dt, t)); }
  function buildRoom(){
    kitAssets();
    const plane = (w, d, x, z, y, m) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(w, d), m); p.rotation.x = -Math.PI / 2; p.position.set(x, y, z); scene.add(p); return p; };
    plane(120, 120, -4.6, 2.5, -0.012, lam(0xd2dad6, 0x0f1512));
    plane(HALL_X1 - HALL_X0, 2 * DOOR_Z, (HALL_X0 + HALL_X1) / 2, 0, 0, lam(0xe2e8e5, 0x232b27));
    plane(ROOM_W, 2 * DOOR_Z - 0.1, 0, 0, 0.002, lam(0xc9d3cf, 0x2b3530));
    plane(LAB.x1 - LAB.x0, LAB.z1 - LAB.z0, (LAB.x0 + LAB.x1) / 2, (LAB.z0 + LAB.z1) / 2, 0, lam(0xe3eaf3, 0x222a33));
    /* store aisles (same yellow tint as before), cross aisles at the island ends, and the walkway to each door */
    const aisleM = new THREE.MeshBasicMaterial({ color: 0xE3A008, transparent: true, opacity: 0.12, depthWrite: false });
    AISLE_X.forEach((x, i) => plane((i === 1 ? AISLE : AISLE_OUT) - 0.2, 2 * (HALF + 1.2), x, 0, 0.004, aisleM));
    [-1, 1].forEach(e => { plane(ROOM_W - 0.4, 1.1, 0, e * END_Z, 0.004, aisleM); plane(1.0, DOOR_Z - HALF - 1.2, ISL, e * (DOOR_Z + HALF + 1.2) / 2, 0.004, aisleM); });
    const tapeM = new THREE.MeshBasicMaterial({ color: 0xE3A008 });
    const tape = (x0, z0, x1, z1) => plane(Math.max(0.05, Math.abs(x1 - x0)), Math.max(0.05, Math.abs(z1 - z0)), (x0 + x1) / 2, (z0 + z1) / 2, 0.005, tapeM);
    const rect = (x0, z0, x1, z1) => { tape(x0, z0, x1, z0); tape(x0, z1, x1, z1); tape(x0, z0, x0, z1); tape(x1, z0, x1, z1); };
    [-1, 1].forEach(s => tape(s * ROOM_W / 2, -DOOR_Z + 0.05, s * ROOM_W / 2, DOOR_Z - 0.05));
    LINES.forEach(l => rect(LINE_X0 - 0.3, l.z - 1.5, DESK_X + 0.62, l.z + 1.5));
    /* walls: knee wall + light glass above, so the camera always sees in */
    const knee = lam(0xf4f7f6, 0x2a3430), glass = new THREE.MeshBasicMaterial({ color: 0xbfdce6, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide });
    themed.push([glass, 0xbfdce6, 0x4f6f7c]);
    const wall = (x0, z0, x1, z1) => {
      const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0), L = Math.hypot(x1 - x0, z1 - z0), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const k = new THREE.Mesh(G.box, knee); k.scale.set(alongX ? L : 0.1, 0.42, alongX ? 0.1 : L); k.position.set(cx, 0.21, cz); scene.add(k);
      const g = new THREE.Mesh(G.box, glass); g.scale.set(alongX ? L : 0.02, 1.7, alongX ? 0.02 : L); g.position.set(cx, 1.27, cz); scene.add(g);
    };
    wall(HALL_X0, -DOOR_Z, HALL_X0, DOOR_Z); wall(HALL_X1, -DOOR_Z, HALL_X1, DOOR_Z);
    [-1, 1].forEach(e => { wall(HALL_X0, e * DOOR_Z, ISL - 0.55, e * DOOR_Z); wall(ISL + 0.55, e * DOOR_Z, HALL_X1, e * DOOR_Z); });
    wall(LAB.x0, LAB.z0, LAB.x1, LAB.z0); wall(LAB.x0, LAB.z1, LAB.x1, LAB.z1); wall(LAB.x0, LAB.z0, LAB.x0, LAB.z1);
    wall(LAB.x1, LAB.z0, LAB.x1, LAB.z0 + 0.25); wall(LAB.x1, LAB.z0 + 1.35, LAB.x1, LAB.z1);
    /* doors 1 / 2 sit in the hall walls in line with island 2 (racks 9 / 16 and 12 / 13), as on the plan */
    const doorM = lam(0x3B82C4);
    const door = (x, z, rotY, text) => {
      const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rotY || 0; scene.add(g);
      [[-0.5, 1.03, 0.05, 2.05], [0.5, 1.03, 0.05, 2.05], [0, 2.05, 1.05, 0.05], [0, 0.01, 1.0, 0.02]].forEach(([dx, y, bw, bh]) => { const m = new THREE.Mesh(G.box, doorM); m.scale.set(bw, bh, 0.08); m.position.set(dx, y, 0); g.add(m); });
      const dl = label(text, 34, '#fff', 'rgba(59,130,196,.95)', 384); dl.scale.multiplyScalar(0.75); dl.position.set(x, 2.4, z); scene.add(dl);
    };
    door(ISL, DOOR_Z, 0, 'Door 1 · Building 3'); door(ISL, -DOOR_Z, 0, 'Door 2 · Building 2'); door(LAB.x1, LAB.z0 + 0.8, Math.PI / 2, 'Lab door');
    /* floor lettering, readable in the top view */
    const floorText = (text, x, z, w, h, color) => {
      const c = document.createElement('canvas'); c.width = 1024; c.height = Math.max(64, Math.round(1024 * h / w));
      const g = c.getContext('2d'); let fs = Math.round(c.height * 0.62);
      const font = () => { g.font = `800 ${fs}px Inter, "IBM Plex Sans Thai", sans-serif`; };
      font(); while (g.measureText(text).width > 980 && fs > 12){ fs -= 4; font(); }
      g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 512, c.height / 2 + 2);
      const tx = new THREE.CanvasTexture(c); tx.anisotropy = renderer.capabilities.getMaxAnisotropy();
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tx, transparent: true, depthWrite: false }));
      m.rotation.set(-Math.PI / 2, Math.PI / 2, 0, 'YXZ'); m.position.set(x, 0.007, z); scene.add(m);
    };
    floorText('HSA MRB STORAGE', 0, 0, 4.8, 0.8, 'rgba(58,138,40,.85)');
    floorText('HSA MRB AREA', WALK_X, 0, 3.4, 0.5, 'rgba(110,125,118,.85)');
    floorText('Building 3', 0.9, DOOR_Z + 1.6, 2, 0.7, 'rgba(110,125,118,.9)'); floorText('Building 2', 0.9, -DOOR_Z - 1.6, 2, 0.7, 'rgba(110,125,118,.9)');
    floorText('RESONANCE LAB', LAB.x0 + 1.6, (LAB.z0 + LAB.z1) / 2, 3.6, 0.6, 'rgba(59,130,196,.85)');
    const labS = label('HSA RESONANCE LAB · simulation', 34, '#fff', 'rgba(36,54,106,.92)', 768); labS.position.set((LAB.x0 + LAB.x1) / 2, 3.5, LAB.z0 + 11.8); scene.add(labS);
    /* the 4 lines: a centre spine with a screen and an overhead light bar, 7 tables a side, a sign at the store end */
    const tMrb = [], tPrime = [];
    const bx = (w, h, d, x, y, z, m) => { const o = new THREE.Mesh(G.box, m); o.scale.set(w, h, d); o.position.set(x, y, z); scene.add(o); };
    LINES.forEach(l => {
      for (let i = 0; i < LINE_N; i++) [1, -1].forEach(s => (l.kind === 'mrb' ? tMrb : tPrime).push(at(LINE_X0 + (i + 0.5) * LINE_P, l.z + s * 0.45, s * Math.PI / 2)));
      const L = LINE_X1 - LINE_X0, cx = (LINE_X0 + LINE_X1) / 2;
      bx(L, 0.88, 0.28, cx, 0.44, l.z, MT.spine); bx(L, 0.3, 0.03, cx, 1.06, l.z, MT.panel);
      bx(0.06, 2.35, 0.06, LINE_X0 + 0.05, 1.175, l.z, MT.metal); bx(0.06, 2.35, 0.06, LINE_X1 - 0.05, 1.175, l.z, MT.metal);
      bx(L, 0.05, 0.1, cx, 2.35, l.z, MT.metal); bx(L - 0.3, 0.03, 0.22, cx, 2.31, l.z, MT.lamp);
      const sg = label(l.name, 40, '#fff', l.kind === 'mrb' ? 'rgba(58,138,40,.95)' : 'rgba(71,85,105,.95)', 512); sg.position.set(LINE_X1 + 0.1, 2.85, l.z); scene.add(sg);
      const dl = label(l.kind === 'mrb' ? 'MH desk' : 'Supervisor desk', 34, '#101814', 'rgba(255,255,255,.92)', 384); dl.scale.multiplyScalar(0.6); dl.position.set(DESK_X, 1.3, l.z + 0.4); scene.add(dl);
    });
    kit(tableParts(MT.esd), tMrb, scene); kit(tableParts(MT.esdP), tPrime, scene);
    kit(deskParts(), LINES.map(l => at(DESK_X, l.z, 0)), scene);
    buildPeople();
    buildLab();
  }
  function build(){
    const canvas = $('stageCanvas');
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(45, 1, 0.1, 240);
    controls = new THREE.OrbitControls(camera, canvas);
    controls.addEventListener('start', () => { if (GD.a){ GD.follow = false; GD.back = null; } });
    controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.49; controls.minDistance = 0.6; controls.maxDistance = 60; controls.autoRotateSpeed = 0.6;
    hemi = new THREE.HemisphereLight(0xffffff, 0xb4bfba, 0.95); scene.add(hemi);
    sun = new THREE.DirectionalLight(0xffffff, 0.55); sun.position.set(7, 16, 6); scene.add(sun);
    fill = new THREE.PointLight(0xfff2dd, 0, 12); fill.position.set(0, 2.6, 0); scene.add(fill);
    buildRoom();
    /* racks: posts + 3 shelf boards each */
    const postM = new THREE.MeshLambertMaterial({ color: 0x9aa3a0, transparent: true }), boardM = new THREE.MeshLambertMaterial({ color: 0x8f9995, transparent: true });
    rackMats = [postM, boardM];
    const postG = new THREE.BoxGeometry(0.035, 1.62, 0.035), boardG = new THREE.BoxGeometry(DEPTH, 0.018, RACK_L);
    /* shelf front strips: one colour per shelf (A blue · B orange · C aqua, same as the dashboard charts), stack numbers 1–7 with dividers */
    const SHC = ['#257de0', '#f47230', '#00b894'], stripTex = {};
    const stripMat = (si, mirror) => stripTex[si + '' + mirror] || (stripTex[si + '' + mirror] = (() => {
      const c = document.createElement('canvas'); c.width = 1024; c.height = 64; const g = c.getContext('2d'), U = v => (mirror ? 1 - v : v) * 1024;
      g.fillStyle = SHC[si]; g.fillRect(0, 0, 1024, 64);
      g.fillStyle = 'rgba(255,255,255,.9)'; for (let k = 1; k < STACKS; k++){ const x = U((0.06 + k * PITCH - GAP / 2) / RACK_L); g.fillRect(x - 2, 6, 4, 52); }
      g.font = '800 40px Inter, "IBM Plex Sans Thai", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
      for (let k = 1; k <= STACKS; k++) g.fillText(`${SHELVES[si]}${k}`, U((0.06 + (k - 0.5) * PITCH) / RACK_L), 34);
      const t = new THREE.CanvasTexture(c); t.anisotropy = 4; return new THREE.MeshBasicMaterial({ map: t });
    })());
    const stripG = new THREE.BoxGeometry(0.012, 0.055, RACK_L), stripPlain = SHC.map(c => new THREE.MeshLambertMaterial({ color: c }));
    for (let r = 1; r <= RACKS; r++){
      const f = rackFrame(r), sx = Math.sign(AISLE_X[f.aisle] - f.x) || 1;
      SHELF_Y.forEach((y, si) => {
        const mats = Array(6).fill(stripPlain[si]); mats[sx > 0 ? 0 : 1] = stripMat(si, sx * f.face > 0 ? 0 : 1);
        const st = new THREE.Mesh(stripG, mats); st.position.set(f.x + sx * (DEPTH / 2 + 0.006), y - 0.012, f.z); scene.add(st);
      });
      [-1, 1].forEach(a => [-1, 1].forEach(b => { const p = new THREE.Mesh(postG, postM); p.position.set(f.x + a * (DEPTH / 2 - 0.02), 0.81, f.z + b * (RACK_L / 2 - 0.02)); scene.add(p); }));
      SHELF_Y.forEach((y, si) => {
        const bd = new THREE.Mesh(boardG, boardM); bd.position.set(f.x, y, f.z); scene.add(bd);
        const sl = label(`${r}${SHELVES[si]}`, 58, '#fff', ['rgba(37,125,224,.95)', 'rgba(244,114,48,.95)', 'rgba(0,184,148,.95)'][si]); sl.scale.set(0.3, 0.15, 1);
        sl.position.set(f.x + f.face * (DEPTH / 2 - 0.05), y + 0.09, f.z + f.face * (RACK_L / 2 + 0.2)); scene.add(sl);
      });
      const rl = label(`Rack ${r}`, 50, '#fff', 'rgba(58,138,40,.95)'); rl.scale.set(0.46, 0.23, 1); rl.position.set(f.x + f.face * 0.12, 1.84, f.z); scene.add(rl);
      const bc = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 12), new THREE.MeshBasicMaterial({ color: 0xD64545 })); bc.position.set(f.x, 1.7, f.z + RACK_L / 2 - 0.08); bc.visible = false; scene.add(bc); beacons.push(bc);
    }
    for (let r = 1; r <= RACKS; r++) for (const s of SHELVES) for (let k = 1; k <= STACKS; k++) for (let t = 1; t <= TRAYS; t++) slots.push({ tk: `${r}${s}-${k}-${t}`, pos: slotPos(r, s, k, t), face: rackFrame(r).face });
    const trayTop = (() => {   /* real tray seen from above: 2 rows × 4 recessed pockets, raised rim, corner cut */
      const c = document.createElement('canvas'); c.width = 256; c.height = 192; const g = c.getContext('2d');
      g.fillStyle = '#1c78a3'; g.fillRect(0, 0, 256, 192);
      g.fillStyle = '#0e4c68'; g.beginPath(); g.moveTo(0, 0); g.lineTo(26, 0); g.lineTo(0, 22); g.fill();
      g.strokeStyle = '#2f93c2'; g.lineWidth = 5; g.strokeRect(5, 5, 246, 182);
      for (let r = 0; r < 2; r++) for (let k = 0; k < 4; k++){
        const x = 20 + k * 58, y = 22 + r * 80, w = 48, h = 68;
        const gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, '#08344a'); gr.addColorStop(1, '#135d80');
        g.fillStyle = gr; g.fillRect(x, y, w, h); g.strokeStyle = '#4aa8d4'; g.lineWidth = 1.5; g.strokeRect(x + .5, y + .5, w - 1, h - 1);
      }
      const t = new THREE.CanvasTexture(c); t.anisotropy = 4; return t;
    })();
    const traySide = new THREE.MeshLambertMaterial({ color: 0x156082 });
    trays = new THREE.InstancedMesh(new THREE.BoxGeometry(TD, TH * 0.86, TW), [traySide, traySide, new THREE.MeshLambertMaterial({ map: trayTop }), traySide, traySide, traySide], slots.length);
    strips = new THREE.InstancedMesh(new THREE.BoxGeometry(0.006, TH * 0.5, TW * 0.9), new THREE.MeshBasicMaterial({ color: 0xffffff }), slots.length);
    strips.setColorAt(0, new THREE.Color(0xffffff));
    scene.add(trays, strips);
    lightGroup = new THREE.Group(); routeGroup = new THREE.Group(); matchGroup = new THREE.Group(); scene.add(lightGroup, routeGroup, matchGroup);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('click', onClick);
    canvas.addEventListener('pointerleave', () => { $('stageTip').hidden = true; });
    window.addEventListener('resize', resize);
    freeNav(canvas);
    built = true;
    applyTheme(); applyShiftLight(); go('home', true);
  }
  /* ===== free navigation (user 2026-12-14: "it spins 360 but I cannot look where I want")
     wheel zooms toward the mouse · double-click = fly to look there · right-drag or Shift+drag = slide along the floor
     on-screen pad (hold to repeat) · keys over the 3D: arrows/WASD move, Q/E turn, +/- zoom, R reset ===== */
  function freeNav(canvas){
    controls.screenSpacePanning = false; controls.panSpeed = 1.1; controls.rotateSpeed = 0.75; controls.zoomSpeed = 1.15;
    controls.keys = {}; if (controls.listenToKeyEvents) controls.listenToKeyEvents = () => {};
    const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), V = new THREE.Vector3(), O = new THREE.Vector3();
    const R0 = new THREE.Raycaster(), M0 = new THREE.Vector2();
    const rayFrom = e => { const r = canvas.getBoundingClientRect(); M0.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); R0.setFromCamera(M0, camera); return R0; };
    const busy = () => !!st.walk;
    const stopFly = () => { st.fly = null; if (GD.a){ GD.follow = false; GD.back = null; } };
    /* Shift + left drag = pan (OrbitControls pans on right drag already) */
    canvas.addEventListener('pointerdown', e => { controls.mouseButtons.LEFT = e.shiftKey ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE; }, { capture: true });
    /* zoom toward the point under the mouse: move target + camera a little toward it, then OrbitControls dollies */
    canvas.addEventListener('wheel', e => {
      if (busy()) return; stopFly();
      const p = rayFrom(e).ray.intersectPlane(ground, V); if (!p) return;
      const k = e.deltaY < 0 ? 0.16 : -0.06;
      O.copy(p).sub(controls.target).multiplyScalar(k); O.y = 0;
      controls.target.add(O); camera.position.add(O);
    }, { passive: true, capture: true });
    /* double-click = fly to look at that spot (a rack, a tray, the floor) */
    canvas.addEventListener('dblclick', e => {
      if (busy()) return;
      const ray = rayFrom(e), hit = ray.intersectObjects(scene.children, true).find(h => h.object.visible && h.object.type !== 'Sprite');
      const p = hit ? hit.point.clone() : ray.ray.intersectPlane(ground, new THREE.Vector3()); if (!p) return;
      const off = camera.position.clone().sub(controls.target), d = Math.min(off.length(), Math.max(3.2, p.y * 3 + 3));
      off.setLength(d);
      st.fly = { t0: performance.now(), p0: camera.position.clone(), q0: controls.target.clone(), p1: p.clone().add(off), q1: p.clone() };
    });
    /* moves */
    const fwd = () => { const f = controls.target.clone().sub(camera.position); f.y = 0; return f.lengthSq() < 1e-6 ? new THREE.Vector3(0, 0, -1) : f.normalize(); };
    const dist = () => camera.position.distanceTo(controls.target);
    const nav = {
      move(dx, dz){ const f = fwd(), r = new THREE.Vector3(-f.z, 0, f.x), s = Math.max(0.05, dist() * 0.022); O.set(0, 0, 0).addScaledVector(r, dx * s).addScaledVector(f, dz * s); controls.target.add(O); camera.position.add(O); },
      turn(a){ O.copy(camera.position).sub(controls.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), a); camera.position.copy(controls.target).add(O); },
      tilt(a){ const sp = new THREE.Spherical().setFromVector3(O.copy(camera.position).sub(controls.target)); sp.phi = Math.min(controls.maxPolarAngle, Math.max(0.06, sp.phi + a)); camera.position.copy(controls.target).add(O.setFromSpherical(sp)); },
      zoom(f){ O.copy(camera.position).sub(controls.target); const d = Math.min(controls.maxDistance, Math.max(controls.minDistance, O.length() * f)); camera.position.copy(controls.target).add(O.setLength(d)); },
    };
    const ACT = { up: () => nav.move(0, 1), down: () => nav.move(0, -1), left: () => nav.move(-1, 0), right: () => nav.move(1, 0), tl: () => nav.turn(0.035), tr: () => nav.turn(-0.035), tu: () => nav.tilt(-0.025), td: () => nav.tilt(0.025), zin: () => nav.zoom(0.965), zout: () => nav.zoom(1.035) };
    /* on-screen pad */
    const pad = document.createElement('div'); pad.className = 'nav-pad'; pad.setAttribute('role', 'group'); pad.setAttribute('aria-label', '3D view controls');
    const B = (a, t, svg) => `<button type="button" data-nav="${a}" title="${t}" aria-label="${t}"><svg viewBox="0 0 24 24" aria-hidden="true">${svg}</svg></button>`;
    pad.innerHTML = `<div class="np-grid">${B('tl', 'Turn left (Q)', '<path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4"/>')}${B('up', 'Move forward (↑ / W)', '<path d="M12 19V5M6 11l6-6 6 6"/>')}${B('tr', 'Turn right (E)', '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4"/>')}${B('left', 'Move left (← / A)', '<path d="M19 12H5M11 6l-6 6 6 6"/>')}${B('home', 'Back to the start view (R)', '<path d="M4 11l8-7 8 7M6 10v10h12V10"/>')}${B('right', 'Move right (→ / D)', '<path d="M5 12h14M13 6l6 6-6 6"/>')}${B('tu', 'Look more from the side', '<path d="M7 14l5-5 5 5"/>')}${B('down', 'Move back (↓ / S)', '<path d="M12 5v14M6 13l6 6 6-6"/>')}${B('td', 'Look more from the top', '<path d="M7 10l5 5 5-5"/>')}</div><div class="np-zoom">${B('zin', 'Zoom in (+)', '<path d="M12 5v14M5 12h14"/>')}${B('zout', 'Zoom out (−)', '<path d="M5 12h14"/>')}</div><div class="np-hint">Wheel = zoom to the mouse · double-click = look there · right-drag = slide</div>`;
    $('stage').appendChild(pad);
    let hold = 0;
    const end = () => { cancelAnimationFrame(hold); hold = 0; };
    pad.addEventListener('pointerdown', e => {
      const b = e.target.closest('[data-nav]'); if (!b || busy()) return; e.preventDefault(); stopFly();
      if (b.dataset.nav === 'home'){ go('home'); return; }
      const f = ACT[b.dataset.nav]; end(); const step = () => { f(); hold = requestAnimationFrame(step); }; step();
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => pad.addEventListener(ev, end));
    window.addEventListener('blur', end);
    /* keyboard while the mouse is over the 3D (walk mode has its own keys) */
    let over = false; const keys = new Set();
    $('stage').addEventListener('pointerenter', () => { over = true; }); $('stage').addEventListener('pointerleave', () => { over = false; keys.clear(); });
    const KM = { arrowup: 'up', w: 'up', arrowdown: 'down', s: 'down', arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right', q: 'tl', e: 'tr', '+': 'zin', '=': 'zin', '-': 'zout', pageup: 'tu', pagedown: 'td' };
    window.addEventListener('keydown', e => {
      if (!over || busy() || e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input, textarea, select, [contenteditable]')) return;
      const k = e.key.toLowerCase();
      if (k === 'r'){ go('home'); e.preventDefault(); return; }
      if (KM[k]){ keys.add(KM[k]); stopFly(); e.preventDefault(); }
    });
    window.addEventListener('keyup', e => { const k = KM[e.key.toLowerCase()]; if (k) keys.delete(k); });
    nav.keyStep = () => keys.forEach(k => ACT[k]());
    S3nav = nav; canvas.__view = () => ({ cam: camera.position.toArray().map(v => +v.toFixed(2)), tgt: controls.target.toArray().map(v => +v.toFixed(2)) });   /* read-only, for tests */
  }
  let S3nav = null;
  function applyTheme(){
    if (!built) return;
    const dark = document.documentElement.dataset.theme === 'dark', bg = dark ? 0x121815 : 0xeef2f0;
    scene.background = new THREE.Color(bg); scene.fog = new THREE.Fog(bg, 38, 110);
    themed.forEach(([m, l, d]) => m.color.set(dark ? d : l));
  }
  /* shift lighting: day shift = bright cool white, night shift = dimmer warm light */
  function applyShiftLight(){
    if (!built) return;
    const s = shiftInfo(), day = !s || s.isDay;
    updateCrew();
    if (!st.amb){ hemi.intensity = 0.88; sun.intensity = 0.6; sun.color.set(0xffffff); fill.intensity = 0; return; }
    hemi.intensity = day ? 0.9 : 0.72; sun.intensity = day ? 0.62 : 0.45; sun.color.set(day ? 0xf4f8ff : 0xffefd8); fill.intensity = day ? 0 : 0.2;
  }
  const VIEWS = {
    home: [[16.5, 24, -9.5], [-4.4, 0, 7.5]],                         /* the whole HSA MRB AREA, seen from the store side (as on the plan) */
    store: [[5.2, 7.4, HALF + 6.4], [0, 0.4, 0]],
    lines: [[-1.2, 6.5, -10.5], [-8.2, 0.4, 0.8]],
    aisle: [[0.2, 1.6, DOOR_Z - 0.5], [0, 1.0, -HALF]],
    racks: [[AISLE_X[0] - 0.2, 1.4, HALF + 0.9], [ROW_X[0], 0.8, HALF - 1.6 * SPAN]],
    top: [[-4.59, 34, 8.2], [-4.6, 0, 8.2]],
    lab: [[-14.2, 6.8, LAB.z0 + 4.0], [-5.0, 0.9, LAB.z0 + 11.0]],   /* HSA Resonance Lab from its open side (like the Resonance web home view): benches + rack A on the far wall */   /* screen up = the lines, door 1 / Building 3 on the left: same as the paper floor plan */
  };
  function go(v, instant){
    if (!built) return; if (st.walk) walkStop();
    const [p, q] = VIEWS[v] || VIEWS.home;
    if (instant){ camera.position.set(...p); controls.target.set(...q); controls.update(); return; }
    st.fly = { t0: performance.now(), p0: camera.position.clone(), q0: controls.target.clone(), p1: new THREE.Vector3(...p), q1: new THREE.Vector3(...q) };
  }
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  const DC = { 'Drive area': '#3B82C4', 'Return TD': '#8B5CF6', 'Scrap': '#D64545', '': '#9AA3A0' };
  function heat(f){ return col.setHSL(0.6, 0.75, 0.82 - 0.5 * f).getStyle(); }   /* one hue, light → dark */
  let rows = [];
  function update(){
    if (!built) return;
    const mode = segVal('modeSeg'), T = tm.active ? tm.T : 0;
    rows = tm.active ? unitsAt(T) : filteredWip();
    const byTray = new Map(); rows.forEach(u => { const l = parseLoc(u.loc); if (l) (byTray.get(l.tk) || byTray.set(l.tk, []).get(l.tk)).push(u); });
    const AG = [null, css('--brand') || '#6EBE49', css('--warn') || '#E3A008', css('--danger') || '#D64545'];
    const xray = mode === 'age';
    rackMats.forEach(m => { m.opacity = xray ? 0.18 : 1; m.needsUpdate = true; });
    [].concat(trays.material).forEach(m => { m.transparent = xray; m.opacity = xray ? 0.35 : 1; });
    slots.forEach((s, i) => {
      const us = byTray.get(s.tk);
      if (!us){ m4.makeScale(0, 0, 0); trays.setMatrixAt(i, m4); strips.setMatrixAt(i, m4); return; }
      m4.makeTranslation(s.pos.x, s.pos.y, s.pos.z); trays.setMatrixAt(i, m4);
      m4.makeTranslation(s.pos.x + s.face * (TD / 2 + 0.003), s.pos.y, s.pos.z); strips.setMatrixAt(i, m4);
      let c;
      const ageOf = u => ageH(u, T || undefined);
      if (mode === 'fill') c = heat(us.length / PER_TRAY);
      else if (mode === 'age') c = AG[Math.max(...us.map(u => ageBand(ageOf(u))))];
      else c = us.some(u => isHeld(u.sn)) ? '#7A1F1F' : us.some(u => !u.dest) ? DC[''] : DC[us[0].dest] || DC[''];
      strips.setColorAt(i, col.set(c));
    });
    trays.instanceMatrix.needsUpdate = true; strips.instanceMatrix.needsUpdate = true;
    if (strips.instanceColor) strips.instanceColor.needsUpdate = true;
    /* rack beacons: a rack holding work older than 24 h blinks red (ambience on) */
    for (let r = 1; r <= RACKS; r++) beacons[r - 1].visible = st.amb && rows.some(u => parseLoc(u.loc)?.r === r && ageH(u, T || undefined) > SLA_H);
    renderLegend(mode);
    $('rack3dSummary').innerHTML = Array.from({ length: RACKS }, (_, i) => { const n = rows.filter(u => parseLoc(u.loc)?.r === i + 1).length, o = rows.filter(u => parseLoc(u.loc)?.r === i + 1 && ageH(u, T || undefined) > SLA_H).length; return `<button type="button" class="rs-chip ${o ? 'bad' : ''}" data-flyshelf="${i + 1}B" title="Rack ${i + 1}: ${n} units${o ? ` · over 24 h ${o}` : ''}">R${i + 1} <b>${n}</b></button>`; }).join('');
  }
  function renderLegend(mode){
    $('stageLegend').innerHTML = mode === 'fill' ? `<span><i style="background:${heat(1 / 7)}"></i>1/7</span><span><i style="background:${heat(4 / 7)}"></i>4/7</span><span><i style="background:${heat(1)}"></i>Full 7/7</span><span>Tray front strip colour = how full the tray is</span>`
      : mode === 'age' ? '<span><i class="ag1"></i>&lt; 16 h</span><span><i class="ag2"></i>16–24 h</span><span><i class="ag3"></i>&gt; 24 h</span><span>X-ray: see-through shelves</span>'
      : `<span><i style="background:${DC['']}"></i>Waiting Disposition</span><span><i style="background:${DC['Drive area']}"></i>Drive area</span><span><i style="background:${DC['Return TD']}"></i>Return TD</span><span><i style="background:${DC.Scrap}"></i>Scrap</span><span><i style="background:#7A1F1F"></i>HOLD</span>`;
    if (st.people) $('stageLegend').insertAdjacentHTML('beforeend', `<span class="crew-note">People in the view (simulated)${crewText() ? ' ' + crewText() : ''}: staff ${CREW.op} · MH ${CREW.mh} · Supervisor ${CREW.sup}</span>`);
  }
  function resize(){
    if (!built) return;
    const c = $('stage'), w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  const clock = { t: performance.now() };
  function loop(){
    raf = requestAnimationFrame(loop);
    const t = performance.now(), dt = Math.min(0.1, (t - clock.t) / 1000); clock.t = t;
    if (st.fly){
      const k = Math.min(1, (t - st.fly.t0) / 900), e = 1 - Math.pow(1 - k, 3);
      camera.position.lerpVectors(st.fly.p0, st.fly.p1, e); controls.target.lerpVectors(st.fly.q0, st.fly.q1, e);
      if (k >= 1) st.fly = null;
    }
    const pulse = 0.5 + 0.5 * Math.sin(t / 220);
    beacons.forEach(b => { if (b.visible) b.material.color.setRGB(0.55 + 0.45 * pulse, 0.12, 0.12); });
    lightGroup.children.forEach(o => { if (o.material && o.userData.pulse) o.material.opacity = 0.25 + 0.35 * pulse; });
    matchGroup.children.forEach(o => { if (o.material) o.material.opacity = 0.3 + 0.3 * pulse; });
    if (peopleGroup && peopleGroup.visible) stepPeople(dt, t / 1000);
    if (GD.a) gStep(dt, t / 1000);
    if (S3nav && !st.walk) S3nav.keyStep();
    if (st.walk) walkStep(dt); else controls.update();
    renderer.render(scene, camera);
  }
  function start(){
    if (!window.THREE){ $('stageMsg').hidden = false; $('stageMsg').textContent = 'Cannot load 3D (lib/three.min.js not found)'; return; }
    if (!built) build();
    resize(); update(); syncLights();
    if (!raf){ clock.t = performance.now(); loop(); }
  }
  function stop(){ if (raf){ cancelAnimationFrame(raf); raf = 0; } }
  const ray = new THREE.Raycaster(), mv = new THREE.Vector2();
  function hit(e){
    const r = $('stageCanvas').getBoundingClientRect();
    mv.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(mv, camera);
    const h = ray.intersectObject(trays)[0];
    if (h) return h.instanceId;
    return labPick.length && ray.intersectObjects(labPick)[0] ? -2 : -1;   /* -2 = the Resonance Lab (simulated) */
  }
  function onMove(e){
    if (st.walk && st.walk.drag) return;
    const i = hit(e), tip = $('stageTip');
    if (i === -2){ $('stage').classList.add('hot'); tip.hidden = false; tip.classList.remove('hc'); tip.dataset.tk = ''; tip.style.left = `${e.offsetX + 14}px`; tip.style.top = `${e.offsetY + 10}px`; tip.innerHTML = '<b>HSA Resonance Lab</b> · simulation<br>Click to open the Resonance Store web (real data)'; return; }
    if (i !== -2) tip.classList.remove('lab');
    if (i < 0){ tip.hidden = true; tip.dataset.tk = ''; $('stage').classList.remove('hot'); return; }
    const s = slots[i], us = rows.filter(u => parseLoc(u.loc)?.tk === s.tk);
    if (!us.length){ tip.hidden = true; tip.dataset.tk = ''; return; }
    $('stage').classList.add('hot');
    tip.hidden = false; tip.classList.add('hc');
    if (tip.dataset.tk !== s.tk){ tip.dataset.tk = s.tk; tip.innerHTML = trayCardHTML(s.tk, us, tm.active ? tm.T : undefined, 'Click to open the shelf'); }
    const W = $('stage').clientWidth, H = $('stage').clientHeight, w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = `${e.offsetX + 18 + w > W - 8 ? Math.max(8, e.offsetX - 18 - w) : e.offsetX + 18}px`;
    tip.style.top = `${Math.max(8, Math.min(e.offsetY + 14, H - h - 8))}px`;
  }
  function onClick(e){ if (st.walk) return; const i = hit(e); if (i === -2){ labPop(e); return; } if (i >= 0){ const s = slots[i]; openShelf(parseLoc(s.tk).sk, { hiTk: s.tk }); } }
  function flyTo(loc){
    const l = parseLoc(loc); if (!l || !built) return;
    if (st.walk) walkStop();
    const p = slotPos(l.r, l.s, l.st, l.t), f = rackFrame(l.r);
    st.fly = { t0: performance.now(), p0: camera.position.clone(), q0: controls.target.clone(), p1: new THREE.Vector3(p.x + f.face * 1.5, p.y + 0.65, p.z + 0.55), q1: p.clone() };
    setMatch([l.tk]);
  }
  /* highlight boxes around trays (search hits) */
  function setMatch(tks){
    if (!built) return;
    matchGroup.clear();
    (tks || []).slice(0, 80).forEach(tk => {
      const l = parseLoc(tk); if (!l) return;
      const p = slotPos(l.r, l.s, l.st, l.t);
      const b = new THREE.Mesh(new THREE.BoxGeometry(TD + 0.05, TH + 0.04, TW + 0.05), new THREE.MeshBasicMaterial({ color: 0x3B82C4, transparent: true, opacity: 0.45, depthWrite: false }));
      b.position.copy(p); matchGroup.add(b);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.6, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0x3B82C4, transparent: true, opacity: 0.4, depthWrite: false })); beam.position.set(p.x, p.y + 0.34, p.z); matchGroup.add(beam);
    });
  }
  function setLights(m){
    if (!built) return;
    lightGroup.clear();
    const C = { put: 0x2FBF4A, pick: 0xF2A600, hold: 0xD64545 };
    Object.entries(m).forEach(([tk, l]) => {
      const x = parseLoc(tk); if (!x) return;
      const p = slotPos(x.r, x.s, x.st, x.t);
      const b = new THREE.Mesh(new THREE.BoxGeometry(TD + 0.07, TH + 0.06, TW + 0.07), new THREE.MeshBasicMaterial({ color: C[l.kind], transparent: true, opacity: 0.5, depthWrite: false }));
      b.position.copy(p); b.userData.pulse = true; lightGroup.add(b);
      const sp = label(l.text, 34, '#fff', l.kind === 'put' ? 'rgba(47,191,74,.95)' : l.kind === 'pick' ? 'rgba(242,166,0,.95)' : 'rgba(214,69,69,.95)', 384); sp.position.set(p.x, p.y + 0.3, p.z); sp.scale.multiplyScalar(0.55); lightGroup.add(sp);
    });
  }
  /* pick route: a floor line through the stops in order, with numbered markers */
  /* the spot in the aisle in front of a tray, and walking paths that go round the island ends (no walking through racks) */
  const accessPt = tk => { const l = parseLoc(tk), p = slotPos(l.r, l.s, l.st, l.t); return [AISLE_X[rackFrame(l.r).aisle], p.z]; };
  const START = { door: [ISL, DOOR_Z - 0.3], door2: [ISL, -DOOR_Z + 0.3], desk: [WALK_X, LINES[0].z - 1.2] };   /* desk = MH desk of line 1 */
  const len = pts => pts.reduce((s, p, i) => i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0, 0);
  const inEnd = p => Math.abs(p[1]) >= HALF - 0.01;
  function path(a, b){
    if (a[0] < -ROOM_W / 2) return [a, ...path([AISLE_X[0], a[1]], b)];   /* from the hall (MH desk): step into the store's outer aisle first */
    if (Math.abs(a[0] - b[0]) < 0.01 || (inEnd(a) && inEnd(b) && Math.sign(a[1]) === Math.sign(b[1]))) return [a, b];
    const via = e => [a, [a[0], e], [b[0], e], b];
    const p1 = via(END_Z), p2 = via(-END_Z);
    return len(p1) <= len(p2) ? p1 : p2;
  }
  const pathLen = (a, b) => len(path(a, b));
  function showRoute(pts, stops){
    if (!built) return;
    routeGroup.clear();
    if (pts.length > 1){
      const g = new THREE.BufferGeometry().setFromPoints(pts.map(([x, z]) => new THREE.Vector3(x, 0.02, z)));
      routeGroup.add(new THREE.Line(g, new THREE.LineDashedMaterial({ color: 0xF2A600, dashSize: 0.18, gapSize: 0.08 })).computeLineDistances());
    }
    stops.forEach((tk, i) => { const [x, z] = accessPt(tk); const sp = label(String(i + 1), 64, '#fff', 'rgba(242,166,0,.95)', 128); sp.scale.set(0.28, 0.28, 1); sp.position.set(x, 0.25, z); routeGroup.add(sp); });
  }
  function hideRoute(){ if (built) routeGroup.clear(); }

  /* ===== guide run: on every Scan IN / OUT an MH walks from the MH desk to that tray (IN = put, OUT = pick, Pick List = all stops in order),
     with running arrows on the floor, a blinking light on the rack and the tray, and a floating sign; the camera follows behind ===== */
  const GD = { a: null, group: null, marks: null, arrows: null, arrowS: [], hid: 0, walked: 0, px: 0, pz: 0, sign: null, follow: false, back: null, at: null, kind: 'put', fx: 1, fz: 0 };
  const GCOL = { put: 0x2FBF4A, pick: 0xF2A600, hold: 0xD64545 }, GCSS = { put: 'rgba(47,191,74,.95)', pick: 'rgba(242,166,0,.95)', hold: 'rgba(214,69,69,.95)' };
  const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);
  function gSign(text, kind){
    if (GD.sign){ GD.group.remove(GD.sign); GD.sign.material.map.dispose(); GD.sign = null; }
    if (!text) return;
    GD.sign = label(text, 36, '#fff', GCSS[kind], 768); GD.sign.scale.multiplyScalar(0.6); GD.group.add(GD.sign);
  }
  function gArrows(pts, kind){
    if (GD.arrows){ GD.group.remove(GD.arrows); GD.arrows = null; }
    GD.walked = 0; GD.hid = 0; GD.arrowS = []; if (!pts || pts.length < 2) return;
    const list = []; let acc = 0, next = 0.35;
    for (let i = 1; i < pts.length; i++){
      const [ax, az] = pts[i - 1], [bx, bz] = pts[i], d = Math.hypot(bx - ax, bz - az); if (d < 0.01) continue;
      while (next <= acc + d){ const k = (next - acc) / d; list.push({ x: ax + (bx - ax) * k, z: az + (bz - az) * k, yaw: yawTo(bx - ax, bz - az), s: next }); next += 0.42; }
      acc += d;
    }
    if (!list.length) return;
    const geo = GEO('chev', () => { const sh = new THREE.Shape(); sh.moveTo(0.13, 0); sh.lineTo(-0.03, 0.12); sh.lineTo(-0.1, 0.12); sh.lineTo(0.06, 0); sh.lineTo(-0.1, -0.12); sh.lineTo(-0.03, -0.12); sh.closePath(); const g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); return g; });
    const m = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide }), list.length);
    const c = new THREE.Color(GCOL[kind]);
    list.forEach((o, i) => { m.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(o.x, 0.035, o.z), new THREE.Quaternion().setFromAxisAngle(UP, o.yaw), new THREE.Vector3(1, 1, 1))); m.setColorAt(i, c); });
    m.frustumCulled = false; m.renderOrder = 2; GD.arrows = m; GD.arrowS = list.map(o => o.s); GD.base = c; GD.group.add(m);
  }
  function gMark(s, kind){
    const l = parseLoc(s.loc), p = slotPos(l.r, l.s, l.st, l.t), f = rackFrame(l.r), c = GCOL[kind];
    const B = (o) => new THREE.MeshBasicMaterial(Object.assign({ color: c, transparent: true, depthWrite: false }, o));
    const box = new THREE.Mesh(new THREE.BoxGeometry(TD + 0.08, TH + 0.07, TW + 0.08), B({ opacity: 0.5 })); box.position.copy(p); box.userData.pulse = true;
    const top = 2.02, beam = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, top - p.y, 12, 1, true), B({ opacity: 0.3 })); beam.position.set(p.x, (p.y + top) / 2, p.z);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), B({ opacity: 0.95 })); lamp.position.set(f.x, top, p.z); lamp.userData.pulse = true;
    const t = label(kind === 'hold' ? 'HOLD, do not pick' : kind === 'put' ? `Place pocket ${l.p}` : (l.p ? `Pick pocket ${l.p}` : `Pick ${s.n || 1} units`), 40, '#fff', GCSS[kind], 384);
    t.scale.multiplyScalar(0.5); t.position.set(p.x, p.y + 0.46, p.z);
    beam.visible = lamp.visible = false;   /* rack light only on the stop being walked to */
    s.mk = { box, t, p, beam, lamp }; GD.marks.add(box, beam, lamp, t);
  }
  function gDone(s, kind){
    const { box, t, p } = s.mk; box.userData.pulse = false; box.material.opacity = 0.8;
    GD.marks.remove(t); const n = label(kind === 'put' ? '✓ Placed' : '✓ Picked', 40, '#fff', GCSS[kind], 384); n.scale.multiplyScalar(0.5); n.position.set(p.x, p.y + 0.46, p.z); GD.marks.add(n); s.mk.t = n; s.mk.beam.visible = s.mk.lamp.visible = false;
  }
  function gEnd(){
    if (!GD.a) return;
    GD.group.remove(GD.a.R.root); GD.a = null; GD.marks.clear(); gArrows(null); gSign(null); GD.at = null;
    if (GD.follow && GD.back){ st.fly = { t0: performance.now(), p0: camera.position.clone(), q0: controls.target.clone(), p1: GD.back.p, q1: GD.back.q }; }
    GD.follow = false; GD.back = null;
  }
  function guide(kind, stops, opt){
    if (!built || !raf || !stops || !stops.length || st.walk) return;
    if (!GD.group){ GD.group = new THREE.Group(); GD.marks = new THREE.Group(); GD.group.add(GD.marks); scene.add(GD.group); }
    stops = stops.map(s => Object.assign({}, s, { tk: parseLoc(s.loc).tk }));
    const from = (opt && opt.from) || START.desk;
    let cur, pre = [], fresh = !GD.a;
    if (GD.a){   /* already walking: turn round from where they are, via the last corner passed */
      const act = GD.a.q[0], wp = act && act.k === 'walk' && act.pts[(act.i || 1) - 1];
      cur = wp || [GD.a.x, GD.a.z]; if (wp) pre = [[GD.a.x, GD.a.z]]; GD.a.q.length = 0;
    } else {
      const a = makeAgent('mh', { p: from, chain: [], face: yawTo(1, 0) }, { brain: () => {}, ghost: true, speed: 1.25 });
      agents.splice(agents.indexOf(a), 1); GD.group.add(a.R.root); GD.a = a; GD.px = a.x; GD.pz = a.z; cur = from;
      if (!GD.back) GD.back = { p: camera.position.clone(), q: controls.target.clone() };
    }
    const a = GD.a; GD.kind = kind; GD.follow = !(opt && opt.noFollow); GD.at = null; st.fly = null;
    GD.marks.clear(); stops.forEach(s => gMark(s, kind));
    a.R.tray.visible = kind === 'put'; a.arms = kind === 'put' ? 'carry' : 'idle';
    const n = stops.length;
    stops.forEach((s, i) => {
      const ap = accessPt(s.tk), leg = [...pre, ...path(cur, ap)].filter((q, j, A) => !j || !same(q, A[j - 1])); pre = [];
      const head = n > 1 ? `${i + 1}/${n} · ` : '', what = kind === 'put' ? `Place ${s.sn ? s.sn.slice(-5) + ' ' : ''}→ ` : kind === 'hold' ? 'HOLD · ' : `Pick ${s.n > 1 ? s.n + ' units ' : (s.sn ? s.sn.slice(-5) + ' ' : '')}← `;
      a.q.push({ k: 'call', fn: () => { if (fresh && !i && leg[1]){ const dx = leg[1][0] - leg[0][0], dz = leg[1][1] - leg[0][1], d = Math.hypot(dx, dz) || 1; GD.fx = dx / d; GD.fz = dz / d; } gArrows(leg, kind); gSign(head + what + locTxt(s.loc), kind); GD.at = null; s.mk.beam.visible = s.mk.lamp.visible = true; } }, { k: 'walk', pts: leg, speed: 1.25 });
      const f = rackFrame(parseLoc(s.tk).r);
      a.q.push({ k: 'call', fn: () => { gArrows(null); GD.at = s; } }, { k: 'face', yaw: yawTo(f.x - ap[0], 0) });
      if (kind === 'hold') a.q.push({ k: 'call', fn: () => gSign(`${s.sn || ''} On HOLD · do not pick`, 'hold') }, { k: 'wait', t: 2.8, arms: 'idle', look: 0.15 });
      else a.q.push({ k: 'wait', t: 2.2, arms: 'reach', look: 0.22 }, { k: 'call', fn: x => {
        gDone(s, kind);
        if (kind === 'put'){ x.R.tray.visible = false; x.arms = 'idle'; } else { x.R.tray.visible = true; x.arms = 'carry'; }
      } }, { k: 'wait', t: 0.7, look: 0 });
      cur = ap;
    });
    const home = path(from, cur).slice().reverse();
    a.q.push({ k: 'call', fn: () => { GD.at = null; gArrows(home, kind); gSign(kind === 'put' ? '✓ All placed · back to the MH desk' : kind === 'hold' ? 'Back to the MH desk · tell the supervisor' : '✓ All picked · send the units out', kind); } },
      { k: 'walk', pts: home, speed: 1.3 }, { k: 'call', fn: gEnd });
  }
  function gStep(dt, t){
    const a = GD.a; if (!a) return;
    stepAgent(a, dt, t);
    GD.walked += Math.hypot(a.x - GD.px, a.z - GD.pz); GD.px = a.x; GD.pz = a.z;
    const m = GD.arrows;
    if (m){
      const S = GD.arrowS, c = new THREE.Color();
      while (GD.hid < S.length && S[GD.hid] < GD.walked + 0.15){ m.setMatrixAt(GD.hid++, ZERO_M); m.instanceMatrix.needsUpdate = true; }
      for (let i = GD.hid; i < S.length; i++){ const w = Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * (S[i] - t * 2.2) / 2.1), 4); m.setColorAt(i, c.copy(GD.base).multiplyScalar(0.35 + 0.85 * w)); }
      m.instanceColor.needsUpdate = true;
    }
    if (GD.sign) GD.sign.position.set(a.x, 2.3, a.z);
    const pz = 0.5 + 0.5 * Math.sin(t * 7);
    GD.marks.children.forEach(o => { if (o.userData.pulse) o.material.opacity = 0.3 + 0.6 * pz; });
    if (GD.follow && !st.fly && !st.walk){
      const k = 1 - Math.exp(-dt * 2.4), P = new THREE.Vector3(), Q = new THREE.Vector3();
      const act = a.q[0], tg = act && act.k === 'walk' && act.pts[act.i || 1];   /* look along the path, not the body (no swing when they turn round) */
      const dx0 = tg ? tg[0] - a.x : Math.cos(a.yaw), dz0 = tg ? tg[1] - a.z : -Math.sin(a.yaw), d0 = Math.hypot(dx0, dz0) || 1;
      if (tg || !GD.at){ GD.fx = lerp(GD.fx, dx0 / d0, Math.min(1, dt * 1.6)); GD.fz = lerp(GD.fz, dz0 / d0, Math.min(1, dt * 1.6)); }
      const L = Math.hypot(GD.fx, GD.fz) || 1, fx = GD.fx / L, fz = GD.fz / L;
      if (GD.at){ const p = GD.at.mk.p, dx = Math.sign(accessPt(GD.at.tk)[0] - rackFrame(parseLoc(GD.at.tk).r).x) || 1; const sz = p.z > 0 ? -1 : 1; P.set(p.x + dx * 1.3, p.y + 1.25, p.z + sz * 1.75); Q.set(p.x, p.y + 0.1, p.z); }
      else { P.set(a.x - fx * 2.7, 2.55, a.z - fz * 2.7); Q.set(a.x + fx * 1.3, 0.75, a.z + fz * 1.3); }
      camera.position.lerp(P, k); controls.target.lerp(Q, k);
    }
  }
  /* walk mode: eye height 1.6 m, WASD / arrows, drag to look around */
  function walkStart(){
    if (!built) return;
    st.fly = null; controls.enabled = false;
    camera.position.set(ISL, 1.6, DOOR_Z - 0.4);
    st.walk = { yaw: 0, pitch: -0.08, keys: new Set(), drag: null };
    $('walkHud').hidden = false; $('walkBtn').setAttribute('aria-pressed', 'true');
    const c = $('stageCanvas');
    st.walk.down = e => { st.walk.drag = { x: e.clientX, y: e.clientY }; c.setPointerCapture(e.pointerId); };
    st.walk.move = e => { const d = st.walk && st.walk.drag; if (!d) return; st.walk.yaw -= (e.clientX - d.x) * 0.005; st.walk.pitch = Math.max(-1.2, Math.min(1.2, st.walk.pitch - (e.clientY - d.y) * 0.005)); d.x = e.clientX; d.y = e.clientY; };
    st.walk.up = () => { if (st.walk) st.walk.drag = null; };
    st.walk.kd = e => { if (e.target.closest('input, textarea, select')) return; if (e.key === 'Escape'){ walkStop(); return; } const k = e.key.toLowerCase(); if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)){ st.walk.keys.add(k); e.preventDefault(); } };
    st.walk.ku = e => st.walk && st.walk.keys.delete(e.key.toLowerCase());
    c.addEventListener('pointerdown', st.walk.down); c.addEventListener('pointermove', st.walk.move); c.addEventListener('pointerup', st.walk.up);
    window.addEventListener('keydown', st.walk.kd); window.addEventListener('keyup', st.walk.ku);
  }
  function walkStep(dt){
    const w = st.walk, k = w.keys, sp = (k.has('shift') ? 2.6 : 1.3) * dt;
    const fwd = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    const side = (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0), turn = (k.has('arrowleft') ? 1 : 0) - (k.has('arrowright') ? 1 : 0);
    w.yaw += turn * dt * 1.6;
    const dx = -Math.sin(w.yaw) * fwd + Math.cos(w.yaw) * side, dz = -Math.cos(w.yaw) * fwd - Math.sin(w.yaw) * side;
    /* stay inside the room and out of the two islands */
    const nx = Math.max(HALL_X0 + 0.3, Math.min(HALL_X1 - 0.3, camera.position.x + dx * sp));
    const nz = Math.max(-DOOR_Z + 0.3, Math.min(DOOR_Z - 0.3, camera.position.z + dz * sp));
    const blocked = (x, z) => (Math.abs(z) < HALF + 0.15 && [-ISL, ISL].some(c => Math.abs(x - c) < DEPTH + 0.2))
      || LINES.some(l => Math.abs(z - l.z) < 1.3 && x > LINE_X0 - 0.3 && x < DESK_X + 0.65);
    if (!blocked(nx, nz)){ camera.position.x = nx; camera.position.z = nz; }
    else if (!blocked(nx, camera.position.z)) camera.position.x = nx;
    else if (!blocked(camera.position.x, nz)) camera.position.z = nz;
    camera.position.y = 1.6;
    const t = new THREE.Vector3(camera.position.x - Math.sin(w.yaw) * Math.cos(w.pitch), 1.6 + Math.sin(w.pitch), camera.position.z - Math.cos(w.yaw) * Math.cos(w.pitch));
    camera.lookAt(t);
  }
  function walkStop(){
    if (!st.walk) return;
    const c = $('stageCanvas'), w = st.walk;
    c.removeEventListener('pointerdown', w.down); c.removeEventListener('pointermove', w.move); c.removeEventListener('pointerup', w.up);
    window.removeEventListener('keydown', w.kd); window.removeEventListener('keyup', w.ku);
    st.walk = null; controls.enabled = true;
    $('walkHud').hidden = true; $('walkBtn').setAttribute('aria-pressed', 'false');
    go('home');
  }
  function setPeople(on){ st.people = on; localStorage.setItem('mrbPeopleV1', on ? '1' : '0'); $('peopleBtn').setAttribute('aria-pressed', String(on)); if (built){ peopleGroup.visible = on; update(); } }
  function setSpin(on){ st.spin = on; if (built) controls.autoRotate = on; $('spinBtn').setAttribute('aria-pressed', String(on)); }
  function setAmb(on){ st.amb = on; localStorage.setItem('mrbAmbV1', on ? '1' : '0'); $('ambBtn').setAttribute('aria-pressed', String(on)); applyShiftLight(); update(); }
  return { ready: () => built, start, stop, update, flyTo, go, setMatch, setLights, showRoute, hideRoute, accessPt, START, path, pathLen,
    walkStart, walkStop, walking: () => !!st.walk, guide, guiding: () => !!GD.a,  setPeople, people: () => st.people,
    crowd: () => agents.map(a => ({ q: a.q.slice(0, 3).map(x => x.k + (x.pts ? JSON.stringify(x.pts.map(p => p.map(v => +v.toFixed(2)))) + '@' + x.i : '') + (x.t != null ? ':' + x.t.toFixed(1) : '')).join(' > '), w: +a.w.toFixed(2), kind: a.kind, x: +a.x.toFixed(2), z: +a.z.toFixed(2), sit: +a.sit.toFixed(2), act: a.q[0] ? a.q[0].k : '', cart: !!a.cartOn })), setSpin, spinning: () => st.spin, setAmb, amb: () => st.amb, applyShiftLight, applyTheme, resize,
    snapshot: () => { if (!built) return ''; renderer.render(scene, camera); return renderer.domElement.toDataURL('image/png'); },
    reset: () => { if (built){ setMatch([]); go('home'); } }, controls: () => controls };
})();
$('ambBtn').setAttribute('aria-pressed', String(S3.amb()));
$('modeSeg').addEventListener('change', () => S3.update());
const setMode = m => { setSeg('modeSeg', m); if (tab !== '3d' && tab !== 'overview') setTab('3d'); S3.update(); };
$('viewHomeBtn').addEventListener('click', () => S3.go('home'));
$('viewStoreBtn').addEventListener('click', () => S3.go('store'));
$('viewLinesBtn').addEventListener('click', () => S3.go('lines'));
$('peopleBtn').setAttribute('aria-pressed', String(S3.people()));
$('peopleBtn').addEventListener('click', () => S3.setPeople(!S3.people()));
$('viewAisleBtn').addEventListener('click', () => S3.go('aisle'));
$('viewRacksBtn').addEventListener('click', () => S3.go('racks'));
$('viewTopBtn').addEventListener('click', () => S3.go('top'));
$('viewLabBtn').addEventListener('click', () => S3.go('lab'));
/* HSA Resonance Lab: the lab in the 3D is a picture only; the real trays live in the Resonance Store web (own server, default port 8081) */
const resUrl = () => localStorage.getItem('mrbResUrlV1') || 'http://localhost:8081/';
function labPop(e){
  const p = $('labPop'), r = $('stage').getBoundingClientRect();
  $('labUrl').value = resUrl(); $('labOpen').href = resUrl();
  p.hidden = false;
  const x = Math.min(e.clientX - r.left + 12, r.width - p.offsetWidth - 10), y = Math.min(e.clientY - r.top + 12, r.height - p.offsetHeight - 10);
  p.style.left = `${Math.max(10, x)}px`; p.style.top = `${Math.max(10, y)}px`;
}
$('labPopX').addEventListener('click', () => { $('labPop').hidden = true; });
$('labUrl').addEventListener('change', e => {
  let v = e.target.value.trim(); if (v && !/^https?:\/\//i.test(v)) v = 'http://' + v;
  if (v) localStorage.setItem('mrbResUrlV1', v); else localStorage.removeItem('mrbResUrlV1');
  e.target.value = resUrl(); $('labOpen').href = resUrl();
});
$('spinBtn').addEventListener('click', () => S3.setSpin(!S3.spinning()));
$('ambBtn').addEventListener('click', () => S3.setAmb(!S3.amb()));
$('walkBtn').addEventListener('click', () => S3.walking() ? S3.walkStop() : S3.walkStart());
$('walkExit').addEventListener('click', () => S3.walkStop());
$('rack3dSummary').addEventListener('click', e => { const b = e.target.closest('[data-flyshelf]'); if (b) S3.flyTo(`${b.dataset.flyshelf}-4-1`); });

/* ===================== FLY SEARCH (search → fly the camera to the trays) ===================== */
let flyHits = [];
function flySearch(raw, via){
  const q = String(raw || '').trim().toUpperCase(); if (!q){ clearFly(); return; }
  kzFindStart();
  let hits = [], title = '';
  const shelf = /^(?:แร็ค\s*)?(\d{1,2})\s*([ABC])?$/.exec(q.replace(/^R/, ''));
  if (shelf && +shelf[1] >= 1 && +shelf[1] <= RACKS){
    const sk = shelf[2] ? `${shelf[1]}${shelf[2]}` : null;
    hits = wip().filter(u => { const l = parseLoc(u.loc); return l && l.r === +shelf[1] && (!sk || l.sk === sk); });
    title = sk ? `Shelf ${sk}` : `Rack ${shelf[1]}`;
    if (tab !== '3d' && tab !== 'overview') setTab('3d');
    setTimeout(() => { S3.flyTo(`${sk || shelf[1] + 'B'}-4-1`); S3.setMatch([...new Set(hits.map(u => parseLoc(u.loc).tk))]); }, 60);
  } else {
    hits = wip().filter(u => unitText(u).includes(q)).sort((a, b) => (a.sn === q ? -1 : 0) - (b.sn === q ? -1 : 0) || Date.parse(a.inAt) - Date.parse(b.inAt));
    title = `"${q}"`;
    if (hits.length){
      if (tab !== '3d' && tab !== 'overview') setTab('3d');
      setTimeout(() => { S3.flyTo(hits[0].loc); S3.setMatch([...new Set(hits.map(u => parseLoc(u.loc).tk))]); }, 60);
    }
  }
  flyHits = hits;
  $('flyClear').hidden = false;
  const box = $('flyResults'); box.hidden = false;
  if (!hits.length){
    const gone = db.units[cleanSn(q)];
    box.innerHTML = gone && gone.outAt ? `<b>${esc(gone.sn)} Left MRB</b><small>${esc(DEST_TXT[gone.outTo] || gone.outTo)} · ${fmtT(gone.outAt)}</small>` : `<b>Not found ${esc(title)} In store</b>`;
    if (via !== 'refresh') { kz.miss.push({ t: Date.now(), note: q }); kzSave(); }
    return;
  }
  kzFindDone(via || 'search');
  box.innerHTML = `<b>Found ${hits.length} units · ${esc(title)}</b>` + hits.slice(0, 8).map(u => `<button type="button" data-flysn="${esc(u.sn)}"><span class="mono">${esc(u.sn)}</span><span>${esc(locTxt(u.loc, true))}</span><small>${esc(u.product)} · ${ageTxt(u)}${isHeld(u.sn) ? ' · HOLD' : ''}</small></button>`).join('') + (hits.length > 8 ? `<small>… $ more{hits.length - 8} units</small>` : '');
}
function clearFly(){ flyHits = []; $('flyResults').hidden = true; $('flyClear').hidden = true; S3.setMatch([]); }
function refreshFlyList(){ $('flyList').innerHTML = [...SHELF_KEYS, ...wip().slice(0, 1500).map(u => u.sn)].map(v => `<option value="${esc(v)}">`).join(''); }
$('flyForm').addEventListener('submit', e => { e.preventDefault(); flySearch($('flyBox').value, 'search'); });
$('flyBox').addEventListener('focus', kzFindStart);
$('flyClear').addEventListener('click', () => { $('flyBox').value = ''; clearFly(); });
$('flyResults').addEventListener('click', e => { const b = e.target.closest('[data-flysn]'); if (!b) return; const u = db.units[b.dataset.flysn]; if (u){ S3.flyTo(u.loc); openUnit(u.sn); } });

/* ===================== PICK LIST (take work out along the shortest walk) ===================== */
const pick = { open: false, done: new Set(), stops: null };
function pickUnits(){
  const mode = segVal('pickSeg'), q = $('pickInput').value.trim();
  const w = wip();
  if (mode === 'waiting') return w.filter(u => u.dest);
  if (mode === 'dest'){ const d = DESTS.find(x => x.toUpperCase() === q.toUpperCase() || DEST_TXT[x].toUpperCase() === q.toUpperCase()) || q; return q ? w.filter(u => u.dest === d) : []; }
  const want = q.toUpperCase().split(/[,\s]+/).map(cleanSn).filter(Boolean);
  return w.filter(u => want.includes(u.sn));
}
function fillPickList(){
  const mode = segVal('pickSeg');
  $('pickInput').hidden = mode === 'waiting';
  $('pickInput').placeholder = mode === 'dest' ? 'Destination: Drive area / Return TD / Scrap' : 'Serial (several, comma separated)';
  $('pickList').innerHTML = (mode === 'dest' ? DESTS : wip().map(u => u.sn).slice(0, 1500)).map(v => `<option value="${esc(v)}">`).join('');
}
function openPick(){
  if (tab !== '3d' && tab !== 'overview') setTab('3d');
  pick.open = true; $('pickPanel').hidden = false;
  clearFly(); fillPickList(); renderPick();
  $('stagePanel').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function closePick(){ pick.open = false; $('pickPanel').hidden = true; pick.done.clear(); pick.stops = null; S3.hideRoute(); S3.setMatch([]); syncLights(); }
function renderPick(){
  if (!pick.open) return;
  const units = pickUnits();
  [...pick.done].forEach(sn => { if (!units.some(u => u.sn === sn)) pick.done.delete(sn); });
  if (!units.length){
    $('pickItems').innerHTML = `<div class="empty-ins"><b>${segVal('pickSeg') === 'waiting' ? 'No units waiting for Scan OUT' : 'Choose the units to pick'}</b><span>All waiting OUT = every dispositioned unit · or choose by destination / serial</span></div>`;
    $('pickSum').textContent = ''; $('pickDone').disabled = true; pick.stops = null; S3.hideRoute(); syncLights(); return;
  }
  const byTk = new Map(); units.forEach(u => { const tk = parseLoc(u.loc).tk; (byTk.get(tk) || byTk.set(tk, []).get(tk)).push(u); });
  const start = S3.START[$('pickFrom').value] || S3.START.door, d2 = S3.pathLen;
  let left = [...byTk.keys()], cur = start, order = [], pts = [start];
  const oldest = tk => Math.min(...byTk.get(tk).map(u => Date.parse(u.inAt)));
  if (segVal('pickSort') === 'fifo') order = left.sort((a, b) => oldest(a) - oldest(b));
  else while (left.length){ const n = left.reduce((b, k) => !b || d2(cur, S3.accessPt(k)) < d2(cur, S3.accessPt(b)) ? k : b, null); order.push(n); cur = S3.accessPt(n); left = left.filter(k => k !== n); }
  let dist = 0;
  order.forEach(tk => { const a = pts[pts.length - 1], b = S3.accessPt(tk); dist += d2(a, b); pts.push(...S3.path(a, b).slice(1)); });
  pick.stops = order.map((tk, i) => ({ tk, i, units: byTk.get(tk) }));
  $('pickItems').innerHTML = pick.stops.map(s => `<div class="pk-stop"><div class="pk-stop-h"><span class="pk-n">${s.i + 1}</span><b>${esc(locTxt(s.tk))}</b><button type="button" class="pk-fly" data-pkfly="${s.tk}" title="View in 3D">View</button></div>
    ${s.units.sort((a, b) => ORDER.get(a.loc) - ORDER.get(b.loc)).map(u => { const held = isHeld(u.sn); return `<label class="pk-item ${pick.done.has(u.sn) ? 'done' : ''}${held ? ' held' : ''}"><input type="checkbox" data-pksn="${esc(u.sn)}" ${pick.done.has(u.sn) ? 'checked' : ''} ${held ? 'disabled' : ''}/>
      <span><b class="mono">${esc(u.sn)}</b>${held ? ' <span class="hold-tag">' + ic('lock') + ' HOLD</span>' : ''} · Pocket ${parseLoc(u.loc).p}<small>${esc(u.product)} · ${esc(u.dest ? DEST_TXT[u.dest] : 'Not decided')}${held ? ' · do not pick until the Hold is released' : ''}</small></span>
      <span class="age-pill ag${ageBand(ageH(u))}">${ageTxt(u)}</span></label>`; }).join('')}</div>`).join('');
  const n = pick.done.size;
  $('pickSum').textContent = `${order.length} stops · ${units.length} units · walk about ${dist.toFixed(1)} m${n ? ` · ticked ${n}` : ''}`;
  $('pickDone').disabled = !n; $('pickDone').textContent = n ? `Scan OUT ticked (${n})` : 'Scan OUT ticked';
  S3.showRoute(pts, order); S3.setMatch(order);
  syncLights();
}
function pickCheckout(){
  const sns = [...pick.done]; if (!sns.length) return;
  const held = sns.filter(isHeld); if (held.length){ holdBlock(held[0], 'Picked out'); held.forEach(sn => pick.done.delete(sn)); renderPick(); return; }
  const noDest = sns.filter(sn => !db.units[sn].dest);
  if (noDest.length){ toast('No Disposition yet', `${noDest.slice(0, 4).join(', ')} · set a destination before Scan OUT`, 'warn'); return; }
  if (!needWrite() || !needEditor()) return;
  if (!confirm(`Scan OUT ${sns.length} units to their decided destinations?\n(Undo is possible)`)) return;
  commit(`Pick List Scan OUT ${sns.length} units`, sns, () => sns.forEach(sn => { const u = db.units[sn]; u.outAt = now(); u.outBy = editor(); u.outTo = u.dest; }));
  sns.forEach(sn => { addLog('out', sn, { loc: db.units[sn].loc, to: db.units[sn].dest, info: 'Pick List' }); outState.recent.unshift({ sn, t: db.units[sn].outAt }); });
  pick.done.clear(); refresh(); renderPick();
  toast('Scanned OUT', `${sns.length} units · press Undo if wrong`);
}
$('pickBtn').addEventListener('click', openPick);
$('pickClose').addEventListener('click', closePick);
$('pickSeg').addEventListener('change', () => { $('pickInput').value = ''; fillPickList(); renderPick(); });
$('pickSort').addEventListener('change', renderPick);
$('pickFrom').addEventListener('change', renderPick);
$('pickInput').addEventListener('input', renderPick);
$('pickDone').addEventListener('click', pickCheckout);
$('pickGuide').addEventListener('click', () => { if (!pick.stops || !pick.stops.length){ toast('No pick stops yet', 'Choose units in Pick List first, then press "Lead the way"', 'warn'); return; } S3.guide('pick', pick.stops.map(st => ({ loc: st.tk, n: st.units.length })), { from: S3.START[$('pickFrom').value] || S3.START.door }); });
$('pickItems').addEventListener('change', e => { const c = e.target.closest('[data-pksn]'); if (!c) return; c.checked ? pick.done.add(c.dataset.pksn) : pick.done.delete(c.dataset.pksn); renderPick(); });
$('pickItems').addEventListener('click', e => { const b = e.target.closest('[data-pkfly]'); if (b) S3.flyTo(b.dataset.pkfly); });

/* ===================== TV / KIOSK MODE (Andon) ===================== */
const kiosk = { on: false, prevTab: '3d', clock: 0, tour: 0, idx: 0 };
function enterKiosk(){
  if (!window.THREE){ toast('3D is not ready', '', 'info'); return; }
  if (S3.walking()) S3.walkStop();
  kiosk.on = true; kiosk.prevTab = tab;
  if (tab !== '3d') setTab('3d');
  tmLive(); clearFly();
  document.body.classList.add('kiosk'); $('kioskHud').hidden = false;
  try { const p = document.documentElement.requestFullscreen && document.documentElement.requestFullscreen(); if (p && p.catch) p.catch(() => {}); } catch {}
  S3.go('home'); S3.setSpin(true);
  renderKiosk(); kioskClock();
  kiosk.clock = setInterval(kioskClock, 1000);
  kiosk.tour = setInterval(kioskTour, 9000);
  setTimeout(S3.resize, 80);
}
function exitKiosk(){
  if (!kiosk.on) return;
  kiosk.on = false;
  clearInterval(kiosk.clock); clearInterval(kiosk.tour);
  document.body.classList.remove('kiosk'); $('kioskHud').hidden = true; $('kFocus').hidden = true;
  if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  S3.setSpin(false); S3.go('home');
  setTab(kiosk.prevTab);
  setTimeout(S3.resize, 60);
}
function kioskClock(){
  const d = new Date(), s = shiftInfo(d);
  $('kClock').textContent = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  $('kShift').textContent = `${d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })} · ${fyww(d).fy} ${fyww(d).ww}${s ? ` · Shift ${s.crew} ${s.isDay ? 'Day' : 'Night'}` : ''}`;
}
/* every other tick fly to the next shelf holding the oldest work and show its card, then back to the slow orbit */
function kioskTour(){
  if (!kiosk.on) return;
  const shelves = SHELF_KEYS.map(sk => { const us = shelfUnits(sk); return { sk, us, o: us.length ? Math.max(...us.map(u => ageH(u))) : 0 }; }).filter(x => x.us.length).sort((a, b) => b.o - a.o).slice(0, 6);
  kiosk.idx++;
  if (kiosk.idx % 2 === 1 && shelves.length){
    const z = shelves[Math.floor(kiosk.idx / 2) % shelves.length], over = z.us.filter(u => ageH(u) > SLA_H).length;
    S3.setSpin(false); S3.flyTo(`${z.sk}-4-1`);
    $('kFocus').innerHTML = `<span>Focus shelf</span><b>${z.sk} · ${shelfName(z.sk.slice(-1))}</b><div class="kf-num"><b>${z.us.length}</b>/${PER_SHELF} units ${over ? `<span class="badge over">Over 24 h ${over}</span>` : '<span class="badge normal">On time</span>'}</div><div class="bar"><span style="width:${Math.min(100, z.us.length / PER_SHELF * 100)}%"></span></div><small>Oldest ${hm(z.o)} · waiting Disposition ${z.us.filter(u => !u.dest).length}</small>`;
    $('kFocus').hidden = false;
  } else { $('kFocus').hidden = true; S3.setMatch([]); S3.go('home'); setTimeout(() => { if (kiosk.on) S3.setSpin(true); }, 1400); }
}
function renderKiosk(){
  if (!kiosk.on) return;
  const w = wip(), over = w.filter(u => ageH(u) > SLA_H), near = w.filter(u => ageBand(ageH(u)) === 2), oa = w.filter(u => agingDays(u) > OVER_AGING_D);
  const today = new Date().setHours(0, 0, 0, 0), outT = Object.values(db.units).filter(u => u.outAt && Date.parse(u.outAt) >= today).length;
  const k = (label, val, sub, cls) => `<div class="kk ${cls || ''}"><span>${label}</span><b>${val}</b><small>${sub}</small></div>`;
  $('kKpis').innerHTML = k('Total WIP', fmt(w.length), `${(w.length / CAPACITY * 100).toFixed(1)}% of ${fmt(CAPACITY)}`)
    + k('Pending', w.filter(u => !u.dest).length, 'Waiting Disposition', w.filter(u => !u.dest).length ? 'warn' : '')
    + k('Waiting OUT', w.filter(u => u.dest).length, 'Dispositioned')
    + k('Over 24 h', over.length, `Over Aging >7d ${oa.length}`, over.length ? 'bad' : '')
    + k('OUT today', outT, 'units');
  const worst = over.length ? 'red' : near.length || clashes.length ? 'yellow' : 'green';
  $('kAndon').innerHTML = `<div class="andon-tower" aria-label="Overall status ${worst}">${['red', 'yellow', 'green'].map(c => `<i class="${c} ${c === worst ? 'on' : ''}"></i>`).join('')}<span></span></div>
    <div class="andon-lamps">${Array.from({ length: RACKS }, (_, i) => { const us = w.filter(u => parseLoc(u.loc)?.r === i + 1), o = us.some(u => ageH(u) > SLA_H) ? 'red' : us.some(u => ageBand(ageH(u)) === 2) ? 'yellow' : 'green'; return `<div class="andon-lamp ${o}"><i></i><b>R${i + 1}</b><small>${us.length} units</small></div>`; }).join('')}</div>`;
  const recent = db.log.filter(e => e.a === 'in' || e.a === 'out').slice(-6).reverse().map(e => `${fmtTime(e.t)} ${e.a === 'in' ? 'Scan IN' : 'Scan OUT → ' + (DEST_TXT[e.to] || e.to || '')} ${e.sn} ${e.loc ? locTxt(e.loc, true) : ''}`);
  const items = [
    ...over.sort((a, b) => Date.parse(a.inAt) - Date.parse(b.inAt)).slice(0, 8).map(u => `<i class="bad">●</i> ${esc(u.sn)} Over 24 h (${ageTxt(u)}) ${esc(locTxt(u.loc, true))}`),
    ...near.slice(0, 4).map(u => `<i class="warn">●</i> ${esc(u.sn)} Near 24 h (${ageTxt(u)})`),
    ...clashes.map(c => `<i class="bad">●</i> Duplicate location ${esc(locTxt(c, true))}`),
    ...recent.map(t => `<i class="ok">●</i> ${esc(t)}`),
  ];
  if (!items.length) items.push('<i class="ok">●</i> MRB normal, no alerts');
  const html = items.map(t => `<span>${t}</span>`).join('');
  $('kTicker').innerHTML = html + html;
  $('kTicker').style.animationDuration = Math.max(20, items.length * 6) + 's';
}
$('kioskBtn').addEventListener('click', enterKiosk);
$('kioskExit').addEventListener('click', exitKiosk);
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && kiosk.on) exitKiosk(); });

/* ===================== SHIFT (crew rotation DDDDOONNNNOO, same as HSA Resonance) ===================== */
const SHIFT_PATTERN = 'DDDDOONNNNOO';
const SHIFT_BASE_DAY = Date.UTC(2026, 9, 4);
const SHIFT_BASE_IDX = { A: 7, B: 11, C: 3 };
function shiftInfo(d){
  d = d || new Date();
  const h = d.getHours(), isDay = h >= 6 && h < 18;
  const ref = new Date(d); if (h < 6) ref.setDate(ref.getDate() - 1);
  const dayIdx = Math.round((Date.UTC(ref.getFullYear(), ref.getMonth(), ref.getDate()) - SHIFT_BASE_DAY) / DAY);
  const want = isDay ? 'D' : 'N';
  for (const [crew, base] of Object.entries(SHIFT_BASE_IDX)){
    const i = ((base + dayIdx) % 12 + 12) % 12;
    if (SHIFT_PATTERN[i] === want) return { crew, isDay, n: i - (isDay ? 0 : 6) + 1 };
  }
  return null;
}
const shiftStartOf = ms => { const d = new Date(ms), h = d.getHours(); const s = new Date(d); s.setMinutes(0, 0, 0); if (h >= 6 && h < 18) s.setHours(6); else if (h >= 18) s.setHours(18); else { s.setDate(s.getDate() - 1); s.setHours(18); } return s.getTime(); };
const dayStartOf = ms => new Date(ms).setHours(0, 0, 0, 0);
function renderShift(){
  const s = shiftInfo(), w = fyww(Date.now());
  S3.applyShiftLight();
  const sun = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>';
  const moon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  const cal = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>';
  $('shiftChip').className = `ss-item ${s ? (s.isDay ? 'ss-day' : 'ss-night') : ''}`;
  $('shiftChip').innerHTML = s ? `<span class="ss-ic">${s.isDay ? sun : moon}</span><span class="ss-tx"><small>${s.isDay ? 'Day shift' : 'Night shift'} · ${s.isDay ? '06:00–18:00' : '18:00–06:00'}</small><b>Shift ${s.crew} <em>Day ${s.n}/4</em></b></span>` : `<span class="ss-ic">${sun}</span><span class="ss-tx"><small>Shift</small><b>-</b></span>`;
  $('fyChip').innerHTML = `<span class="ss-ic">${cal}</span><span class="ss-tx"><small>Fiscal week</small><b>${w.fy} · ${w.ww}</b></span>`;
}

/* ===================== INSIGHTS: SHIFT HANDOVER ===================== */
function handoverData(){
  const off = +segVal('hoSeg') || 0, start = shiftStartOf(Date.now()) - off * DAY / 2, end = start + DAY / 2;
  const s = shiftInfo(new Date(start + 36e5)), all = Object.values(db.units), inWin = t => t && Date.parse(t) >= start && Date.parse(t) < end;
  const ins = all.filter(u => inWin(u.inAt)), outs = all.filter(u => inWin(u.outAt)), dispos = all.filter(u => inWin(u.dispoAt));
  const w = wip(), over = w.filter(u => ageH(u) > SLA_H).sort((a, b) => Date.parse(a.inAt) - Date.parse(b.inAt)), oa = w.filter(u => agingDays(u) > OVER_AGING_D);
  const holds = Object.entries(holdData).filter(([sn]) => db.units[sn] && !db.units[sn].outAt);
  const byDest = d => outs.filter(u => u.outTo === d).length;
  return { start, end, s, ins, outs, dispos, w, over, oa, holds, byDest, pending: w.filter(u => !u.dest).length };
}
function handoverText(h){
  const when = new Date(h.start).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const L = [
    'HSA MRB STORAGE · Shift Handover report',
    `${h.s ? `Shift ${h.s.crew} · ${h.s.isDay ? 'Day 06:00–18:00' : 'Night 18:00–06:00'}` : ''} · ${when} · ${fyww(h.start).fy} ${fyww(h.start).ww}`,
    `Handed over by: ${editor() || '-'}`,
    '',
    `- Scan IN: ${h.ins.length} units`,
    `- Dispositioned: ${h.dispos.length} units`,
    `- Scan OUT: ${h.outs.length} units (Drive ${h.byDest('Drive area')} · Return TD ${h.byDest('Return TD')} · Scrap ${h.byDest('Scrap')})`,
    '',
    `MRB status now: ${fmt(h.w.length)} units · waiting Disposition ${h.pending} · waiting Scan OUT ${h.w.length - h.pending}`,
    h.over.length ? `[!] Over 24 h: ${h.over.length} units (${h.over.slice(0, 6).map(u => `${u.sn} ${ageTxt(u)}`).join(', ')}${h.over.length > 6 ? ' …' : ''})` : '[OK] No units over 24 h',
    h.oa.length ? `[!] Over Aging >7 days: ${h.oa.length} units` : '',
    h.holds.length ? `[HOLD] Units on Hold: ${h.holds.map(([sn, x]) => `${sn} (${x.reason})`).join(', ')}` : '',
    clashes.length ? `[!] Duplicate location: ${clashes.map(c => locTxt(c, true)).join(', ')}` : '',
  ];
  return L.filter((x, i) => x !== '' || (L[i - 1] !== '' && i)).join('\n').trim();
}
function renderHandover(){
  const h = handoverData();
  const tile = (label, n, q, cls) => `<div class="ho-tile ${cls || ''}"><span>${label}</span><b>${n}</b><small>${q}</small></div>`;
  $('hoBody').innerHTML = `
    <div class="ho-shift">${h.s ? `<b>Shift ${h.s.crew}</b> ${h.s.isDay ? ic('sun') + ' Day' : ic('moon') + ' Night'}` : ''} <span>${fmtStamp(new Date(h.start).toISOString())} – ${new Date(Math.min(h.end, Date.now())).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}${+segVal('hoSeg') ? '' : ' (so far)'}</span></div>
    <div class="ho-tiles">${tile('Scan IN', h.ins.length, 'units', 'in')}${tile('Disposition', h.dispos.length, 'units', 'mv')}${tile('Scan OUT', h.outs.length, `Drive ${h.byDest('Drive area')} · Ret ${h.byDest('Return TD')} · Scrap ${h.byDest('Scrap')}`, 'out')}${tile('in MRB', h.w.length, `Waiting decision ${h.pending}`)}</div>
    <div class="ho-line">${h.over.length ? `<span class="badge over">Over 24 h</span> ${h.over.length} units: ${h.over.slice(0, 5).map(u => esc(`${u.sn} (${ageTxt(u)})`)).join(', ')}${h.over.length > 5 ? ' …' : ''}` : '<span class="badge normal">OK</span> No units over 24 h'}</div>
    ${h.oa.length ? `<div class="ho-line"><span class="days-badge days-danger">&gt;7 days</span> Over Aging ${h.oa.length} units</div>` : ''}
    ${h.holds.length ? `<div class="ho-line">${ic('lock')} Hold <b>${h.holds.length}</b> units: ${h.holds.slice(0, 6).map(([sn, x]) => esc(`${sn} (${x.reason})`)).join(', ')}${h.holds.length > 6 ? `<details class="ho-more"><summary>+${h.holds.length - 6} more units</summary>${h.holds.slice(6).map(([sn, x]) => esc(`${sn} (${x.reason})`)).join(', ')}</details>` : ''}</div>` : ''}`;
}
function handoverPNG(){
  const text = handoverText(handoverData()).split('\n');
  const c = document.createElement('canvas'), sc = 2, Wd = 860, lh = 30, Ht = 120 + text.length * lh;
  c.width = Wd * sc; c.height = Ht * sc;
  const g = c.getContext('2d'); g.scale(sc, sc);
  const font = '"IBM Plex Sans Thai","Leelawadee UI","Segoe UI",Tahoma,sans-serif';
  g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, Wd, Ht);
  g.fillStyle = '#111814'; g.fillRect(0, 0, Wd, 74);
  g.fillStyle = '#6EBE49'; g.fillRect(0, 74, Wd, 5);
  g.fillStyle = '#FFFFFF'; g.font = `700 26px ${font}`; g.fillText('HSA MRB STORAGE · Shift Handover', 28, 46);
  g.fillStyle = '#93A19A'; g.font = `500 14px ${font}`; g.textAlign = 'right'; g.fillText(fmtStamp(new Date().toISOString()), Wd - 28, 46); g.textAlign = 'left';
  text.slice(1).forEach((line, i) => {
    g.fillStyle = line.startsWith('[!] Over 24') ? '#AE2B2B' : line.startsWith('[!]') ? '#8F6200' : '#111814';
    g.font = `${i < 2 ? 600 : 500} ${i === 0 ? 19 : 17}px ${font}`;
    let s = line; while (g.measureText(s).width > Wd - 56 && s.length > 10) s = s.slice(0, -2);
    g.fillText(s === line ? s : s + '…', 28, 112 + i * lh);
  });
  const a = document.createElement('a'); a.href = c.toDataURL('image/png'); a.download = `mrb_handover_${stamp()}.png`;
  document.body.appendChild(a); a.click(); a.remove();
  toast('Image saved', 'Attach this image in the Teams chat');
}
$('hoSeg').addEventListener('change', renderHandover);
$('hoCopy').addEventListener('click', async () => { const ok = await copyText(handoverText(handoverData())); toast(ok ? 'Shift handover report copied' : 'Cannot copy', ok ? 'Paste it into the chat' : '', ok ? 'success' : 'error'); });
$('hoTeams').addEventListener('click', async () => {
  await copyText(handoverText(handoverData()));
  const link = db.lists.teams || 'https://teams.microsoft.com/';
  window.open(link, '_blank', 'noopener');
  toast('Copied · opening Teams', db.lists.teams ? 'Paste (Ctrl+V) in the team chat' : 'Team chat link not set · ⋯ → List settings', db.lists.teams ? 'success' : 'warn');
});
$('hoPng').addEventListener('click', handoverPNG);

/* ===================== INSIGHTS: FORECAST (WIP trend + 7-day projection) ===================== */
function forecastData(){
  const all = Object.values(db.units), first = Math.min(...all.map(u => Date.parse(u.inAt)).filter(Boolean));
  const start = Math.max(Date.now() - 14 * DAY, isFinite(first) ? first : Date.now());
  const win = (Date.now() - start) / DAY;
  if (!all.length || win < 1) return { ready: false, start: isFinite(first) ? first : Date.now() };
  const pts = []; for (let t = start; t <= Date.now(); t += DAY / 4) pts.push([t, unitsAt(t).length]); pts.push([Date.now(), wip().length]);
  const ins = all.filter(u => Date.parse(u.inAt) >= start).length / win, outs = all.filter(u => u.outAt && Date.parse(u.outAt) >= start).length / win, net = ins - outs;
  const done = all.filter(u => u.outAt && Date.parse(u.outAt) >= start), avgH = done.length ? done.reduce((s, u) => s + ageH(u), 0) / done.length : null;
  const onTime = done.length ? Math.round(done.filter(u => ageH(u) <= SLA_H).length / done.length * 100) : null;
  const days = net > 0.05 ? (CAPACITY - wip().length) / net : Infinity;
  /* shelves filling fastest: net units added in the last 7 days */
  const d7 = Date.now() - 7 * DAY;
  const soon = SHELF_KEYS.map(sk => { const n = shelfUnits(sk).length, add = all.filter(u => parseLoc(u.loc)?.sk === sk && Date.parse(u.inAt) >= d7).length, rem = all.filter(u => parseLoc(u.loc)?.sk === sk && u.outAt && Date.parse(u.outAt) >= d7).length, rate = (add - rem) / 7; return { sk, n, rate, days: rate > 0.05 ? (PER_SHELF - n) / rate : Infinity }; })
    .filter(x => isFinite(x.days)).sort((a, b) => a.days - b.days);
  return { ready: true, start, win, pts, ins, outs, net, days, avgH, onTime, soon };
}
const daysTxt = d => !isFinite(d) ? 'Not full' : d < 1 ? 'Within today' : `~${Math.round(d)} days`;
function lineChartSVG(lines){
  const Wd = 560, Ht = 190, L = 40, R = 12, Tp = 12, B = 26;
  const xs = lines.flatMap(l => l.pts.map(p => p[0])), x0 = Math.min(...xs), x1 = Math.max(...xs);
  const ym = Math.max(10, Math.max(...lines.flatMap(l => l.pts.map(p => p[1])))) * 1.12;
  const X = x => L + (x - x0) / ((x1 - x0) || 1) * (Wd - L - R), Y = y => Tp + (1 - y / ym) * (Ht - Tp - B);
  const grid = [0, .25, .5, .75, 1].map(f => { const y = ym * f; return `<line x1="${L}" x2="${Wd - R}" y1="${Y(y)}" y2="${Y(y)}" class="gl"/><text x="${L - 6}" y="${Y(y) + 4}" text-anchor="end">${Math.round(y)}</text>`; }).join('');
  const dl = t => new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  const xl = [x0, (x0 + x1) / 2, x1].map((t, i) => `<text x="${X(t)}" y="${Ht - 6}" text-anchor="${['start', 'middle', 'end'][i]}">${dl(t)}</text>`).join('');
  const paths = lines.map(l => `<path d="${l.pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('')}" fill="none" stroke="${l.color}" stroke-width="2" ${l.dash ? 'stroke-dasharray="5 5"' : ''} stroke-linecap="round" stroke-linejoin="round"><title>${esc(l.name || '')}</title></path>`).join('');
  const last = lines[0].pts[lines[0].pts.length - 1];
  return `<svg class="chart" viewBox="0 0 ${Wd} ${Ht}" role="img" aria-label="Units in MRB, past days">${grid}${xl}${paths}<circle cx="${X(last[0])}" cy="${Y(last[1])}" r="4" fill="${lines[0].color}"><title>Now ${last[1]} units</title></circle></svg>`;
}
function renderForecast(){
  const fd = forecastData(), el = $('forecastBody');
  if (!fd.ready){ el.innerHTML = `<div class="empty-ins"><b>Collecting data</b><span>Needs at least 1 day of Scan IN / OUT history to forecast; the longer, the better</span></div>`; return; }
  const [t, q] = fd.pts[fd.pts.length - 1], C = '#257de0';
  const lines = [{ color: C, pts: fd.pts, name: 'WIP in MRB' }];
  if (Math.abs(fd.net) > 0.05) lines.push({ color: C, dash: true, pts: [[t, q], [t + 7 * DAY, Math.max(0, Math.min(CAPACITY, q + fd.net * 7))]], name: '7-day forecast' });
  el.innerHTML = `
    <div class="fc-racks">
      <div class="fc-rack" style="--c:${C}"><span>Whole room full in</span><b>${daysTxt(fd.days)}</b><small>${fmt(wip().length)}/${fmt(CAPACITY)} · ${fd.net >= 0 ? '+' : ''}${fd.net.toFixed(1)} units/day</small></div>
      <div class="fc-rack" style="--c:#00b894"><span>Workload / day</span><b>In ${fd.ins.toFixed(1)} · out ${fd.outs.toFixed(1)}</b><small>Average time in MRB ${fd.avgH === null ? '-' : fd.avgH.toFixed(1) + ' h'} · within 24 h ${fd.onTime === null ? '-' : fd.onTime + '%'}</small></div>
    </div>
    ${lineChartSVG(lines)}
    <div class="chart-legend"><span><i style="background:${C}"></i>WIP in MRB (units)</span><span><i class="dash"></i>7-day forecast</span></div>
    <div class="sum-title" style="margin-top:12px">Shelves that will fill fastest</div>
    ${fd.soon.length ? `<div class="fc-soon">${fd.soon.slice(0, 4).map(l => `<button type="button" data-flyshelfk="${l.sk}"><span>Shelf ${l.sk}</span><b class="${l.days < 3 ? 'bad' : l.days < 7 ? 'warn' : ''}">${daysTxt(l.days)}</b><small>${l.n}/${PER_SHELF} · +${l.rate.toFixed(1)}/day</small></button>`).join('')}</div>` : '<p class="hint-small">No shelf is growing right now</p>'}
    <p class="hint-small">Based on ${fd.win.toFixed(1)} recent days · click a shelf to fly to it in 3D</p>`;
}
$('forecastBody').addEventListener('click', e => { const b = e.target.closest('[data-flyshelfk]'); if (b){ setTab('3d'); setTimeout(() => S3.flyTo(`${b.dataset.flyshelfk}-4-1`), 80); } });

/* ===================== INSIGHTS: OPERATOR STATS (Scan IN per person, per day or shift) ===================== */
function renderStats(){
  const el = $('statBody'), by = segVal('statSeg') || 'day', all = Object.values(db.units).filter(u => u.inBy && !u.demo || u.demo);
  if (!all.length){ el.innerHTML = '<div class="empty-ins"><b>No Scan IN data yet</b><span>Stats per scanner will show here</span></div>'; return; }
  const N = 14, bucketOf = by === 'day' ? dayStartOf : shiftStartOf, stepMs = by === 'day' ? DAY : DAY / 2;
  const last = bucketOf(Date.now()), buckets = []; for (let i = N - 1; i >= 0; i--) buckets.push(last - i * stepMs);
  const from = buckets[0], inR = all.filter(u => Date.parse(u.inAt) >= from);
  const people = countBy(inR, u => u.inBy).map(x => x.k), top = people.slice(0, 6), key = p => top.includes(p) ? p : 'Other';
  const series = [...top, ...(people.length > 6 ? ['Other'] : [])], color = p => p === 'Other' ? OTHER_C : PALETTE[top.indexOf(p)];
  const data = Object.fromEntries(buckets.map(b => [b, Object.fromEntries(series.map(s => [s, 0]))]));
  inR.forEach(u => { const b = bucketOf(Date.parse(u.inAt)); if (data[b]) data[b][key(u.inBy || '(blank)')]++; });
  const outR = Object.values(db.units).filter(u => u.outAt && Date.parse(u.outAt) >= from);
  const mx = Math.max(5, ...buckets.map(b => series.reduce((a, s) => a + data[b][s], 0)));
  const label = b => { const d = new Date(b), dd = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }); if (by === 'day') return dd; const s = shiftInfo(new Date(b + 36e5)); return `${dd} ${d.getHours() === 6 ? 'Day' : 'Night'} ${s ? s.crew : ''}`; };
  el.innerHTML = `
    <div class="st-tot">${series.map(s => `<div style="--c:${color(s)}"><span>${esc(s)}</span><b>${inR.filter(u => key(u.inBy || '(blank)') === s).length}</b><small>Scan IN · OUT ${outR.filter(u => key(u.outBy || '(blank)') === s).length}</small></div>`).join('')}</div>
    <div class="bars">${buckets.map(b => { const sum = series.reduce((a, s) => a + data[b][s], 0); return `<div class="bar-col" title="${label(b)} · ${series.map(s => `${s} ${data[b][s]}`).join(' · ')}">
      <div class="bar-stack">${series.map(s => data[b][s] ? `<i style="height:${data[b][s] / mx * 100}%;background:${color(s)}"></i>` : '').join('')}</div><b>${sum || ''}</b><span>${label(b)}</span></div>`; }).join('')}</div>
    <div class="chart-legend">${series.map(s => `<span><i style="background:${color(s)}"></i>${esc(s)}</span>`).join('')}</div>
    <p class="hint-small">${by === 'day' ? 'Last 14 days' : 'Last 14 shifts (Day 06–18 · Night 18–06)'} · Scan IN count (units) by scanner</p>`;
}
$('statSeg').addEventListener('change', renderStats);

/* ===================== KAIZEN: timing, before / after, ROI ===================== */
const kz = Object.assign({ find: [], add: [], base: [], blocks: [], floor: [], miss: [], set: { wage: '', findPerDay: '', addPerDay: '' } }, readJSON(K.kaizen, {}));
const kzRun = { findAt: 0, addAt: 0, stopwatch: null, task: 'find' };
const kzSave = () => { ['find', 'add', 'base', 'blocks', 'floor', 'miss'].forEach(k => { if (kz[k].length > 3000) kz[k] = kz[k].slice(-3000); }); writeJSON(K.kaizen, kz); };
const KZ_TASK = { find: 'Find unit (Before)', add: 'Scan IN / place unit (Before)', floor: 'Find unit on the floor (After)' };
const kzList = task => task === 'floor' ? kz.floor : kz.base;
function kzFindStart(){ if (!kzRun.findAt || performance.now() - kzRun.findAt > 3e5) kzRun.findAt = performance.now(); }
function kzFindDone(via){
  if (!kzRun.findAt) return;
  const ms = performance.now() - kzRun.findAt; kzRun.findAt = 0;
  if (ms > 300 && ms < 3e5){ kz.find.push({ t: Date.now(), ms: Math.round(ms), via }); kzSave(); }
}
function kzAddStart(){ if (!kzRun.addAt) kzRun.addAt = performance.now(); }
function kzAddDone(){
  if (!kzRun.addAt) return;
  const ms = performance.now() - kzRun.addAt; kzRun.addAt = 0;
  if (ms > 200 && ms < 9e5){ kz.add.push({ t: Date.now(), ms: Math.round(ms) }); kzSave(); }
}
function kzBlock(kind, detail){
  const last = kz.blocks[kz.blocks.length - 1];
  if (last && last.kind === kind && last.detail === detail && Date.now() - last.t < 6e4) return;
  kz.blocks.push({ t: Date.now(), kind, detail: String(detail || '') }); kzSave();
}
const avg = l => l.length ? l.reduce((a, x) => a + x.ms, 0) / l.length / 1000 : null;
const secTxt = s => s === null || s === undefined ? '-' : s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${s.toFixed(1)} s`;
const pctTxt = (b, a) => b && a !== null && a !== undefined ? `${b > a ? '↓' : '↑'} ${Math.abs(Math.round((b - a) / b * 100))}%` : '-';
function kaizenStats(){
  const nowT = Date.now(), d14 = nowT - 14 * DAY;
  const cc = readJSON(K.cycle, []).filter(c => c.t > nowT - 30 * DAY), ccOk = cc.filter(c => c.counted === c.expected).length;
  const perDay = (list, from) => { const l = list.filter(x => x.t > from); if (!l.length) return null; return l.length / Math.max(1, (nowT - Math.min(...l.map(x => x.t))) / DAY); };
  const done30 = Object.values(db.units).filter(u => u.outAt && Date.parse(u.outAt) > nowT - 30 * DAY);
  const bk = k => kz.blocks.filter(b => b.kind === k).length;
  const audits = readJSON(K.holdAudit, []).filter(a => a.t > nowT - 30 * DAY);
  return {
    findBefore: avg(kz.base.filter(b => b.task === 'find')), findAfter: avg(kz.find.slice(-200)), nFind: kz.find.length, nFindBase: kz.base.filter(b => b.task === 'find').length,
    addBefore: avg(kz.base.filter(b => b.task === 'add')), addAfter: avg(kz.add.slice(-200)), nAdd: kz.add.length, nAddBase: kz.base.filter(b => b.task === 'add').length,
    findPerDay: perDay(kz.find, d14), addPerDay: perDay(kz.add, d14),
    blocksPoka: bk('poka'), blocksHold: bk('hold'), blocksScrap: bk('scrap'), blocksZone: bk('zone'), blocksEntry: bk('entry'), smart: bk('smart'), mails: bk('mail'),
    zoneWrong: zoneViolations().length, heldNow: Object.keys(holdData).filter(sn => db.units[sn] && !db.units[sn].outAt).length, audits,
    ccTotal: cc.length, ccOk, ccAcc: cc.length ? Math.round(ccOk / cc.length * 100) : null,
    onTime30: done30.length ? Math.round(done30.filter(u => ageH(u) <= SLA_H).length / done30.length * 100) : null, n30: done30.length,
    avgH30: done30.length ? done30.reduce((s, u) => s + ageH(u), 0) / done30.length : null,
    overNow: wip().filter(u => ageH(u) > SLA_H).length,
    floorAfter: avg(kz.floor.slice(-200)), nFloor: kz.floor.length, miss30: kz.miss.filter(m => m.t > nowT - 30 * DAY).length,
  };
}
function renderKaizen(){
  const s = kaizenStats(), set = kz.set, sw = kzRun.stopwatch;
  const cmp = (title, b, a, nb, na) => { const mx = Math.max(b || 0, a || 0) || 1; return `<div class="kz-cmp"><div class="kz-cmp-h"><b>${title}</b><span class="kz-pct ${b && a !== null && a < b ? 'good' : ''}">${pctTxt(b, a)}</span></div>
    <div class="kz-bar"><span>first</span><i style="width:${(b || 0) / mx * 100}%" class="b"></i><em>${secTxt(b)}</em></div>
    <div class="kz-bar"><span>After</span><i style="width:${(a || 0) / mx * 100}%" class="a"></i><em>${secTxt(a)}</em></div>
    <small>Measured Before ${nb} times · After ${na} times (automatic)</small></div>`; };
  const fpd = Number(set.findPerDay) || (s.findPerDay ? Math.round(s.findPerDay) : 20), apd = Number(set.addPerDay) || (s.addPerDay ? Math.round(s.addPerDay) : 40);
  const savedSec = (s.findBefore && s.findAfter !== null ? Math.max(0, s.findBefore - s.findAfter) : 0) * fpd + (s.addBefore && s.addAfter !== null ? Math.max(0, s.addBefore - s.addAfter) : 0) * apd;
  const hYear = savedSec * 365 / 3600, wage = Number(set.wage) || 0, task = sw ? sw.task : kzRun.task;
  $('kzBody').innerHTML = `
    <div class="kz-grid">
      ${cmp('Time to find a unit (serial / tray)', s.findBefore, s.findAfter, s.nFindBase, s.nFind)}
      ${cmp('Time to Scan IN + find a pocket', s.addBefore, s.addAfter, s.nAddBase, s.nAdd)}
      <div class="kz-tiles">
        <div><span>Out within 24 h</span><b>${s.onTime30 === null ? '-' : s.onTime30 + '%'}</b><small>30 days · ${s.n30} units · average ${s.avgH30 === null ? '-' : s.avgH30.toFixed(1) + ' h'}</small></div>
        <div><span>Over 24 h now</span><b>${s.overNow}</b><small>units</small></div>
        <div><span>Poka-yoke caught wrong tray</span><b>${s.blocksPoka}</b><small>times</small></div>
        <div><span>Stock accuracy</span><b>${s.ccAcc === null ? '-' : s.ccAcc + '%'}</b><small>Cycle Count 30 days (${s.ccOk}/${s.ccTotal})</small></div>
        <div><span>Smart use / team-engineer alerts</span><b>${s.smart} / ${s.mails}</b><small>times</small></div>
        <div><span>Data Entry errors blocked</span><b>${s.blocksEntry}</b><small>times</small></div>
        <div class="kz-hold"><span>Scrap / OUT of Hold units blocked</span><b>${s.blocksHold}</b><small>times blocked · on Hold now ${s.heldNow} units</small></div>
        <div class="kz-hold"><span>Wrong scan at Scrap</span><b>${s.blocksScrap}</b><small>times blocked</small></div>
        <div class="kz-hold"><span>Hold check per shift</span><b>${s.audits.length ? Math.round(s.audits.filter(a => a.ok).length / s.audits.length * 100) + '%' : '-'}</b><small>All found, 30 days (${s.audits.filter(a => a.ok).length}/${s.audits.length})</small></div>
        <div class="kz-zone"><span>Wrong zone blocked</span><b>${s.blocksZone}</b><small>times blocked · in wrong zone now ${s.zoneWrong} units</small></div>
        <div><span>Find unit on the floor (After)</span><b>${secTxt(s.floorAfter)}</b><small>Engineer asks → unit handed over · ${s.nFloor} times</small></div>
        <div><span>Not found</span><b>${s.miss30}</b><small>times in 30 days</small></div>
      </div>
    </div>
    <div class="kz-row">
      <div class="kz-base">
        <div class="sum-title">Manual timing (Before · on the floor after the system)</div>
        <p class="hint-small">Before: people work the old way (without this system) and press the timer · On the floor (After): start when the engineer asks, stop when the unit is handed over · or enter a measured time in seconds</p>
        <div class="kz-sw">
          <div class="seg sm" id="kzTask" role="radiogroup" aria-label="Task measured">${Object.keys(KZ_TASK).map(k => `<button type="button" role="radio" data-kt="${k}" aria-checked="${task === k}">${{ find: 'Find unit', add: 'Scan IN', floor: 'Find unit on the floor (After)' }[k]}</button>`).join('')}</div>
          <button type="button" class="btn ${sw ? 'danger' : 'primary'} sm" id="kzSw">${sw ? ic('stop') + 'Stop' : ic('play') + 'Start timer'}</button>
          <b class="kz-clock" id="kzClock">${sw ? '…' : '0.0 s'}</b>
        </div>
        <div class="kz-man"><input id="kzManual" type="number" min="1" step="0.1" placeholder="seconds" /><input id="kzNote" placeholder="Note, e.g. who measured" /><button type="button" class="btn ghost sm" id="kzAddMan">+ Add value</button><button type="button" class="btn ghost sm" id="kzDelLast" ${kzList(task).length ? '' : 'disabled'}>Delete last value</button><button type="button" class="btn ghost sm" id="kzMiss">${ic('x')}Not found</button></div>
      </div>
      <div class="kz-roi">
        <div class="sum-title">ROI · savings</div>
        <div class="kz-in">
          <label>Finds per day<input type="number" min="0" data-kset="findPerDay" value="${esc(set.findPerDay)}" placeholder="${fpd}" /></label>
          <label>Scan IN per day<input type="number" min="0" data-kset="addPerDay" value="${esc(set.addPerDay)}" placeholder="${apd}" /></label>
          <label>Labour cost THB/h<input type="number" min="0" data-kset="wage" value="${esc(set.wage)}" placeholder="optional" /></label>
        </div>
        <div class="kz-out">
          <div><span>Saved/day</span><b>${secTxt(savedSec)}</b></div><div><span>per month</span><b>${(hYear / 12).toFixed(1)} h</b></div>
          <div><span>per year</span><b>${hYear.toFixed(0)} h</b></div><div><span>Money per year</span><b>${wage ? '฿' + fmt(Math.round(hYear * wage)) : '-'}</b></div>
        </div>
        <p class="hint-small">= (time before − after) × times per day × 365 days · empty boxes use the values measured by the system</p>
      </div>
    </div>`;
}
function kzStopwatch(){
  if (kzRun.stopwatch){
    const sw = kzRun.stopwatch, ms = performance.now() - sw.at;
    clearInterval(sw.timer); kzRun.stopwatch = null;
    kzList(sw.task).push({ t: Date.now(), ms: Math.round(ms), task: sw.task, note: $('kzNote') ? $('kzNote').value.trim() : '' }); kzSave();
    toast('Time saved', `${KZ_TASK[sw.task]} ${secTxt(ms / 1000)}`); renderKaizen(); return;
  }
  const task = kzRun.task;
  kzRun.stopwatch = { task, at: performance.now(), timer: setInterval(() => { const c = $('kzClock'); if (c && kzRun.stopwatch) c.textContent = secTxt((performance.now() - kzRun.stopwatch.at) / 1000); }, 100) };
  renderKaizen();
}
$('kzBody').addEventListener('click', e => {
  const t = e.target.closest('[data-kt]'); if (t && !kzRun.stopwatch){ kzRun.task = t.dataset.kt; renderKaizen(); return; }
  if (e.target.closest('#kzSw')) return kzStopwatch();
  if (e.target.closest('#kzAddMan')){ const v = +$('kzManual').value; if (!(v > 0)) return toast('Enter the time in seconds', '', 'warn'); kzList(kzRun.task).push({ t: Date.now(), ms: Math.round(v * 1000), task: kzRun.task, note: $('kzNote').value.trim() }); kzSave(); toast('Value added', `${KZ_TASK[kzRun.task]} ${secTxt(v)}`); renderKaizen(); return; }
  if (e.target.closest('#kzDelLast')){ const l = kzList(kzRun.task); const i = l.map(x => x.task).lastIndexOf(kzRun.task); if (i >= 0 && confirm('Delete the last value?')){ l.splice(i, 1); kzSave(); renderKaizen(); } return; }
  if (e.target.closest('#kzMiss')){ kz.miss.push({ t: Date.now(), note: ($('kzNote').value || '').trim() }); kzSave(); toast('Save "Not found" confirmed', '', 'warn'); renderKaizen(); }
});
$('kzBody').addEventListener('change', e => { const i = e.target.closest('[data-kset]'); if (i){ kz.set[i.dataset.kset] = i.value; kzSave(); renderKaizen(); } });
function exportKaizen(){
  const T = b => fmtStamp(new Date(b.t).toISOString());
  const rows = [
    ...kz.base.map(b => ({ Time: T(b), Type: 'Before', Task: b.task, Seconds: (b.ms / 1000).toFixed(1), Detail: b.note || '' })),
    ...kz.find.map(b => ({ Time: T(b), Type: 'After', Task: 'find', Seconds: (b.ms / 1000).toFixed(1), Detail: b.via || '' })),
    ...kz.add.map(b => ({ Time: T(b), Type: 'After', Task: 'scanin', Seconds: (b.ms / 1000).toFixed(1), Detail: '' })),
    ...kz.floor.map(b => ({ Time: T(b), Type: 'After', Task: 'floor', Seconds: (b.ms / 1000).toFixed(1), Detail: b.note || '' })),
    ...kz.miss.map(b => ({ Time: T(b), Type: 'Event', Task: 'notfound', Seconds: '', Detail: b.note || '' })),
    ...kz.blocks.map(b => ({ Time: T(b), Type: 'Event', Task: b.kind, Seconds: '', Detail: b.detail })),
  ];
  downloadFile(`hsa_mrb_kaizen_${stamp()}.csv`, toCSV(['Time', 'Type', 'Task', 'Seconds', 'Detail'], rows));
  toast('Export done', `${rows.length} items`);
}
/* one row per week (Mon–Sun): the follow-up table for a Kaizen verification page */
function exportWeekly(){
  const wkStart = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.getTime(); };
  const audits = readJSON(K.holdAudit, []), cycles = readJSON(K.cycle, []), outs = Object.values(db.units).filter(u => u.outAt).map(u => ({ t: Date.parse(u.outAt), h: ageH(u) }));
  const all = [kz.find, kz.floor, kz.miss, kz.blocks, audits, cycles, outs].flat();
  if (!all.length){ toast('No data yet', 'The system has not recorded any time / event yet', 'warn'); return; }
  const inWk = (list, w) => list.filter(x => x.t >= w && x.t < w + 7 * DAY), mean = l => l.length ? l.reduce((a, x) => a + x.ms, 0) / l.length / 1000 : null;
  const rows = [];
  for (let w = wkStart(Math.min(...all.map(x => x.t))), last = wkStart(Date.now()); w <= last; w += 7 * DAY){
    const fd = inWk(kz.find, w), fl = inWk(kz.floor, w), bl = inWk(kz.blocks, w), au = inWk(audits, w), cc = inWk(cycles, w), o = inWk(outs, w);
    rows.push({ Week: `${new Date(w).toLocaleDateString('th-TH')} – ${new Date(w + 6 * DAY).toLocaleDateString('th-TH')}`, FYWW: `${fyww(w).fy} ${fyww(w).ww}`,
      ScanOut: o.length, OnTime24hPct: o.length ? Math.round(o.filter(x => x.h <= SLA_H).length / o.length * 100) : '', AvgHoursInMRB: o.length ? (o.reduce((s, x) => s + x.h, 0) / o.length).toFixed(1) : '',
      FloorAvgMin: mean(fl) === null ? '' : (mean(fl) / 60).toFixed(1), FloorN: fl.length, ScreenAvgSec: mean(fd) === null ? '' : mean(fd).toFixed(1), ScreenN: fd.length, NotFound: inWk(kz.miss, w).length,
      HoldBlocked: bl.filter(b => b.kind === 'hold').length, ZoneBlocked: bl.filter(b => b.kind === 'zone').length, PokaBlocked: bl.filter(b => b.kind === 'poka').length,
      HoldAuditPct: au.length ? Math.round(au.filter(a => a.ok).length / au.length * 100) : '', HoldAuditN: au.length,
      CycleAccPct: cc.length ? Math.round(cc.filter(c => c.counted === c.expected).length / cc.length * 100) : '', CycleN: cc.length });
  }
  const cols = Object.keys(rows[0]);
  downloadFile(`hsa_mrb_weekly_${stamp()}.csv`, toCSV(cols, rows));
  toast('Export weekly results', `${rows.length} weeks · data from the system`);
}
$('kzExport').addEventListener('click', exportKaizen);
$('kzWeekly').addEventListener('click', exportWeekly);

/* ===================== WEEKLY REPORT (print / save as PDF) ===================== */
function weeklyReport(){
  const nowT = Date.now(), from = nowT - 7 * DAY, all = Object.values(db.units);
  const ins = all.filter(u => Date.parse(u.inAt) >= from), outs = all.filter(u => u.outAt && Date.parse(u.outAt) >= from);
  const days = Array.from({ length: 7 }, (_, i) => dayStartOf(nowT - (6 - i) * DAY));
  const perDay = days.map(d => ({ d, in: ins.filter(u => dayStartOf(Date.parse(u.inAt)) === d).length, out: outs.filter(u => dayStartOf(Date.parse(u.outAt)) === d).length }));
  const mx = Math.max(5, ...perDay.map(p => Math.max(p.in, p.out)));
  const w = wip(), over = w.filter(u => ageH(u) > SLA_H), oa = w.filter(u => agingDays(u) > OVER_AGING_D), s = kaizenStats(), fd = forecastData();
  let img = ''; try { img = S3.snapshot(); } catch {}
  const bar = (v, c) => `<i style="height:${v / mx * 100}%;background:${c}"></i>`;
  const byP = countBy(w, u => u.product), byD = countBy(outs, u => u.outTo);
  const win = window.open('', '_blank'); if (!win){ toast('Cannot open the report page', 'Allow pop-ups for this page first', 'error'); return; }
  win.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>HSA MRB Weekly ${stamp()}</title><style>
    @page{size:A4;margin:12mm} *{box-sizing:border-box} body{font-family:"IBM Plex Sans Thai","Segoe UI",Tahoma,sans-serif;color:#111814;margin:0;font-size:11pt}
    header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #6EBE49;padding-bottom:6px;margin-bottom:10px} h1{margin:0;font-size:20pt} h2{font-size:12.5pt;margin:14px 0 6px;border-left:4px solid #6EBE49;padding-left:8px}
    .k{display:grid;grid-template-columns:repeat(5,1fr);gap:6px} .k div{border:1px solid #dfe5e1;border-radius:6px;padding:6px 8px} .k b{display:block;font-size:17pt} .k span{font-size:8.5pt;color:#5E6A64;text-transform:uppercase}
    .bars{display:grid;grid-template-columns:repeat(7,1fr);gap:8px;height:110px;align-items:end;border-bottom:1px solid #ccc;padding:0 4px} .bars>div{display:flex;gap:3px;align-items:flex-end;height:100%;justify-content:center} .bars i{display:block;width:14px;border-radius:3px 3px 0 0}
    .lbl{display:grid;grid-template-columns:repeat(7,1fr);gap:8px;font-size:8.5pt;color:#5E6A64;text-align:center;padding:2px 4px}
    table{width:100%;border-collapse:collapse;font-size:9.5pt} th,td{border-bottom:1px solid #e3e8e5;padding:4px 6px;text-align:left} th{background:#f2f5f3}
    .two{display:grid;grid-template-columns:1fr 1fr;gap:12px} img{width:100%;border-radius:6px;border:1px solid #dfe5e1} .muted{color:#5E6A64;font-size:9pt} .bad{color:#AE2B2B;font-weight:700}
  </style></head><body>
  <header><div><h1>HSA MRB STORAGE · Weekly Report</h1><div class="muted">HSA MRB repair line · ${new Date(from).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} – ${new Date(nowT).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} · ${fyww(nowT).fy} ${fyww(nowT).ww}</div></div><div class="muted">Report issued ${fmtStamp(new Date().toISOString())}${editor() ? ' · ' + esc(editor()) : ''}</div></header>
  <div class="k"><div><span>WIP now</span><b>${fmt(w.length)}</b>${(w.length / CAPACITY * 100).toFixed(1)}% of ${fmt(CAPACITY)}</div><div><span>Scan IN 7 days</span><b>${ins.length}</b>units</div><div><span>Scan OUT 7 days</span><b>${outs.length}</b>${byD.map(x => `${esc(x.k)} ${x.n}`).join(' · ')}</div><div><span>Over 24 h</span><b class="${over.length ? 'bad' : ''}">${over.length}</b>Over Aging ${oa.length}</div><div><span>Within 24 h (30 days)</span><b>${s.onTime30 === null ? '-' : s.onTime30 + '%'}</b>Average ${s.avgH30 === null ? '-' : s.avgH30.toFixed(1) + ' h'}</div></div>
  <h2>Daily in – out</h2>
  <div class="bars">${perDay.map(p => `<div>${bar(p.in, '#6EBE49')}${bar(p.out, '#E3A008')}</div>`).join('')}</div>
  <div class="lbl">${perDay.map(p => `<span>${new Date(p.d).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit' })}<br>+${p.in} / −${p.out}</span>`).join('')}</div>
  <p class="muted"><span style="color:#6EBE49">■</span> Scan IN · <span style="color:#E3A008">■</span> Scan OUT (units)</p>
  <div class="two">
    <div><h2>WIP by Product</h2><table><tr><th>Product</th><th>units</th><th>&gt;7d</th></tr>${byP.map(x => `<tr><td>${esc(x.k)}</td><td>${x.n}</td><td>${w.filter(u => u.product === x.k && agingDays(u) > OVER_AGING_D).length}</td></tr>`).join('') || '<tr><td colspan="3">-</td></tr>'}</table>
      <h2>Forecast</h2>${fd.ready ? `<p>In ${fd.ins.toFixed(1)} / out ${fd.outs.toFixed(1)} units per day · whole room full ${daysTxt(fd.days)}</p>` : '<p class="muted">Not enough data yet</p>'}</div>
    <div><h2>MRB room view at report time</h2>${img ? `<img src="${img}" alt="3D MRB">` : '<p class="muted">(open the 3D page first to attach the image)</p>'}</div>
  </div>
  <h2>Units over 24 h</h2><table><tr><th>Serial</th><th>Product</th><th>Location</th><th>Time in</th><th>Status</th></tr>${over.sort((a, b) => Date.parse(a.inAt) - Date.parse(b.inAt)).slice(0, 25).map(u => `<tr><td>${esc(u.sn)}</td><td>${esc(u.product)}</td><td>${esc(locTxt(u.loc, true))}</td><td class="bad">${ageTxt(u)}</td><td>${esc(statusOf(u))}</td></tr>`).join('') || '<tr><td colspan="5">None</td></tr>'}</table>
  <h2>Kaizen</h2><table><tr><th>Metric</th><th>first</th><th>After</th><th>Result</th></tr>
    <tr><td>Time to find a unit</td><td>${secTxt(s.findBefore)}</td><td>${secTxt(s.findAfter)}</td><td>${pctTxt(s.findBefore, s.findAfter)}</td></tr>
    <tr><td>Time to Scan IN + find a pocket</td><td>${secTxt(s.addBefore)}</td><td>${secTxt(s.addAfter)}</td><td>${pctTxt(s.addBefore, s.addAfter)}</td></tr>
    <tr><td>Poka-yoke / wrong zone blocked</td><td colspan="3">${s.blocksPoka} / ${s.blocksZone} times</td></tr>
    <tr><td>Scrap / OUT of Hold units blocked · wrong scan at Scrap</td><td colspan="3">${s.blocksHold} / ${s.blocksScrap} times · on Hold now ${s.heldNow} units</td></tr>
    <tr><td>Stock accuracy (Cycle Count)</td><td colspan="3">${s.ccTotal ? `${s.ccAcc}% (${s.ccOk}/${s.ccTotal})` : '-'}</td></tr></table>
  <script>window.onload=function(){setTimeout(function(){window.print()},400)}<\/script></body></html>`);
  win.document.close(); stampPrint(win, 'Weekly Report');
}
$('weeklyBtn').addEventListener('click', weeklyReport);

/* ===================== CYCLE COUNT (blind count of a few trays every shift) + HOLD AUDIT ===================== */
const CC_PER_SHIFT = 3;
function ccPicks(){
  const seed0 = shiftStartOf(Date.now());
  let s = seed0 % 2147483647;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const used = TRAY_KEYS.filter(tk => trayUnits(tk).length), pool = used.length >= CC_PER_SHIFT ? used : TRAY_KEYS.slice(0, 50);
  const out = []; let guard = 0;
  while (out.length < Math.min(CC_PER_SHIFT, pool.length) && guard++ < 500){ const x = pool[Math.floor(rnd() * pool.length)]; if (!out.includes(x)) out.push(x); }
  return { shift: seed0, keys: out };
}
function renderCycle(){
  const { shift, keys } = ccPicks(), log = readJSON(K.cycle, []), s = shiftInfo(new Date(shift + 36e5)), st = kaizenStats();
  $('ccTip').textContent = `${s ? `Shift ${s.crew} ${s.isDay ? 'Day' : 'Night'}` : ''} · random ${CC_PER_SHIFT} trays · count the units in the tray without looking at the system count`;
  $('ccBody').innerHTML = keys.map(k => {
    const done = log.find(c => c.shift === shift && c.key === k);
    const res = done ? (done.counted === done.expected ? `<span class="cc-ok">✓ Match (${done.counted})</span>` : `<span class="cc-bad">✗ Counted ${done.counted} · system ${done.expected} (${done.counted - done.expected > 0 ? '+' : ''}${done.counted - done.expected})</span>`) : '';
    return `<div class="cc-row"><b>${esc(locTxt(k))}</b>${done ? res : `<input type="number" min="0" max="${PER_TRAY}" data-cck="${k}" placeholder="Counted (units)" /><button type="button" class="btn soft sm" data-ccsave="${k}">Save</button>`}<button type="button" class="pk-fly" data-ccopen="${k}">View</button></div>`;
  }).join('') + `<div class="cc-acc"><span>Accuracy 30 days</span><b>${st.ccAcc === null ? '-' : st.ccAcc + '%'}</b><small>${st.ccOk}/${st.ccTotal} Trays matching</small></div>` + holdAuditHTML(shift);
}
function holdAuditHTML(shift){
  const held = Object.entries(holdData).filter(([sn]) => db.units[sn] && !db.units[sn].outAt);
  if (!held.length) return '';
  const log = readJSON(K.holdAudit, []);
  return `<div class="sum-title" style="margin-top:12px">Hold check per shift (Roving audit)</div>` + held.map(([sn]) => {
    const done = log.find(a => a.shift === shift && a.sn === sn);
    return `<div class="cc-row"><b>${esc(sn)}<small class="ha-loc">${esc(locTxt(db.units[sn].loc, true))}</small></b>${done ? (done.ok ? '<span class="cc-ok">✓ All present + HOLD label on</span>' : `<span class="cc-bad">✗ ${esc(done.note || 'Not found / no label')}</span>`)
      : `<button type="button" class="btn soft sm" data-hacheck="${esc(sn)}" data-ok="1">✓ All present</button><button type="button" class="btn ghost sm" data-hacheck="${esc(sn)}" data-ok="0">✗ Not found / no label</button>`}<button type="button" class="pk-fly" data-unit="${esc(sn)}">Find</button></div>`;
  }).join('');
}
$('ccBody').addEventListener('click', e => {
  const sv = e.target.closest('[data-ccsave]');
  if (sv){
    const k = sv.dataset.ccsave, inp = $('ccBody').querySelector(`[data-cck="${k}"]`);
    if (!inp || inp.value === '') return toast('Enter the counted quantity', '', 'warn');
    const expected = trayUnits(k).length, counted = Math.max(0, Math.floor(+inp.value)), log = readJSON(K.cycle, []);
    log.push({ t: Date.now(), shift: ccPicks().shift, key: k, expected, counted, ed: editor() }); writeJSON(K.cycle, log.slice(-2000));
    if (counted !== expected){ kzBlock('cycle', `${k} ${counted}/${expected}`); toast('Count mismatch', `${locTxt(k)} Counted ${counted} System has ${expected} · check the serials in the tray and fix them in Data Entry`, 'warn'); }
    else toast('Count matches ✓', locTxt(k));
    renderCycle(); renderKaizen(); return;
  }
  const op = e.target.closest('[data-ccopen]'); if (op){ openShelf(parseLoc(op.dataset.ccopen).sk, { hiTk: op.dataset.ccopen }); return; }
  const ha = e.target.closest('[data-hacheck]');
  if (ha){
    const sn = ha.dataset.hacheck, ok = ha.dataset.ok === '1', note = ok ? '' : (prompt(`${sn}: what is the problem? (e.g. unit not found / HOLD label missing)`) || 'Not found / no label');
    const log = readJSON(K.holdAudit, []); log.push({ t: Date.now(), shift: ccPicks().shift, sn, ok, note, ed: editor() }); writeJSON(K.holdAudit, log.slice(-3000));
    if (!ok){ kzBlock('holdaudit', `${sn} · ${note}`); toast(`Hold check: ${sn} has a problem`, `${note} · tell the supervisor now`, 'warn'); } else toast('Hold check ✓', sn);
    renderCycle(); renderKaizen();
  }
});

/* ===================== ENGINEER E-MAILS FOR WORK OVER 24 h / OVER AGING ===================== */
function overdueByProduct(){
  const map = {};
  wip().filter(u => ageH(u) > SLA_H).forEach(u => (map[u.product] ||= []).push(u));
  return Object.entries(map).map(([p, list]) => ({ p, list: list.sort((a, b) => Date.parse(a.inAt) - Date.parse(b.inAt)) })).sort((a, b) => Date.parse(a.list[0].inAt) - Date.parse(b.list[0].inAt));
}
function renderOwners(){
  const groups = overdueByProduct();
  $('ownerTable').innerHTML = '<thead><tr><th>Product</th><th>Units over 24 h</th><th>Oldest</th><th>Email engineer</th><th></th></tr></thead><tbody>' + (groups.map(g => `<tr>
    <td><b>${esc(g.p)}</b><div class="top-sub">${esc(g.list.slice(0, 8).map(u => u.sn).join(', '))}${g.list.length > 8 ? ' …' : ''}</div></td>
    <td class="n"><b>${g.list.length}</b> units · waiting decision ${g.list.filter(u => !u.dest).length}${g.list.some(u => agingDays(u) > OVER_AGING_D) ? ` · <span class="bad-txt">&gt;7d ${g.list.filter(u => agingDays(u) > OVER_AGING_D).length}</span>` : ''}</td>
    <td><span class="days-badge days-danger">${ageTxt(g.list[0])}</span></td>
    <td><input class="mail-input" data-mail="${esc(g.p)}" value="${esc(ownerMail[g.p] || '')}" placeholder="Email of the engineer for ${esc(g.p)}" /></td>
    <td><button type="button" class="btn soft sm" data-draft="${esc(g.p)}">Draft email</button></td></tr>`).join('') || '<tr><td colspan="5" class="empty-table">No units over 24 h</td></tr>') + '</tbody>';
}
$('ownerTable').addEventListener('change', e => { const i = e.target.closest('[data-mail]'); if (i){ ownerMail[i.dataset.mail] = i.value.trim(); writeJSON(K.mail, ownerMail); } });
$('ownerTable').addEventListener('click', e => {
  const b = e.target.closest('[data-draft]'); if (!b) return;
  const g = overdueByProduct().find(x => x.p === b.dataset.draft); if (!g) return;
  const to = ownerMail[g.p] || '';
  const body = [`Dear engineer in charge of ${g.p}`, '', `The HSA MRB room has ${g.p} units over 24 h: ${g.list.length} units:`, '',
    ...g.list.map(u => `  • ${u.sn} · ${u.defect}${u.symptom ? ' · ' + u.symptom : ''} · ${locTxt(u.loc, true)} · in for ${ageTxt(u)} · ${statusOf(u)}`), '',
    'Please give the Disposition for each unit:', '  ☐ Repaired, send to Drive area', '  ☐ Return TD', '  ☐ Scrap', '', 'Thank you', editor() || 'HSA MRB repair line'].join('\n');
  location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(`[HSA MRB] ${g.p} Over 24 h ${g.list.length} units – please give the Disposition`)}&body=${encodeURIComponent(body)}`;
  kzBlock('mail', g.p);
});

/* ===================== AUDIT LOG ===================== */
function logRows(){
  const q = $('logSearch').value.toLowerCase().trim(), days = +$('logDays').value, cut = days === 1 ? new Date().setHours(0, 0, 0, 0) : Date.now() - days * DAY;
  return db.log.filter(x => Date.parse(x.t) >= cut).map(x => ({ x, when: fmtStamp(x.t), act: ACT_TXT[x.a] || x.a, sn: x.sn, loc: x.loc ? locTxt(x.loc, true) : '', to: x.to ? DEST_TXT[x.to] || x.to : '', info: x.info || '', by: x.by || '' }))
    .filter(r => !q || [r.act, r.sn, r.loc, r.to, r.info, r.by].join(' ').toLowerCase().includes(q)).reverse();
}
function renderLog(){
  const rows = logRows(), shown = rows.slice(0, 300);
  $('logTable').innerHTML = '<thead><tr><th>Time</th><th>Action</th><th>Serial No.</th><th>Location</th><th>Destination</th><th>Details</th><th>Operator</th></tr></thead><tbody>'
    + (shown.map(r => `<tr><td>${r.when}</td><td><span class="act act-${esc(r.x.a)}">${esc(r.act)}</span></td><td class="mono">${db.units[r.sn] ? `<button type="button" class="link" data-unit="${esc(r.sn)}">${esc(r.sn)}</button>` : esc(r.sn)}</td><td class="mono">${esc(r.loc)}</td><td>${esc(r.to)}</td><td>${esc(r.info)}</td><td>${esc(r.by)}</td></tr>`).join('')
    || `<tr><td colspan="7" class="empty-table">${db.log.length ? 'No items found' : 'No history yet'}</td></tr>`) + '</tbody>';
  let kb = 0; try { kb = Math.round((localStorage.getItem(K.log) || '').length / 1024); } catch {}
  $('logNote').textContent = `Kept for ${KEEP_DAYS} days · ${fmt(db.log.length)} records (${kb} KB)${rows.length > shown.length ? ' · showing the last 300 · export to see all' : ''}`;
}
$('logSearch').addEventListener('input', renderLog);
$('logDays').addEventListener('change', renderLog);
$('logExport').addEventListener('click', () => { const rows = logRows(); downloadFile(`hsa_mrb_audit_${stamp()}.csv`, toCSV(['Time', 'Action', 'Serial', 'Location', 'To', 'Detail', 'Editor'], rows.map(r => [r.when, r.act, r.sn, r.loc, r.to, r.info, r.by]))); toast('Export done', `${rows.length} items`); });
function renderInsights(){ renderHandover(); renderForecast(); renderStats(); renderKaizen(); renderCycle(); renderOwners(); renderLog(); }

/* ===================== CTRL+K COMMAND PALETTE ===================== */
const cmdk = { items: [], all: [], sel: 0 };
function cmdkCommands(){
  const C = (icon, label, hint, run, kw) => ({ icon, label, hint, run, kw: (kw || '') + ' ' + label });
  const list = [
    C('home', 'Go to Dashboard', 'Tab', () => setTab('overview'), 'overview dashboard หน้าแรก'),
    C('in', 'Scan In · receive units', 'Tab', () => setTab('in'), 'scan in รับเข้า'),
    C('edit', 'Disposition · decide units', 'Tab', () => setTab('dispo'), 'dispo ตัดสิน'),
    C('out', 'Scan Out · send units out', 'Tab', () => setTab('out'), 'scan out ออก'),
    C('cube', 'Go to 3D Store', 'Tab', () => setTab('3d'), '3d'),
    C('chart', 'Go to Insights', 'Tab', () => setTab('insights'), 'insights รายงาน kaizen'),
    C('list', 'WIP / History', 'Tab', () => setTab('units'), 'wip history jobs'),
    C('table', 'Data Entry', 'Tab', () => setTab('entry'), 'data entry แก้ไข'),
    C('user', 'My Request · my work', 'Tab', () => setTab('myreq'), 'my request ของฉัน'),
    C('cap', 'Training + quiz', 'Tab', () => setTab('train'), 'train อบรม quiz'),
    C('alert', 'Units over 24 h', 'Filters', () => { setTab('overview'); quickFilter('ALL', 'over_24'); }, 'over 24 เกิน'),
    C('clock', 'Over Aging > 7 days', 'Filters', () => { setTab('overview'); quickFilter('ALL', 'over_7'); }, 'over aging 7'),
    C('clock', 'Waiting Disposition (wait_eng)', 'Filters', () => { setTab('overview'); quickFilter('wait_eng', 'ALL'); }, 'pending wait eng'),
    C('box', 'Pick List · pick units out', 'Tools', openPick, 'pick หยิบ'),
    C('undo', 'Undo', 'Ctrl+Z', doUndo, 'undo ย้อน'),
    C('redo', 'Redo', 'Ctrl+Y', doRedo, 'redo'),
    C('tv', 'TV mode (Kiosk / Andon)', '3D', () => { setTab('3d'); setTimeout(enterKiosk, 200); }, 'tv kiosk andon ทีวี'),
    C('walk', 'Walk the room (first person)', '3D', () => { setTab('3d'); setTimeout(() => S3.walkStart(), 200); }, 'walk เดิน'),
    C('heat', 'Fill heatmap', '3D', () => setMode('fill'), 'heatmap ความเต็ม'),
    C('clock', 'X-ray by age', '3D', () => setMode('age'), 'xray อายุ'),
    C('palette', 'Normal colours (destination)', '3D', () => setMode('normal'), 'normal ปกติ'),
    C('clock', 'Time Machine · replay', '3D', () => { setTab('3d'); setTimeout(tmPlay, 200); }, 'time machine ย้อน'),
    C('qr', 'Print QR labels', 'Tools', () => openQR('shelf'), 'qr ป้าย'),
    C('scan', 'Scan QR / barcode', 'Tools', () => openScan('fly'), 'scan สแกน'),
    C('folder', 'Zone settings', 'Tools', openZones, 'zone โซน'),
    C('file', 'Copy shift handover report', 'Insights', async () => { const ok = await copyText(handoverText(handoverData())); toast(ok ? 'Shift handover report copied' : 'Cannot copy', '', ok ? 'success' : 'error'); }, 'handover ส่งกะ'),
    C('print', 'Weekly report (PDF)', 'Insights', weeklyReport, 'weekly report pdf'),
    C('hash', 'Cycle Count per shift', 'Insights', () => { setTab('insights'); setTimeout(() => $('ccBody').scrollIntoView({ behavior: 'smooth', block: 'center' }), 200); }, 'cycle count นับ'),
    C('clock', 'Time the old way (Before)', 'Kaizen', () => { setTab('insights'); setTimeout(() => $('kaizenCard').scrollIntoView({ behavior: 'smooth' }), 200); }, 'kaizen before'),
    C('save', 'Export WIP (Excel)', 'File', () => $('exportWipBtn').click(), 'export excel'),
    C('print', 'Print backup sheet', 'File', () => $('paperBtn').click(), 'paper print ผัง'),
    C('book', 'User guide', 'Help', openGuide, 'guide คู่มือ help'),
    C('compass', 'Start the guided tour', 'Help', startTour, 'tour ทัวร์'),
    C('contrast', 'Switch light / dark mode', 'Theme', () => $('themeBtn').click(), 'theme dark light'),
  ];
  SHELF_KEYS.forEach(sk => { const n = shelfUnits(sk).length; list.push(C('pin', `Shelf ${sk}`, `${n}/${PER_SHELF} units`, () => { openShelf(sk); }, `${sk} rack ${sk.slice(0, -1)} แร็ค ชั้น`)); });
  wip().slice(0, 3000).forEach(u => list.push(C('search', u.sn, `${locTxt(u.loc, true)} · ${u.product}`, () => openUnit(u.sn), `${u.product} ${u.defect} ${u.partNum || ''}`)));
  return list;
}
function openCmdk(){ kzFindStart(); cmdk.all = cmdkCommands(); $('cmdkInput').value = ''; cmdk.sel = 0; renderCmdk(); if (!$('cmdk').open) $('cmdk').showModal(); $('cmdkInput').focus(); }
function renderCmdk(){
  const words = $('cmdkInput').value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  cmdk.items = (words.length ? cmdk.all.filter(c => { const hay = `${c.label} ${c.kw} ${c.hint}`.toLowerCase(); return words.every(w => hay.includes(w)); }) : cmdk.all.filter(c => c.icon !== 'pin' && c.icon !== 'search')).slice(0, 40);
  cmdk.sel = Math.min(cmdk.sel, Math.max(0, cmdk.items.length - 1));
  $('cmdkList').innerHTML = cmdk.items.map((c, i) => `<button type="button" role="option" class="${i === cmdk.sel ? 'on' : ''}" data-ci="${i}"><span class="ci">${ic(c.icon)}</span><span class="cl">${esc(c.label)}</span><span class="ch">${esc(c.hint)}</span></button>`).join('') || '<div class="empty-ins" style="margin:8px">No matching command or data</div>';
  const on = $('cmdkList').querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
}
function runCmdk(i){ const c = cmdk.items[i]; if (!c) return; $('cmdk').close(); if (c.icon === 'pin' || c.icon === 'search') kzFindDone('palette'); c.run(); }
$('cmdkBtn').addEventListener('click', openCmdk);
$('cmdkInput').addEventListener('input', () => { cmdk.sel = 0; renderCmdk(); });
$('cmdkInput').addEventListener('keydown', e => {
  if (e.key === 'ArrowDown'){ e.preventDefault(); cmdk.sel = Math.min(cmdk.items.length - 1, cmdk.sel + 1); renderCmdk(); }
  else if (e.key === 'ArrowUp'){ e.preventDefault(); cmdk.sel = Math.max(0, cmdk.sel - 1); renderCmdk(); }
  else if (e.key === 'Enter'){ e.preventDefault(); runCmdk(cmdk.sel); }
});
$('cmdkList').addEventListener('click', e => { const b = e.target.closest('[data-ci]'); if (b) runCmdk(+b.dataset.ci); });
$('cmdk').addEventListener('click', e => { if (e.target === $('cmdk')) $('cmdk').close(); });

/* ===================== DESKTOP NOTIFICATIONS + SOUND ===================== */
const notif = { on: localStorage.getItem('mrbNotifyV1') === '1', seen: new Set(readJSON('mrbNotifiedV1', [])) };
function currentAlerts(){
  const out = [];
  wip().forEach(u => { if (ageH(u) > SLA_H) out.push({ key: `over:${u.sn}`, text: `${u.sn} Over 24 h (${locTxt(u.loc, true)})` }); if (agingDays(u) > OVER_AGING_D) out.push({ key: `aging:${u.sn}`, text: `${u.sn} Over Aging ${agingDays(u)} days` }); });
  clashes.forEach(c => out.push({ key: `clash:${c}`, text: `Duplicate location ${locTxt(c, true)}` }));
  return out;
}
function checkAlerts(){
  if (!notif.on) return;
  const nowA = currentAlerts(), fresh = nowA.filter(a => !notif.seen.has(a.key));
  notif.seen = new Set(nowA.map(a => a.key)); writeJSON('mrbNotifiedV1', [...notif.seen]);
  if (!fresh.length) return;
  alarm();
  const body = fresh.slice(0, 6).map(a => '• ' + a.text).join('\n') + (fresh.length > 6 ? `\n… and $ more{fresh.length - 6} items` : '');
  try { if (window.Notification && Notification.permission === 'granted') new Notification('HSA MRB STORAGE · alert', { body, tag: 'hsa-mrb-store' }); } catch {}
  toast('New alert', fresh.slice(0, 3).map(a => a.text).join(' · '), 'warn');
}
async function toggleNotify(){
  if (!notif.on){
    let perm = 'denied';
    try { perm = window.Notification ? await Notification.requestPermission() : 'denied'; } catch {}
    notif.on = true; notif.seen = new Set();
    toast('Alerts on', perm === 'granted' ? 'Windows pop-up + sound when units are over 24 h / Over Aging / duplicate location' : 'The browser blocks pop-ups · using sound + alert bar instead', 'info');
    alarm();
  } else { notif.on = false; toast('Alerts off', '', 'info'); }
  localStorage.setItem('mrbNotifyV1', notif.on ? '1' : '0');
  $('notifyBtn').setAttribute('aria-pressed', String(notif.on));
  checkAlerts();
}
$('notifyBtn').addEventListener('click', toggleNotify);
$('notifyTeamBtn').addEventListener('click', notifyTeam);
$('copyAlertBtn').addEventListener('click', async () => { const i = teamAlertInfo(); if (i) toast((await copyText(i.message)) ? 'Copied' : 'Cannot copy', i.message.slice(0, 120), 'info'); });

/* ===================== VOICE COMMANDS (Thai, push to talk) ===================== */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const THAI_NUM = { 'หนึ่ง': '1', 'สอง': '2', 'สาม': '3', 'สี่': '4', 'ห้า': '5', 'หก': '6', 'เจ็ด': '7', 'แปด': '8', 'เก้า': '9', 'สิบ': '10', 'ศูนย์': '0' };
function voiceListen(){
  if (!SR) return;
  kzFindStart();
  const rec = new SR(); rec.lang = 'th-TH'; rec.interimResults = true; rec.maxAlternatives = 1;
  const hud = $('voiceHud'); hud.hidden = false; hud.innerHTML = '<i></i> Listening… speak now';
  $('voiceBtn').classList.add('live');
  let final = '';
  rec.onresult = e => { const t = [...e.results].map(r => r[0].transcript).join(''); hud.innerHTML = `<i></i> “${esc(t)}”`; if (e.results[e.results.length - 1].isFinal) final = t; };
  rec.onerror = e => { hud.innerHTML = e.error === 'not-allowed' ? 'Microphone not allowed' : e.error === 'network' ? 'Voice commands need an internet connection' : 'Did not catch that, try again'; };
  rec.onend = () => { $('voiceBtn').classList.remove('live'); setTimeout(() => { hud.hidden = true; }, final ? 1800 : 2600); if (final) runVoice(final); };
  try { rec.start(); } catch { hud.hidden = true; }
}
function runVoice(raw){
  let t = ` ${raw.toLowerCase()} `;
  Object.entries(THAI_NUM).forEach(([w, d]) => { t = t.split(w).join(` ${d} `); });
  t = t.replace(/เอ/g, ' a ').replace(/บี/g, ' b ').replace(/ซี/g, ' c ').replace(/\s+/g, ' ');
  const has = (...w) => w.some(x => t.includes(x));
  if (has('ทีวี', 'tv', 'kiosk', 'คีออส')){ setTab('3d'); setTimeout(enterKiosk, 200); return; }
  if (has('heatmap', 'ฮีท', 'ความเต็ม')){ setMode('fill'); return; }
  if (has('age', 'อายุ', 'x-ray', 'เอ็กซ์เรย์')){ setMode('age'); return; }
  if (has('normal', 'ปกติ')){ setMode('normal'); clearFly(); return; }
  if (has('ย้อน', 'undo', 'อันดู')){ doUndo(); return; }
  if (has('ส่งกะ', 'รายงาน', 'handover', 'report')){ setTab('insights'); return; }
  if (has('สแกนเข้า', 'รับงาน', 'scan in')){ setTab('in'); return; }
  if (has('สแกนออก', 'scan out')){ setTab('out'); return; }
  if (has('ตัดสิน', 'disposition')){ setTab('dispo'); return; }
  if (has('หยิบ', 'pick')){ openPick(); return; }
  if (has('เดิน', 'walk')){ setTab('3d'); setTimeout(() => S3.walkStart(), 200); return; }
  if (has('เกิน', 'over')){ setTab('overview'); quickFilter('ALL', 'over_24'); return; }
  const z = t.match(/(\d{1,2})\s*(?:ชั้น)?\s*([abc])\b/);
  if (z && +z[1] >= 1 && +z[1] <= RACKS){ const sk = `${z[1]}${z[2].toUpperCase()}`; setTab('3d'); setTimeout(() => { S3.flyTo(`${sk}-4-1`); kzFindDone('voice'); }, 250); toast('Voice command', `Shelf ${sk}`, 'info'); return; }
  const q = t.replace(/\s/g, '').replace(/^(หา|ค้นหา)/, '').toUpperCase();
  setTab(tab === 'overview' ? 'overview' : '3d');
  setTimeout(() => { $('flyBox').value = q; flySearch(q, 'voice'); }, 250);
}
$('voiceBtn').hidden = !SR;
$('voiceBtn').addEventListener('click', voiceListen);

/* ===================== GUIDE (one-page standard work) + FIRST-RUN TOUR ===================== */
function openGuide(){
  $('guideBody').innerHTML = `
    <div class="g-rules"><div><b>24</b><span>h to ship out of MRB</span></div><div><b>7</b><span>units/tray (pocket 5 skipped)</span></div><div><b>&gt;7</b><span>days = Over Aging</span></div><div><b>48</b><span>shelves (16 racks × A/B/C · 2 islands)</span></div></div>
    <div class="g-grid">
      <section><h4>1 · Scan In</h4><ol><li>Log in / enter the operator name</li><li>Choose Product · Defect · Symptom · Severity · Repairable (set once)</li><li>Scan the HSA serial · the system shows shelf-stack-tray-pocket and lights it green in 3D</li><li>Place the unit in the pocket shown (skip pocket 5) · a full tray (7 units) → next tray on top</li><li>Poka-yoke: when on, a new tray needs its QR label scanned first</li></ol></section>
      <section><h4>2 · Disposition</h4><ol><li>Engineer / supervisor chooses the destination: Repaired → Drive area · Return TD · Scrap</li><li>Eng Comment allowed · select several units and set them together</li><li>Scrap one unit at a time: scan the serial to confirm first</li></ol></section>
      <section><h4>3 · Scan Out</h4><ol><li>Scan serial → system shows the location → pick → record out to the destination</li><li>Several units: Pick List, walk stops 1, 2, 3 in 3D and tick</li><li>Must leave within 24 h (red = over)</li></ol></section>
      <section><h4>4 · Shift handover</h4><ol><li>Insights → Shift handover → "Copy + open Teams"</li><li>Cycle Count 3 trays per shift (count without looking at the system)</li><li>Units over 24 h → "Draft email" to the Product engineer</li></ol></section>
      <section><h4>5 · Find units fast</h4><ul><li><kbd>Ctrl</kbd>+<kbd>K</kbd> Type serial / shelf / command</li><li>search box in 3D → fly to it</li><li>QR scan button · mic button for voice commands</li></ul></section>
      <section><h4>6 · Hold units · no Scrap</h4><ol><li>Put on Hold with name + reason (Scan In / Disposition / details page)</li><li>The system locks Scrap / Scan OUT / Pick / delete for Hold units</li><li>Releasing a Hold needs an approver name · check Hold units every shift in Insights</li><li>If there is a HOLD zone, Hold units must be in it</li></ol></section>
      <section><h4>7 · Shelf zones</h4><ol><li>⋯ → Zone settings: which shelf accepts which Product / Defect, or HOLD only</li><li>Wrong-zone placement is not saved · Smart tray suggestion only picks the right zone</li><li>Print zone labels (with shelf QR) and stick them on the shelves</li></ol></section>
      <section><h4>8 · System down / Backup</h4><ul><li>Data is on the server + automatic backup</li><li>Offline: keep working, the system sends the data when it is back</li><li>⋯ → "Print backup sheet" every shift, to find units + write in/out when the system is down</li></ul></section>
      <section><h4>9 · Shortcuts</h4><ul><li><kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd> Undo / Redo</li><li><kbd>Ctrl</kbd>+<kbd>S</kbd> Save Data Entry</li><li><kbd>Esc</kbd> Leave TV mode / walk mode</li><li>Bell button = desktop alerts · A+ / A- text size</li></ul></section>
    </div>`;
  if (!$('guideDialog').open) $('guideDialog').showModal();
}
function printGuide(){
  const w = window.open('', '_blank'); if (!w) return;
  w.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>HSA MRB STORAGE · Standard Work</title><style>@page{size:A4;margin:12mm}body{font-family:"IBM Plex Sans Thai","Segoe UI",Tahoma,sans-serif;font-size:10.5pt;color:#111}h1{font-size:17pt;margin:0 0 8px;border-bottom:3px solid #6EBE49}h4{margin:0 0 4px;font-size:11.5pt}.g-rules{display:flex;gap:8px;margin-bottom:10px}.g-rules div{border:1px solid #ccc;border-radius:6px;padding:6px 10px}.g-rules b{font-size:16pt;display:block}.g-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}section{border:1px solid #ddd;border-radius:6px;padding:8px 10px}ol,ul{margin:0;padding-left:18px}kbd{border:1px solid #999;border-radius:3px;padding:0 4px;font-size:9pt}</style></head><body><h1>HSA MRB STORAGE · Standard Work</h1>${$('guideBody').innerHTML}<script>window.onload=function(){window.print()}<\/script></body></html>`);
  w.document.close(); stampPrint(w, 'Standard Work · 1-page guide');
}
$('guideBtn').addEventListener('click', openGuide);
$('guidePrint').addEventListener('click', printGuide);
$('guideDialog').addEventListener('click', e => { if (e.target.closest('[data-close]')) $('guideDialog').close(); });
$('tourBtn').addEventListener('click', startTour);
const TOUR = [
  ['#tabs', 'Left menu', 'Dashboard · Scan In · Disposition · Scan Out · More (3D · Insights · WIP · Data Entry · My Request · Training)'],
  ['.toolbar', 'Common buttons', 'Operator name · Scan In / Out · Pick List · Undo · ⋯ More = Import / Export / QR labels / zones'],
  ['#filterPanel', 'MRB system filters', 'Product · Defect · Status · Aging · FY · WW · Reset / Refresh · filter every chart, table and 3D'],
  ['.mrb-kpis', 'KPI · click to filter', 'Total WIP · Pending · Waiting Scan OUT · Scan OUT · Over Aging · click a card to see only that group, click again to clear'],
  ['#addPanel', 'Quick Scan In', 'Scan serials right from this page, using the settings on the Scan In page'],
  ['#flyForm', 'Search and fly to it', 'Type a serial or a shelf (e.g. 3B) and press Enter · QR scan button · mic button for voice commands'],
  ['#modeSeg', 'Destination / Heatmap / X-ray', 'See destinations, how full trays are, or unit age through the shelves'],
  ['#tmBar', 'Time Machine', 'Slide back to see the MRB room at any time, or press Play to replay'],
  ['#kioskBtn', 'TV / Andon mode', 'Keep it open on the room screen, with a status light per rack and a scrolling alert bar'],
  ['#rackGrid', '2D Rack Position Layout', '7 cells = 7 stacks of the shelf · coloured by each unit (Color by Status / Aging) · click to see trays and pockets'],
  ['#cmdkBtn', 'Ctrl + K', 'Shortcut to everything: type a command, shelf or serial from any page'],
  ['#guideBtn', 'Guide', '1-page guide (Standard Work) or start this tour again'],
];
const tour = { i: 0, el: null };
function startTour(){
  if ($('guideDialog').open) $('guideDialog').close();
  if (kiosk.on) exitKiosk();
  setTab('overview');
  tour.i = 0;
  if (!tour.el){
    tour.el = document.createElement('div'); tour.el.className = 'tour';
    tour.el.innerHTML = '<div class="tour-spot"></div><div class="tour-tip" role="dialog" aria-live="polite"><span class="tour-n"></span><b></b><p></p><div><button type="button" class="btn ghost sm" data-tour="skip">Skip</button><button type="button" class="btn ghost sm" data-tour="back">Undo</button><button type="button" class="btn primary sm" data-tour="next">Next</button></div></div>';
    document.body.appendChild(tour.el);
    tour.el.addEventListener('click', e => { const b = e.target.closest('[data-tour]'); if (!b) return; const a = b.dataset.tour; if (a === 'skip') endTour(); else { tour.i += a === 'next' ? 1 : -1; if (tour.i >= TOUR.length) endTour(); else showTour(); } });
  }
  tour.el.hidden = false; showTour();
}
function showTour(){
  tour.i = Math.max(0, tour.i);
  const [sel, title, text] = TOUR[tour.i], target = document.querySelector(sel);
  if (!target || !target.offsetParent){ tour.i++; if (tour.i < TOUR.length) showTour(); else endTour(); return; }
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  setTimeout(() => {
    const r = target.getBoundingClientRect(), pad = 8, spot = tour.el.querySelector('.tour-spot'), tip = tour.el.querySelector('.tour-tip');
    Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${Math.min(r.height + pad * 2, innerHeight - 20)}px` });
    tip.querySelector('.tour-n').textContent = `${tour.i + 1} / ${TOUR.length}`;
    tip.querySelector('b').textContent = title; tip.querySelector('p').textContent = text;
    tip.querySelector('[data-tour="back"]').disabled = tour.i === 0;
    tip.querySelector('[data-tour="next"]').textContent = tour.i === TOUR.length - 1 ? 'Done' : 'Next';
    const below = r.bottom + 190 < innerHeight;
    tip.style.top = `${Math.max(12, below ? r.bottom + 14 : r.top - 14 - tip.offsetHeight)}px`;
    tip.style.left = `${Math.min(innerWidth - tip.offsetWidth - 12, Math.max(12, r.left))}px`;
  }, 420);
}
function endTour(){ if (tour.el) tour.el.hidden = true; localStorage.setItem('mrbTourV1', '1'); }

/* ===================== TRAINING (practical checklist + quiz, results shared on the server) ===================== */
const TRAIN_PASS = 0.8, TRAIN_QN = 10;
const TRAIN_PRACTICAL = [
  'Scan In: set Product / Defect / Symptom → scan the serial → place it in the pocket shown (skip pocket 5) → press ✓ Placed',
  'Disposition: set the destination + Eng Comment for 1 unit and for several units together',
  'Scan Out: scan the serial, pick from the right pocket, and use Pick List for several units',
  'Find a unit: type the serial in the 3D search box and pick from the right tray',
  'Put on Hold (name + reason) and know that releasing needs an approver',
  'Know how to use the paper sheet when the system is down',
];
const TRAIN_QUIZ = [
  { id: 'sla', q: 'Units in HSA MRB must be shipped out within how many hours?', c: ['8 h', '12 h', '24 h', '7 days'], a: 2, why: 'The line target is out within 24 h because units are sold on to the Drive area · red = over 24 h' },
  { id: 'pocket', q: 'Blue 8-pocket tray (2 rows × 4): which pocket is always empty?', c: ['Pocket 1', 'Pocket 4', 'Pocket 5', 'Pocket 8'], a: 2, why: 'Pocket 5 is always empty, so a tray holds 7 units' },
  { id: 'stack', q: 'How many trays per stack, and how many stacks per shelf?', c: ['4 trays · 5 stacks', '6 trays · 7 stacks', '8 trays · 6 stacks', '6 trays · 10 stacks'], a: 1, why: '1 stack = 6 trays · 1 shelf = 7 stacks in one row (smaller shelves than the Resonance lab)' },
  { id: 'name', q: 'Location "3B" means what?', c: ['Rack B, shelf 3', 'Rack 3, shelf B (middle)', 'Stack 3, tray B', 'Room 3, row B'], a: 1, why: 'Number = rack, letter = shelf · A bottom, B middle, C top' },
  { id: 'editor', q: 'What must you do before scanning units?', c: ['Refresh the page', 'Log in / enter your name in the box "Operator"', 'Press Export', 'Nothing'], a: 1, why: 'The operator name is stored with every Scan IN / OUT / Disposition for traceability' },
  { id: 'layout', q: 'Which rack is back to back with rack 1?', c: ['Rack 2', 'Rack 5', 'Rack 8', 'Rack 9'], a: 2, why: 'Rack numbers run in a U on each island: row 1 = 1→4, row 2 = 5→8 coming back, so rack 1 is back to back with rack 8 (pick rack 8 from the centre aisle)' },
  { id: 'dup', q: 'What does the system do if you scan a serial that is already in MRB?', c: ['Saves it again', 'Does not save, and shows where the unit is', 'Moves the unit to a new pocket', 'Deletes the old unit'], a: 1, why: 'The system refuses the double scan and tells you where that unit is' },
  { id: 'over7', q: '"Over Aging" in the MRB system means a unit that has been in how long?', c: ['Over 24 h', 'Over 3 days', 'Over 7 days', 'Over 30 days'], a: 2, why: 'Over Aging = in for more than 7 days (as in the MRB WIP Storage system), needs special follow-up' },
  { id: 'pending', q: 'Status "Pending Update Status" (wait_eng) means what?', c: ['Left MRB', 'No Disposition yet, waiting for the engineer', 'Repair finished', 'Put on Hold'], a: 1, why: 'A unit with no destination waits for the engineer’s decision before Scan OUT' },
  { id: 'scrap', q: 'Setting Scrap for one unit on the Disposition page needs what extra step?', c: ['Nothing', 'Scan that unit’s serial to confirm', 'Enter a password', 'Export first'], a: 1, why: 'You must scan the matching serial first, to prevent scrapping the wrong unit' },
  { id: 'hold', q: 'What can you not do with a unit on HOLD?', c: ['Only Scrap', 'Only Scan OUT', 'No Scrap / Scan OUT / pick / delete at all', 'Everything is allowed'], a: 2, why: 'Hold units are fully blocked until the Hold is released with an approver' },
  { id: 'poka', q: 'With Poka-yoke on, what must you do when you start a new tray?', c: ['Nothing', 'Scan that tray’s QR label first, then the system saves', 'Take a photo', 'Change the Product'], a: 1, why: 'Scan the tray label that matches the system, to prevent the wrong tray' },
  { id: 'find', q: 'What is the fastest way to find 1 unit?', c: ['Walk and check every tray', 'Ask a colleague', 'Type the serial in the search box / Ctrl+K, the system shows shelf-stack-tray-pocket', 'Open Excel'], a: 2, why: 'The system shows the location down to the pocket and flies to the tray in 3D' },
  { id: 'undo', q: 'You scanned the wrong unit a moment ago. Fastest fix?', c: ['Delete everything', 'Press "Undo" or "Delete last (wrong scan)"', 'Import again', 'Call IT'], a: 1, why: 'Undo / delete last undoes it at once and is recorded in the Audit Log' },
  { id: 'paper', q: 'The system is down for a long time. What do you do?', c: ['Stop receiving units', 'Use the paper sheet printed every shift, write in–out, key it in later', 'Place anywhere', 'Wait for IT'], a: 1, why: 'The backup sheet has every unit’s location + a form to write in/out by hand' },
];
let train = readJSON(K.train, { attempts: [] }), trainQuiz = null;
const saveTrain = () => writeJSON(K.train, train);
const trainKey = a => (String(a.empId || '').trim().toUpperCase()) || ('N:' + String(a.name || '').trim().toLowerCase().replace(/\s+/g, ' '));
const fmtDT = t => fmtStamp(new Date(t).toISOString());
function trainPeople(){
  const by = {};
  (train.attempts || []).forEach(a => { (by[trainKey(a)] ||= []).push(a); });
  return Object.values(by).map(list => {
    list.sort((x, y) => x.at - y.at);
    const best = [...list].sort((x, y) => (y.passed - x.passed) || (y.score / y.total - x.score / x.total) || (y.at - x.at))[0], last = list[list.length - 1];
    return { name: last.name, empId: last.empId || '', crew: last.crew, best, tries: list.length, passedAt: (list.find(a => a.passed) || {}).at || null };
  }).sort((a, b) => (a.crew || '').localeCompare(b.crew || '') || a.name.localeCompare(b.name, 'th'));
}
function renderTrain(){
  const people = trainPeople(), crewF = $('trCrewFilter').value;
  $('trKpis').innerHTML = ['A', 'B', 'C'].map(c => { const ps = people.filter(p => p.crew === c); return `<div class="tr-kpi"><span>Shift ${c}</span><b>${ps.filter(p => p.best.passed).length}</b><small>Passed out of ${ps.length} Trainees</small></div>`; }).join('')
    + `<div class="tr-kpi all"><span>All 3 shifts</span><b>${people.filter(p => p.best.passed).length}</b><small>Passed out of ${people.length} people</small></div>`;
  const rows = people.filter(p => !crewF || p.crew === crewF);
  $('trTable').innerHTML = `<thead><tr><th>Name</th><th>Employee ID</th><th>Shift</th><th>Result</th><th>Best score</th><th>Practical</th><th>Pass date</th><th>Trainer</th><th>Tests (times)</th></tr></thead><tbody>${
    rows.map(p => `<tr><td><b>${esc(p.name)}</b></td><td>${esc(p.empId || '-')}</td><td>${esc(p.crew || '-')}</td><td><span class="badge ${p.best.passed ? 'normal' : 'over'}">${p.best.passed ? 'Passed' : 'Not passed'}</span></td>
      <td class="num">${p.best.score}/${p.best.total}</td><td class="num">${p.best.practical.filter(Boolean).length}/${TRAIN_PRACTICAL.length}</td><td>${p.passedAt ? fmtDT(p.passedAt) : '-'}</td><td>${esc(p.best.trainer || '-')}</td><td class="num">${p.tries}</td></tr>`).join('')
    || `<tr><td colspan="9" class="hint-small" style="text-align:center;padding:18px">No training results yet${crewF ? ` in shift ${crewF}` : ''}</td></tr>`}</tbody>`;
}
function trainStart(){
  const name = $('trName').value.trim(), crew = $('trCrew').value, trainer = $('trTrainer').value.trim();
  if (!name || !crew || !trainer){ toast('Fill in every field', 'Needs trainee name, shift and trainer name', 'warn'); return; }
  trainQuiz = [...TRAIN_QUIZ].sort(() => Math.random() - 0.5).slice(0, TRAIN_QN).map(q => ({ ...q, order: q.c.map((_, i) => i).sort(() => Math.random() - 0.5) }));
  $('trQuiz').innerHTML = trainQuiz.map((q, n) => `<fieldset class="tr-q" data-q="${n}"><legend><b>${n + 1}.</b> ${esc(q.q)}</legend>${q.order.map(i => `<label class="tr-opt"><input type="radio" name="trq${n}" value="${i}"><span>${esc(q.c[i])}</span></label>`).join('')}</fieldset>`).join('')
    + `<div class="tr-actions"><button class="btn primary" type="button" id="trSubmit">Submit answers</button><span class="hint-small">Pass with ${Math.ceil(TRAIN_QN * TRAIN_PASS)}/${TRAIN_QN} or more and all practical items done</span></div>`;
  $('trResult').hidden = true; $('trQuiz').hidden = false;
  $('trSubmit').addEventListener('click', trainSubmit);
  $('trQuiz').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function trainSubmit(){
  const picks = trainQuiz.map((q, n) => { const r = document.querySelector(`input[name="trq${n}"]:checked`); return r ? Number(r.value) : null; });
  const missing = picks.findIndex(v => v === null);
  if (missing >= 0){ toast('Not all answered', `Question ${missing + 1} has no answer selected`, 'warn'); document.querySelector(`.tr-q[data-q="${missing}"]`).scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  const wrong = trainQuiz.filter((q, n) => picks[n] !== q.a), practical = [...document.querySelectorAll('#trPractical input')].map(i => i.checked);
  const score = trainQuiz.length - wrong.length, total = trainQuiz.length, passed = score / total >= TRAIN_PASS && practical.every(Boolean);
  const att = { id: newId(), at: Date.now(), name: $('trName').value.trim(), empId: $('trEmp').value.trim(), crew: $('trCrew').value, trainer: $('trTrainer').value.trim(), score, total, passed, practical, wrong: wrong.map(q => q.id) };
  train.attempts = [...(train.attempts || []), att]; saveTrain();
  $('trQuiz').hidden = true; $('trResult').hidden = false;
  $('trResult').innerHTML = `<div class="tr-score ${passed ? 'ok' : 'no'}"><b>${score}/${total}</b><span>${passed ? '✓ Training passed' : '✗ Not passed yet'}</span>
      <small>${!practical.every(Boolean) ? 'Practical not complete · ' : ''}${score / total < TRAIN_PASS ? `Need ${Math.ceil(total * TRAIN_PASS)} or more correct · ` : ''}Result saved ${fmtDT(att.at)}</small></div>
    ${wrong.length ? `<h4>Wrong answers · review before retesting</h4>${wrong.map(q => `<div class="tr-why"><b>${esc(q.q)}</b><span>Correct answer: ${esc(q.c[q.a])}</span><small>${esc(q.why)}</small></div>`).join('')}` : ''}
    <div class="tr-actions"><button class="btn soft" type="button" id="trAgain">${passed ? 'Next person' : 'Retest'}</button></div>`;
  $('trAgain').addEventListener('click', () => { if (passed){ ['trName', 'trEmp'].forEach(id => { $(id).value = ''; }); document.querySelectorAll('#trPractical input').forEach(i => { i.checked = false; }); $('trResult').hidden = true; $('trName').focus(); } else trainStart(); });
  toast(passed ? 'Training passed' : 'Result saved', `${att.name} · ${score}/${total}`, passed ? 'success' : 'warn');
  renderTrain();
}
function trainExport(){
  const cols = ['Name', 'Employee ID', 'Shift', 'Result', 'Score', 'Practical', 'Trainer', 'Date / time'];
  const rows = [...(train.attempts || [])].sort((a, b) => a.at - b.at).map(a => ({ 'Name': a.name, 'Employee ID': a.empId, 'Shift': a.crew, 'Result': a.passed ? 'Passed' : 'Failed', 'Score': `${a.score}/${a.total}`, 'Practical': `${a.practical.filter(Boolean).length}/${TRAIN_PRACTICAL.length}`, 'Trainer': a.trainer, 'Date / time': fmtDT(a.at) }));
  downloadFile(`HSA_MRB_Training_${stamp()}.csv`, toCSV(cols, rows));
}
function trainPrint(){
  const crewF = $('trCrewFilter').value, people = trainPeople().filter(p => !crewF || p.crew === crewF);
  const w = window.open('', '_blank'); if (!w){ toast('Cannot open the print page', 'Allow pop-ups for this page first', 'error'); return; }
  w.document.write(`<!doctype html><meta charset="utf-8"><title>HSA MRB STORAGE training record</title><style>body{font-family:Tahoma,sans-serif;margin:24px;color:#111} h1{font-size:20px;margin:0} p{margin:4px 0 14px;color:#444;font-size:13px} table{width:100%;border-collapse:collapse;font-size:12.5px} th,td{border:1px solid #999;padding:7px 6px;text-align:left} th{background:#eee} td.s{width:110px} @media print{button{display:none}}</style>
    <h1>HSA MRB STORAGE usage training record${crewF ? ` · Shift ${crewF}` : ' · all 3 shifts'}</h1>
    <p>HSA MRB repair line · pass criteria: test ${Math.ceil(TRAIN_QN * TRAIN_PASS)}/${TRAIN_QN} or more and practical complete ${TRAIN_PRACTICAL.length} items · printed ${fmtDT(Date.now())}</p>
    <table><tr><th>#</th><th>Full name</th><th>ID</th><th>Shift</th><th>Training date</th><th>Score</th><th>Result</th><th>Trainer</th><th>Trainee signature</th><th>Trainer signature</th></tr>
    ${people.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.name)}</td><td>${esc(p.empId)}</td><td>${esc(p.crew)}</td><td>${fmtDT(p.best.at)}</td><td>${p.best.score}/${p.best.total}</td><td>${p.best.passed ? 'Passed' : 'Failed'}</td><td>${esc(p.best.trainer)}</td><td class="s"></td><td class="s"></td></tr>`).join('')}
    </table><p style="margin-top:28px">Checked by ............................................ Date ....................</p><button onclick="print()">Print</button>`);
  w.document.close(); stampPrint(w, 'Training Record');
}
$('trPractical').innerHTML = TRAIN_PRACTICAL.map((t, i) => `<label class="tr-check"><input type="checkbox" data-p="${i}"><span>${esc(t)}</span></label>`).join('');
const trManualLoad = () => { const f = $('trManualFrame'); if ($('trManual').open && !f.getAttribute('src') && tab === 'train') f.src = 'manual.html'; };
$('trManual').addEventListener('toggle', trManualLoad);
addEventListener('message', e => {
  const f = $('trManualFrame'); if (e.source !== f.contentWindow) return;
  const h = e.data && e.data.rsManualHeight; if (Number.isFinite(h) && h > 100) f.style.height = Math.min(Math.ceil(h) + 4, 20000) + 'px';
  const y = e.data && e.data.rsManualScroll; if (Number.isFinite(y)) scrollTo({ top: f.getBoundingClientRect().top + scrollY + y - 80, behavior: 'smooth' });
});
$('trStart').addEventListener('click', trainStart);
$('trCrewFilter').addEventListener('change', renderTrain);
$('trExport').addEventListener('click', trainExport);
$('trPrint').addEventListener('click', trainPrint);

/* ===================== THEME / FONT SIZE ===================== */
const isDark = () => document.documentElement.dataset.theme === 'dark';
function applyTheme(t){
  if (t === 'dark') document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme;
  const lbl = document.querySelector('#themeBtn span'); if (lbl) lbl.textContent = isDark() ? 'Light mode' : 'Dark mode';
  S3.applyTheme();
}
$('themeBtn').addEventListener('click', () => { const t = isDark() ? 'light' : 'dark'; applyTheme(t); localStorage.setItem(K.theme, t); });
/* A+ / A- (as in the MRB system): zooms the whole page 80–140 % */
function setZoom(z){ z = Math.max(0.8, Math.min(1.4, Math.round(z * 100) / 100)); document.documentElement.style.zoom = z === 1 ? '' : z; localStorage.setItem('mrbFontV1', z); setTimeout(S3.resize, 60); }
$('fontUp').addEventListener('click', () => setZoom((+localStorage.getItem('mrbFontV1') || 1) + 0.1));
$('fontDown').addEventListener('click', () => setZoom((+localStorage.getItem('mrbFontV1') || 1) - 0.1));

/* ===================== TABS / SEARCH / REFRESH ===================== */
const TITLES = {
  overview: ['MRB WIP Dashboard', 'HSA units in MRB · Scan OUT target 24 h'],
  in: ['Scan In', 'Receive units · the system assigns the pocket'],
  dispo: ['Disposition', 'Engineering decision for each unit'],
  out: ['Scan Out', 'Ship units to Drive area · Return TD · Scrap'],
  '3d': ['3D Store', 'HSA MRB area · 16 racks · 3 repair lines + LINE PRIME'],
  insights: ['Insights', 'Handover · Forecast · Kaizen · Cycle Count · Audit Log'],
  units: ['WIP / History', 'Units in store · Scan OUT history'],
  entry: ['Data Entry', 'Edit store units as a table'],
  myreq: ['My Request', 'My work'],
  train: ['Training', 'Guide · Practical · Quiz · Results for 3 shifts'],
};
/* language button: shows the language you switch TO */
{ const th = document.documentElement.lang === 'th'; $('langBtn').querySelector('.lang-lbl').textContent = th ? 'English' : 'ภาษาไทย'; $('langBtn').classList.toggle('is-th', th); }
let tab = 'overview';
function setTab(t){
  if (!TITLES[t]) t = 'overview';
  if (tab === 'entry' && t !== 'entry' && entry.dirty && !confirm('Data Entry has unsaved edits · leave without saving?')) return;
  if (tab === 'entry' && t !== 'entry') setDirty(false), entry.rows = null;
  tab = t;
  document.body.dataset.tab = t;
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  if (S3.walking() && t !== '3d' && t !== 'overview') S3.walkStop();
  document.querySelectorAll('#tabs [data-tab]').forEach(b => { const on = b.dataset.tab === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  if (!['overview', 'in', 'dispo', 'out'].includes(t)) $('tabMore').open = true;
  if ((document.querySelector('.view:not([hidden])') || {}).id !== `view-${t}`) scrollTo(0, 0);   /* a new page starts at its top (no blank gap left from the last page's scroll) */
  document.querySelectorAll('.view').forEach(v => { v.hidden = v.id !== `view-${t}`; });
  $('pageTitle').textContent = TITLES[t][0]; $('pageSub').textContent = TITLES[t][1]; $('pageSub').title = TITLES[t][1];
  /* one 3D stage: on the Dashboard (smaller) or the 3D tab (full) */
  const slot = t === 'overview' ? $('overview3dSlot') : $('full3dSlot');
  if ($('stagePanel').parentElement !== slot) slot.appendChild($('stagePanel'));
  const g3 = placeStage(t);
  localStorage.setItem('mrbTabV1', t);
  render();
  if (t === '3d' || t === 'overview' || g3) setTimeout(() => S3.start(), 30); else S3.stop();
  if (t === 'in') setTimeout(() => $('inScan').focus(), 30);
  if (t === 'out') setTimeout(() => $('outScan').focus(), 30);
  if (t === 'train') trManualLoad();
}
/* 3D guide on the Scan In / Scan Out pages: the one 3D stage moves into the page (turn off on slow PCs) */
const guideOn = () => localStorage.getItem('mrbGuideV1') !== '0';
const stageHome = { parent: $('stage').parentElement, next: $('stage').nextSibling };
function placeStage(t){
  const gs = t === 'in' ? $('inGuideSlot') : t === 'out' ? $('outGuideSlot') : null, stg = $('stage');
  document.querySelectorAll('.guide-on').forEach(c => { c.checked = guideOn(); });
  document.querySelectorAll('.guide-slot').forEach(x => x.classList.toggle('off', !guideOn()));
  if (gs && guideOn()){ if (stg.parentElement !== gs) gs.appendChild(stg); return true; }
  if (stg.parentElement !== stageHome.parent) stageHome.parent.insertBefore(stg, stageHome.next);
  return false;
}
document.querySelectorAll('.guide-on').forEach(c => c.addEventListener('change', () => {
  localStorage.setItem('mrbGuideV1', c.checked ? '1' : '0');
  const on = placeStage(tab); if (on) setTimeout(() => S3.start(), 30); else if (tab === 'in' || tab === 'out') S3.stop();
}));
$('tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab); });
document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]'); if (g){ setTab(g.dataset.go); return; }
  if (e.target.closest('[data-over]')){ setTab('overview'); quickFilter('ALL', 'over_24'); $('tOldest').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  const un = e.target.closest('[data-unit]'); if (un && db.units[un.dataset.unit]){ openUnit(un.dataset.unit); return; }
  const rel = e.target.closest('[data-release]'); if (rel){ openHold([rel.dataset.release], 'release'); return; }
  const sh = e.target.closest('[data-shelf]'); if (sh){ openShelf(sh.dataset.shelf); return; }
  const qk = e.target.closest('[data-quick]'); if (qk){ const [s, a] = qk.dataset.quick.split('|'); quickFilter(s, a); return; }
  const qr = e.target.closest('[data-quick-row]'); if (qr){ const [s, a] = qr.dataset.quickRow.split('|'); quickFilter(s, a); return; }
  const ag = e.target.closest('[data-aging]'); if (ag){ quickFilter($('fStatus').value, ag.dataset.aging); return; }
  const gr = e.target.closest('[data-group]'); if (gr){ $(gr.dataset.group).value = gr.dataset.val; renderOverview(); return; }
});
['fProduct', 'fDefect', 'fStatus', 'fAging', 'fWw'].forEach(id => $(id).addEventListener('change', renderOverview));
$('fFy').addEventListener('change', () => { $('fWw').value = 'ALL'; buildFilterSelects(); renderOverview(); });
$('searchBox').addEventListener('input', renderOverview);
$('fReset').addEventListener('click', resetFilters);
$('fRefresh').addEventListener('click', () => { load(); buildOcc(); renderLists(); render(); toast('Refreshed', new Date().toLocaleTimeString('th-TH'), 'info'); });
$('viewAllBtn').addEventListener('click', viewAll);
$('findInput').addEventListener('focus', kzFindStart);
$('findInput').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  const q = cleanSn($('findInput').value); if (!q) return;
  let u = db.units[q];
  if (!u){ const m = Object.values(db.units).filter(x => x.sn.includes(q)).sort((a, b) => (a.outAt ? 1 : 0) - (b.outAt ? 1 : 0)); u = m[0]; if (m.length > 1) toast(`Found ${m.length} items`, 'Showing the first one · type the full serial to find one unit', 'info'); }
  if (!u){ toast('Serial not found', q, 'error'); beep(false); kz.miss.push({ t: Date.now(), note: q }); kzSave(); return; }
  $('findInput').value = '';
  kzFindDone('top');
  if ((tab === '3d' || tab === 'overview') && !u.outAt) S3.flyTo(u.loc);
  openUnit(u.sn);
});
$('editorName').addEventListener('change', () => { localStorage.setItem(K.editor, editor()); updateTabCounts(); });
$('moreMenu').addEventListener('click', e => { if (e.target.closest('.more-item') && !e.target.closest('label')) $('moreMenu').open = false; });
document.addEventListener('click', e => { if (!e.target.closest('#moreMenu')) $('moreMenu').open = false; });
/* More menu must always be on screen (user 2026-12-14: "the More button cannot be pressed" — on smaller screens it opened below the window edge) */
function placeMore(){
  const m = $('moreMenu'), pop = m.querySelector('.more-pop'); if (!m.open || !pop) return;
  const r = m.querySelector('summary').getBoundingClientRect(), below = innerHeight - r.bottom - 12, above = r.top - 84;   /* 84 = sticky top bar */
  const up = below < 320 && above > below;
  pop.classList.toggle('up', up);
  pop.style.maxHeight = `${Math.max(220, up ? above : below)}px`;
}
$('moreMenu').addEventListener('toggle', placeMore);
addEventListener('resize', placeMore); addEventListener('scroll', placeMore, { passive: true });
$('backupBtn').addEventListener('click', () => { $('moreMenu').open = false; });
$('backupDialog').addEventListener('click', e => { if (e.target.closest('[data-close]')) $('backupDialog').close(); });
$('undoBtn').addEventListener('click', doUndo);
$('redoBtn').addEventListener('click', doRedo);
document.addEventListener('keydown', e => {
  const inField = e.target.closest && e.target.closest('input, textarea, select');
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'){ e.preventDefault(); openCmdk(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's'){ if (tab === 'entry'){ e.preventDefault(); saveEntry(); } return; }
  if (inField) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z'){ e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y'){ e.preventDefault(); doRedo(); return; }
  if (e.key === 'Escape' && kiosk.on) exitKiosk();
});

function render(){
  updateTabCounts();
  if (tab === 'overview') renderOverview();
  if (tab === 'in') renderIn();
  if (tab === 'dispo') renderDispo();
  if (tab === 'out') renderOut();
  if (tab === 'units') renderList();
  if (tab === 'entry') renderEntry();
  if (tab === 'myreq') renderMine();
  if (tab === 'insights') renderInsights();
  if (tab === 'train') renderTrain();
  if (tab === '3d') S3.update();
  if (pick.open) renderPick();
  renderKiosk(); syncLights(); checkAlerts();
  lastUpdated = Date.now(); $('lastUpdated').textContent = new Date(lastUpdated).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
function refresh(){ buildOcc(); render(); }

/* another tab / another PC (through sync.js) changed the data */
window.addEventListener('storage', () => {
  load(); train = readJSON(K.train, { attempts: [] });
  Object.assign(kz, readJSON(K.kaizen, {}));
  renderLists(); buildOcc();
  const busy = document.activeElement && document.activeElement.closest && document.activeElement.closest('#dpBody, #entryTable, #lsTable, #ownerTable, #kzBody, #zoneBody');
  if (tab === 'entry' && entry.dirty) { updateTabCounts(); return; }
  if (!busy) render(); else updateTabCounts();
});

/* ---------- start ---------- */
(function init(){
  load();
  try { $('editorName').value = localStorage.getItem(K.editor) || ''; } catch {}
  applyTheme(localStorage.getItem(K.theme) === 'dark' ? 'dark' : 'light');
  const z = +localStorage.getItem('mrbFontV1'); if (z && z !== 1) document.documentElement.style.zoom = z;
  $('notifyBtn').setAttribute('aria-pressed', String(notif.on));
  renderLists();
  buildFilterBar('filterBar', chipState, renderOverview);
  buildFilterBar('jobFilterBar', jobChip, renderList);
  buildOcc();
  refreshFlyList();
  renderShift(); setInterval(renderShift, 60000);
  updateUndoUI();
  /* the dashboard refreshes itself every 30 s (as the MRB system does); other views every 60 s */
  setInterval(() => {
    if (document.hidden) return;
    const a = document.activeElement, typing = a && a.closest && a.closest('input, select, textarea');
    if (tab === 'overview' && !typing){ buildOcc(); renderOverview(); }
    else if (Date.now() - lastUpdated > 60000 && !typing && tab !== 'entry') refresh();
    checkAlerts();
  }, 30000);
  setInterval(refreshFlyList, 120000);
  const t = localStorage.getItem('mrbTabV1');
  setTab(TITLES[t] ? t : 'overview');
  if (!localStorage.getItem('mrbTourV1') && !document.body.classList.contains('role-viewer')) setTimeout(startTour, 1200);
})();
