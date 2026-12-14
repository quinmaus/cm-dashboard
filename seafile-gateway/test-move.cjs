const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { chromium } = require('../presentation-pages/node_modules/playwright-core');
const state = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-files-test-'));
process.env.CM_FILES_STATE = state;
process.env.CM_FILES_SIGNING_KEY = crypto.randomBytes(32).toString('hex');
process.env.CM_FILES_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
const {act} = require('./server.cjs');
const call = input=>act('a'.repeat(64), input);
const repo=crypto.randomUUID(), other=crypto.randomUUID(), ro=crypto.randomUUID();
const dir=name=>({name,type:'dir',permission:'rw'});
const file={name:'A: B & C.pdf',type:'file',permission:'rw'};
const libraries=[{id:repo,name:'My Library',permission:'rw'},{id:other,name:'Other',permission:'rw'},{id:ro,name:'Private',permission:'r'}];
const entries={
  [repo]:{'/':[dir('Paystubs'),dir('Archive')],'/Paystubs':[dir('Target')],'/Paystubs/Target':[file,{...file,name:'Read only',permission:'r'}],'/Archive':[]},
  [other]:{'/':[file]}, [ro]:{'/':[]}
};
const moves=[];
global.fetch=async (url,opts)=>{
  const json=x=>Response.json(x);
  if(url.pathname==='/api2/account/info/')return json({email:'test@example.com'});
  if(url.pathname==='/api2/repos/')return json(libraries);
  if(url.pathname.endsWith('/dir/')){
    const v=entries[url.pathname.split('/')[3]][url.searchParams.get('p')];
    return v?json(v):new Response('',{status:404});
  }
  assert.equal(url.pathname,'/api/v2.1/repos/sync-batch-move-item/');
  assert.equal(opts.headers['Content-Type'],'application/json');
  const body=JSON.parse(opts.body);
  const src=entries[body.src_repo_id][body.src_parent_dir];
  const i=src.findIndex(e=>e.name===body.src_dirents[0]);
  assert.ok(i>=0);assert.equal(body.src_dirents.length,1);
  entries[body.dst_repo_id][body.dst_parent_dir].push(src.splice(i,1)[0]);
  moves.push(body);return json({success:true});
};
(async()=>{
  await call({action:'connect',account:'test@example.com',token:'dummy'.repeat(8)});
  const move={action:'move',repo,type:'file',path:'/Paystubs/Target/'+file.name,destination:'/',destinationRepo:other};
  await assert.rejects(call(move),/already exists/);
  await assert.rejects(call({...move,destinationRepo:ro}),/unencrypted/);
  await assert.rejects(call({...move,type:'dir',path:'/Paystubs',destinationRepo:repo,destination:'/Paystubs/Target'}),/itself/);
  await assert.rejects(call({...move,destination:'/../test'}),/valid file/);
  assert.equal(moves.length,0);
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const p=await browser.newPage({viewport:{width:390,height:820}});
    p.setDefaultTimeout(4500);
    const html=fs.readFileSync('docs/index.html','utf8');
    await p.setContent(html.slice(html.indexOf('<section class="card" id="files"'),html.indexOf('</section>',html.indexOf('<section class="card" id="files"'))+10)+'<a id="files-nav"></a>');
    for(const f of ['theme','dashboard-layout','appearance'])await p.addStyleTag({path:'docs/'+f+'.css'});
    await p.route('https://files.charlesmaus.com/cm-files/api',async r=>{
      try{await r.fulfill({json:await call(r.request().postDataJSON())})}
      catch(e){await r.fulfill({status:e.status||500,json:{error:e.message}})}
    });
    await p.addScriptTag({path:'docs/files.js'});
    await p.evaluate(()=>{window.cmSession={request:async()=>({grant:'sample'})};openFiles()});
    const click=label=>p.getByRole('button',{name:label,exact:true}).click();
    const go=async path=>{await p.fill('#files-path',path);await p.press('#files-path','Enter')};
    await p.getByText('Paystubs',{exact:true}).waitFor();
    await go('/Paystubs/Target/');
    await p.getByText(file.name,{exact:true}).waitFor();
    await go('/missing');await p.getByText(/unavailable/).waitFor();
    assert.equal(await p.inputValue('#files-path'),'/Paystubs/Target');
    assert.equal(await p.locator('.file-move').count(),1);
    await click('Move '+file.name);
    await p.fill('#files-destination','/Archive');
    await click('Move here');
    await p.getByText(/Moved to/).waitFor();
    assert.deepEqual(moves[0].src_dirents,[file.name]);
    await go('/');await click('Move Archive');
    await p.selectOption('#files-destination-library',other);
    await click('Move here');
    await p.getByText(/Moved to Other/).waitFor();
    assert.equal(moves.length,2);
    console.log('Passed manual paths, bad paths, read-only entries, duplicate protection, folder cycles, file and cross-library folder moves.');
  }finally{await browser.close()}
})().finally(()=>{fs.unlinkSync(path.join(state,'a'.repeat(64)));fs.rmdirSync(state)});
