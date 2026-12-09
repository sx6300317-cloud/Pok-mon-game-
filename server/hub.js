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
