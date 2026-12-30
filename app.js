'use strict';
{
const P = RecipeParser, N = window.Native, $ = id => document.getElementById(id);

// ---- Talking to the phone ------------------------------------------------
let seq = 0; const waiting = new Map();
window.onNative = (id, ok, info) => { const w = waiting.get(id); if (w) { waiting.delete(id); ok ? w.yes(info) : w.no(new Error(info || 'failed')); } };
const call = (name, ...args) => new Promise((yes, no) => { const id = 'r' + (++seq); waiting.set(id, { yes, no }); N[name](id, ...args); });
const page = async (name, url) => { const id = 'r' + (seq + 1); const finalUrl = await call(name, url); if (N.takePage) return { html: N.takePage(id), url: finalUrl || url }; const r = await fetch('page/' + id); if (!r.ok) throw new Error('lost'); return { html: await r.text(), url: finalUrl || url }; };

// ---- What is saved -------------------------------------------------------
let db = { recipes: [], jobs: [], deleted: {}, offered: false, sync: {}, goneSent: {}, shared: [], acts: { drop: [], retry: [], report: [] } };
let broken = false;
try { const s = N.load(); if (s) db = Object.assign(db, JSON.parse(s)); } catch (e) { broken = true; N.setAside(); }
const store = () => N.save(JSON.stringify(db));
function save() { store(); syncSoon(); }
// Always later than the version it replaces, even if another device's clock runs ahead.
const stamp = r => { r.updated = Math.max(Date.now(), (r.updated || 0) + 1); };
const SITE = 'https://jonbeutel.github.io/recipe-box/';
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const key = u => { try { const x = new URL(u); for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid|mc_|ref$|smid|share)/i.test(k)) x.searchParams.delete(k); return (x.hostname.replace(/^www\.|^m\./, '') + x.pathname.replace(/\/(amp\/?)?$/, '') + x.search).toLowerCase(); } catch (e) { return u; } };
const byUrl = u => db.recipes.find(r => r.url && key(r.url) === key(u));

// ---- Small helpers -------------------------------------------------------
// Everything from a web page goes in as text, never as markup.
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const k in props || {}) { const v = props[k]; if (v == null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v === true ? '' : v); }
  kids.flat().forEach(k => k != null && k !== false && e.append(k));
  return e;
}
function icon(name) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#' + name); s.append(u); return s; }
const time = m => !m ? '' : m < 60 ? m + ' min' : m < 1440 ? Math.floor(m / 60) + ' hr' + (m % 60 ? ' ' + m % 60 + ' min' : '') : Math.round(m / 144) / 10 + ' days';
let toastTimer;
function toast(msg, action, run) {
  clearTimeout(toastTimer);
  $('toast').replaceChildren(h('span', {}, msg), action ? h('button', { onclick: () => { $('toast').hidden = true; run(); } }, action) : '');
  $('toast').hidden = false; toastTimer = setTimeout(() => $('toast').hidden = true, action ? 8000 : 4000);
}
function photo(r, cls) {
  const box = h('div', { className: 'photo ' + (cls || '') }, icon('pot'));
  if (r.photo || r.image) {
    const img = h('img', { alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', src: r.photo ? 'img/' + r.id + '.jpg' : r.image });
    img.onerror = () => { if (r.photo && r.image && !img.dataset.web) { img.dataset.web = 1; img.src = r.image; } else img.remove(); };
    box.append(img);
  }
  return box;
}

// ---- Bringing recipes in -------------------------------------------------
let active = 0;
function enqueue(items) {
  let added = 0, dupes = 0;
  for (const it of items) {
    const old = byUrl(it.url), job = db.jobs.find(j => key(j.url) === key(it.url));
    if (old) { dupes++; continue; }
    if (job) { if (job.state !== 'hand') job.state = 'wait'; continue; }
    const asked = N.web && db.shared.find(j => key(j.url) === key(it.url));
    if (asked) { retry(asked); continue; }
    db.jobs.push({ id: newId(), url: it.url, title: it.title || '', state: 'wait' }); added++;
  }
  save(); drawTray(); pump();
  if (dupes) toast(dupes === 1 ? 'You already have that recipe.' : `You already have ${dupes} of those.`);
  return added;
}
function pump() {
  while (active < 2) {
    const j = db.jobs.find(j => j.state === 'wait'); if (!j) return;
    active++; j.state = 'busy'; drawTray();
    gather(j).catch(e => { j.why = e.message; j.state = N.web && !/^(offline|key)$/.test(e.message) ? 'hand' : 'fail'; }).finally(() => { active--; save(); drawTray(); draw(); pump(); });
  }
}
// Quick download first. If the site blocks that or builds the page with script, open it in a real browser view.
async function gather(j) { keep(await read(j), j); }
async function read(j) {
  let r = null, why = '';
  for (const how of N.web ? ['fetchPage'] : ['fetchPage', 'renderPage']) {
    try {
      const p = await page(how, j.url);
      r = P.parse(p.html, p.url);
      if (r && r.ingredients.length && r.steps.length) break;
      why = r ? 'part' : 'none';
    } catch (e) { if (/^(offline|key)$/.test(e.message)) { why = why || e.message; break; } why = why || 'blocked'; }
  }
  if (!r || !r.ingredients.length || !r.steps.length) throw new Error(why || 'none');
  return r;
}
function keep(r, j) {
  r.url = j.url; r.site = P.host(j.url);
  const now = Date.now();
  const rec = Object.assign(r, { id: newId(), added: now, updated: now, fav: false, notes: '', photo: false });
  db.recipes.push(rec); db.jobs = db.jobs.filter(x => x !== j); finish(j);
  save(); draw();
  if (rec.image) call('saveImage', rec.id, rec.image).then(() => { rec.photo = true; store(); }).catch(() => { });
  if (!db.jobs.length) toast(`Saved ${rec.title}`, 'Open', () => go('detail', rec.id));
  return rec;
}
// A link on the shared list is done, or not wanted any more.
function finish(j) { const same = db.shared.filter(x => x.id === j.id || key(x.url) === key(j.url || '')); db.acts.drop.push(...same.map(x => x.id)); db.shared = db.shared.filter(x => !same.includes(x)); }
function retry(j) { if (j.state !== 'fail') return; j.state = 'wait'; db.acts.retry.push(j.id); save(); drawTray(); }
const WHY = {
  key: 'Your invite link no longer works.',
  offline: 'You seem to be offline.', blocked: 'The site would not load.',
  none: 'No recipe found on that page.', part: 'Only part of the recipe came through.',
};
async function openPage(j) {
  try {
    const p = await page('browse', j.url), r = P.parse(p.html, p.url);
    if (!r) { j.why = 'none'; toast('No recipe found on that page. You can type it in instead.'); return; }
    keep(r, j); drawTray();
    if (!r.ingredients.length || !r.steps.length) toast('Some of it was missing. Tap Edit to fill it in.');
  } catch (e) { /* closed without saving */ }
}
function ago(t) { const m = Math.round((Date.now() - t) / 60000); return m < 2 ? 'just now' : m < 60 ? m + ' minutes ago' : m < 2880 ? Math.round(m / 60) + ' hours ago' : Math.round(m / 1440) + ' days ago'; }
function drawTray() {
  const t = $('tray'), own = db.jobs.filter(j => j.state !== 'hand');
  const away = [...db.jobs.filter(j => j.state === 'hand'), ...db.shared.filter(j => j.state !== 'fail')], stuck = db.shared.filter(j => j.state === 'fail');
  t.hidden = !own.length && !away.length && !stuck.length; if (t.hidden) { drawTray.max = 0; return t.replaceChildren(); }
  const left = own.filter(j => j.state !== 'fail').length, failed = [...own.filter(j => j.state === 'fail'), ...stuck];
  drawTray.max = left ? Math.max(drawTray.max || 0, left) : 0;
  const bar = h('i'); bar.style.width = (drawTray.max ? 100 * (drawTray.max - left) / drawTray.max : 0) + '%';
  const name = j => h('b', {}, j.title || j.url);
  const phone = !N.web ? 'Your phone is on it.' : db.phone ? 'The phone last checked ' + ago(db.phone) + '.' : 'No phone has connected yet.';
  t.replaceChildren(
    left ? h('h2', {}, `Getting ${left} recipe${left > 1 ? 's' : ''}`) : '',
    left ? h('div', { className: 'prog' }, bar) : '',
    ...own.filter(j => j.state === 'busy').map(j => h('div', { className: 'job' }, name(j), h('small', { className: 'hint' }, 'Reading ' + P.host(j.url)))),
    away.length ? h('h2', {}, `${away.length} waiting for the phone`) : '',
    away.length ? h('p', { className: 'hint' }, (N.web ? 'The site blocked this version, so the Android app will try. ' : '') + phone) : '',
    ...away.map(j => h('div', { className: 'job' }, name(j), h('small', { className: 'hint' }, j.state === 'busy' ? 'The phone is reading it now' : j.state === 'later' ? 'The first try did not work. It tries again when the Android app is opened.' : P.host(j.url)),
      h('div', { className: 'row' }, h('button', { onclick: () => go('edit', null, { url: j.url, title: j.title, job: j.id }) }, 'Type it in'), h('button', { onclick: () => drop(j) }, 'Remove')))),
    failed.length ? h('h2', {}, `${failed.length} need${failed.length > 1 ? '' : 's'} your help`) : '',
    ...failed.map(j => h('div', { className: 'job' }, name(j), h('small', { className: 'hint bad' }, WHY[j.why] || WHY.none),
      h('div', { className: 'row' },
        N.web ? h('button', { onclick: () => N.openUrl(j.url) }, 'View page') : h('button', { onclick: () => openPage(j) }, 'Open page'),
        h('button', { onclick: () => { if (stuck.includes(j)) return retry(j); j.state = 'wait'; drawTray(); pump(); } }, 'Try again'),
        h('button', { onclick: () => go('edit', null, { url: j.url, title: j.title, job: j.id }) }, 'Type it in'),
        h('button', { onclick: () => drop(j) }, 'Remove')))));
}
function drop(j) { db.jobs = db.jobs.filter(x => x !== j); finish(j); save(); drawTray(); draw(); }

// ---- The shared collection --------------------------------------------------
let syncing = null, again = false, syncTimer, lastTry = 0, trouble = '', lastError = null, working = false;
const linked = () => Sync.read(N.link());
function syncSoon() { if (linked()) { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 1200); } }
function syncNow() {
  const link = linked(); if (!link) return Promise.resolve(false);
  if (syncing) { again = true; return syncing; }
  clearTimeout(syncTimer); lastTry = Date.now();
  syncing = swap(link).then(() => { trouble = ''; return true; }, e => { trouble = e.message; lastError = e; return false; })
    .finally(() => { syncing = null; onDrive(); if (again) { again = false; syncSoon(); } });
  return syncing;
}
async function swap(link) {
  const out = db.recipes.filter(r => r.sent !== r.updated).map(r => [r, r.updated]), acts = db.acts, hand = db.jobs.filter(j => j.state === 'hand');
  const gone = {}; for (const id in db.deleted) if (db.goneSent[id] !== db.deleted[id]) gone[id] = db.deleted[id];
  const sending = { drop: acts.drop.slice(), retry: acts.retry.slice(), report: acts.report.slice() };
  const a = await Sync.post(link, Object.assign({ op: 'sync', box: db.sync.box, rev: db.sync.rev, recipes: out.map(x => Sync.clean(x[0])), deleted: gone, add: hand.map(j => ({ id: j.id, url: j.url, title: j.title })), phone: !N.web }, sending));
  if ((linked() || {}).id !== link.id) return;
  if (a.box !== db.sync.box) { if (db.sync.box || out.length < db.recipes.length) again = true; db.recipes.forEach(r => delete r.sent); db.goneSent = {}; }
  db.sync = { box: a.box, rev: a.rev, last: Date.now() };
  out.forEach(([r, at]) => { r.sent = at; }); Object.assign(db.goneSent, gone);
  for (const k in sending) acts[k] = acts[k].filter(x => !sending[k].includes(x));
  db.jobs = db.jobs.filter(j => !hand.includes(j));
  const asked = db.shared, news = receive(a);
  db.shared = a.jobs.filter(j => !acts.drop.includes(j.id)); db.phone = a.phone;
  acts.retry.forEach(id => { const j = db.shared.find(x => x.id === id); if (j) j.state = 'wait'; });
  store();
  const got = N.web && news.find(r => r.url && asked.some(j => key(j.url) === key(r.url)));
  if (got) toast(`The phone got ${got.title}`, 'Open', () => go('detail', got.id));
  if (screen === 'home') { draw(); drawTray(); }
  if (screen === 'detail' && (!db.recipes.some(r => r.id === current) || news.some(r => r.id === current))) drawDetail();
  if (!N.web) { photos(); work(link); }
}
function receive(a) {
  const news = [];
  const out = new Set(a.dupes);
  for (const id in a.deleted) {
    const r = db.recipes.find(r => r.id === id); if (r && r.updated > a.deleted[id]) continue;
    out.add(id); db.deleted[id] = db.goneSent[id] = a.deleted[id];
  }
  db.recipes = db.recipes.filter(r => !out.has(r.id));
  for (const r of a.recipes) {
    if (!r || typeof r.id !== 'string' || !/^[a-z0-9]+$/.test(r.id) || !Array.isArray(r.ingredients) || !Array.isArray(r.steps)) continue;
    let mine = db.recipes.find(x => x.id === r.id);
    if (mine ? mine.updated >= r.updated : db.deleted[r.id] >= r.updated) continue;
    const pic = mine && mine.photo && mine.image === r.image;
    if (!mine) db.recipes.push(mine = {});
    Object.assign(mine, { title: 'Untitled recipe', cuisine: '', site: '', url: '', notes: '', added: r.updated }, r, { meals: Array.isArray(r.meals) ? r.meals : [], photo: !!pic, sent: r.updated });
    delete db.deleted[r.id]; news.push(mine);
  }
  if (db.recipes.length) db.offered = true;
  return news;
}
// Keep a photo on this phone for recipes that came from the shared collection.
const tried = new Set();
async function photos() {
  if (photos.on) return; photos.on = true;
  for (let r; (r = db.recipes.find(r => r.image && !r.photo && !tried.has(r.id)));) { tried.add(r.id); try { await call('saveImage', r.id, r.image); r.photo = true; store(); } catch (e) { /* the web address is still used */ } }
  photos.on = false;
}
// Try the links the web version could not get.
async function work(link) {
  if (working || !db.shared.some(j => /wait|later/.test(j.state) || (j.state === 'busy' && Date.now() - j.at > 6e5))) return;
  working = true;
  try {
    for (const j of (await Sync.post(link, { op: 'claim' })).jobs) {
      const mine = db.shared.find(x => x.id === j.id); if (mine) mine.state = 'busy';
      if (screen === 'home') drawTray();
      if (byUrl(j.url)) { finish(j); continue; }
      try { const r = await read(j); if (!byUrl(j.url) && !db.acts.drop.includes(j.id)) keep(r, j); }
      catch (e) { db.acts.report.push({ id: j.id, why: e.message }); }
    }
    save(); drawTray();
  } catch (e) { /* the next sync tries again */ }
  working = false;
}
async function connect(text) {
  const l = Sync.read(text), before = N.link();
  const say = t => { if ($('joinWhy')) $('joinWhy').textContent = t; else $('linkState').textContent = t; };
  const cut = 'This invite link looks cut off or changed. Copy the whole link again.';
  if (!l || !Sync.whole(l)) { const t = !l && !/recipe-box/.test(text) ? 'That is not a Recipe Box invite link.' : cut; say(t); toast(t); return false; }
  if ((linked() || {}).id !== l.id) { db.sync = {}; db.shared = []; }
  N.setLink('#' + l.id + '.' + l.key);
  if (syncing) await syncing;
  say('Connecting...');
  if (!await syncNow()) {
    const why = await Sync.explain(l, lastError); N.setLink(before); trouble = ''; onDrive(); draw();
    if ($('joinLink') && !$('joinLink').value) $('joinLink').value = text.startsWith('#') ? SITE + text : text;
    say(why); if (!$('joinWhy')) toast('Could not connect.'); return false;
  }
  // The shared folder replaces the old single-file copy.
  if (!N.web) N.driveOff();
  onDrive(); draw(); drawTray(); toast('Connected. Your recipes are shared now.'); return true;
}
const TROUBLE = { key: 'The invite link no longer works. Ask for a new one.', offline: 'Could not reach Google Drive. It tries again by itself.', server: 'Google Drive had a problem. It tries again by itself.' };

// ---- Library -------------------------------------------------------------
const view = { q: '', meal: '', fav: false, cuisine: '', sort: 'new' };
try { Object.assign(view, JSON.parse(localStorage.view || '{}'), { q: '' }); } catch (e) { }
function shown() {
  const words = view.q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = db.recipes.filter(r => (!view.meal || r.meals.includes(view.meal)) && (!view.fav || r.fav) && (!view.cuisine || (view.cuisine === '-' ? !r.cuisine : r.cuisine === view.cuisine)) &&
    words.every(w => (r.title + ' ' + r.cuisine + ' ' + r.site + ' ' + r.meals.join(' ') + ' ' + r.ingredients.join(' ')).toLowerCase().includes(w)));
  const name = (a, b) => a.title.localeCompare(b.title);
  return list.sort({ new: (a, b) => b.added - a.added, name, quick: (a, b) => (a.total || 1e9) - (b.total || 1e9) || name(a, b), cuisine: (a, b) => (a.cuisine || '~').localeCompare(b.cuisine || '~') || name(a, b) }[view.sort]);
}
function draw() {
  try { localStorage.view = JSON.stringify(view); } catch (e) { }
  const chip = (label, on, run) => h('button', { 'aria-pressed': String(on), onclick: run }, label);
  const scroll = $('meals').scrollLeft;
  $('meals').replaceChildren(
    chip('All', !view.meal && !view.fav, () => { view.meal = ''; view.fav = false; draw(); }),
    ...P.MEALS.map(m => chip(m, view.meal === m, () => { view.meal = view.meal === m ? '' : m; draw(); })),
    chip('Favorites', view.fav, () => { view.fav = !view.fav; draw(); }));
  $('meals').scrollLeft = scroll;
  const have = [...new Set(db.recipes.map(r => r.cuisine).filter(Boolean))].sort();
  if (view.cuisine && view.cuisine !== '-' && !have.includes(view.cuisine)) view.cuisine = '';
  $('cuisine').replaceChildren(h('option', { value: '' }, 'All cuisines'), ...have.map(c => h('option', { value: c }, c)), db.recipes.some(r => !r.cuisine) ? h('option', { value: '-' }, 'Not set') : '');
  $('cuisine').value = view.cuisine; $('sort').value = view.sort;
  const list = shown();
  $('grid').replaceChildren(...list.map(r => {
    const p = photo(r); if (r.fav) { const f = icon('heart'); f.setAttribute('class', 'fav'); p.append(f); }
    return h('button', { className: 'card', onclick: () => go('detail', r.id) }, p, h('span', { className: 'name' }, r.title), h('small', {}, [time(r.total), r.cuisine].filter(Boolean).join(', ') || r.site));
  }));
  const join = N.web && !linked(), offer = join || (!db.offered && !db.recipes.length && !db.jobs.length && window.BOOKMARKS), tip = !offer && $('tray').hidden && N.tip && N.tip(), nudge = !N.web && !offer && !tip && !linked() && db.recipes.length && !db.noNudge;
  $('offer').hidden = !offer && !tip && !nudge; $('add').hidden = join;
  if (join) { if (!$('joinLink')) $('offer').replaceChildren(h('h2', {}, 'Open your invite link'), h('p', {}, 'Tap the invite link you were sent, or paste it here.'), h('input', { id: 'joinLink', type: 'url', placeholder: 'https://', 'aria-label': 'Invite link', autocomplete: 'off' }), h('br'), h('button', { className: 'main', onclick: () => connect($('joinLink').value) }, 'Connect'), h('p', { id: 'joinWhy', role: 'status' })); }
  else if (tip) $('offer').replaceChildren(h('h2', {}, N.tipLink && N.tipLink() ? 'Have the Android app?' : 'Put this on your Home Screen'), h('p', {}, tip), N.tipLink && N.tipLink() ? h('a', { className: 'main button', href: N.tipLink() }, 'Connect the app') : '', h('button', { onclick: () => { N.hideTip(); draw(); } }, 'Got it'));
  else if (nudge) $('offer').replaceChildren(h('h2', {}, 'Not syncing yet'), h('p', {}, 'These recipes are only on this phone. Connect once and they stay in sync with your family by themselves.'),
    h('div', { className: 'row' }, h('button', { className: 'main', onclick: () => $('openSettings').click() }, 'Set up syncing'), h('button', { className: 'link', onclick: () => { db.noNudge = true; store(); draw(); } }, 'Not now')));
  else if (offer) $('offer').replaceChildren(h('h2', {}, `Your ${BOOKMARKS.length} bookmarked recipes`), h('p', {}, 'From the recipes folder in Chrome. The app will visit each page and save the whole recipe.'),
    h('div', { className: 'row' }, h('button', { id: 'takeBookmarks', className: 'main', onclick: () => { db.offered = true; enqueue(BOOKMARKS); draw(); } }, `Get all ${BOOKMARKS.length}`), h('button', { className: 'link', onclick: () => { db.offered = true; save(); draw(); } }, 'Skip')));
  $('empty').hidden = !!list.length || !!offer || (!db.recipes.length && db.jobs.length + db.shared.length > 0);
  if (!$('empty').hidden) $('empty').replaceChildren(icon('pot'), ...(db.recipes.length
    ? [h('h2', {}, 'Nothing matches'), h('p', {}, 'Try another meal, cuisine or search.'), h('button', { className: 'link', onclick: () => { Object.assign(view, { q: '', meal: '', fav: false, cuisine: '' }); $('search').value = ''; draw(); } }, 'Show all recipes')]
    : [h('h2', {}, 'No recipes yet'), h('p', {}, N.web ? 'Tap Add recipe and paste a link.' : 'Paste a link here, or tap Share on any recipe page and choose Recipe Box.')]));
}

// ---- One recipe ----------------------------------------------------------
let screen = 'home', current = null, homeScroll = 0;
function go(name, id, extra) {
  if (screen === 'home') homeScroll = scrollY;
  screen = name; current = id; if (name !== 'home') $('toast').hidden = true;
  for (const s of ['home', 'detail', 'edit']) $(s).hidden = s !== name;
  if (name === 'home') { draw(); drawTray(); scrollTo(0, homeScroll); }
  if (name === 'detail') { drawDetail(); scrollTo(0, 0); }
  if (name === 'edit') { drawEdit(extra); scrollTo(0, 0); }
  N.awake(name === 'detail');
}
function list(items, make) { let n = 0; return items.map(x => /^# /.test(x) ? h('h3', {}, x.slice(2)) : make(x, ++n)); }
function drawDetail() {
  const r = db.recipes.find(r => r.id === current); if (!r) return go('home');
  const touch = () => { stamp(r); save(); };
  const fav = h('button', { className: 'icon' + (r.fav ? ' on' : ''), 'aria-label': 'Favorite', 'aria-pressed': String(!!r.fav), onclick: () => { r.fav = !r.fav; touch(); fav.classList.toggle('on', r.fav); fav.setAttribute('aria-pressed', r.fav); } }, icon('heart'));
  const facts = [[time(r.total), 'total'], [time(r.prep), 'prep'], [time(r.cook), 'cook'], [r.serves, 'makes']].filter(f => f[0]);
  const steps = []; let n = 0;
  for (const s of r.steps) { if (/^# /.test(s)) steps.push(h('h3', {}, s.slice(2))); else { if (!steps.length || steps[steps.length - 1].tagName !== 'OL') steps.push(h('ol')); steps[steps.length - 1].append(h('li', { 'data-n': ++n }, h('span', {}, s))); } }
  $('detail').replaceChildren(
    h('div', { className: 'top' }, h('button', { className: 'icon', 'aria-label': 'Back', onclick: () => go('home') }, icon('back')), h('span'), fav, h('button', { id: 'editBtn', onclick: () => go('edit', r.id) }, 'Edit')),
    r.photo || r.image ? photo(r, 'hero') : '',
    h('div', { className: 'body' },
      h('h1', {}, r.title),
      h('p', { className: 'meta' }, r.url ? h('a', { href: r.url, onclick: e => { e.preventDefault(); N.openUrl(r.url); } }, r.site || r.url) : 'Typed in by you', r.author && r.author.length < 60 ? ', by ' + r.author : ''),
      facts.length ? h('div', { className: 'facts' }, facts.map(f => h('div', {}, h('b', {}, f[0]), h('small', {}, f[1])))) : '',
      h('div', { className: 'tags' }, [...r.meals, r.cuisine].filter(Boolean).concat(r.meals.length && r.cuisine ? [] : ['Set meal or cuisine']).map(t => h('button', { onclick: () => go('edit', r.id) }, t))),
      r.notes ? [h('h2', {}, 'Your notes'), h('p', { className: 'notes' }, r.notes)] : '',
      h('h2', {}, 'Ingredients'), list(r.ingredients, x => h('label', { className: 'check' }, h('input', { type: 'checkbox' }), h('span', {}, x))),
      h('h2', {}, 'Steps'), steps,
      h('div', { className: 'end' }, h('button', { id: 'deleteBtn', className: 'quiet danger', onclick: () => remove(r) }, 'Delete recipe'))));
}
function remove(r) {
  db.recipes = db.recipes.filter(x => x !== r); db.deleted[r.id] = Math.max(Date.now(), r.updated + 1); save(); go('home');
  toast(`Deleted ${r.title}`, 'Undo', () => { r.updated = db.deleted[r.id]; stamp(r); delete db.deleted[r.id]; if (!db.recipes.includes(r)) db.recipes.push(r); save(); draw(); });
}

// ---- Add or change by hand -----------------------------------------------
function drawEdit(from) {
  const old = db.recipes.find(r => r.id === current), r = old || Object.assign({ title: '', meals: [], cuisine: '', serves: '', total: null, ingredients: [], steps: [], notes: '' }, from);
  const cuisines = [...new Set([...P.CUISINES, ...db.recipes.map(x => x.cuisine)].filter(Boolean))].sort();
  const f = h('form', { onsubmit: e => {
    e.preventDefault(); const v = id => $(id).value.trim(), lines = id => v(id).split('\n').map(x => x.trim()).filter(Boolean);
    if (!v('eTitle')) { $('eTitle').focus(); return toast('Give the recipe a name first.'); }
    const now = Math.max(Date.now(), ((old || {}).updated || 0) + 1), change = { title: v('eTitle'), meals: P.MEALS.filter(m => $('m' + m).checked), cuisine: v('eCuisine') === '+' ? v('eOther') : v('eCuisine'), serves: v('eServes'), total: P.minutes(v('eTime')), ingredients: lines('eIng'), steps: lines('eSteps'), notes: v('eNotes'), updated: now };
    if (old) {
      Object.assign(old, change);
      // Someone else deleted it while it was open here. The edit wins.
      if (!db.recipes.includes(old)) { old.updated = Math.max(now, (db.deleted[old.id] || 0) + 1); delete db.deleted[old.id]; db.recipes.push(old); }
    }
    else {
      const rec = Object.assign({ id: newId(), url: r.url || '', site: P.host(r.url || ''), author: '', image: '', photo: false, prep: null, cook: null, about: '', fav: false, added: now }, change);
      db.recipes.push(rec); db.jobs = db.jobs.filter(j => j.id !== r.job); if (r.job) finish({ id: r.job, url: r.url }); current = rec.id;
    }
    save(); go('detail', current);
  } },
    h('label', {}, 'Name', h('input', { id: 'eTitle', value: r.title })),
    h('fieldset', {}, h('legend', {}, 'Meal'), h('div', { className: 'pick' }, P.MEALS.map(m => h('label', {}, h('input', { type: 'checkbox', id: 'm' + m, checked: r.meals.includes(m) }), h('span', {}, m))))),
    h('label', {}, 'Cuisine', h('select', { id: 'eCuisine', onchange: e => { $('eOtherBox').hidden = e.target.value !== '+'; } }, h('option', { value: '' }, 'Not set'), cuisines.map(c => h('option', { value: c, selected: c === r.cuisine }, c)), h('option', { value: '+' }, 'Something else'))),
    h('label', { id: 'eOtherBox', hidden: true }, 'New cuisine', h('input', { id: 'eOther' })),
    h('div', { className: 'two' }, h('label', {}, 'Makes', h('input', { id: 'eServes', value: r.serves || '', placeholder: '4 servings' })), h('label', {}, 'Total time', h('input', { id: 'eTime', value: r.total && r.total >= 1440 ? r.total + ' min' : time(r.total), placeholder: '1 hr 20 min' }))),
    h('label', {}, 'Ingredients, one per line', h('textarea', { id: 'eIng', rows: 9, value: r.ingredients.join('\n') })),
    h('label', {}, 'Steps, one per line', h('textarea', { id: 'eSteps', rows: 11, value: r.steps.join('\n') })),
    h('label', {}, 'Your notes', h('textarea', { id: 'eNotes', rows: 4, value: r.notes || '' })),
    h('button', { id: 'saveBtn', className: 'main' }, 'Save'));
  $('edit').replaceChildren(h('div', { className: 'top' }, h('button', { onclick: leaveEdit }, 'Cancel'), h('span')), h('div', { className: 'body' }, h('h1', { style: '' }, old ? 'Edit recipe' : 'New recipe'), h('br'), f));
}
const leaveEdit = () => go(current ? 'detail' : 'home', current);

// ---- Google Drive copy ---------------------------------------------------
window.onDrive = () => {
  const on = !!linked(), n = db.recipes.length;
  $('linkState').textContent = on ? (trouble && TROUBLE[trouble] || (trouble ? TROUBLE.server : `Sharing ${n} recipe${n === 1 ? '' : 's'} through the Recipe Box folder in Google Drive${db.sync.last ? ', last synced ' + ago(db.sync.last) : ''}.`)) : 'Not syncing yet. Your recipes are only on this phone. Paste your invite link and tap Connect. After that, everyone\'s recipes stay in sync by themselves.';
  $('linkForm').hidden = on; $('linkOn').hidden = !on; $('driveBox').hidden = on || !!N.web;
  if (N.web) return;
  const s = JSON.parse(N.driveStatus());
  $('driveMore').open = !!(s.linked && s.error);
  $('driveState').textContent = s.error ? `The copy could not be updated: ${s.error}. Your recipes are still safe on this phone.`
    : s.linked ? `Copied to ${s.name}${s.last ? ', last updated ' + new Date(s.last).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''}.` : 'Right now your recipes are only on this phone.';
  $('driveNew').hidden = $('driveOpen').hidden = s.linked && !s.error; $('driveOff').hidden = !s.linked;
};
function merge(other) {
  if (!other || !Array.isArray(other.recipes)) throw new Error('not ours');
  const all = new Map(db.recipes.map(r => [r.id, r])); let n = 0;
  const gone = Object.assign({}, other.deleted, db.deleted);
  for (const r of other.recipes) {
    if (!r || typeof r.id !== 'string' || !/^[a-z0-9]+$/.test(r.id) || !Array.isArray(r.ingredients) || !Array.isArray(r.steps)) continue;
    const mine = all.get(r.id); if (mine ? mine.updated >= r.updated : gone[r.id] > r.updated) continue;
    if (!mine && r.url && byUrl(r.url)) continue;
    if (!mine) n++;
    all.set(r.id, Object.assign({ title: 'Untitled recipe', cuisine: '', site: '', url: '', notes: '', added: r.updated || 0 }, r, { meals: Array.isArray(r.meals) ? r.meals : [] }));
  }
  db.recipes = [...all.values()].filter(r => !(gone[r.id] > r.updated)); db.deleted = gone; db.offered = db.offered || db.recipes.length > 0; save(); draw(); return n;
}

// ---- Wiring --------------------------------------------------------------
const linksIn = s => [...new Set(String(s).split(/[\s]+/).map(P.findUrl).filter(Boolean))];
function countLinks() { const n = linksIn($('links').value).length; $('linkCount').textContent = n > 1 ? n + ' links found' : ''; $('getLinks').textContent = n > 1 ? `Get ${n} recipes` : 'Get recipe'; }
$('add').onclick = () => { $('links').value = ''; countLinks(); $('addSheet').showModal(); };
$('links').oninput = countLinks;
$('paste').onclick = async () => { $('links').value = ($('links').value + '\n' + await N.clipboard()).trim(); countLinks(); };
$('getLinks').onclick = () => { if (Sync.read($('links').value)) { $('addSheet').close(); connect($('links').value); return; } const l = linksIn($('links').value); if (!l.length) { $('linkCount').textContent = 'That does not look like a link yet.'; return; } $('addSheet').close(); enqueue(l.map(url => ({ url }))); };
$('typeIn').onclick = () => { $('addSheet').close(); go('edit', null); };
$('search').oninput = e => { view.q = e.target.value; draw(); };
$('cuisine').onchange = e => { view.cuisine = e.target.value; draw(); };
$('sort').onchange = e => { view.sort = e.target.value; draw(); };
$('openSettings').onclick = () => { onDrive(); $('settings').showModal(); };
$('closeSettings').onclick = () => $('settings').close();
$('connect').onclick = async () => { if (await connect($('invite').value)) $('settings').close(); };
$('invitePaste').onclick = async () => { $('invite').value = await N.clipboard(); };
$('shareInvite').onclick = () => { const l = linked(); N.share(SITE + '#' + l.id + '.' + l.key); };
$('syncNow').onclick = () => { $('linkState').textContent = 'Syncing...'; syncNow(); };
$('disconnect').onclick = () => { N.setLink(''); db.sync = {}; db.shared = []; db.recipes.forEach(r => delete r.sent); db.goneSent = {}; store(); onDrive(); draw(); drawTray(); };
$('driveNew').onclick = () => N.driveNew();
$('driveOff').onclick = () => { N.driveOff(); onDrive(); };
$('driveOpen').onclick = async () => {
  try { const p = await page('driveOpen', ''); const n = merge(JSON.parse(p.html)); N.driveLink(); save(); onDrive(); toast(n === 1 ? 'Brought back 1 recipe.' : `Brought back ${n} recipes.`); }
  catch (e) { if (e.message !== 'cancelled') toast('That file is not a Recipe Box copy.'); }
};
for (const d of document.querySelectorAll('dialog')) d.onclick = e => { if (e.target === d && e.clientY < d.getBoundingClientRect().top) d.close(); };
window.onShared = () => { const s = N.takeShared(); if (Sync.read(s)) { go('home'); $('openSettings').click(); $('invite').value = s; $('linkState').textContent = linked() ? 'This phone is already connected. To switch to this invite, disconnect first.' : 'Tap Connect to sync this phone with these shared recipes.'; return; } const l = linksIn(s); if (!l.length) return; if (screen !== 'home' && screen !== 'edit') go('home'); if (enqueue(l.map(url => ({ url })))) toast('Getting that recipe.'); };
window.onBack = () => { const d = document.querySelector('dialog[open]'); if (d) { d.close(); return true; } if (screen === 'edit') { leaveEdit(); return true; } if (screen === 'detail') { go('home'); return true; } return false; };

db.jobs.forEach(j => { if (j.state === 'busy') j.state = 'wait'; });
// Look for changes when the app comes back to the front, and now and then while it is open.
window.onFront = () => { if (Date.now() - lastTry > 4000) syncNow(); };
document.addEventListener('visibilitychange', () => { if (!document.hidden) onFront(); });
setInterval(() => { if (!document.hidden && Date.now() - lastTry > (db.shared.length ? 20000 : 90000)) syncNow(); }, 5000);
draw(); drawTray(); pump(); onShared();
if (N.invite && N.invite !== N.link()) connect(N.invite); else syncNow();
if (broken) toast('Your saved recipes could not be read. Restore them from your Google Drive copy.');
}
