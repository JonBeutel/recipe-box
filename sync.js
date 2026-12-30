'use strict';
// Talks to the script in Google Drive that holds the shared recipes. Used by the phone app, its background helper and the web version.
const Sync = {
  // An invite link ends in #<script>.<key>
  read(s) { const m = String(s || '').match(/#([\w-]{20,200})\.([\w-]{20,100})(?![\w-])/); return m ? { id: m[1], key: m[2] } : null; },
  // Whether it still has the shape the script gave it, after being copied and texted around.
  whole(l) { return /^AKfycb[\w-]{44,}$/.test(l.id) && /^[0-9a-f]{48}$/.test(l.key); },
  url: l => `https://script.google.com/macros/s/${l.id}/exec`,
  async post(link, body) {
    let a, bad;
    // Phones drop a request now and then, iPhones above all right after switching apps. Everything sent here is safe to send twice.
    for (const wait of [0, 1200, 3000]) {
      if (wait) await new Promise(r => setTimeout(r, wait));
      // Sent as plain text on purpose: Google's side cannot answer the extra check browsers make for JSON.
      try { a = await (await fetch(Sync.url(link), { method: 'POST', credentials: 'omit', body: JSON.stringify(Object.assign({ key: link.key }, body)) })).json(); break; }
      catch (e) { bad = e; if (navigator.onLine === false) break; }
    }
    if (!a) throw Object.assign(new Error('offline'), { detail: bad.name + ': ' + bad.message });
    if (!a.ok) throw Object.assign(new Error(a.error || 'server'), { detail: a.detail || '' });
    return a;
  },
  // Says in plain words why connecting failed.
  async explain(link, e) {
    const code = ` (${[e.message, e.detail].filter(Boolean).join(', ').slice(0, 160)})`;
    if (e.message === 'key') return 'That invite link no longer works. Ask for a new one.';
    if (e.message !== 'offline') return 'Google Drive had a problem. Try again in a minute.' + code;
    if (navigator.onLine === false) return 'This device is offline.';
    // Can Google be reached at all? The answer itself cannot be read, only that there was one.
    try { await fetch(Sync.url(link), { mode: 'no-cors', credentials: 'omit' }); return 'Google answered, but not from your shared recipes. Copy the invite link again and paste the new copy.' + code; }
    catch (x) { return 'Something is blocking script.google.com. Turn off any ad blocker or VPN, or switch between Wi-Fi and cellular, then try again.' + code; }
  },
  // What leaves this device. Whether a photo file is on this phone, and what was sent, are nobody else's business.
  clean(r) { const c = Object.assign({}, r); delete c.photo; delete c.sent; return c; },
};
