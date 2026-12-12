// সবুজ প্রাণী মাল্টিপ্লেয়ার সার্ভার। চালান:  node server.js
// কোনো বাড়তি প্যাকেজ লাগে না। হটস্পটে (অফলাইন) ও ইন্টারনেট সার্ভারে, দুই জায়গাতেই চলে।
'use strict';
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto');
const PORT=+process.env.PORT||8080,GAME=path.join(__dirname,'sobuj-praani.html'),MAX=30,COUNT=+process.env.COUNT||5;

const ips=()=>{try{return Object.values(os.networkInterfaces()).flat().filter(i=>i&&i.family==='IPv4'&&!i.internal).map(i=>i.address)}catch(e){return[]}};

const server=http.createServer((req,res)=>{
  const url=req.url.split('?')[0];
  if(url.startsWith('/games/')){const f=path.basename(url);if(!/^[\w.\-]+\.(html?|json|jpe?g|png)$/.test(f))return res.writeHead(404).end();return fs.readFile(path.join(__dirname,'games',f),(e,d)=>{if(e)return res.writeHead(404).end('not found');res.writeHead(200,{'content-type':f.endsWith('.json')?'application/json':f.endsWith('.html')?'text/html; charset=utf-8':f.endsWith('.png')?'image/png':'image/jpeg','cache-control':'no-cache'});res.end(d)})}
  if(url==='/flight'){return fs.readFile(path.join(__dirname,'storm-wings.html'),(e,d)=>{if(e){res.writeHead(404);return res.end('storm-wings.html missing')}res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(d)})}
  if(url==='/nr-ping'){res.writeHead(200,{'content-type':'text/plain'});return res.end('nitro-rush')}
  if(url==='/nitro'||url==='/nitro-rush.html'){return fs.readFile(path.join(__dirname,'nitro-rush.html'),(e,d)=>{if(e){res.writeHead(404);return res.end('nitro-rush.html missing')}res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(d)})}
  if(url!=='/'&&url!=='/index.html'&&url!=='/sobuj-praani.html'){res.writeHead(404);return res.end('not found')}
  fs.readFile(GAME,(err,data)=>{
    if(err){res.writeHead(500,{'content-type':'text/plain; charset=utf-8'});return res.end('sobuj-praani.html ফাইলটি server.js-এর পাশে রাখুন')}
    // পেজে একটি চিহ্ন বসানো হয়, যাতে গেম বোঝে সে এই সার্ভার থেকেই এসেছে
    res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-cache'});
    res.end('<script>window.SP_SERVED=true</script>'+data);
  });
});

/* ---------- রুম, লবি, চ্যাট: hub.js-এ ---------- */
const createHub=require('./hub.js');
const {createNitroHub,createMux}=require('./nitrohub.js');
const hub=createMux(createHub({count:COUNT,max:MAX,ips,port:PORT}),createNitroHub(),createNitroHub());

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
  const c=hub.open(o=>{if(!dead&&sock.writable){if(sock.writableLength>1e6)return c.close();sock.write(frame(1,Buffer.from(JSON.stringify(o))))}},
    ()=>{if(dead)return;dead=true;clients.delete(c);hub.end(c);sock.end();setTimeout(()=>sock.destroy(),500)});
  c.alive=true;c.ping=()=>{if(!dead&&sock.writable)sock.write(frame(9,Buffer.alloc(0)))};
  clients.add(c);
  sock.on('data',d=>{
    buf=Buffer.concat([buf,d]);
    while(!dead&&buf.length>=2){
      const op=buf[0]&15,fin=buf[0]&128,masked=buf[1]&128;let len=buf[1]&127,off=2;
      if(len===126){if(buf.length<4)return;len=buf.readUInt16BE(2);off=4}
      if(!masked||!fin||len===127||len>16384)return c.close();
      if(buf.length<off+4+len)return;
      const mask=buf.subarray(off,off+4),data=Buffer.from(buf.subarray(off+4,off+4+len));
      for(let i=0;i<len;i++)data[i]^=mask[i&3];
      buf=buf.subarray(off+4+len);c.alive=true;
      if(op===8)return c.close();
      if(op===9){sock.write(frame(10,data));continue}
      if(op!==1)continue;
      if(Date.now()-since>1000){since=Date.now();count=0}
      if(++count>300)return c.close();
      try{const m=JSON.parse(data.toString('utf8'));if(m&&typeof m==='object')hub.msg(c,m)}catch(e){console.error('খারাপ বার্তা:',e.message)}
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
