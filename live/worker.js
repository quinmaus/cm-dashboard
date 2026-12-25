import * as Y from 'yjs';
import {DurableObject} from 'cloudflare:workers';

const api='https://script.google.com/macros/s/AKfycbzHj6mff2HxpQTSHO4qmQvIqGlRCOw0NQjPd42V8uOvBmL95gfUST5zplGjKAOi0ajF/exec';
export default {
  fetch(req,env){
    const path=new URL(req.url).pathname;
    if(/^\/remote\/[a-f0-9]{64}$/.test(path)){
      if(req.headers.get('Origin')!=='https://presentation.charlesmaus.com'||req.headers.get('Upgrade')!=='websocket')
        return new Response('CM Apps remote',{status:403});
      return env.REMOTES.get(env.REMOTES.idFromName(path)).fetch(req);
    }
    const match=/^\/(document|spreadsheet|presentation)\/[a-f0-9-]{36}$/.exec(path);
    // The session API asks whether a file exists before its link grants the app.
    const check=match&&req.method==='GET'&&!req.headers.has('Upgrade')&&!req.headers.has('Origin');
    if(!match||!check&&(req.headers.get('Origin')!=='https://'+match[1]+'.charlesmaus.com'||req.headers.get('Upgrade')!=='websocket'))
      return new Response('CM Apps collaboration',{status:403});
    return env.ROOMS.get(env.ROOMS.idFromName(path)).fetch(req);
  }
};
const send=(s,data)=>s.send(JSON.stringify(data));
export class Room extends DurableObject {
  constructor(ctx,env){
    super(ctx,env);
    this.sql=ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, owner TEXT, editors TEXT, data BLOB)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS removed (email TEXT PRIMARY KEY)');
  }
  fetch(req){
    if(req.headers.get('Upgrade')!=='websocket')
      return new Response(null,{status:this.sql.exec('SELECT id FROM state').toArray().length?204:404});
    if(this.ctx.getWebSockets().length>=32)return new Response(null,{status:429});
    const [client,s]=Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(s);
    s.serializeAttachment({app:new URL(req.url).pathname.split('/')[1],until:Date.now()+20000});
    return new Response(null,{status:101,webSocket:client});
  }
  peers(){
    return this.ctx.getWebSockets().filter(s=>{
      const a=s.deserializeAttachment();
      if(a.until<Date.now()){s.close(4001,'Session expired');return false}
      return a.email && s.readyState===1;
    });
  }
  presence(){
    const peers=this.peers();
    const people=[...new Set(peers.map(s=>s.deserializeAttachment().email))];
    for(const s of peers)send(s,{people});
  }
  webSocketClose(s){s.close();this.presence()}
  webSocketError(s){s.close(1011,'Connection error')}
  async webSocketMessage(s,raw){
    try{
      const a=s.deserializeAttachment();
      if(a.until<Date.now())return s.close(4001,'Session expired');
      const msg=typeof raw==='string'?JSON.parse(raw):null;
      if(msg?.token){
        if(typeof msg.token!=='string'||msg.token.length>4096)throw Error();
        const response=await fetch(api,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({app:a.app,action:'account',token:msg.token})});
        const account=await response.json();
        const email=account.email?.toLowerCase();
        if(!email||account.error||a.email&&a.email!==email)return s.close(4003,'Sign in to CM Apps again');
        if(s.readyState!==1)return;
        const row=this.sql.exec('SELECT owner,editors,data FROM state').toArray()[0];
        if(!row&&msg.create&&!a.email){
          this.sql.exec("INSERT INTO state VALUES (1,?,'[]',NULL)",email);
        }else if(!row){
          return s.close(4003,'This shared file is no longer available');
        }else if(row.owner!==email&&!JSON.parse(row.editors).includes(email)){
          // Anyone with the link joins as an editor, unless the owner removed them.
          const editors=JSON.parse(row.editors);
          if(this.sql.exec('SELECT email FROM removed WHERE email=?',email).toArray().length)
            return s.close(4003,'The owner removed your access');
          if(editors.length>=20)return s.close(4003,'This file has reached 20 collaborators');
          editors.push(email);
          this.sql.exec('UPDATE state SET editors=?',JSON.stringify(editors));
          for(const peer of this.peers())
            if(peer.deserializeAttachment().email===row.owner)send(peer,{editors});
        }
        s.serializeAttachment({app:a.app,email,until:Date.now()+100000});
        if(a.email)return;
        send(s,{owner:row?.owner||email,email,editors:row?.owner===email?JSON.parse(row.editors):[],fresh:!row});
        if(row?.data)s.send(row.data);
        this.presence();return;
      }
      if(!a.email)throw Error();
      const row=this.sql.exec('SELECT owner,editors,data FROM state').toArray()[0];
      const editors=JSON.parse(row.editors);
      if(a.email!==row.owner&&!editors.includes(a.email))return s.close(4003,'Access removed');
      if(msg){
        if(row.owner!==a.email)throw Error();
        if(msg.end){
          this.sql.exec('DELETE FROM state');
          this.sql.exec('DELETE FROM removed');
          for(const peer of this.peers())peer.close(4004,'Sharing ended');
          return;
        }
        const address=msg.address?.trim().toLowerCase();
        if(!address||address.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)||address===a.email) return send(s,{error:'Enter another valid CM Apps email.'});
        const next=editors.filter(e=>e!==address);
        if(!msg.remove)next.push(address);
        if(next.length>20)return send(s,{error:'Up to 20 collaborators per file.'});
        this.sql.exec('UPDATE state SET editors=?',JSON.stringify(next));
        this.sql.exec(msg.remove?'INSERT OR IGNORE INTO removed VALUES (?)':'DELETE FROM removed WHERE email=?',address);
        for(const peer of this.peers()){
          const user=peer.deserializeAttachment().email;
          if(user===a.email)send(peer,{editors:next});
          else if(!next.includes(user))peer.close(4003,'Access removed');
        }
        this.presence();return;
      }
      if(!(raw instanceof ArrayBuffer)||raw.byteLength>1500000)throw Error();
      const update=new Uint8Array(raw);
      let data=row.data?Y.mergeUpdates([new Uint8Array(row.data),update]):update;
      // Keep only the current state: Document replaces whole Word snapshots, and
      // Spreadsheet and Presentation overwrite cells, charts and positions, so
      // replaced values would otherwise pile up until the room is full.
      {const d=new Y.Doc();Y.applyUpdate(d,data);data=Y.encodeStateAsUpdate(d);d.destroy()}
      if(data.length>1800000)return s.close(4009,'Live file is full. Save a local copy.');
      if(!row.data)Y.decodeUpdate(data);
      this.sql.exec('UPDATE state SET data=?',data);
      for(const peer of this.peers())if(peer!==s)peer.send(raw);
      send(s,{ack:true});
    }catch{ s.close(4002,'Could not verify or sync this session') }
  }
}

// CM Apps decides who someone is. An error with busy set means it didn't answer, which says nothing about them.
async function verify(token){
  let account;
  for(let tries=0;!account&&tries<3;tries++){
    if(tries)await new Promise(r=>setTimeout(r,600*tries));
    try{
      const response=await fetch(api,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({app:'presentation',action:'account',token})});
      account=await response.json();
    }catch{ /* Google sometimes answers with an error page. */ }
  }
  if(!account)throw Object.assign(Error('CM Apps did not answer'),{busy:true});
  if(account.error||!account.email)throw Error('Sign in to CM Apps again');
  return account.email.toLowerCase();
}
const hash=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
// Pages check in every four minutes, so losing access ends a connection within ten.
const CHECKED=10*60000;

// Passes messages between one person's slideshow and their phone. The address is the hash of their
// email, and only their own sign-in opens it. Slides and notes are never stored.
export class Remote extends DurableObject {
  constructor(ctx,env){
    super(ctx,env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping','pong'));
  }
  open(role){
    return this.ctx.getWebSockets().filter(s=>{
      const a=s.deserializeAttachment();
      if(a.until<Date.now()){s.close(4001,'Check in again');return false}
      return s.readyState===1&&(role?a.role===role:true);
    });
  }
  fetch(req){
    const waiting=this.open().filter(s=>!s.deserializeAttachment().role);
    if(waiting.length>=20)return new Response(null,{status:429});
    const [client,s]=Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(s);
    s.serializeAttachment({room:new URL(req.url).pathname.split('/')[2],until:Date.now()+30000});
    return new Response(null,{status:101,webSocket:client});
  }
  // The slideshow that started last has the remote.
  show(){
    return this.open('show').sort((a,b)=>b.deserializeAttachment().since-a.deserializeAttachment().since)[0];
  }
  tell(){
    const show=this.show(),phones=this.open('phone');
    for(const s of this.open('show'))send(s,{phones:s===show?phones.length:0});
    for(const s of phones)send(s,{show:!!show});
  }
  async webSocketMessage(s,raw){
    try{
      const a=s.deserializeAttachment();
      if(a.until<Date.now())return s.close(4001,'Check in again');
      if(typeof raw!=='string'||raw.length>900000)throw Error();
      if(!a.role||raw.startsWith('{"token"')){
        const {token,role,id,since}=JSON.parse(raw);
        if(typeof token!=='string'||!token||token.length>4096)throw Error();
        let email;
        try{email=await verify(token)}
        catch(e){
          // Someone who is already connected stays until the next check.
          return e.busy?a.role?undefined:s.close(4001,'Check in again'):s.close(4003,e.message);
        }
        if(await hash(email)!==a.room)return s.close(4003,'Sign in to CM Apps again');
        if(s.readyState!==1)return;
        if(a.role)return s.serializeAttachment({...a,until:Date.now()+CHECKED});
        if(!['show','phone'].includes(role)||!/^[a-f0-9-]{36}$/.test(id))throw Error();
        // A page that reconnects takes the place of its old connection.
        for(const old of this.open())if(old.deserializeAttachment().id===id)old.close(4000,'Reconnected');
        if(this.open(role).length>=8)return s.close(4003,'Too many remotes are open');
        s.serializeAttachment({room:a.room,role,id,since:Math.min(Number(since)||0,Date.now()),until:Date.now()+CHECKED});
        return this.tell();
      }
      const show=this.show();
      if(a.role==='phone'){
        if(raw.length>1000)throw Error();
        show?.send(raw);
      }else if(s===show)for(const phone of this.open('phone'))phone.send(raw);
    }catch{ s.close(4002,'Could not use the remote. Reload to try again.') }
  }
  webSocketClose(s){try{s.close()}catch{ /* Already closed. */ }this.tell()}
  webSocketError(){this.tell()}
}
