// সবুজ প্রাণী মাল্টিপ্লেয়ার সার্ভার। চালান:  node server.js
// কোনো বাড়তি প্যাকেজ লাগে না। হটস্পটে (অফলাইন) ও ইন্টারনেট সার্ভারে, দুই জায়গাতেই চলে।
'use strict';
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto');
const PORT=+process.env.PORT||8080,GAME=path.join(__dirname,'sobuj-praani.html'),MAX=30,COUNT=+process.env.COUNT||5;

const ips=()=>{try{return Object.values(os.networkInterfaces()).flat().filter(i=>i&&i.family==='IPv4'&&!i.internal).map(i=>i.address)}catch(e){return[]}};

const server=http.createServer((req,res)=>{
  const url=req.url.split('?')[0];
  if(url!=='/'&&url!=='/index.html'&&url!=='/sobuj-praani.html'){res.writeHead(404);return res.end('not found')}
  fs.readFile(GAME,(err,data)=>{
    if(err){res.writeHead(500,{'content-type':'text/plain; charset=utf-8'});return res.end('sobuj-praani.html ফাইলটি server.js-এর পাশে রাখুন')}
    // পেজে একটি চিহ্ন বসানো হয়, যাতে গেম বোঝে সে এই সার্ভার থেকেই এসেছে
    res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-cache'});
    res.end('<script>window.SP_SERVED=true</script>'+data);
  });
});

/* ---------- রুম: lan = লবি সহ, net = সবাই সরাসরি এক ম্যাপে ---------- */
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
    c.send({t:'welcome',id:c.id,ips:ips(),port:PORT,now:Date.now()});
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
    const o=room.list.get(m.to);
    if(o&&o!==c&&o.playing)o.send({t:'from',from:c.id,d:m.d});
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

/* ---------- ছোট WebSocket (RFC 6455) ---------- */
const frame=(op,data)=>{
  const n=data.length,h=n<126?Buffer.from([128|op,n]):n<65536?Buffer.from([128|op,126,n>>8,n&255]):null;
  if(h)return Buffer.concat([h,data]);
  const b=Buffer.alloc(10);b[0]=128|op;b[1]=127;b.writeBigUInt64BE(BigInt(n),2);return Buffer.concat([b,data]);
};
const clients=new Set();
server.on('upgrade',(req,sock)=>{
  const key=req.headers['sec-websocket-key'];
  if(req.url.split('?')[0]!=='/ws'||!key)return sock.destroy();
  const accept=crypto.createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
  sock.setNoDelay(true);
  let buf=Buffer.alloc(0),count=0,since=Date.now(),dead=false;
  const c={
    alive:true,
    send(o){if(!dead&&sock.writable){if(sock.writableLength>1e6)return c.close();sock.write(frame(1,Buffer.from(JSON.stringify(o))))}},
    ping(){if(!dead&&sock.writable)sock.write(frame(9,Buffer.alloc(0)))},
    close(){if(dead)return;dead=true;clients.delete(c);onLeave(c);sock.end();setTimeout(()=>sock.destroy(),500)}
  };
  clients.add(c);
  sock.on('data',d=>{
    buf=Buffer.concat([buf,d]);
    while(!dead&&buf.length>=2){
      const op=buf[0]&15,fin=buf[0]&128,masked=buf[1]&128;let len=buf[1]&127,off=2;
      if(len===126){if(buf.length<4)return;len=buf.readUInt16BE(2);off=4}
      if(!masked||!fin||len===127||len>4096)return c.close();
      if(buf.length<off+4+len)return;
      const mask=buf.subarray(off,off+4),data=Buffer.from(buf.subarray(off+4,off+4+len));
      for(let i=0;i<len;i++)data[i]^=mask[i&3];
      buf=buf.subarray(off+4+len);c.alive=true;
      if(op===8)return c.close();
      if(op===9){sock.write(frame(10,data));continue}
      if(op!==1)continue;
      if(Date.now()-since>1000){since=Date.now();count=0}
      if(++count>60)return c.close();
      try{const m=JSON.parse(data.toString('utf8'));if(m&&typeof m==='object')onMessage(c,m)}catch(e){console.error('খারাপ বার্তা:',e.message)}
    }
  });
  sock.on('error',()=>c.close());sock.on('close',()=>c.close());sock.on('end',()=>c.close());
});
setInterval(()=>{for(const c of clients){if(!c.alive){c.close();continue}c.alive=false;c.ping()}},8000);

server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'পোর্ট '+PORT+' ব্যস্ত। সার্ভার আগে থেকেই চলছে কিনা দেখুন।':e.message);process.exit(1)});
server.listen(PORT,'0.0.0.0',()=>{
  console.log('\n✅ সার্ভার চালু হয়েছে। এই জানালা বন্ধ করবেন না।\n');
  console.log('হোস্ট (এই ফোনে) খুলুন:  http://localhost:'+PORT);
  const l=ips();
  if(l.length)for(const ip of l)console.log('বন্ধুরা খুলবে:          http://'+ip+':'+PORT);
  else console.log('বন্ধুরা খুলবে:          http://<হোস্টের IP>:'+PORT+'  (বন্ধুর Wi-Fi বিবরণে Gateway-তে যে সংখ্যা, সেটাই)');
});
