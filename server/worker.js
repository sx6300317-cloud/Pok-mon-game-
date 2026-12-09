// সবুজ প্রাণী — ডেভেলপার মোডের সার্ভার (Cloudflare Worker + KV)
// KV বাইন্ডিংয়ের নাম অবশ্যই KV রাখবেন। পরিবেশ-চলক (secret) ADMIN_KEY বসাবেন।
// বিনামূল্যের KV-তে দিনে ১০০০ বার লেখা যায়, তাই ডিভাইসের রেকর্ড ১০ মিনিটের বেশি পুরোনো হলে তবেই নতুন করে লেখা হয়।

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'content-type,x-admin-key',
  'access-control-max-age': '86400',
};
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const clean = (v, n) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n);
const okId = (id) => typeof id === 'string' && /^[\w-]{3,64}$/.test(id);

async function getCfg(env) {
  try { return JSON.parse((await env.KV.get('cfg')) || '{}') || {}; } catch (e) { return {}; }
}
const putCfg = (env, cfg) => env.KV.put('cfg', JSON.stringify(cfg));

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const path = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
    try {
      if (!env.KV) return json({ error: 'KV বাইন্ডিং নেই (নাম KV দিন)' }, 500);
      const cfg = await getCfg(env);
      let body = {};
      if (req.method === 'POST') { try { body = await req.json(); } catch (e) { body = {}; } if (!body || typeof body !== 'object') body = {}; }

      if (path === '/') return json({ ok: true, name: 'sobuj-praani-dev-server' });

      /* ---------- সবার জন্য খোলা ---------- */
      if (path === '/register' && req.method === 'POST') {
        if (!okId(body.id)) return json({ error: 'bad id' }, 400);
        const key = 'dev:' + body.id, now = Date.now();
        let rec = null;
        try { rec = JSON.parse((await env.KV.get(key)) || 'null'); } catch (e) {}
        const next = { id: body.id, name: clean(body.name, 40) || '?', platform: clean(body.platform, 12), lang: clean(body.lang, 12), build: +body.build || 0, seen: now, blocked: !!(rec && rec.blocked), first: (rec && rec.first) || now };
        if (!rec || now - rec.seen > 600000 || rec.name !== next.name || rec.build !== next.build) await env.KV.put(key, JSON.stringify(next));
        else next.seen = rec.seen;
        return json({ blocked: next.blocked, message: cfg.message || '', enabled: cfg.enabled !== false, minBuild: cfg.min || 0, updateUrl: cfg.url || '', cv: cfg.cv || '', pwh: cfg.pwh || '' });
      }
      if (path === '/content' && req.method === 'GET') return json({ cv: cfg.cv || '', edits: cfg.edits || {}, prices: cfg.prices || {} });

      /* ---------- শুধু অ্যাডমিন ---------- */
      const real = cfg.key || env.ADMIN_KEY || '';
      const given = req.headers.get('x-admin-key') || '';
      if (!real || given !== real) return json({ error: 'কী ঠিক নয়' }, 403);

      if (path === '/list') {
        const out = []; let cursor;
        do {
          const l = await env.KV.list({ prefix: 'dev:', limit: 1000, cursor });
          const recs = await Promise.all(l.keys.map((k) => env.KV.get(k.name).then((v) => { try { return JSON.parse(v); } catch (e) { return null; } })));
          for (const r of recs) if (r) out.push(r);
          cursor = l.list_complete ? null : l.cursor;
        } while (cursor && out.length < 2000);
        return json({ devices: out });
      }
      if (req.method !== 'POST') return json({ error: 'not found' }, 404);

      if (path === '/block') {
        if (!okId(body.id)) return json({ error: 'bad id' }, 400);
        const k = 'dev:' + body.id; let r = null;
        try { r = JSON.parse((await env.KV.get(k)) || 'null'); } catch (e) {}
        if (!r) return json({ error: 'ডিভাইস পাওয়া যায়নি' }, 404);
        r.blocked = !!body.blocked; await env.KV.put(k, JSON.stringify(r)); return json({ ok: true });
      }
      if (path === '/delete') { if (!okId(body.id)) return json({ error: 'bad id' }, 400); await env.KV.delete('dev:' + body.id); return json({ ok: true }); }
      if (path === '/setkey') {
        const k = String(body.key || ''), h = String(body.pwh || '');
        if (k.length < 4 || k.length > 100 || !h || h.length > 40) return json({ error: 'কী খুব ছোট' }, 400);
        cfg.key = k; cfg.pwh = h; await putCfg(env, cfg); return json({ ok: true });
      }
      if (path === '/setmin') { cfg.min = Math.max(0, Math.min(1e9, parseInt(body.min) || 0)); cfg.url = clean(body.url, 300); await putCfg(env, cfg); return json({ ok: true }); }
      if (path === '/setenabled') { cfg.enabled = body.enabled !== false; cfg.message = clean(body.message, 300); await putCfg(env, cfg); return json({ ok: true }); }
      if (path === '/setcontent') {
        const edits = {}, prices = {}; let size = 0;
        if (body.edits && typeof body.edits === 'object') for (const [a, b] of Object.entries(body.edits)) { if (typeof b !== 'string') continue; size += a.length + b.length; if (size > 100000) return json({ error: 'এডিট অনেক বেশি' }, 413); edits[a] = b; }
        if (body.prices && typeof body.prices === 'object') for (const [a, b] of Object.entries(body.prices)) if (/^[a-z]{2,12}$/.test(a) && Number.isFinite(+b)) prices[a] = Math.round(+b);
        cfg.edits = edits; cfg.prices = prices; cfg.cv = Date.now().toString(36); await putCfg(env, cfg); return json({ ok: true, cv: cfg.cv });
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: 'সার্ভারে সমস্যা' }, 500);
    }
  },
};
