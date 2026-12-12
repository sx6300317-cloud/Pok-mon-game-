/* Nitro Rush relay + mux: same transport as the Valley hub (WebSocket), different message set.
   Nitro messages carry nr:1. Used by server.js, the in-app host (apphost.js) and the Worker. */
function createNitroHub(){
  let host=null,nid=1;const guests=new Map(),waiting=new Set();
  const j=(c,o)=>{try{c.send(o)}catch(e){}};
  function admit(c){c.nid=nid++;guests.set(c.nid,c);waiting.delete(c);j(c,{t:'joined',id:c.nid});j(host,{t:'peer',id:c.nid})}
  return{
    msg(c,m){
      if(m.t==='host'){
        if(host&&host!==c){for(const g of guests.values())j(g,{t:'hostgone'});guests.clear()}
        host=c;c.role='host';j(c,{t:'hosting'});for(const w of [...waiting])admit(w);
      }else if(m.t==='join'){
        if(c.role)return;c.role='guest';
        if(host)admit(c);else{waiting.add(c);j(c,{t:'waiting'})}
      }else if(m.t==='to'&&c===host){
        const g=guests.get(m.id);if(g)j(g,{t:'from',d:m.d});
      }else if(m.t==='toHost'&&c.role==='guest'&&guests.has(c.nid)&&host){
        j(host,{t:'from',id:c.nid,d:m.d});
      }
    },
    end(c){
      waiting.delete(c);
      if(c===host){host=null;for(const g of guests.values())j(g,{t:'hostgone'});guests.clear()}
      else if(c.nid&&guests.delete(c.nid)&&host)j(host,{t:'gone',id:c.nid});
    }
  };
}
/* mux(hub,nhub): same API as createHub, routes by m.nr */
function createMux(hub,nhub,fhub){
  /* routes each client's messages: nr:1 -> Nitro Rush relay, fl:1 -> Storm Wings relay, anything else -> Valley hub */
  const route=(c,m,key,h)=>{m[key]=0;if(!c[key])c[key]={send:c.nsend,close:c.nclose};h.msg(c[key],m)};
  return{
    open(send,close){const c=hub.open(send,close);c.nsend=send;c.nclose=close;return c},
    msg(c,m){if(m&&m.nr)route(c,m,'nr',nhub);else if(m&&m.fl&&fhub)route(c,m,'fl',fhub);else hub.msg(c,m)},
    end(c){if(c.nr)nhub.end(c.nr);if(c.fl&&fhub)fhub.end(c.fl);hub.end(c)},
    rooms:hub.rooms,hub,nhub,fhub};
}
if(typeof module!=='undefined')module.exports={createNitroHub,createMux};
