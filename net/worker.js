// সবুজ প্রাণী — ইন্টারনেট মাল্টিপ্লেয়ার সার্ভার (Cloudflare Worker + Durable Object)
// এই ফাইল নিজে লেখা হয়নি: hub.js + net-glue.js জুড়ে বানানো। বদলাবেন না।
/* সবুজ প্রাণী — মাল্টিপ্লেয়ারের মূল হিসাব (রুম, লবি, কাউন্টডাউন, চ্যাট, রিলে)।
   এটা কোনো নেটওয়ার্কের ওপর নির্ভর করে না। Node সার্ভার, ফোনের ভেতরের হোস্ট আর Cloudflare — তিন জায়গাতেই একই কোড চলে। */
function createHub(o){
  o=o||{};
  const MAX=o.max||30,COUNT=o.count||5,ips=o.ips||(()=>[]),port=o.port||0;
  const rooms={lan:{list:new Map(),started:false,timer:null,chat:[]},net:{list:new Map(),started:true,timer:null,chat:[]}};
  let nextId=1;
  const all=(room,msg,except)=>{for(const c of room.list.values())if(c!==except)c.send(msg)};
  const roster=room=>[...room.list.values()].map(c=>({id:c.id,name:c.name,g:c.g,look:c.look,ready:c.ready,playing:c.playing}));
  const lobby=room=>all(room,{t:'lobby',players:roster(room),started:room.started});
  function stopCount(room){if(room.timer){clearInterval(room.timer);room.timer=null;all(room,{t:'count',n:0})}}
  function begin(c){c.playing=true;c.send({t:'start'});if(c.room.chat.length)c.send({t:'chatlog',list:c.room.chat})}
  function checkStart(room){
    if(room.started)return;
    const l=[...room.list.values()],go=l.length>=2&&l.every(c=>c.ready);
    if(!go)return stopCount(room);
    if(room.timer)return;
    let n=COUNT;all(room,{t:'count',n});
    room.timer=setInterval(()=>{
      if(--n>0)return all(room,{t:'count',n});
      clearInterval(room.timer);room.timer=null;room.started=true;
      for(const c of room.list.values())begin(c);
      lobby(room);
    },1000);
  }
  // সাজ: ছোট পূর্ণসংখ্যার তালিকা ছাড়া কিছু নেওয়া হয় না
  const cleanLook=a=>Array.isArray(a)&&a.length<=24&&a.every(v=>Number.isInteger(v)&&v>=0&&v<64)?a:null;
  function onMessage(c,m){
    if(m.t==='join'&&!c.room){
      const room=rooms[m.mode==='net'?'net':'lan'];
      if(room.list.size>=MAX){c.send({t:'full'});return c.close()}
      c.room=room;c.id=nextId++;c.g=!!m.g;c.look=cleanLook(m.look);c.ready=false;c.playing=false;
      c.name=String(m.name||'').replace(/[\u0000-\u001f<>&"']/g,'').trim().slice(0,16)||'প্লেয়ার '+c.id;
      stopCount(room);room.list.set(c.id,c);
      c.send({t:'welcome',id:c.id,ips:ips(),port:port,now:Date.now()});
      if(m.mode==='net')begin(c);
      lobby(room);return;
    }
    const room=c.room;if(!room)return;
    if(m.t==='chat'){
      const now=Date.now();if(!c.playing||now-(c.lastChat||0)<600)return;c.lastChat=now;
      const txt=String(m.m||'').replace(/[\u0000-\u001f]/g,' ').trim().slice(0,80);if(!txt)return;
      room.chat.push({id:c.id,n:c.name,m:txt});if(room.chat.length>40)room.chat.shift();
      all(room,{t:'chat',id:c.id,n:c.name,m:txt});
    }else if(m.t==='look'){c.g=!!m.g;c.look=cleanLook(m.look);lobby(room)}
    else if(m.t==='ready'){
      c.ready=!!m.v;
      if(room.started&&c.ready&&!c.playing)begin(c);else checkStart(room);
      lobby(room);
    }else if(m.t==='s'&&c.playing&&Array.isArray(m.s)&&m.s.length<=12){
      all(room,{t:'s',id:c.id,s:m.s},c);
    }else if(m.t==='to'&&c.playing){
      const x=room.list.get(m.to);
      if(x&&x!==c&&x.playing)x.send({t:'from',from:c.id,d:m.d});
      else c.send({t:'from',from:m.to,d:{c:'gone'}});
    }
  }
  function onLeave(c){
    const room=c.room;if(!room||!room.list.delete(c.id))return;
    all(room,{t:'left',id:c.id});
    if(room===rooms.lan&&!room.list.size)room.started=false;
    if(!room.list.size)room.chat=[];
    stopCount(room);checkStart(room);lobby(room);
  }
  /* send(obj): বার্তা পাঠানোর কাজ; close(): সংযোগ বন্ধ। যেকোনো নেটওয়ার্ক এই দুটো দিলেই হয় */
  return{open(send,close){return{id:0,room:null,send,close,lastChat:0}},msg:onMessage,end:onLeave,rooms};
}
if(typeof module!=='undefined'&&module.exports)module.exports=createHub;


/* ---------- Cloudflare Durable Object: সবাই এক জায়গায় জুড়ে ইন্টারনেটে খেলে ---------- */
export class Hub {
  constructor(state, env) {
    this.hub = createHub({ count: 5, max: 25, port: 0, ips: () => [] });
  }
  async fetch(request) {
    if (new URL(request.url).pathname === '/count') return new Response(String(this.hub.rooms.net.list.size));
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('websocket লাগবে', { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    let count = 0, since = Date.now();
    const hub = this.hub;
    const c = hub.open(
      (o) => { try { server.send(JSON.stringify(o)); } catch (e) {} },
      () => { try { server.close(1000, 'bye'); } catch (e) {} }
    );
    server.addEventListener('message', (e) => {
      if (typeof e.data !== 'string' || e.data.length > 4096) return c.close();
      const now = Date.now();
      if (now - since > 1000) { since = now; count = 0; }
      if (++count > 120) return c.close();
      try { const m = JSON.parse(e.data); if (m && typeof m === 'object') hub.msg(c, m); } catch (err) {}
    });
    const end = () => hub.end(c);
    server.addEventListener('close', end);
    server.addEventListener('error', end);
    return new Response(null, { status: 101, webSocket: client });
  }
}


/* ---------- Accounts: name + password, progress kept on the server so a reinstall can restore it ---------- */
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST,OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' };
const reply = (o) => new Response(JSON.stringify(o), { headers: { ...CORS, 'content-type': 'application/json', 'cache-control': 'no-store' } });
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function pwHash(pw, salt) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, k, 256));
}
export class Acct {
  constructor(state) { this.s = state.storage; }
  async fetch(request) {
    let b = {};
    try { b = await request.json(); } catch (e) {}
    if (b.op === 'top') {
      const all = await this.s.list({ prefix: 'a:' }), rows = [];
      for (const [, r] of all) if (r && typeof r.score === 'number' && r.score > 0 && r.dn) rows.push({ n: r.dn, score: r.score, look: r.look || null, cr: r.cr || 0, bd: r.bd || 0 });
      rows.sort((x, y) => y.score - x.score);
      const who = String(b.name || '').trim().toLowerCase();
      const idx = who ? rows.findIndex((r) => String(r.n).trim().toLowerCase() === who) : -1;
      return reply({ ok: true, top: rows.slice(0, 10), rank: idx >= 0 ? idx + 1 : null, total: rows.length });
    }
    const name = String(b.name || '').replace(/[\u0000-\u001f<>&"']/g, '').trim().slice(0, 16).toLowerCase();
    const pw = String(b.pw || '');
    if (name.length < 2 || pw.length < 4 || pw.length > 64) return reply({ ok: false, err: 'bad' });
    const key = 'a:' + name, rec = await this.s.get(key);
    if (b.op === 'create') {
      if (rec) return reply({ ok: false, err: 'taken' });
      const salt = crypto.randomUUID();
      await this.s.put(key, { salt, hash: await pwHash(pw, salt), data: null, t: Date.now() });
      return reply({ ok: true });
    }
    if (!rec) return reply({ ok: false, err: 'noacct' });
    const fk = 'f:' + name, f = (await this.s.get(fk)) || { n: 0, t: 0 };
    if (f.n >= 8 && Date.now() - f.t < 600000) return reply({ ok: false, err: 'locked' });
    if ((await pwHash(pw, rec.salt)) !== rec.hash) { await this.s.put(fk, { n: f.n + 1, t: Date.now() }); return reply({ ok: false, err: 'badpw' }); }
    if (f.n) await this.s.delete(fk);
    if (b.op === 'login') return reply({ ok: true, data: rec.data });
    if (b.op === 'passwd') {
      const np = String(b.npw || '');
      if (np.length < 4 || np.length > 64) return reply({ ok: false, err: 'bad' });
      const salt = crypto.randomUUID();
      rec.salt = salt; rec.hash = await pwHash(np, salt); await this.s.put(key, rec);
      return reply({ ok: true });
    }
    if (b.op === 'put') {
      if (typeof b.data !== 'string' || b.data.length > 300000) return reply({ ok: false, err: 'big' });
      if (Number.isFinite(b.score)) rec.score = Math.max(0, Math.min(1000000, Math.round(b.score)));
      if (Number.isFinite(b.cr)) rec.cr = Math.max(0, Math.min(9999, b.cr | 0));
      if (Number.isFinite(b.bd)) rec.bd = Math.max(0, Math.min(99, b.bd | 0));
      if (Array.isArray(b.look)) rec.look = b.look.slice(0, 20).map((v) => v | 0);
      rec.dn = String(b.dn || name).replace(/[\u0000-\u001f<>&"']/g, '').trim().slice(0, 16);
      rec.data = b.data; rec.t = Date.now(); await this.s.put(key, rec);
      return reply({ ok: true });
    }
    return reply({ ok: false, err: 'bad' });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/acct') {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
      if (!env.ACCT) return reply({ ok: false, err: 'noserver' });
      return env.ACCT.get(env.ACCT.idFromName('main')).fetch(request);
    }
    if (url.pathname === '/ws') {
      if (!env.HUB) return new Response('HUB বাইন্ডিং নেই', { status: 500 });
      /* worlds of at most 25 players: join the first one that still has room */
      let pick = 'w1';
      for (let n = 1; n <= 60; n++) {
        const stub = env.HUB.get(env.HUB.idFromName('w' + n));
        let c = 0;
        try { c = parseInt(await (await stub.fetch('https://hub/count')).text(), 10) || 0; } catch (e) {}
        if (c < 25) { pick = 'w' + n; break; }
      }
      return env.HUB.get(env.HUB.idFromName(pick)).fetch(request);
    }
    return new Response(JSON.stringify({ ok: true, name: 'sobuj-net' }), {
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
    });
  },
};
