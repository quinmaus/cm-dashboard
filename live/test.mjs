import {chromium} from '../document-pages/node_modules/playwright-core/index.mjs';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'chrome',headless:true});
const second=await chromium.launch({channel:"chrome",headless:true});
try{
for(const app of process.argv.length>2?process.argv.slice(2):['document','spreadsheet']){
  const base='https://'+app+'.charlesmaus.com/';
  async function page(name){
    const p=await (name==="bob"?second:browser).newPage({viewport:{width:1450,height:850}});
    await p.context().grantPermissions(["local-network-access"],{origin:base});
    p.setDefaultTimeout(9000);
    p.on('pageerror',e=>console.log(name,e.message.slice(0,150)));
    p.on('console',m=>{if(m.type()==='error')console.log(name,m.text().slice(0,180))});
    p.on('dialog',d=>d.accept());
    await p.addInitScript(name=>{
      sessionStorage.setItem('cm-apps.session',name);
      const WS=window.WebSocket;
      window.WebSocket=class extends WS{constructor(url){super(url.replace('wss://live.charlesmaus.com','ws://127.0.0.1:8793'))}};
    },name);
    await p.route('https://script.google.com/**',route=>route.fulfill({json:{email:name+'@example.com',appAccess:{[app]:true},theme:'light'}}));
    await p.route(base+'**',route=>{
      const path=new URL(route.request().url()).pathname;
      return route.fulfill({path:app+'-pages/dist'+(path==='/'?'/index.html':path)});
    });
    return p;
  }
  const a=await page('alice'),b=await page('bob'),c=await page('charlie');
  const click=(p,name)=>p.getByRole('button',{name,exact:true}).first().click();
  const pause=ms=>new Promise(r=>setTimeout(r,ms));
  await a.goto(base);await a.getByTitle('Start live collaboration').waitFor();await pause(1700);
  if(app==='document'){await a.mouse.click(540,410);await a.keyboard.type('Test seed');await pause(1200)}
  await click(a,'Share');
  await a.waitForURL('**/?live=*');
  await pause(2500);
  console.log(app,(await a.locator('body').innerText()).slice(0,310));
  await a.getByPlaceholder('Editor email').fill('bob@example.com');await click(a,'Add editor');
  await a.getByText('bob@example.com',{exact:false}).first().waitFor();await click(a,'Close');
  await Promise.all([b.goto(a.url()),c.goto(a.url())]);
  await c.getByText(/Ask the owner/).waitFor();
  await b.getByText('2 online').waitFor();await pause(700);
  if(app==='document'){
    for(const p of [a,b])await p.locator('.ql-editor').click();
    await Promise.all([a.keyboard.type('Alpha'),b.keyboard.type('Bravo')]);
    await pause(900);
    const content=await a.locator('.ql-editor').innerText();
    console.log('Merged text',content);
    assert.equal(content,await b.locator('.ql-editor').innerText());
    assert(content.includes('Test seed')&&content.includes('A')&&content.includes('B'));
    await b.reload();await b.locator('.ql-editor').waitFor();assert.equal(await b.locator('.ql-editor').innerText(),content);
  }else{
    async function cell(p,x,v){
      await p.bringToFront();const box=await p.locator('#grid').boundingBox();
      await p.mouse.click(box.x+x,box.y+136);await pause(200);await p.keyboard.type(v,{delay:100});await p.keyboard.press('Enter');
    }
    await Promise.all([cell(a,88,'12'),cell(b,170,'18')]);await pause(1600);
    for(const p of [a,b]){
      await click(p,'Save local copy');await pause(300);
      const data=await p.evaluate(async()=>{
        const db=await new Promise(r=>{const q=indexedDB.open('keyval-store');q.onsuccess=()=>r(q.result)});
        return new Promise(r=>{const q=db.transaction('keyval').objectStore('keyval').getAll();q.onsuccess=()=>r(q.result.sort((a,b)=>b.time-a.time)[0].data)});
      });
      const cells=data.sheets[data.sheetOrder[0]].cellData;
      console.log(JSON.stringify(cells).slice(0,270));assert.equal(cells[0][0].v,12);assert.equal(cells[0][1].v,18);
    }
    // A chart added by one editor appears on the other's sheet.
    await a.bringToFront();await click(a,'Charts');await a.locator('.chart-float canvas').waitFor();
    await b.bringToFront();await b.locator('.chart-float canvas').waitFor({timeout:6000});
    await click(b,'Charts');assert.equal(await b.locator('#charts .chart-card').count(),1);
    for(const p of [a,b])await p.locator('#charts').getByRole('button',{name:'Close'}).click();
  }
  await click(a,'Share');await click(a,'Remove');await b.getByText(/Access removed/).waitFor();
  await click(a,'End sharing and delete live copy');await a.getByText('Sharing ended').waitFor();
  console.log(app,'access and sync passed');
  for(const p of [a,b,c])await p.close();
}
}finally{await browser.close();await second.close()}
