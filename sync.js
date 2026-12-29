'use strict';
// Talks to the script in Google Drive that holds the shared recipes. Used by the phone app, its background helper and the web version.
const Sync = {
  // An invite link ends in #<script>.<key>
  read(s) { const m = String(s || '').match(/#([\w-]{20,200})\.([\w-]{20,100})(?![\w-])/); return m ? { id: m[1], key: m[2] } : null; },
  async post(link, body) {
    let a;
    // Sent as plain text on purpose: Google's side cannot answer the extra check browsers make for JSON.
    try { a = await (await fetch(`https://script.google.com/macros/s/${link.id}/exec`, { method: 'POST', credentials: 'omit', body: JSON.stringify(Object.assign({ key: link.key }, body)) })).json(); }
    catch (e) { throw new Error('offline'); }
    if (!a.ok) throw new Error(a.error || 'server');
    return a;
  },
  // What leaves this device. Whether a photo file is on this phone, and what was sent, are nobody else's business.
  clean(r) { const c = Object.assign({}, r); delete c.photo; delete c.sent; return c; },
};
