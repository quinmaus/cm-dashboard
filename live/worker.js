import * as Y from 'yjs';
import {DurableObject} from 'cloudflare:workers';

const api='https://script.google.com/macros/s/AKfycbzHj6mff2HxpQTSHO4qmQvIqGlRCOw0NQjPd42V8uOvBmL95gfUST5zplGjKAOi0ajF/exec';
export default {
  fetch(req,env){
    const path=new URL(req.url).pathname;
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
