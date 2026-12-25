import {offline} from '../offline/client.js';
import './live.css';

const app=document.documentElement.dataset.app;
const param=new URLSearchParams(location.search).get('live');
export const roomId=/^[a-f0-9-]{36}$/.test(param)?param:null;
export function shareButton(container,prepare){
  const btn=document.createElement('button');
  btn.textContent='Share';btn.title='Start live collaboration';
  container.append(btn);
  try{
    const items=JSON.parse(localStorage.getItem('cm-live-files:'+document.getElementById('account-email').textContent.toLowerCase())||'[]');
    if(items.length){
      const recent=document.createElement('button');recent.textContent='Live files';container.append(recent);
      recent.onclick=()=>{
        const list=document.createElement('dialog');list.className='live-dialog';
        const close=document.createElement('button');close.textContent='Close';close.onclick=()=>list.close();list.append(close);
        const h=document.createElement('h2');h.textContent='Recent live files';list.append(h);
        for(const item of items){
          const a=document.createElement('a');a.textContent=item.title;a.href='/?live='+encodeURIComponent(item.id);a.style.cssText='display:block;margin:12px 0;color:var(--accent)';list.append(a);
        }
        document.getElementById('root').append(list);list.onclose=()=>list.remove();list.showModal();
      };
    }
  }catch{}
  btn.onclick=async()=>{
    if(offline())return alert('You’re offline. Live sharing needs the internet.');
    if(!confirm(app==='document'
      ? 'Create a live copy of this document? People you add can edit it together in Document. Your original stays on this device.'
      : app==='presentation' ? 'Create a live copy of this presentation? People you add can edit it together in Presentation. Your original stays on this device.'
      : 'Create a live copy of this spreadsheet? People you add can edit it together in Spreadsheet, charts included. Your original stays on this device.'))return;
    btn.disabled=true;
    try{
      const data=await prepare();
      const id=crypto.randomUUID();
      sessionStorage.setItem('cm-seed-'+id,JSON.stringify({...data,account:document.getElementById('account-email').textContent.toLowerCase()}));
      location.assign('/?live='+id);
    }catch(e){alert(e.message);btn.disabled=false}
  };
}
export function connect(Y,email,setup,copy){
  const id=roomId,doc=new Y.Doc(),meta=doc.getMap('meta');
  const seedKey='cm-seed-'+id;
  const candidate=JSON.parse(sessionStorage.getItem(seedKey)||'null');
  const seed=candidate?.account===email?candidate:null;
  const root=document.getElementById('root');
  const bar=document.createElement('div');
  bar.className='live-bar';
  bar.innerHTML='<a href="/">My files</a><input aria-label="Shared file name" maxlength="160" disabled><span role="status">Connecting…</span><button class="people">People</button><button class="copy" disabled>Save local copy</button><button class="share" disabled>Share</button>';
  const workspace=document.createElement('div');workspace.className='live-work';
  const dlg=document.createElement('dialog');dlg.className='live-dialog';
  root.prepend(bar,workspace,dlg);
  const status=bar.querySelector('span'),title=bar.querySelector('input'),share=bar.querySelector('.share');
  let owner,editors=[],people=[],ready=false,started=false,pending=0,ws,interval,retry,stopped=false,online=false;
  const setStatus=()=>{if(online)status.textContent=pending?'Syncing…':'Live · Saved'};
  const self=()=>owner===email;
  function button(label,fn){
    const b=document.createElement('button');b.textContent=label;b.onclick=fn;return b;
  }
  function tell(message){const p=document.createElement('p');p.textContent=message;dlg.append(p)}
  function send(data){if(online)ws.send(JSON.stringify(data))}
  // Everyone the owner adds also gets access to this app.
  const invited=new Set();
  let inviteError='';
  async function inviteEditors(){
    const emails=editors.filter(address=>!invited.has(address));
    if(!self()||!emails.length)return;
    const previous=inviteError;
    emails.forEach(address=>invited.add(address));
    try{await window.cmSession.request('share-invite',{emails});inviteError=''}
    catch{
      emails.forEach(address=>invited.delete(address));
      inviteError='Could not give '+emails.join(', ')+' access to this app. Reload this page to try again.';
    }
    // Redrawing clears a half-typed address, so only do it when the message changes.
    if(dlg.open&&inviteError!==previous)show();
  }
  function show(){
    dlg.replaceChildren(button('Close',()=>dlg.close()));
    const h=document.createElement('h2');h.textContent='Share '+title.value;dlg.append(h);
    tell('Owner · '+owner);
    tell('Online · '+people.join(', '));
    if(self()){
      tell('Anyone with the link can edit this file and gets full access to this app after signing in. You can also add editors by email. Remove someone to keep them out.');
      if(inviteError)tell(inviteError);
      const input=document.createElement('input');input.type='email';input.placeholder='Editor email';input.required=true;
      dlg.append(input,button('Add editor',()=>{if(input.reportValidity())send({address:input.value})}));
      for(const address of editors){
        const row=document.createElement('p');row.textContent=address+' ';
        row.append(button('Remove',()=>send({address,remove:true})));dlg.append(row);
      }
    }
    const link=document.createElement('input');link.readOnly=true;link.value=location.origin+'/?live='+id;
    dlg.append(link,button('Copy link',async e=>{
      try{await navigator.clipboard.writeText(link.value);e.target.textContent='Copied'}
      catch{link.select()}
    }));
    tell('Bookmark this link to return. Changes save to CM Apps. Drive copies are separate.');
    if(self())dlg.append(button('End sharing and delete live copy',()=>{
      if(confirm('Delete this live copy for everyone? Save a local copy first if needed.'))send({end:true});
    }));
    if(!dlg.open)dlg.showModal();
  }
  share.onclick=show;bar.querySelector('.people').onclick=show;
  bar.querySelector('.people').disabled=true;
  const local=bar.querySelector('.copy');
  local.onclick=async()=>{try{await copy(title.value)}catch(e){alert(e.message)}};
  const recentKey='cm-live-files:'+email;
  function remember(remove=false){
    try{
      const items=JSON.parse(localStorage.getItem(recentKey)||'[]').filter(x=>x.id!==id);
      if(!remove)items.unshift({id,title:title.value||'Untitled'});
      localStorage.setItem(recentKey,JSON.stringify(items.slice(0,40)));
    }catch{}
  }
  title.oninput=()=>meta.set('title',title.value);
  meta.observe(()=>{title.value=meta.get('title')||'';if(ready)remember();document.title=title.value+' · Live'});
  function transmit(bytes){if(online){if(bytes.length>1500000){ws.close(4009,"Live copy too large. Save locally.");return}pending++;ws.send(bytes);setStatus()}}
  doc.on('update',(bytes,origin)=>{if(origin!=='network')transmit(bytes)});
  function activate(){
    if(started)return;
    started=true;
    title.value=meta.get('title')||'Untitled';
    document.title=title.value+' · Live';
    workspace.inert=false;
    setup(doc,workspace,seed);
    ready=true;local.disabled=false;remember();
  }
  function allow(value){
    workspace.inert=!value;title.disabled=share.disabled=bar.querySelector('.people').disabled=!value;
    if(!value)dlg.close();
  }
  function start(){
    allow(false);
    ws=new WebSocket('wss://live.charlesmaus.com/'+app+'/'+id);
    ws.binaryType='arraybuffer';
    const auth=()=>ws.send(JSON.stringify({token:sessionStorage.getItem('cm-apps.session'),create:!!seed&&!started}));
    ws.onopen=()=>{auth();interval=setInterval(auth,55000)};
    ws.onmessage=event=>{
      try{
        if(typeof event.data!=='string'){
          Y.applyUpdate(doc,new Uint8Array(event.data),'network');
          if(!online){
            online=true;activate();allow(true);
            if(pending){pending=0;transmit(Y.encodeStateAsUpdate(doc))}
            setStatus();
          }
          return;
        }
        const m=JSON.parse(event.data);
        if(m.owner){
          owner=m.owner;
          if(m.fresh){
            meta.set('title',seed.title);activate();
            online=true;transmit(Y.encodeStateAsUpdate(doc));
            allow(true);
            if(app==="spreadsheet")setTimeout(()=>{if(online&&!dlg.open)show()},1200);
            else show();
          }
        }
        if(m.people){people=m.people;if(dlg.open)dlg.querySelector('p:nth-of-type(2)').textContent='Online · '+people.join(', ');bar.querySelector('.people').textContent=people.length+' online'}
        if(m.editors){editors=m.editors;if(dlg.open)show();inviteEditors()}
        if(m.ack){sessionStorage.removeItem(seedKey);pending=Math.max(0,pending-1);setStatus()}
        if(m.error)tell(m.error);
      }catch(e){console.error(e);ws.close(4002,'Unable to open live file')}
    };
    ws.onclose=e=>{
      clearInterval(interval);online=false;allow(false);
      if(stopped)return;
      if(e.code===4004||e.code===4003){remember(true);workspace.replaceChildren();local.disabled=true;title.value=''}
      if([4002,4003,4004,4009].includes(e.code)){status.textContent=e.reason;return}
      status.textContent='Disconnected · Reconnecting…';
      retry=setTimeout(start,2800);
    };
  }
  start();
  const warn=e=>{if(pending){e.preventDefault();e.returnValue=true}};
  addEventListener('beforeunload',warn);
  return ()=>{stopped=true;clearTimeout(retry);clearInterval(interval);ws.close();dlg.close();doc.destroy();removeEventListener('beforeunload',warn)};
}
