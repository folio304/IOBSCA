'use strict';
/* Audit Work Manager - Version 2 - screens. No audit data is stored in this file. */
(() => {
const $ = s => document.querySelector(s), app = $('#app');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let token = '', db = null, dirty = false, drafts = {}, noteAt = null, installer = null, page = { v: '' }, filter = {}, picked = new Set(), activity = null, hist = {};
try { token = sessionStorage.getItem('awm') || ''; } catch (e) { /* storage may be blocked */ }
const keep = t => { token = t; try { t ? sessionStorage.setItem('awm', t) : sessionStorage.removeItem('awm'); } catch (e) { /* same */ } };

/* ---------- talking to the server ---------- */
let busy = 0;
async function api(action, data) {
  busy++; $('#busy').hidden = false; app.inert = true;
  try {
    if (!/^https?:/.test(window.API_URL || '')) throw new Error('The web app address is not set in config.js.');
    let r;
    try {
      const res = await fetch(window.API_URL, { method: 'POST', body: JSON.stringify({ action, data, token }), headers: { 'Content-Type': 'text/plain;charset=utf-8' } });
      r = await res.json();
    } catch (e) { throw new Error('Could not reach the server. Check your internet connection and try again.'); }
    if (!r.ok) {
      if (r.code === 'LOGIN') { keep(''); db = null; clean(); login(); }
      if (r.code === 'MUST_CHANGE') password(true);
      throw new Error(r.error);
    }
    return r.data;
  } finally { if (!--busy) { $('#busy').hidden = true; app.inert = false; } }
}
let tt;
function toast(m, bad) {
  const t = $('#toast'); t.textContent = m; t.className = bad ? 'bad' : ''; t.hidden = false;
  clearTimeout(tt); tt = setTimeout(() => t.hidden = true, bad ? 8000 : 4000);
}

/** A small question box. Gives back false, true, or the text written. */
function ask(head, text, okText, input) {
  const d = $('#ask'), t = d.querySelector('textarea'), y = d.querySelector('[value=yes]');
  d.querySelector('h2').textContent = head; d.querySelector('p').textContent = text || '';
  t.hidden = !input; t.required = !!input; t.value = ''; y.textContent = okText || 'OK'; d.returnValue = '';
  d.showModal(); (input ? t : y).focus();
  return new Promise(ok => d.addEventListener('close', () => ok(d.returnValue === 'yes' && (input ? t.value.trim() : true)), { once: true }));
}
const unsaved = () => dirty || Object.values(drafts).some(x => x.trim());
const clean = () => { dirty = false; drafts = {}; noteAt = null; };
const leave = async () => !unsaved() || await ask('Leave without saving?', 'What you have written on this check is not saved yet.', 'Leave');

/* ---------- data helpers ---------- */
let ix = {};
function index() {
  const by = (l, k) => new Map(l.map(x => [k(x), x]));
  ix = {
    check: by(db.checklist, x => x.id), branch: by(db.branches, x => x.id), user: by(db.users, x => x.id),
    asg: by(db.assignments, a => a.branchId + '|' + a.area + '|' + a.checkId), work: by(db.work, w => w.key), q: new Map(), f: new Map(), n: new Map()
  };
  const push = (m, x) => { const k = x.branchId + '|' + x.checkId; m.has(k) ? m.get(k).push(x) : m.set(k, [x]); };
  db.queries.forEach(q => push(ix.q, q)); db.files.forEach(f => push(ix.f, f)); db.notes.forEach(n => push(ix.n, n));
}
const role = () => db.me.role, admin = () => role() === 'admin';
const uname = id => (ix.user.get(id) || { name: id || '' }).name;
const asgOf = (b, c) => ix.asg.get(b + '|' + c.area + '|' + c.id) || ix.asg.get(b + '|' + c.area + '|');
const blank = { status: 'Yet to be started', wpRef: '', stage: 'Draft', rev: '0' };
const workOf = (b, c) => ix.work.get(b + '|' + c) || blank;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const day = s => s ? new Date(s.length === 10 ? s + 'T00:00:00+05:30' : s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '';
const stamp = s => s ? day(s) + ', ' + new Date(s).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '';
const areasList = () => [...new Set(db.checklist.map(c => c.area))];

/** Every check in every branch that this user can see, with its work. */
function items() {
  const out = [];
  for (const b of db.branches) for (const c of db.checklist) {
    if (c.active !== 'Y') continue;
    const a = asgOf(b.id, c);
    if (!admin() && !(a && (a.memberId === db.me.id || a.reviewerId === db.me.id))) continue;
    const w = workOf(b.id, c.id), k = b.id + '|' + c.id;
    const done = ['Submitted', 'Reviewed', 'Cleared'].includes(w.stage);
    out.push({ b, c, a, w, k, open: (ix.q.get(k) || []).filter(q => q.status !== 'Closed').length, files: (ix.f.get(k) || []).length, notes: ix.n.get(k) || [],
      late: !!(a && a.dueDate && a.dueDate < today() && !done) });
  }
  return out;
}
const mine = i => i.a && i.a.memberId === db.me.id, toReview = i => i.a && i.a.reviewerId === db.me.id;
function tally(l) {
  const t = { n: l.length, cl: 0, rv: 0, sb: 0, st: 0, no: 0, open: 0, late: 0, notes: 0, un: 0 };
  l.forEach(i => {
    const s = i.w.stage;
    if (s === 'Cleared') t.cl++; else if (s === 'Reviewed') t.rv++; else if (s === 'Submitted') t.sb++;
    else if (i.w.status !== blank.status || s === 'Returned') t.st++; else t.no++;
    t.open += i.open; t.late += i.late; t.notes += i.notes.length; t.un += !i.a;
  });
  return t;
}
const group = (l, f) => { const m = new Map(); l.forEach(x => { const k = f(x); m.has(k) ? m.get(k).push(x) : m.set(k, [x]); }); return m; };
const bar = t => `<div class="bar" role="img" aria-label="${t.cl} cleared, ${t.rv} reviewed, ${t.sb} submitted, ${t.st} in process, ${t.no} not started">${['cl', 'rv', 'sb', 'st'].map(k => `<i class="${k}" style="width:${t.n ? t[k] / t.n * 100 : 0}%"></i>`).join('')}</div>`;
const key = `<div class="key"><span><i class="cl"></i>Cleared</span><span><i class="rv"></i>Reviewed</span><span><i class="sb"></i>Submitted</span><span><i class="st"></i>In process</span><span><i class="no"></i>Not started</span></div>`;
const statusTag = s => `<span class="tag ${s === 'Done' ? 'g' : s === 'Work in Process' ? 'b' : ''}">${esc(s)}</span>`;
const stageTag = s => s === 'Draft' ? '' : `<span class="tag ${{ Submitted: 'a', Returned: 'r', Reviewed: 'b', Cleared: 'g' }[s]}">${s}</span>`;

/* ---------- login ---------- */
const logo = '<img src="images/icon-192.png" alt="">';
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const canInstall = () => !standalone() && (installer || /iphone|ipad/i.test(navigator.userAgent));
function login() {
  app.innerHTML = `<div class="login">${logo}<form data-form="login"><h1>Audit Work Manager</h1><p class="soft">Batra Deepak &amp; Associates</p>
  <label class="f"><span>User ID</span><input name="id" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
  <label class="f"><span>Password</span><input name="password" type="password" autocomplete="current-password" required></label>
  <button class="btn p">Log in</button></form>${canInstall() ? '<button class="link" data-act="install">Install this app</button>' : ''}</div>`;
}
function password(must) {
  app.innerHTML = `<div class="login">${logo}<form data-form="password"><h1>${must ? 'Set your own password' : 'Change password'}</h1><p class="soft">At least 10 characters, with letters and numbers.</p>
  <label class="f"><span>Current password</span><input name="current" type="password" autocomplete="current-password" required></label>
  <label class="f"><span>New password</span><input name="next" type="password" autocomplete="new-password" minlength="10" required></label>
  <label class="f"><span>New password again</span><input name="again" type="password" autocomplete="new-password" required></label>
  <button class="btn p">Save password</button>${must ? '' : '<button type="button" class="btn" data-act="back">Cancel</button>'}</form></div>`;
}
async function load() {
  const d = await api('load', {});
  if (!(d.version >= 2)) { app.innerHTML = `<div class="login">${logo}<form><h1>One step is left</h1><p class="pre">The Google side is still on version 1. The admin has to paste the new Code.gs in Apps Script, then use Deploy > Manage deployments > Edit > New version > Deploy.</p><button type="button" class="btn p" data-act="reload">Try again</button></form></div>`; throw new Error('The Google side needs the version 2 code.'); }
  db = d; index(); activity = null; hist = {};
}

/* ---------- frame ---------- */
const HOME = () => admin() ? 'dash' : role() === 'reviewer' ? 'review' : 'work';
function menu() {
  const l = items(), oq = l.reduce((n, i) => n + i.open, 0);
  if (admin()) return [['dash', 'Dashboard'], ['work', 'All work'], ['clear', 'To clear', l.filter(i => i.w.stage === 'Reviewed').length], ['queries', 'Queries', oq], ['reports', 'Reports'], ['assign', 'Assign work'], ['branches', 'Branches'], ['checklist', 'Checklist'], ['team', 'Team']];
  const m = [];
  if (role() === 'reviewer') m.push(['review', 'To review', l.filter(i => toReview(i) && i.w.stage === 'Submitted').length], ['all', 'My areas']);
  if (role() === 'member' || l.some(mine)) m.push(['work', 'My work', l.filter(i => mine(i) && i.w.stage === 'Returned').length]);
  m.push(['queries', 'Queries', oq]);
  return m;
}
const hash = p => '#' + [p.v, p.b, p.a, p.c].filter(x => x).map(encodeURIComponent).join('/');
async function go(p) {
  if (!await leave()) return;
  clean(); picked.clear(); if (p.v !== page.v || p.a !== page.a) filter = {};
  page = p; history.pushState(null, '', hash(p)); render(); scrollTo(0, 0);
}
function fromHash() {
  const [v, b, a, c] = location.hash.slice(1).split('/').map(decodeURIComponent);
  return v ? { v, b, a, c } : { v: HOME() };
}
const svg = p => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const IC = {
  dash: '<path d="M4 20V11M10 20V4M16 20v-6M21 20H3"/>', work: '<path d="M5 4h14v16H5zM8.5 9l1.3 1.3L12 8M8.5 15l1.3 1.3L12 14M14.5 9.5H16M14.5 15.5H16"/>', all: '<path d="M3 7h7l2 2h9v10H3z"/>',
  review: '<path d="M14 4H5v16h6M8 9h6M8 13h3"/><circle cx="16" cy="15" r="3.5"/><path d="M18.5 17.5 21 20"/>', clear: '<circle cx="12" cy="12" r="8.5"/><path d="m8 12 3 3 5-6"/>', queries: '<path d="M4 5h16v11H11l-4 4v-4H4zM9 10.5h6"/>',
  reports: '<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/>', assign: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-4 2.5-6 6-6s6 2 6 6M18 8v6M15 11h6"/>', branches: '<path d="M4 20V9l8-5 8 5v11M3 20h18M9 20v-6h6v6"/>',
  checklist: '<path d="M4 6l1.5 1.5L8 5M4 13l1.5 1.5L8 12M4 19.5h4M11 6.5h9M11 13.5h9M11 19.5h9"/>', team: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-4 2.5-6 6-6s6 2 6 6M15.5 5a3.5 3.5 0 0 1 0 6.5M17.5 14.5c2.300.8 3.5 2.600 3.5 5.5"/>',
  more: '<path d="M4 7h16M4 12h16M4 17h16"/>', refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.200-5.300L20 9.5M20 4.5v5h-5"/>', pw: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l3 3"/>', logout: '<path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/>', install: '<path d="M12 4v11M8 11l4 4 4-4M5 20h14"/>'
};
const own = () => [['refresh', 'Refresh'], ...(canInstall() ? [['install', 'Install app']] : []), ['pw', 'Change password'], ['logout', 'Log out']];
function render() {
  if (!db) return login();
  const V = { dash, work, all: work, review: queue, clear: queue, queries, assign, reports, branches, checklist, team };
  const only = ['dash', 'clear', 'assign', 'reports', 'branches', 'checklist', 'team'];
  if (!V[page.v] || (only.includes(page.v) && !admin())) page = { v: HOME() };
  const body = page.c ? check() : page.a ? area() : V[page.v]();
  const m = menu(), few = m.length <= 4 ? m.length : 4;
  const btn = ([v, t, n], i) => `<button data-go='${esc(JSON.stringify({ v }))}' class="${i >= few ? 'side' : ''}" ${page.v === v ? 'aria-current="page"' : ''}>${svg(IC[v])}<span>${t}</span>${n ? `<span class="n">${n}</span>` : ''}</button>`;
  app.innerHTML = `<div class="shell"><header class="top">${logo}<b>${esc(db.settings.firm)}</b><button data-act="refresh" aria-label="Refresh">${svg(IC.refresh)}</button></header>
  <nav aria-label="Main"><div class="firm">${logo}${esc(db.settings.firm)}</div>${m.map(btn).join('')}<button class="more" data-act="more" ${m.slice(few).some(x => x[0] === page.v) ? 'aria-current="page"' : ''}>${svg(IC.more)}<span>More</span></button>
  <div class="who"><b>${esc(db.me.name)}</b>${own().map(([a, t]) => `<button data-act="${a}">${svg(IC[a])}<span>${t}</span></button>`).join('')}</div></nav><main>${body}</main></div>
  <dialog id="more" class="sheet" aria-label="More"><b>${esc(db.me.name)}</b>${m.slice(few).map(([v, t]) => `<button class="m" data-go='${esc(JSON.stringify({ v }))}'>${svg(IC[v])}${t}</button>`).join('')}${own().map(([a, t]) => `<button class="m" data-act="${a}">${svg(IC[a])}${t}</button>`).join('')}<button class="btn" style="width:100%" data-act="closemore">Close</button></dialog>`;
}
const title = (t, s, right) => `<div class="head"><div><h1>${esc(t)}</h1><p class="soft">${esc(s || '')}</p></div><div class="row noprint">${right || ''}</div></div>`;
const table = (heads, rows, none) => rows.length ? `<div class="scroll"><table><thead><tr>${heads.map(h => `<th class="${h[0] === '#' ? 'num' : ''}">${esc(h.replace(/^#/, ''))}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td class="${heads[i][0] === '#' ? 'num' : ''} ${c === '' ? 'none' : ''}" data-h="${esc(heads[i].replace(/^#/, ''))}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : `<p class="empty">${esc(none || 'Nothing here yet.')}</p>`;
const goBtn = (p, t) => `<button class="link" data-go='${esc(JSON.stringify(p))}'>${esc(t)}</button>`;
const opts = (l, sel, first) => (first === undefined ? '' : `<option value="">${esc(first)}</option>`) + l.map(([v, t]) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(t)}</option>`).join('');

/* ---------- dashboard ---------- */
function dash() {
  const l = items(), t = tally(l);
  const head = title('Dashboard', db.settings.engagement + ' | ' + db.settings.period);
  if (!db.branches.length) return head + `<div class="panel"><h2>Start here</h2><ol><li>Add branches under ${goBtn({ v: 'branches' }, 'Branches')}</li><li>Add your team under ${goBtn({ v: 'team' }, 'Team')}</li><li>Switch off checks not needed for this period under ${goBtn({ v: 'checklist' }, 'Checklist')}</li><li>Give the work out under ${goBtn({ v: 'assign' }, 'Assign work')}</li></ol></div>`;
  const people = group(l.filter(i => i.a), i => i.a.memberId);
  const recent = [...db.notes].sort((a, b) => a.on < b.on ? 1 : -1).slice(0, 15), late = group(l.filter(i => i.late), i => i.b.id + '|' + i.c.area);
  return head + `<div class="tiles">${[['Total checks', t.n], ['Not started', t.no], ['In process', t.st], ['Waiting for review', t.sb], ['Waiting for admin', t.rv], ['Cleared', t.cl], ['Open queries', t.open, 1], ['Overdue', t.late, 1], ['Not assigned', t.un, 1], ['Observation notes', t.notes]].map(([a, n, bad]) => `<div class="${bad && n ? 'bad' : ''}"><b>${n}</b>${a}</div>`).join('')}</div>
  <div class="panel"><h2>Branches</h2>${key}${table(['Branch', 'Progress', '#Checks', '#Cleared', '#Open queries', '#Overdue', '#Notes'], db.branches.map(b => { const x = tally(l.filter(i => i.b === b)); return [goBtn({ v: 'work', b: b.id }, b.code + ' ' + b.name) + (b.status === 'Locked' ? ' <span class="tag">Locked</span>' : ''), bar(x), x.n, x.cl, x.open, x.late, x.notes]; }))}</div>
  <div class="panel"><h2>Team members</h2>${table(['Name', 'Progress', '#Checks', '#Not started', '#In process', '#Submitted', '#Open queries', '#Overdue'], [...people].map(([u, x]) => { x = tally(x); return [esc(uname(u)), bar(x), x.n, x.no, x.st, x.sb, x.open, x.late]; }), 'No work is assigned yet.')}</div>
  <div class="panel"><h2>Overdue areas</h2>${table(['Branch', 'Area', 'Team member', 'Due date', '#Pending checks'], [...late.values()].map(x => [esc(x[0].b.name), goBtn({ v: 'work', b: x[0].b.id, a: x[0].c.area }, x[0].c.area), esc(uname(x[0].a.memberId)), day(x[0].a.dueDate), x.length]), 'Nothing is overdue.')}</div>
  <div class="panel"><h2>Latest observations</h2>${table(['Branch', 'Area', 'Observation', 'Added by'], recent.filter(n => ix.check.has(n.checkId) && ix.branch.has(n.branchId)).map(n => { const c = ix.check.get(n.checkId); return [esc(ix.branch.get(n.branchId).name), goBtn({ v: 'work', b: n.branchId, a: c.area, c: c.id }, c.area + ' ' + c.sr), `<div class="pre">${esc(n.text.slice(0, 300) + (n.text.length > 300 ? '…' : ''))}</div>`, esc(uname(n.by) + ', ' + day(n.on))]; }), 'No observations so far.')}</div>`;
}

/* ---------- work ---------- */
const scope = () => items().filter(i => admin() ? true : page.v === 'work' ? mine(i) : toReview(i));
function work() {
  const l = scope(), g = group(page.b ? l.filter(i => i.b.id === page.b) : l, i => i.b);
  const head = title(admin() ? 'All work' : page.v === 'work' ? 'My work' : 'My areas', db.settings.period, page.b ? goBtn({ v: page.v }, 'Show all branches') : '');
  if (!g.size) return head + `<div class="panel empty">${admin() ? 'No branches added yet.' : 'No work is assigned to you yet. Your admin will assign areas to you.'}</div>`;
  return head + key + [...g].map(([b, x]) => `<div class="panel"><div class="row sp"><h2>${esc(b.code + ' ' + b.name)}</h2><span class="soft small">${b.status === 'Locked' ? '<span class="tag">Locked</span> ' : ''}${esc(b.period)}</span></div>${table(['Area', 'Progress', '#Checks', '#Pending', '#Returned', '#Open queries', admin() ? 'Team member' : 'Due date'], [...group(x, i => i.c.area)].map(([a, y]) => { const t = tally(y), s = y.find(i => i.a && !i.a.checkId) || y.find(i => i.a), as = s && s.a; return [goBtn({ v: page.v, b: b.id, a }, a), bar(t), t.n, t.no + t.st, y.filter(i => i.w.stage === 'Returned').length, t.open, admin() ? (as ? esc(uname(as.memberId)) : '<span class="tag r">Not assigned</span>') : (as && as.dueDate ? day(as.dueDate) + (t.late ? ' <span class="tag r">Overdue</span>' : '') : '')]; }))}</div>`).join('');
}
function row(i, pick, where) {
  return `<div class="item">${pick ? `<input type="checkbox" data-pick="${esc(i.k)}" aria-label="Select check ${esc(i.c.sr)}" ${picked.has(i.k) ? 'checked' : ''}>` : ''}<span class="sr">${esc(i.c.sr)}</span><button class="open" data-go='${esc(JSON.stringify({ v: page.v, b: i.b.id, a: i.c.area, c: i.c.id }))}'>${where ? `<span class="soft small">${esc(i.b.name + ' | ' + i.c.area)}</span>` : ''}<span class="t">${esc(i.c.procedure)}</span><span class="m">${statusTag(i.w.status)}${stageTag(i.w.stage)}${i.notes.length ? `<span class="tag">${i.notes.length} note${i.notes.length > 1 ? 's' : ''}</span>` : ''}${i.open ? `<span class="tag a">${i.open} open ${i.open > 1 ? 'queries' : 'query'}</span>` : ''}${i.files ? `<span class="tag">${i.files} document${i.files > 1 ? 's' : ''}</span>` : ''}</span></button></div>`;
}
function actions(l) {
  const b = [], any = s => l.some(i => i.w.stage === s);
  if (l.some(i => mine(i) && ['Draft', 'Returned'].includes(i.w.stage))) b.push(['na', 'Mark Not Applicable', ''], ['submit', 'Submit for review', 'p']);
  if (l.some(i => toReview(i) && i.w.stage === 'Submitted')) b.push(['accept', 'Accept', 'p'], ['return', 'Return', 'r']);
  if (admin() && any('Reviewed')) b.push(['clear', 'Clear', 'p'], ['return', 'Return', 'r']);
  return [...new Map(b.map(x => [x[0], x])).values()];
}
const bulk = l => { const a = actions(l); return a.length ? `<div class="dock row noprint"><label class="row"><input type="checkbox" data-act="pickall" ${l.length && l.every(i => picked.has(i.k)) ? 'checked' : ''}>Select all shown</label><span id="pn" class="soft">${picked.size} selected</span>${a.map(([m, t, c]) => `<button class="btn ${c}" data-bulk="${m}">${t}</button>`).join('')}</div>` : ''; };
function shown() {
  let l;
  if (page.v === 'review' && !page.a) l = items().filter(i => toReview(i) && i.w.stage === 'Submitted');
  else if (page.v === 'clear' && !page.a) l = items().filter(i => i.w.stage === 'Reviewed');
  else l = areaItems();
  if (filter.status) l = l.filter(i => i.w.status === filter.status);
  if (filter.stage) l = l.filter(i => i.w.stage === filter.stage);
  if (filter.branch) l = l.filter(i => i.b.id === filter.branch);
  if (filter.find) { const f = filter.find.toLowerCase(); l = l.filter(i => (i.c.procedure + ' ' + i.notes.map(n => n.text).join(' ')).toLowerCase().includes(f)); }
  return l;
}
const areaItems = () => items().filter(i => i.b.id === page.b && i.c.area === page.a);
const filters = (extra = '') => `<div class="row filters noprint">${extra}<select data-filter="status" aria-label="Work status">${opts(db.statuses.map(s => [s, s]), filter.status, 'All statuses')}</select>${page.a ? `<select data-filter="stage" aria-label="Stage">${opts(['Draft', 'Submitted', 'Returned', 'Reviewed', 'Cleared'].map(s => [s, s]), filter.stage, 'All stages')}</select>` : ''}<input data-filter="find" type="search" placeholder="Search" aria-label="Search checks" value="${esc(filter.find || '')}"></div>`;
function area() {
  const b = ix.branch.get(page.b), all = areaItems();
  if (!b || !all.length) return title('Not available', 'This work is not assigned to you any more.', goBtn({ v: HOME() }, 'Go back'));
  const l = shown(), t = tally(all), a = all.find(i => i.a && !i.a.checkId) || all.find(i => i.a);
  return title(page.a, b.code + ' ' + b.name + (a ? ' | Team member: ' + uname(a.a.memberId) + ' | Reviewer: ' + uname(a.a.reviewerId) + (a.a.dueDate ? ' | Due ' + day(a.a.dueDate) : '') : ' | Not assigned'), goBtn({ v: page.v }, 'Back')) + bar(t) + key + filters() +
    `<div class="list">${l.length ? [...group(l, i => i.c.section)].map(([s, x]) => (s ? `<div class="sec">${esc(s)}</div>` : '') + x.map(i => row(i, actions([i]).length)).join('')).join('') : '<p class="empty">No checks match.</p>'}</div>` + bulk(l.filter(i => actions([i]).length));
}
function queue() {
  const clr = page.v === 'clear', l = shown();
  return title(clr ? 'To clear' : 'To review', clr ? 'Accepted by the reviewer. Waiting for your final clearance.' : 'Submitted by team members. Accept, or return with a remark.') + filters(`<select data-filter="branch" aria-label="Branch">${opts(db.branches.map(b => [b.id, b.name]), filter.branch, 'All branches')}</select>`) +
    `<div class="list">${l.length ? l.slice(0, 300).map(i => row(i, 1, 1)).join('') : '<p class="empty">Nothing is waiting for you.</p>'}</div>` + bulk(l.slice(0, 300));
}

/* ---------- one check ---------- */
const cur = () => items().find(i => i.b.id === page.b && i.c.id === page.c);
function check() {
  const i = cur();
  if (!i) return title('Not available', 'This check is not assigned to you, or it is switched off.', goBtn({ v: HOME() }, 'Go back'));
  const sib = areaItems(), n = sib.findIndex(x => x.k === i.k), locked = i.b.status === 'Locked', w = i.w;
  const edit = !locked && mine(i) && ['Draft', 'Returned'].includes(w.stage), dis = edit ? '' : 'disabled';
  const senior = admin() || toReview(i), canNote = !locked && w.stage !== 'Cleared' && (senior || edit);
  const nav = (x, t) => x ? `<button class="btn" data-go='${esc(JSON.stringify({ ...page, c: x.c.id }))}'>${t}</button>` : '';
  const qs = ix.q.get(i.k) || [], fs = ix.f.get(i.k) || [], h = hist[i.k];
  const acts = locked ? [] : actions([i]).filter(a => a[0] !== 'na'), at = ['Draft', 'Submitted', 'Reviewed', 'Cleared'].indexOf(w.stage);
  const step = (n, t, by, on) => `<li class="${w.stage === 'Returned' ? n ? '' : 'back' : at >= n && (n || w.preparedBy) ? 'on' : ''}"><b>${t}</b>${by ? esc(uname(by)) + '<br>' + day(on) : ''}</li>`;
  const who = id => { const s = i.a && i.a.memberId === id; return `<span class="ini ${s ? '' : 'rev'}" aria-hidden="true">${esc(uname(id).split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase())}</span>`; };
  const box = (id, ok) => `<form data-form="note" data-id="${esc(id)}" class="slip"><label class="f"><span>${id ? 'Edit note' : 'New note'}</span><textarea name="text" data-draft="note" maxlength="5000" rows="5" required>${esc(drafts.note)}</textarea></label><div class="row"><button class="btn p">${ok}</button><button type="button" class="btn" data-act="cancelnote">Cancel</button></div></form>`;
  const note = n => noteAt === n.id ? box(n.id, 'Save note') : `<div class="slip"><div class="by">${who(n.by)}<span><b>${esc(uname(n.by))}</b><br><span class="soft">${stamp(n.on)}${n.editedBy ? '<br>Edited by ' + esc(uname(n.editedBy)) + ', ' + stamp(n.editedOn) : ''}</span></span></div><div class="pre">${esc(n.text)}</div>${canNote && noteAt === null && (senior || n.by === db.me.id) ? `<div class="acts"><button class="link" data-editnote="${esc(n.id)}">Edit</button><button class="link x" data-rmnote="${esc(n.id)}">Remove</button></div>` : ''}</div>`;
  return title(i.c.area + ', check ' + i.c.sr, i.b.code + ' ' + i.b.name, goBtn({ v: page.v, b: page.b, a: page.a }, 'Back to list') + nav(sib[n - 1], 'Previous') + nav(sib[n + 1], 'Next')) +
  `<ol class="steps">${step(0, w.stage === 'Returned' ? 'Returned' : 'Prepared', w.preparedBy, w.preparedOn)}${step(1, 'Submitted')}${step(2, 'Reviewed', at >= 2 ? w.reviewedBy : '', w.reviewedOn)}${step(3, 'Cleared', w.clearedBy, w.clearedOn)}</ol>
  ${locked ? '<div class="alert">This branch file is locked. You can read it, but not change it.</div>' : ''}
  ${w.reviewRemark && w.stage !== 'Draft' ? `<div class="alert ${w.stage === 'Returned' ? 'r' : ''}"><b>${w.stage === 'Returned' ? 'Returned by ' : 'Last remark by '}${esc(uname(w.reviewedBy))}</b><p class="pre">${esc(w.reviewRemark)}</p></div>` : ''}
  <div class="two"><div>
  <div class="panel">${i.c.section ? `<p class="soft small">${esc(i.c.section)}</p>` : ''}<p class="pre">${esc(i.c.procedure)}</p><p class="soft small">Reference: ${esc(i.c.reference || 'None')}</p></div>
  <div class="panel"><div class="row sp"><h2>Observations</h2>${canNote && noteAt === null ? '<button class="btn p" data-act="addnote">Add note</button>' : ''}</div><div class="gap"></div>${i.notes.map(note).join('')}${noteAt === '' ? box('', 'Save note') : ''}${!i.notes.length && noteAt === null ? '<p class="soft">No notes. Add one only if there is something to report.</p>' : ''}</div>
  <form class="panel" data-form="work"><fieldset class="seg ${edit ? '' : 'off'}" ${dis}><legend>Work status</legend>${db.statuses.map(s => `<label><input type="radio" name="status" value="${esc(s)}" ${s === w.status ? 'checked' : ''}>${esc(s)}</label>`).join('')}</fieldset>
  <label class="f"><span>Working paper reference</span><input name="wpRef" maxlength="300" ${dis} value="${esc(w.wpRef)}"></label>
  <div class="row">${edit ? '<button class="btn">Save</button>' : ''}${acts.map(([m, t, c]) => `<button type="button" class="btn ${c}" data-one="${m}">${t}</button>`).join('')}${admin() && w.stage === 'Cleared' && !locked ? '<button type="button" class="btn r" data-one="reopen">Reopen</button>' : ''}</div></form></div>
  <div><div class="panel"><div class="row sp"><h2>Documents</h2>${edit ? '<label class="btn up">Attach<input type="file" data-upload multiple aria-label="Attach documents"></label>' : ''}</div><div class="gap"></div>${fs.map(f => `<div class="file"><button class="link" data-file="${esc(f.id)}">${esc(f.name)}</button><span class="soft small">${Math.max(1, Math.round(f.size / 1024))} KB${edit ? ` <button class="link x" data-rmfile="${esc(f.id)}">Remove</button>` : ''}</span></div>`).join('') || `<p class="soft">No documents.${edit ? ' Up to 10 MB each.' : ''}</p>`}</div>
  <div class="panel"><h2>Doubts and queries</h2>${qs.map(q => `<div class="slip"><div class="row sp"><span class="tag ${q.status === 'Closed' ? '' : q.status === 'Replied' ? 'b' : 'a'}">${q.status}</span>${q.status !== 'Closed' && !locked && (q.raisedBy === db.me.id || senior) ? `<button class="link" data-close="${esc(q.id)}">Close query</button>` : ''}</div>${db.messages.filter(m => m.queryId === q.id).map(m => `<div class="msg ${m.by === db.me.id ? 'me' : ''}"><div class="soft small">${esc(uname(m.by))}, ${stamp(m.on)}</div><div class="pre">${esc(m.text)}</div></div>`).join('')}${q.status !== 'Closed' && !locked ? `<form data-form="reply" data-id="${esc(q.id)}"><textarea name="text" data-draft="r${esc(q.id)}" maxlength="5000" rows="2" style="min-height:60px" placeholder="Write a reply" aria-label="Reply" required>${esc(drafts['r' + q.id])}</textarea><div class="gap"></div><button class="btn">Send reply</button></form>` : ''}</div>`).join('')}
  ${!locked && w.stage !== 'Cleared' ? `<form class="slip" data-form="query"><label class="f"><span>New query</span><textarea name="text" data-draft="q" maxlength="5000" style="min-height:70px" required>${esc(drafts.q)}</textarea></label><button class="btn">Raise query</button></form>` : ''}</div>
  ${admin() && !locked ? `<form class="panel" data-form="assignone"><h2>Give this check to someone else</h2>${people(i.a)}<button class="btn">Assign this check</button></form>` : ''}
  <div class="panel"><h2>History</h2>${h ? h.map(x => `<div class="slip small"><b>${esc(x.action)}</b><br><span class="soft">${esc(uname(x.by))}, ${stamp(x.on)}</span>${x.detail ? `<div class="pre">${esc(x.detail.slice(0, 800))}</div>` : ''}</div>`).join('') || '<p class="soft">No activity yet.</p>' : '<button class="btn" data-act="history">Show history</button>'}</div></div></div>`;
}
const active = f => db.users.filter(u => u.active === 'Y' && f(u)).map(u => [u.id, u.name]);
const people = a => `<label class="f"><span>Team member</span><select name="memberId" required>${opts(active(u => u.role !== 'admin'), a && a.memberId, 'Select')}</select></label><label class="f"><span>Reviewer</span><select name="reviewerId" required>${opts(active(u => u.role !== 'member'), a && a.reviewerId, 'Select')}</select></label><label class="f"><span>Due date</span><input type="date" name="dueDate" value="${esc(a ? a.dueDate : '')}"></label>`;

/* ---------- queries ---------- */
function queries() {
  const st = filter.q || 'Pending', c = new Map(items().map(i => [i.k, i]));
  const l = db.queries.filter(q => c.has(q.branchId + '|' + q.checkId) && (st === 'All' || (st === 'Pending' ? q.status !== 'Closed' : q.status === 'Closed'))).sort((a, b) => a.raisedOn < b.raisedOn ? 1 : -1);
  return title('Queries', 'Doubts raised on checks, with replies.') + `<div class="row filters"><select data-filter="q" aria-label="Show">${opts([['Pending', 'Not closed'], ['Closed', 'Closed'], ['All', 'All']], st)}</select></div><div class="panel">${table(['Raised', 'By', 'Branch and area', 'Query', 'Last reply', 'Status'], l.map(q => { const i = c.get(q.branchId + '|' + q.checkId), m = db.messages.filter(x => x.queryId === q.id), z = m[m.length - 1]; return [day(q.raisedOn), esc(uname(q.raisedBy)), goBtn({ v: admin() ? 'work' : mine(i) ? 'work' : 'all', b: i.b.id, a: i.c.area, c: i.c.id }, i.b.name + ', ' + i.c.area + ' ' + i.c.sr), `<div class="pre">${esc((m[0] || {}).text)}</div>`, m.length > 1 ? `<div class="pre">${esc(uname(z.by) + ': ' + z.text)}</div>` : '', `<span class="tag ${q.status === 'Closed' ? '' : q.status === 'Replied' ? 'b' : 'a'}">${q.status}</span>`]; }), 'No queries here.')}</div>`;
}

/* ---------- admin: assign ---------- */
function assign() {
  const open = db.branches.filter(b => b.status !== 'Locked'), pick = (n, l) => `<div class="picks">${l.map(([v, t, s]) => `<label><input type="checkbox" name="${n}" value="${esc(v)}"><span>${esc(t)}${s ? ` <span class="soft small">${esc(s)}</span>` : ''}</span></label>`).join('')}</div>`;
  const head = title('Assign work', 'Choose branches and areas, then the team member and reviewer.');
  if (!open.length || !db.users.some(u => u.role === 'reviewer' || u.role === 'member')) return head + `<div class="panel empty">First add ${goBtn({ v: 'branches' }, 'branches')} and your ${goBtn({ v: 'team' }, 'team')}.</div>`;
  const cnt = group(db.checklist.filter(c => c.active === 'Y'), c => c.area), b = filter.ab || open[0].id;
  return head + `<form class="panel" data-form="assign"><div class="grid"><div class="f"><div class="row sp"><h3>Branches</h3><button type="button" class="link" data-all="branch">Select all</button></div>${pick('branch', open.map(x => [x.id, x.code + ' ' + x.name]))}</div><div class="f"><div class="row sp"><h3>Areas</h3><button type="button" class="link" data-all="area">Select all</button></div>${pick('area', areasList().filter(a => cnt.has(a)).map(a => [a, a, cnt.get(a).length + ' checks']))}</div></div><div class="grid">${people()}</div><button class="btn p">Assign</button></form>
  <div class="panel"><div class="row sp"><h2>Present assignment</h2><div class="filters"><select data-filter="ab" aria-label="Branch">${opts(db.branches.map(x => [x.id, x.code + ' ' + x.name]), b)}</select></div></div>${table(['Area', 'Team member', 'Reviewer', 'Due date'], [...areasList().filter(a => cnt.has(a)).map(a => { const x = ix.asg.get(b + '|' + a + '|'); return [esc(a), x ? esc(uname(x.memberId)) : '<span class="tag r">Not assigned</span>', x ? esc(uname(x.reviewerId)) : '', x ? day(x.dueDate) : '']; }), ...db.assignments.filter(a => a.branchId === b && a.checkId).map(x => [esc(x.area + ', check ' + (ix.check.get(x.checkId) || {}).sr), esc(uname(x.memberId)), esc(uname(x.reviewerId)), day(x.dueDate)])])}</div>`;
}

/* ---------- admin: branches, checklist, team ---------- */
function branches() {
  return title('Branches', 'Each branch gets its own copy of the checklist.') + `<form class="panel" data-form="branches"><h2>Add branches</h2><label class="f"><span>One branch per line: code, name, region</span><textarea name="list" placeholder="0123, Raipur Main, Raipur" required></textarea></label><label class="f"><span>Period</span><input name="period" value="${esc(db.settings.period)}"></label><button class="btn p">Add branches</button></form>
  <div class="panel"><h2>Branch list</h2>${table(['Code', 'Name', 'Region', 'Period', 'File', ''], db.branches.map(b => [esc(b.code), esc(b.name), esc(b.region), esc(b.period), b.status === 'Locked' ? '<span class="tag">Locked</span>' : '<span class="tag g">Open</span>', `<button class="link" data-lock="${esc(b.id)}">${b.status === 'Locked' ? 'Unlock' : 'Lock after sign-off'}</button>`]), 'No branches added yet.')}</div>`;
}
function checklist() {
  const g = group(db.checklist, c => c.area), a = filter.area, l = a ? g.get(a) || [] : [];
  const head = title('Checklist', 'Switch off what is not needed for this period. It applies to all branches; work already done is kept.');
  if (!a) return head + `<div class="panel">${table(['Area', '#Total', '#In use', ''], [...g].map(([n, x]) => { const on = x.filter(c => c.active === 'Y').length; return [`<button class="link" data-area="${esc(n)}">${esc(n)}</button>`, x.length, on, `<button class="link" data-areaon="${esc(n)}" data-on="${on ? '' : 1}">${on ? 'Switch off all' : 'Switch on all'}</button>`]; }))}</div>` + addForm(areasList()[0]);
  return head + `<div class="row sp"><h2>${esc(a)}</h2><button class="link" data-area="">All areas</button></div><div class="list">${l.map(c => `<div class="item"><input type="checkbox" data-check="${esc(c.id)}" aria-label="In use" ${c.active === 'Y' ? 'checked' : ''}><span class="sr">${esc(c.sr)}</span><div><div class="pre">${esc(c.procedure)}</div><div class="soft small">${esc([c.section, c.reference, c.source === 'Firm' ? 'Added by firm' : ''].filter(x => x).join(' | '))}</div></div></div>`).join('')}</div><div class="dock"><button class="btn p" data-act="savechecks">Save changes</button></div>` + addForm(a);
}
const addForm = a => `<form class="panel" data-form="addcheck"><h2>Add your own check</h2><label class="f"><span>Area (choose, or type a new one)</span><input name="area" list="al" value="${esc(a)}" required><datalist id="al">${areasList().map(x => `<option value="${esc(x)}">`).join('')}</datalist></label><label class="f"><span>Audit procedure</span><textarea name="procedure" maxlength="3000" required></textarea></label><label class="f"><span>Reference</span><input name="reference" maxlength="200"></label><button class="btn">Add check</button></form>`;
const ROLES = [['member', 'Team member'], ['reviewer', 'Reviewer'], ['admin', 'Admin']];
function team() {
  const e = filter.edit && ix.user.get(filter.edit);
  return title('Team', 'New users get a temporary password, which they must change at first login.') + (filter.pw ? `<div class="alert"><b>Temporary password for ${esc(filter.pw[0])}: ${esc(filter.pw[1])}</b><br>Share it privately. It will not be shown again.</div>` : '') +
  `<form class="panel" data-form="user"><h2>${e ? 'Change ' + esc(e.name) : 'Add a user'}</h2><div class="grid"><label class="f"><span>User ID</span><input name="id" pattern="[A-Za-z0-9._\\-]{3,40}" title="3 to 40 letters, numbers, dot, dash or underscore" autocapitalize="none" value="${esc(e ? e.id : '')}" ${e ? 'readonly' : ''} required></label><label class="f"><span>Name</span><input name="name" maxlength="80" value="${esc(e ? e.name : '')}" required></label><label class="f"><span>Role</span><select name="role">${opts(ROLES, e ? e.role : 'member')}</select></label>${e ? `<label class="f"><span>Login</span><select name="active">${opts([['Y', 'Active'], ['N', 'Stopped']], e.active)}</select></label>` : ''}</div>${e ? '<label class="row"><input type="checkbox" name="resetPassword">Give a new temporary password</label><div class="gap"></div>' : ''}<div class="row"><button class="btn p">${e ? 'Save' : 'Add user'}</button>${e ? '<button type="button" class="btn" data-edit="">Cancel</button>' : ''}</div></form>
  <div class="panel">${table(['Name', 'User ID', 'Role', 'Login', 'Last login', ''], db.users.map(u => [esc(u.name), esc(u.id), ROLES.find(r => r[0] === u.role)[1], u.active === 'Y' ? '<span class="tag g">Active</span>' : '<span class="tag r">Stopped</span>', stamp(u.lastLogin), `<button class="link" data-edit="${esc(u.id)}">Change</button>`]))}</div>`;
}

/* ---------- admin: reports ---------- */
const REPORTS = [['progress', 'Progress by area'], ['team', 'Progress by team member'], ['obs', 'Observations'], ['queries', 'Queries'], ['full', 'Full checklist'], ['activity', 'Activity log']];
function reportData(r, br) {
  const l = items().filter(i => !br || i.b.id === br), P = ['#Checks', '#Not started', '#In process', '#Submitted', '#Reviewed', '#Cleared', '#Open queries', '#Overdue', '#Notes'], pr = t => [t.n, t.no, t.st, t.sb, t.rv, t.cl, t.open, t.late, t.notes];
  if (r === 'progress') return [['Branch', 'Area', 'Team member', 'Reviewer', ...P], [...group(l, i => i.b.id + '|' + i.c.area).values()].map(x => { const s = x.find(i => i.a && !i.a.checkId) || x.find(i => i.a), a = s && s.a; return [x[0].b.code + ' ' + x[0].b.name, x[0].c.area, a ? uname(a.memberId) : 'Not assigned', a ? uname(a.reviewerId) : '', ...pr(tally(x))]; })];
  if (r === 'team') return [['Team member', 'Branch', ...P], [...group(l.filter(i => i.a), i => i.a.memberId + '|' + i.b.id).values()].map(x => [uname(x[0].a.memberId), x[0].b.code + ' ' + x[0].b.name, ...pr(tally(x))])];
  if (r === 'queries') return [['Branch', 'Area', 'Check', 'Raised by', 'Raised on', 'Discussion', 'Status', 'Closed by'], db.queries.filter(q => !br || q.branchId === br).map(q => { const c = ix.check.get(q.checkId) || {}, b = ix.branch.get(q.branchId) || {}; return [b.code + ' ' + b.name, c.area || '', c.sr || '', uname(q.raisedBy), day(q.raisedOn), db.messages.filter(m => m.queryId === q.id).map(m => uname(m.by) + ': ' + m.text).join('\n'), q.status, uname(q.closedBy)]; })];
  if (r === 'activity') return [['Date and time', 'User', 'Action', 'Branch', 'Check', 'Detail'], (activity || []).filter(x => !br || x.branchId === br).map(x => { const c = ix.check.get(x.checkId); return [stamp(x.on), uname(x.by), x.action, (ix.branch.get(x.branchId) || {}).name || '', c ? c.area + ' ' + c.sr : '', x.detail]; })];
  if (r === 'obs') return [['Branch', 'Area', 'Check', 'Audit procedure', 'Observation', 'Added by', 'Added on', 'Last edited by', 'WP ref', 'Stage'], l.flatMap(i => i.notes.map(n => [i.b.code + ' ' + i.b.name, i.c.area, i.c.sr, i.c.procedure, n.text, uname(n.by), day(n.on), uname(n.editedBy), i.w.wpRef, i.w.stage]))];
  return [['Branch', 'Area', 'Check', 'Audit procedure', 'Reference', 'Work status', 'Observations', 'WP ref', 'Documents', 'Prepared by', 'Prepared on', 'Reviewed by', 'Stage'], l.map(i => [i.b.code + ' ' + i.b.name, i.c.area, i.c.sr, i.c.procedure, i.c.reference, i.w.status, i.notes.map((n, k) => (i.notes.length > 1 ? (k + 1) + '. ' : '') + n.text).join('\n'), i.w.wpRef, (ix.f.get(i.k) || []).map(x => x.name).join('\n'), i.w.preparedBy ? uname(i.w.preparedBy) : '', day(i.w.preparedOn), ['Reviewed', 'Cleared'].includes(i.w.stage) ? uname(i.w.reviewedBy) : '', i.w.stage])];
}
function reports() {
  const r = filter.r || 'progress', name = REPORTS.find(x => x[0] === r)[1], [h, d] = reportData(r, filter.rb), b = filter.rb && ix.branch.get(filter.rb);
  return title('Reports', '', '<button class="btn" data-act="print">Print or save as PDF</button><button class="btn p" data-act="excel">Download Excel</button>') +
  `<div class="row filters noprint"><select data-filter="r" aria-label="Report">${opts(REPORTS, r)}</select><select data-filter="rb" aria-label="Branch">${opts(db.branches.map(x => [x.id, x.code + ' ' + x.name]), filter.rb, 'All branches')}</select></div>
  <div class="panel"><div class="printonly"><b>${esc(db.settings.firm)}</b><br>${esc(db.settings.engagement)}<br>${esc(db.settings.period)}</div><h2>${name}${b ? ', ' + esc(b.name) : ''}</h2>${table(h, d.slice(0, filter.allrows ? 1e6 : 200).map(x => x.map(c => c === '' ? '' : `<div class="pre">${esc(c)}</div>`)), 'Nothing to report yet.')}${d.length > 200 && !filter.allrows ? `<p class="soft noprint">First 200 of ${d.length} rows are shown. Excel and print contain all rows.</p>` : ''}</div>`;
}
const save = (blob, name) => { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 30000); };
async function excel() {
  if (!window.ExcelJS) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'exceljs.min.js'; s.onload = ok; s.onerror = () => no(new Error('exceljs.min.js is missing from the GitHub folder.')); document.head.append(s); });
  const r = filter.r || 'progress', name = REPORTS.find(x => x[0] === r)[1], [h, d] = reportData(r, filter.rb), wb = new ExcelJS.Workbook(), ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 5 }] });
  const b = filter.rb && ix.branch.get(filter.rb), F = { name: 'Verdana', size: 10 };
  [db.settings.firm, db.settings.engagement + ' - ' + db.settings.period, name + (b ? ' - ' + b.name : '') + ' - as on ' + day(today())].forEach((t, i) => { ws.getCell(i + 1, 1).value = t; ws.getCell(i + 1, 1).font = { ...F, bold: true, size: i ? 10 : 13 }; });
  const wide = { 'Audit procedure': 60, Observation: 60, Observations: 60, Discussion: 60, Detail: 60, Area: 30, Branch: 28, Documents: 30, 'Work status': 20, Reference: 24, Action: 26 };
  const line = { style: 'thin', color: { argb: 'FFC9D0D7' } }, border = { top: line, bottom: line, left: line, right: line };
  h.forEach((x, i) => { const c = ws.getCell(5, i + 1), t = x.replace(/^#/, ''); c.value = t; c.font = { ...F, bold: true, color: { argb: 'FF20262D' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE3E8ED' } }; c.alignment = { wrapText: true, vertical: 'middle' }; c.border = border; ws.getColumn(i + 1).width = wide[t] || 16; });
  d.forEach((x, n) => x.forEach((v, i) => { const c = ws.getCell(n + 6, i + 1); c.value = typeof v === 'number' ? v : String(v).slice(0, 32000); c.font = F; c.alignment = { wrapText: true, vertical: 'top' }; c.border = border; }));
  if (d.length) ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5 + d.length, column: h.length } };
  ws.pageSetup = { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  save(new Blob([await wb.xlsx.writeBuffer()]), name + ' ' + today() + '.xlsx');
}

/* ---------- saving ---------- */
const put = (l, x, k = 'id') => { const i = l.findIndex(y => y[k] === x[k]); i < 0 ? l.push(x) : l[i] = x; };
const at = () => ({ branchId: page.b, checkId: page.c });
const again = () => { const y = scrollY; index(); render(); scrollTo(0, y); };
async function saveDraft(form) {
  const f = new FormData(form), w = await api('saveWork', { ...at(), status: f.get('status'), wpRef: f.get('wpRef'), rev: (workOf(page.b, page.c) || {}).rev || '0' });
  dirty = false; delete hist[page.b + '|' + page.c];
  if (w.updatedAt) put(db.work, w, 'key');
  index();
}
async function move(m, keys) {
  let remark = '';
  if (m === 'return' || m === 'reopen') { remark = await ask(m === 'return' ? 'Return for correction' : 'Reopen this check', m === 'return' ? 'Write what needs to be corrected.' : 'Write why it is being reopened.', m === 'return' ? 'Return' : 'Reopen', true); if (!remark) return; }
  let done = 0, sk = [];
  for (const [b, l] of group(keys.map(k => k.split('|')), k => k[0])) {
    const r = await api('move', { branchId: b, checkIds: l.map(k => k[1]), move: m, remark });
    r.done.forEach(w => { put(db.work, w, 'key'); delete hist[w.key]; }); done += r.done.length; sk = sk.concat(r.skipped);
  }
  picked.clear(); again();
  const why = [...group(sk, s => s.reason)].map(([r, l]) => `${l.length} skipped: ${r}.`).join('\n');
  toast((done ? `${done} check${done > 1 ? 's' : ''} updated.` : 'Nothing was updated.') + (why ? '\n' + why : ''), !done);
}
const b64 = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1] || ''); r.onerror = () => no(new Error('Could not read ' + f.name)); r.readAsDataURL(f); });

const FORMS = {
  async login(f) {
    const r = await api('login', { id: f.get('id'), password: f.get('password') }); keep(r.token);
    if (r.mustChange) return password(true);
    await load(); page = fromHash(); render();
  },
  async password(f) {
    if (f.get('next') !== f.get('again')) throw new Error('The two new passwords do not match.');
    await api('changePassword', { current: f.get('current'), next: f.get('next') }); await load(); page = fromHash(); render(); toast('Password changed.');
  },
  async work(f, el) { await saveDraft(el); again(); toast('Saved.'); },
  async note(f, el) {
    await flush();
    const n = el.dataset.id && db.notes.find(x => x.id === el.dataset.id), r = await api('saveNote', { ...at(), id: el.dataset.id, text: f.get('text'), editedOn: n ? n.editedOn : '' });
    put(db.notes, r.note); if (r.work.updatedAt) put(db.work, r.work, 'key');
    delete drafts.note; noteAt = null; delete hist[page.b + '|' + page.c]; again(); toast('Note saved.');
  },
  async query(f) { await flush(); const r = await api('raiseQuery', { ...at(), text: f.get('text') }); db.queries.push(r.query); db.messages.push(r.message); delete drafts.q; if (r.work.updatedAt) put(db.work, r.work, 'key'); delete hist[page.b + '|' + page.c]; again(); toast('Query raised.'); },
  async reply(f, el) { await flush(); const r = await api('replyQuery', { queryId: el.dataset.id, text: f.get('text') }); put(db.queries, r.query); db.messages.push(r.message); delete drafts['r' + el.dataset.id]; delete hist[page.b + '|' + page.c]; again(); toast('Reply sent.'); },
  async assign(f) { sentAssign(await api('assign', { branchIds: f.getAll('branch'), areas: f.getAll('area'), memberId: f.get('memberId'), reviewerId: f.get('reviewerId'), dueDate: f.get('dueDate') })); },
  async assignone(f) { sentAssign(await api('assign', { branchIds: [page.b], areas: [ix.check.get(page.c).area], checkId: page.c, memberId: f.get('memberId'), reviewerId: f.get('reviewerId'), dueDate: f.get('dueDate') })); },
  async branches(f) {
    const list = f.get('list').split('\n').filter(x => x.trim()).map(x => { const [code, name, ...r] = x.split(/\t|,/).map(y => y.trim()); return { code, name, region: r.join(', ') }; });
    db.branches.push(...await api('addBranches', { list, period: f.get('period') })); again(); toast(list.length + ' added.');
  },
  async addcheck(f) { const c = await api('addCheck', { area: f.get('area'), procedure: f.get('procedure'), reference: f.get('reference') }); db.checklist.push(c); filter.area = c.area; again(); toast('Check added.'); },
  async user(f) {
    const e = filter.edit, r = await api('saveUser', { isNew: !e, id: f.get('id'), name: f.get('name'), role: f.get('role'), active: f.get('active') || 'Y', resetPassword: !!f.get('resetPassword') });
    put(db.users, r.user); filter = r.password ? { pw: [r.user.id, r.password] } : {}; again(); toast('Saved.'); scrollTo(0, 0);
  }
};
const sentAssign = l => { l.forEach(a => put(db.assignments, a)); again(); toast('Work assigned.'); };
/** Saves the status first, so that another action on the same screen does not lose it. */
async function flush() { const f = document.querySelector('form[data-form=work]'); if (dirty && f) await saveDraft(f); }

const ACTS = {
  back: () => render(),
  pw: async () => { if (await leave()) { clean(); password(false); } },
  refresh: async () => { if (!await leave()) return; clean(); await load(); if (filter.r === 'activity') activity = await api('activity', {}); render(); toast('Refreshed.'); },
  logout: async () => { if (!await leave()) return; try { await api('logout', {}); } catch (e) { /* log out here anyway */ } keep(''); db = null; clean(); history.replaceState(null, '', '#'); login(); },
  more: () => $('#more').showModal(),
  closemore: () => $('#more').close(),
  reload: () => location.reload(),
  install: async () => {
    if (!installer) return ask('Install on iPhone or iPad', 'Open this page in Safari, tap the Share button, then tap Add to Home Screen.', 'OK');
    installer.prompt(); await installer.userChoice; installer = null; db ? render() : login();
  },
  addnote: () => { noteAt = ''; delete drafts.note; paint(); },
  cancelnote: async () => { const n = db.notes.find(x => x.id === noteAt); if ((drafts.note || '').trim() && drafts.note !== (n ? n.text : '') && !await ask('Discard this note?', 'What you have written will be lost.', 'Discard')) return; noteAt = null; delete drafts.note; paint(); },
  pickall: el => { shown().filter(i => actions([i]).length).slice(0, page.a ? 1e6 : 300).forEach(i => el.checked ? picked.add(i.k) : picked.delete(i.k)); again(); },
  history: async () => { await flush(); hist[page.b + '|' + page.c] = await api('history', at()); again(); },
  savechecks: async () => {
    const ch = [...document.querySelectorAll('[data-check]')].filter(x => x.checked !== (ix.check.get(x.dataset.check).active === 'Y'));
    for (const on of [true, false]) { const ids = ch.filter(x => x.checked === on).map(x => x.dataset.check); if (ids.length) (await api('setChecks', { ids, active: on })).forEach(c => put(db.checklist, c)); }
    again(); toast('Checklist saved.');
  },
  print: () => { filter.allrows = 1; render(); setTimeout(() => { print(); delete filter.allrows; render(); }, 50); },
  excel
};
/** Redraws the check screen without losing the status and reference chosen but not yet saved. */
function paint() {
  const f = $('form[data-form=work]'), v = dirty && f ? new FormData(f) : null, y = scrollY; render(); scrollTo(0, y);
  if (v) { const g = $('form[data-form=work]'); g.elements.wpRef.value = v.get('wpRef'); [...g.elements.status].forEach(x => x.checked = x.value === v.get('status')); }
  const t = $('form[data-form=note] textarea'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
}
const guard = async fn => { try { await fn(); } catch (e) { toast(e.message, true); } };

document.addEventListener('submit', e => { const f = e.target; if (f.method === 'dialog') return; e.preventDefault(); if (!busy && FORMS[f.dataset.form]) guard(() => FORMS[f.dataset.form](new FormData(f), f)); });
document.addEventListener('click', e => {
  const el = e.target.closest('button,input[type=checkbox]'); if (!el || busy) return;
  const d = el.dataset;
  if (d.go) return go(JSON.parse(d.go));
  if (d.pick !== undefined) { el.checked ? picked.add(d.pick) : picked.delete(d.pick); const n = $('#pn'); if (n) n.textContent = picked.size + ' selected'; return; }
  const sheet = $('#more'); if (d.act && sheet && sheet.open) sheet.close();
  if (d.act) return guard(() => ACTS[d.act](el));
  if (d.editnote) { noteAt = d.editnote; drafts.note = db.notes.find(n => n.id === noteAt).text; return paint(); }
  if (d.rmnote) return guard(async () => { if (!await ask('Remove this note?', 'It will go out of the observations. A copy stays in the activity log.', 'Remove')) return; await flush(); await api('removeNote', { id: d.rmnote }); db.notes = db.notes.filter(n => n.id !== d.rmnote); delete hist[page.b + '|' + page.c]; again(); toast('Note removed.'); });
  if (d.one) return guard(async () => { if (noteAt !== null) throw new Error('Save or cancel the open note first.'); await flush(); await move(d.one, [page.b + '|' + page.c]); });
  if (d.bulk) return picked.size ? guard(() => move(d.bulk, [...picked])) : toast('Select the checks first.', true);
  if (d.file) return guard(async () => { const f = await api('getFile', { id: d.file }), bin = atob(f.base64); save(new Blob([Uint8Array.from(bin, c => c.charCodeAt(0))], { type: 'application/octet-stream' }), f.name); });
  if (d.rmfile) return guard(async () => { if (!await ask('Remove this document?', '', 'Remove')) return; await flush(); await api('removeFile', { id: d.rmfile }); db.files = db.files.filter(f => f.id !== d.rmfile); delete hist[page.b + '|' + page.c]; again(); });
  if (d.close) return guard(async () => { await flush(); put(db.queries, (await api('closeQuery', { queryId: d.close })).query); delete hist[page.b + '|' + page.c]; again(); toast('Query closed.'); });
  if (d.all) { const x = [...document.querySelectorAll(`input[name=${d.all}]`)], on = !x.every(y => y.checked); x.forEach(y => y.checked = on); return; }
  if (d.lock) { const b = ix.branch.get(d.lock), l = b.status !== 'Locked'; return guard(async () => { if (!await ask((l ? 'Lock ' : 'Unlock ') + b.name + '?', l ? 'No one can change its work until you unlock it.' : 'The team will be able to change its work again.', l ? 'Lock' : 'Unlock')) return; put(db.branches, await api('setBranchStatus', { id: b.id, locked: l })); again(); }); }
  if (d.area !== undefined) { filter.area = d.area; render(); return scrollTo(0, 0); }
  if (d.areaon !== undefined) return guard(async () => { (await api('setChecks', { ids: db.checklist.filter(c => c.area === d.areaon).map(c => c.id), active: !!d.on })).forEach(c => put(db.checklist, c)); again(); toast('Checklist saved.'); });
  if (d.edit !== undefined) { filter = d.edit ? { edit: d.edit } : {}; render(); scrollTo(0, 0); }
});
document.addEventListener('input', e => { if (e.target.dataset.draft) drafts[e.target.dataset.draft] = e.target.value; if (e.target.closest('form[data-form=work]')) dirty = true; });
document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.filter) { filter[el.dataset.filter] = el.value; picked.clear(); return el.value === 'activity' && !activity ? guard(async () => { activity = await api('activity', {}); render(); }) : render(); }
  if (el.dataset.upload !== undefined) guard(async () => {
    const fs = [...el.files]; await flush(); let n = 0;
    try {
      for (const f of fs) { if (f.size > 10485760) throw new Error(f.name + ' is larger than 10 MB.'); db.files.push(await api('uploadFile', { ...at(), name: f.name, base64: await b64(f) })); n++; }
    } finally { delete hist[page.b + '|' + page.c]; again(); }
    toast(n + (n > 1 ? ' documents' : ' document') + ' attached.');
  });
});
addEventListener('popstate', () => {
  if (!db) return;
  if (unsaved()) {
    history.pushState(null, '', hash(page));
    return leave().then(ok => { if (ok) { clean(); history.back(); } });
  }
  clean(); picked.clear(); filter = {}; page = fromHash(); render();
});
addEventListener('beforeunload', e => { if (unsaved()) e.preventDefault(); });

addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; if (!db && $('[data-form=login]') && !$('[name=id]').value) login(); });
addEventListener('appinstalled', () => { installer = null; toast('App installed.'); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { /* the page still works without it */ });

if (token) guard(async () => { try { await load(); page = fromHash(); render(); } catch (e) { if (!app.innerHTML) login(); throw e; } }); else login();
})();
