// Recipe Box, the Google Drive side. Runs in the owner's Google account as a web app.
// Everything it keeps is in one Drive folder: the shared recipes, and the links the phone still has to try.
const PAGE = 'https://jonbeutel.github.io/recipe-box/';
const HOME = 'FOLDER_ID_HERE'; // the Recipe Box folder in the owner's Drive
// The deployment's own ID, from Deploy > Manage deployments. Google's getUrl() often gives a different one that does not work.
const DEPLOYMENT = '';
const FOLDER = 'Recipe Box', RECIPES = 'Recipes.json', RETRY = 'Links to retry.json';
const STALE = 10 * 60 * 1000; // a link the phone took but never answered for goes back on the list

function doPost(e) {
  let a;
  try {
    const q = JSON.parse(e.postData.contents);
    if (typeof q.key !== 'string' || q.key !== key_()) a = { ok: false, error: 'key' };
    else if (q.op === 'fetch') a = fetchPage_(q.url);
    else if (q.op === 'sync') a = locked_(() => sync_(q));
    else if (q.op === 'claim') a = locked_(() => claim_(q));
    else if (q.op === 'peek') a = peek_();
    else a = { ok: false, error: 'op' };
  } catch (err) { console.error(err); a = { ok: false, error: 'server', detail: String(err && err.message || err).slice(0, 200) }; }
  return ContentService.createTextOutput(JSON.stringify(a)).setMimeType(ContentService.MimeType.JSON);
}

// The owner opens the web app's own address to get the invite link. Nobody else is shown it.
function doGet() {
  const me = Session.getEffectiveUser().getEmail(), you = Session.getActiveUser().getEmail();
  const page = body => HtmlService.createHtmlOutput('<!DOCTYPE html><base target="_top"><style>body{font:18px/1.5 system-ui,sans-serif;max-width:560px;margin:32px auto;padding:0 18px;color:#14204a}textarea{width:100%;box-sizing:border-box;font:15px/1.4 monospace;padding:12px;border-radius:10px;border:2px solid #1d3f9e}button{font:600 18px system-ui,sans-serif;background:#1d3f9e;color:#fff;border:0;border-radius:10px;padding:13px 22px;margin:10px 0}</style>' + body).setTitle('Recipe Box').addMetaTag('viewport', 'width=device-width, initial-scale=1');
  if (!me || me !== you) return page('<h1>Recipe Box</h1><p>This page only works for the owner. Open it while signed in to the Google account that set it up.</p>');
  try { locked_(setUp_); } catch (e) { return page('<h1>Not ready yet</h1><p>' + String(e.message).replace(/[<&]/g, '') + '</p>'); }
  if (!reachable_()) return page('<h1>Not ready yet</h1><p>Phones cannot reach this script, so an invite link would not work. In the script, open Deploy, then Manage deployments. Check that access is set to Anyone, and that DEPLOYMENT near the top of the code matches the Deployment ID shown there.</p>');
  return page('<h1>Recipe Box is ready</h1><p>This is your invite link. Anyone who has it can see and change your recipes, so only send it to people you trust.</p><textarea id="t" rows="5" readonly>' + invite_() + '</textarea><button onclick="t.select();document.execCommand(\'copy\');this.textContent=\'Copied\'">Copy invite link</button><p><b>iPhone:</b> text the link, open it in Safari, tap Share, then Add to Home Screen.</p><p><b>Android app:</b> tap the icon at the top right, paste the link, then tap Connect.</p>');
}

/** Backup way to get the invite link: run this in the editor and read the log. */
function showInviteLink() { locked_(setUp_); console.log(invite_()); }
/** Run this to turn off every invite link sent so far. Then open the web app again for a new one. */
function replaceInviteLink() { PropertiesService.getScriptProperties().deleteProperty('key'); console.log(invite_()); }

function invite_() { return PAGE + '#' + address_() + '.' + key_(); }
function address_() { return DEPLOYMENT || ScriptApp.getService().getUrl().match(/\/s\/([\w-]+)/)[1]; }
// Calls the invite's address the way a phone would, with no key. Only the right address, open to anyone, answers "key".
function reachable_() {
  try { return JSON.parse(UrlFetchApp.fetch('https://script.google.com/macros/s/' + address_() + '/exec', { method: 'post', contentType: 'text/plain', payload: '{}', muteHttpExceptions: true }).getContentText()).error === 'key'; } catch (e) { return false; }
}
function key_() {
  const p = PropertiesService.getScriptProperties(); let k = p.getProperty('key');
  if (!k) { k = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 48); p.setProperty('key', k); }
  return k;
}
function locked_(run) { const l = LockService.getScriptLock(); l.waitLock(25000); try { return run(); } finally { l.releaseLock(); } }

// ---- Files ----------------------------------------------------------------
function folder_() {
  // The chosen folder, unless it is in the trash. Then a new one takes its place.
  let home; try { home = DriveApp.getFolderById(HOME); } catch (e) { throw new Error('This Google account cannot open the Recipe Box folder. Use the account the folder belongs to.'); }
  if (!home.isTrashed()) { tidy_(home); return home; }
  const p = PropertiesService.getScriptProperties(), id = p.getProperty('folder');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { /* deleted: look by name */ } }
  const root = DriveApp.getRootFolder(), found = root.getFoldersByName(FOLDER);
  let f = null; while (found.hasNext() && !f) { const x = found.next(); if (!x.isTrashed()) f = x; }
  if (!f) f = root.createFolder(FOLDER);
  p.setProperty('folder', f.getId());
  return f;
}
// The first version of the phone app kept a single loose copy. Tidy it into the folder.
function tidy_(home) { const loose = DriveApp.getRootFolder().getFilesByName('Recipe Box.json'); while (loose.hasNext()) loose.next().moveTo(home); }
// Runs when the owner opens the web app: makes both files, and moves in any that an earlier copy of this script put elsewhere.
function setUp_() {
  const home = folder_();
  for (const name of [RECIPES, RETRY]) { const f = file_(name), up = f.getParents(); if (!up.hasNext() || up.next().getId() !== home.getId()) f.moveTo(home); }
}
function file_(name) {
  const p = PropertiesService.getScriptProperties(), id = p.getProperty(name);
  if (id) { try { const f = DriveApp.getFileById(id); if (!f.isTrashed()) return f; } catch (e) { /* deleted: look by name */ } }
  const dir = folder_(), found = dir.getFilesByName(name);
  let f = null; while (found.hasNext() && !f) { const x = found.next(); if (!x.isTrashed()) f = x; }
  // A new "box" name tells every device to send its recipes again, so a deleted file refills itself.
  if (!f) f = dir.createFile(name, JSON.stringify(name === RECIPES ? { box: Utilities.getUuid(), rev: 0, recipes: {}, deleted: {} } : { jobs: [] }), 'application/json');
  p.setProperty(name, f.getId());
  return f;
}
// A file that cannot be read stops everything here, so it is never replaced with an empty one.
function read_(name) { return JSON.parse(file_(name).getBlob().getDataAsString('UTF-8')); }
function write_(name, data) { file_(name).setContent(JSON.stringify(data)); }

// ---- Shared recipes ---------------------------------------------------------
const urlKey_ = u => String(u || '').toLowerCase().replace(/#.*$/, '').replace(/^https?:\/\/(www\.|m\.)?/, '').replace(/([?&])(utm_\w+|fbclid|gclid|mc_\w+|ref|smid|share\w*)=[^&]*/g, '$1').replace(/&{2,}/g, '&').replace(/\?&/, '?').replace(/[?&]+$/, '').replace(/\/(amp\/?)?(?=\?|$)/, '');
const good_ = r => r && typeof r === 'object' && /^[a-z0-9]{1,40}$/.test(r.id) && typeof r.updated === 'number' && Array.isArray(r.ingredients) && Array.isArray(r.steps) && JSON.stringify(r).length < 200000;

function merge_(lib, rev, recipes, deleted, dupes, sent) {
  let changed = false;
  for (const r of recipes || []) {
    if (!good_(r)) continue;
    const old = lib.recipes[r.id], gone = lib.deleted[r.id];
    if (old ? old.updated >= r.updated : gone && gone.at >= r.updated) continue;
    if (!old && r.url && !r.notes) {
      const k = urlKey_(r.url), twin = Object.keys(lib.recipes).find(id => urlKey_(lib.recipes[id].url) === k);
      if (twin) { dupes.push(r.id); continue; }
    }
    delete r.photo; delete r.sent; r.rev = rev; lib.recipes[r.id] = r; delete lib.deleted[r.id]; sent[r.id] = true; changed = true;
  }
  for (const id in deleted || {}) {
    const at = Number(deleted[id]), old = lib.recipes[id];
    if (!/^[a-z0-9]{1,40}$/.test(id) || !at || (old ? old.updated > at : lib.deleted[id])) continue;
    delete lib.recipes[id]; lib.deleted[id] = { at: at, rev: rev }; changed = true;
  }
  return changed;
}
// A backup from the phone app ("Recipe Box.json") put in the folder joins the shared recipes by itself, once per version of the file.
function backups_(lib, rev) {
  const p = PropertiesService.getScriptProperties(), all = folder_().getFiles(); let changed = false;
  while (all.hasNext()) {
    const f = all.next(); if (!/^Recipe Box.*\.json$/i.test(f.getName()) || f.isTrashed()) continue;
    const k = 'backup ' + f.getId(), v = lib.box + ' ' + f.getLastUpdated().getTime(); if (p.getProperty(k) === v) continue;
    try { const b = JSON.parse(f.getBlob().getDataAsString('UTF-8')); if (merge_(lib, rev, b.recipes, b.deleted, [], {})) changed = true; } catch (e) { console.error('Could not read ' + f.getName(), e); }
    lib.seen = lib.seen || []; lib.seen.push([k, v]);
  }
  return changed;
}
function sync_(q) {
  const lib = read_(RECIPES), since = q.box === lib.box ? Number(q.rev) || 0 : 0, dupes = [], sent = {}, rev = lib.rev + 1;
  const a = merge_(lib, rev, q.recipes, q.deleted, dupes, sent), b = backups_(lib, rev), changed = a || b, seen = lib.seen || []; delete lib.seen;
  if (changed) { lib.rev = rev; write_(RECIPES, lib); }
  seen.forEach(x => PropertiesService.getScriptProperties().setProperty(x[0], x[1]));
  const deleted = {}; for (const id in lib.deleted) if (lib.deleted[id].rev > since) deleted[id] = lib.deleted[id].at;
  const jobs = jobs_(q, lib);
  const p = PropertiesService.getScriptProperties(); if (q.phone) p.setProperty('phone', String(Date.now()));
  if (q.quiet) return { ok: true };
  return { ok: true, box: lib.box, rev: lib.rev, recipes: Object.keys(lib.recipes).map(id => lib.recipes[id]).filter(r => r.rev > since && !sent[r.id]), deleted: deleted, dupes: dupes, jobs: jobs, phone: Number(p.getProperty('phone')) || 0 };
}

// ---- Links for the phone ------------------------------------------------------
// wait: not tried yet. busy: the phone has it. later: the quiet try failed, so try again with the app open. fail: needs a person.
function jobs_(q, lib) {
  const f = read_(RETRY), before = JSON.stringify(f.jobs), now = Date.now(), drop = q.drop || [], retry = q.retry || [];
  f.jobs = f.jobs.filter(j => drop.indexOf(j.id) < 0);
  for (const j of q.add || []) {
    if (!/^[a-z0-9]{1,40}$/.test(j.id) || !/^https:\/\//.test(j.url) || f.jobs.length >= 200) continue;
    const k = urlKey_(j.url), old = f.jobs.find(x => urlKey_(x.url) === k);
    if (old) { if (old.state === 'fail') { old.state = 'wait'; old.at = now; } continue; }
    if (Object.keys(lib.recipes).some(id => urlKey_(lib.recipes[id].url) === k)) continue;
    f.jobs.push({ id: j.id, url: String(j.url).slice(0, 2000), title: String(j.title || '').slice(0, 300), state: 'wait', why: '', added: now, at: now });
  }
  for (const j of f.jobs) if (retry.indexOf(j.id) >= 0) { j.state = 'wait'; j.at = now; }
  for (const r of q.report || []) { const j = f.jobs.find(x => x.id === r.id); if (j) { j.why = String(r.why || '').slice(0, 20); j.at = now; j.state = j.why === 'offline' ? 'wait' : q.quiet ? 'later' : 'fail'; } }
  if (JSON.stringify(f.jobs) !== before) write_(RETRY, f);
  return f.jobs;
}
const ready_ = (j, quiet) => j.state === 'wait' || (j.state === 'later' && !quiet) || (j.state === 'busy' && Date.now() - j.at > STALE);
function claim_(q) {
  const f = read_(RETRY), mine = f.jobs.filter(j => ready_(j, q.quiet)).slice(0, 5);
  mine.forEach(j => { j.state = 'busy'; j.at = Date.now(); });
  if (mine.length) write_(RETRY, f);
  return { ok: true, jobs: mine };
}
function peek_() {
  PropertiesService.getScriptProperties().setProperty('phone', String(Date.now()));
  return { ok: true, waiting: read_(RETRY).jobs.filter(j => ready_(j, true)).length };
}

// ---- Getting a page for the web version -------------------------------------------
function fetchPage_(url) {
  if (!/^https:\/\/[^\/\s:@]+\.[a-z]{2,}(\/|\?|#|$)/i.test(url)) return { ok: false, error: 'blocked' };
  let r;
  try { r = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: { Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' } }); } catch (e) { return { ok: false, error: 'blocked' }; }
  if (r.getResponseCode() !== 200) return { ok: false, error: 'blocked' };
  const blob = r.getBlob(), type = String(r.getHeaders()['Content-Type'] || '');
  let html = blob.getDataAsString('UTF-8');
  const cs = (type.match(/charset\s*=\s*["']?([\w-]+)/i) || html.slice(0, 4096).match(/charset\s*=\s*["']?([\w-]+)/i) || [])[1];
  if (cs && !/^utf-?8$/i.test(cs)) { try { html = blob.getDataAsString(cs); } catch (e) { /* unknown name: keep UTF-8 */ } }
  if (html.length > 12e6) return { ok: false, error: 'blocked' };
  // Only the recipe data and the text matter, so leave the rest behind.
  html = html.replace(/<script\b(?![^>]*json)[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<(style|svg|noscript)\b[\s\S]*?<\/\1>/gi, '');
  return { ok: true, html: html };
}
