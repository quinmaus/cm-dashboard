// Runs a slideshow from an emulated phone against the local live server. See README.md.
import {createRequire} from 'node:module';
import {mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {mockSignIn} from '../auth/mock.mjs';
const {chromium,devices}=createRequire(import.meta.url)(process.env.PLAYWRIGHT||'../presentation-pages/node_modules/playwright-core');
const shots=process.env.SHOTS;if(shots)mkdirSync(shots,{recursive:true});
const base='https://presentation.charlesmaus.com/',dist=new URL('../presentation-pages/dist',import.meta.url).pathname;
const browser=await chromium.launch(process.env.PLAYWRIGHT?{}:{channel:'chrome'});
const errors=[];
async function person(name,phone,theme='light'){
  const context=await browser.newContext(phone?devices['iPhone 13']:{viewport:{width:1280,height:800},deviceScaleFactor:shots?2:1});
  await mockSignIn(context,'presentation');
  await context.grantPermissions(['local-network-access'],{origin:base.slice(0,-1)}).catch(()=>{});
  const p=await context.newPage();p.setDefaultTimeout(8000);
  p.on('pageerror',e=>errors.push(name+': '+e.message));p.on('dialog',d=>d.accept());
  await p.addInitScript(name=>{
    sessionStorage.setItem('cm-apps.session',name);
    const WS=window.WebSocket;
    window.WebSocket=class extends WS{constructor(url){super(url.replace('wss://live.charlesmaus.com','ws://127.0.0.1:8793'));window.sockets=(window.sockets||[]).concat(this)}};
  },name);
  await p.route('https://script.google.com/**',r=>r.fulfill({json:{email:name.replace(/^(busy|expired)-/,'')+'@example.com',appAccess:{presentation:true,document:true},theme,layout:{},banners:[],popups:[]}}));
  await p.route(base+'**',r=>{const path=new URL(r.request().url()).pathname;return r.fulfill({path:dist+(path==='/'?'/index.html':path)})});
  return p;
}
const click=(p,name)=>p.getByRole('button',{name,exact:true}).first().click();
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const shown=(p,text)=>p.locator('.place',{hasText:text}).waitFor();
const position=(p,text)=>p.waitForFunction(t=>document.getElementById('position').textContent===t,text);
const shot=(p,name)=>shots&&p.screenshot({path:shots+'/'+name+'.png'});
try{
  const run='alice'+Date.now().toString(36),pc=await person(run),phone=await person(run,true);
  // Four slides with notes. The third is hidden.
  await pc.goto(base);await pc.locator('#board').waitFor();await pause(400);
  const write=async(title,notes)=>{
    const box=await pc.locator('#board').boundingBox();
    await pc.mouse.dblclick(box.x+box.width*.25,box.y+box.height*.4);
    await pc.locator('#edit').fill(title);await pc.locator('#notes').fill(notes);
  };
  await write('Coral reefs','Welcome everyone.\n\nAsk who has been diving before.');
  for(const [title,notes] of [['Why reefs matter','A quarter of all sea life depends on reefs.\n\nPause here for questions.'],['Hidden slide','Never shown'],['What we can do','']]){
    await click(pc,'New slide');await click(pc,'Cover');await write(title,notes);
    if(title==='Hidden slide')await click(pc,'Hide slide in slideshow');
  }
  await click(pc,'Save');

  // The phone waits, then joins when the slideshow starts.
  await phone.goto(base+'?remote=1');await phone.getByText('Ready when you are').waitFor();await shot(phone,'phone-waiting');
  await click(pc,'Remote');await pc.locator('.remote-code').waitFor();await shot(pc,'computer-code');await click(pc,'Close');
  await click(pc,'Present');await shown(phone,'1 of 4');
  await phone.getByText('Ask who has been diving').waitFor();
  await phone.waitForFunction(()=>[...document.querySelectorAll('.remote main img')].every(i=>i.naturalWidth===800));
  await pc.locator('#phone.active').waitFor();
  assert(await phone.getByRole('button',{name:'Back',exact:true}).isDisabled());
  await shot(phone,'phone');await shot(pc,'computer-show');
  // Nothing on the phone runs off the side or bottom.
  const fits=p=>p.evaluate(()=>[...document.querySelectorAll('.remote>*,.remote button')].filter(n=>n.offsetWidth).every(n=>{const b=n.getBoundingClientRect();return n.scrollWidth<=n.clientWidth+1&&b.left>=0&&b.right<=innerWidth+1&&b.bottom<=innerHeight+1}));
  assert(await fits(phone),'Phone layout fits');

  await click(phone,'Next');await position(pc,'2 / 4');await shown(phone,'2 of 4');await phone.getByText('A quarter of all sea life').waitFor();
  await click(phone,'Next');await position(pc,'4 / 4');await shown(phone,'4 of 4');
  await phone.getByText('No notes for this slide.').waitFor();await phone.getByText('This is the last slide.').waitFor();
  assert(await phone.getByRole('button',{name:'Next',exact:true}).isDisabled(),'Next never ends the show');
  await click(phone,'Back');await position(pc,'2 / 4');
  await click(phone,'Slides');assert.equal(await phone.locator('.list button').count(),3);await shot(phone,'phone-slides');
  await phone.locator('.list button',{hasText:'Coral reefs'}).click();await position(pc,'1 / 4');
  await pc.keyboard.press('ArrowRight');await shown(phone,'2 of 4');
  console.log('Next, back, jumping, hidden slides, notes and the computer keyboard passed');

  await click(phone,'Black screen');await pc.locator('#show.black').waitFor();await click(phone,'Show slide');
  await pc.locator('#show:not(.black)').waitFor();
  await click(phone,'Black screen');await pc.locator('#show.black').waitFor();await pc.keyboard.press('ArrowLeft');await pc.locator('#show:not(.black)').waitFor();
  await phone.locator('.time').click();await phone.locator('.remote input').fill('20');await shot(phone,'phone-timer');await click(phone,'Pause');
  await phone.locator('.time',{hasText:'paused'}).waitFor();const held=await phone.locator('.time').innerText();assert(/left/.test(held),held);
  await pause(1500);assert.equal(await phone.locator('.time').innerText(),held);
  await phone.locator('.time').click();await click(phone,'Start over');await phone.locator('.time',{hasText:'0:00'}).waitFor();
  await phone.locator('.time').click();await click(phone,'Start');await phone.locator('.time',{hasText:/^0:0[1-3]/}).waitFor();
  console.log('Black screen and timer passed');

  // Both sides come back after losing the connection, in the same place and with the same time.
  await click(phone,'Next');await shown(phone,'2 of 4');
  await phone.evaluate(()=>sockets.at(-1).close());await shown(phone,'Reconnecting');await shown(phone,'2 of 4');
  await pc.evaluate(()=>sockets.at(-1).close());await pause(1500);await shown(phone,'2 of 4');
  await click(phone,'Back');await position(pc,'1 / 4');
  await phone.reload();await shown(phone,'1 of 4');assert(!/^0:00/.test(await phone.locator('.time').innerText()));
  console.log('Reconnecting passed');

  // Another account's phone sees nothing, even at this account's address.
  const other=await person('mallory'+run,true);await other.goto(base+'?remote=1');await other.getByText('Ready when you are').waitFor();
  const refused=await other.evaluate(async email=>{
    const room=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(email))),b=>b.toString(16).padStart(2,'0')).join('');
    return new Promise(done=>{
      const ws=new WebSocket('wss://live.charlesmaus.com/remote/'+room),got=[];
      ws.onopen=()=>ws.send(JSON.stringify({token:sessionStorage.getItem('cm-apps.session'),role:'phone',id:crypto.randomUUID()}));
      ws.onmessage=e=>got.push(e.data);ws.onclose=e=>done([e.code,got.length]);
    });
  },run+'@example.com');
  assert.deepEqual(refused,[4003,0]);
  const expired=await person('expired-'+run,true);await expired.goto(base+'?remote=1');await expired.getByText('Could not connect').waitFor();
  const busy=await person('busy-'+run,true);await busy.goto(base+'?remote=1');await busy.waitForFunction(()=>window.sockets?.length>2);await busy.getByText('Connecting…').waitFor();
  for(const [path,headers] of [['/remote/'+'a'.repeat(64),{}],['/remote/'+'a'.repeat(64),{Origin:'https://example.com',Upgrade:'websocket'}],['/remote/x',{Origin:base.slice(0,-1)}]])
    assert.equal((await fetch('http://127.0.0.1:8793'+path,{headers}).catch(()=>({status:403}))).status,403);
  console.log('Other accounts, expired sign-ins and other sites are kept out');

  await phone.setViewportSize({width:750,height:342});await pause(200);assert(await fits(phone),'Sideways layout fits');await shot(phone,'phone-sideways');
  await phone.setViewportSize({width:320,height:560});await pause(200);assert(await fits(phone),'Small phone layout fits');await shot(phone,'phone-small');
  await phone.setViewportSize({width:390,height:664});

  // The slideshow that started last has the remote, and it goes back when that one ends.
  const second=await person(run);await second.goto(base);await second.locator('#board').waitFor();await click(second,'Present');
  await shown(phone,'1 of 1');await second.keyboard.press('Escape');await shown(phone,'1 of 4');
  await click(phone,'End show');await phone.locator('.sure').click();
  await pc.waitForFunction(()=>!document.getElementById('show').open);await phone.getByText('Ready when you are').waitFor();
  // Without a phone, the slideshow works as before.
  await click(pc,'Present');await pc.keyboard.press('ArrowRight');await position(pc,'2 / 4');await shown(phone,'2 of 4');await click(pc,'Exit slideshow');
  // On a phone, the Remote button opens the remote.
  await phone.goto(base);await phone.locator('#board').waitFor();await click(phone,'Remote');await phone.getByText('Ready when you are').waitFor();
  console.log('Two computers, ending the show and the Remote button on a phone passed');
  if(shots){const dark=await person(run,true,'dark');await dark.goto(base+'?remote=1');await click(pc,'Present');await shown(dark,'1 of 4');await pause(500);await shot(dark,'phone-dark')}
  assert.deepEqual(errors,[]);
}finally{await browser.close()}
