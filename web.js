'use strict';
// Stands in for the phone when Recipe Box runs as a web page. Pages come through the script in Google Drive.
{
const K = 'recipebox.', get = k => { try { return localStorage.getItem(K + k) || ''; } catch (e) { return ''; } }, set = (k, v) => { try { v ? localStorage.setItem(K + k, v) : localStorage.removeItem(K + k); } catch (e) { /* full or private: the shared copy is still safe */ } };
let link = get('link'), lock = null; const pages = {};
const no = (id, why) => setTimeout(() => onNative(id, false, why), 0);
const apple = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone;
const android = /Android/.test(navigator.userAgent);
window.Native = {
  web: true, invite: location.hash.length > 20 && Sync.read(location.hash) ? location.hash : '',
  load: () => get('box'), save: s => set('box', s), setAside() { set('box', ''); },
  link: () => link, setLink(s) { link = s; set('link', s); },
  fetchPage(id, url) { Sync.post(Sync.read(link), { op: 'fetch', url }).then(a => { pages[id] = a.html; onNative(id, true, url); }, e => onNative(id, false, e.message)); },
  takePage(id) { const h = pages[id]; delete pages[id]; return h; },
  renderPage: no, browse: no, saveImage: no,
  clipboard: async () => { try { return await navigator.clipboard.readText(); } catch (e) { return ''; } },
  takeShared: () => '',
  openUrl(u) { if (/^https?:\/\//i.test(u)) window.open(u, '_blank', 'noopener'); },
  async share(url) { try { if (navigator.share) await navigator.share({ title: 'Recipe Box', url }); else await navigator.clipboard.writeText(url); } catch (e) { /* closed */ } },
  async awake(on) { try { if (on) lock = await navigator.wakeLock.request('screen'); else if (lock) { lock.release(); lock = null; } } catch (e) { /* not offered here */ } },
  tip: () => get('tip') ? '' : apple ? 'Tap the Share button in Safari, then Add to Home Screen. After that it opens like any other app.' : android && link ? 'Tap below to sync it with these recipes. If nothing happens, install the latest version of the app first.' : '',
  tipLink: () => android && link ? 'recipebox://join/' + link.slice(1) : '',
  hideTip: () => set('tip', '1'),
  driveOff() { }, driveNew() { }, driveLink() { }, driveStatus: () => '{}',
};
}
