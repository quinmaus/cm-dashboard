import {chromium} from 'playwright-core';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {unzipSync,strFromU8} from 'fflate';
const base='https://presentation.charlesmaus.com/';
const browser=await chromium.launch({channel:'chrome',headless:true});
const errors=[];
try{
async function page(name){
  const p=await browser.newPage({viewport:{width:1450,height:850}});
  p.setDefaultTimeout(6500);
  p.on('pageerror',e=>{errors.push(e.message);console.log('error',e.message)});
  p.on('dialog',d=>d.accept());
  await p.addInitScript(name=>{
    sessionStorage.setItem('cm-apps.session',name);
    const WS=window.WebSocket;
    window.WebSocket=class extends WS{constructor(url){super(url.replace('wss://live.charlesmaus.com','ws://127.0.0.1:8793'))}};
  },name);
  await p.context().grantPermissions(['local-network-access'],{origin:base});
  await p.route('https://script.google.com/**',r=>r.fulfill({json:{email:name+'@example.com',appAccess:{presentation:true,cal:true,document:true,spreadsheet:true},theme:'light'}}));
  if(!process.argv.includes('--published'))await p.route(base+'**',r=>{
    const path=new URL(r.request().url()).pathname;
    return r.fulfill({path:'dist'+(path==='/'?'/index.html':path)});
  });
  return p;
}
const a=await page('alice');
const click=(name,p=a)=>p.getByRole('button',{name,exact:true}).first().click();
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const download=async label=>{
  await click('Export');
  const pending=a.waitForEvent('download');await click(label);
  return readFileSync(await (await pending).path());
};
await a.goto(base);await a.locator('#board').waitFor();await pause(550);
if(process.argv.includes('--preview'))await a.screenshot({path:'../live/.wrangler/presentation-preview.png'});
await a.locator('#name').fill('Test deck');
const box=await a.locator('#board').boundingBox();
await a.mouse.dblclick(box.x+box.width*.25,box.y+box.height*.4);
await a.locator('#edit').fill('Weekly review');await a.locator('#notes').fill('Speaker cue');
await click('New slide');await click('Two columns');await click('Text');
await a.locator('#edit').fill('Results');await click('Save');await pause(750);
await click('Present');await a.keyboard.press('ArrowRight');assert.equal(await a.locator('#position').innerText(),'2 / 2');await click('Exit slideshow');
await a.reload();await click('Open');await a.getByText(/Test deck/).first().click();
await a.getByText('Slide 1 of 2').waitFor();
assert.equal(await a.locator('#notes').inputValue(),'Speaker cue');
const bytes=await download('PowerPoint (.pptx)');
const files=unzipSync(bytes);
assert(strFromU8(files['ppt/slides/slide1.xml']).includes('Weekly review'));
assert(strFromU8(files['ppt/slides/slide2.xml']).includes('Results'));
assert(strFromU8(files['ppt/notesSlides/notesSlide1.xml']).includes('Speaker cue'));
assert((await download('PDF')).toString().startsWith('%PDF'));assert((await download('Current slide (.png)')).length>5000);
await click('Open');await a.locator('#source').setInputFiles({name:'Reopened.pptx',buffer:bytes,mimeType:'application/octet-stream'});
await a.locator('#dialog').waitFor({state:'hidden'});
const outline=(await download('Markdown outline')).toString();
assert(outline.includes('Weekly review')&&outline.includes('Results')&&outline.includes('Speaker cue'),outline);
console.log('Presentation editing, slideshow, recovery, PowerPoint round trip with notes, PDF, PNG and Markdown passed');
// A deck with a master, theme colors, mixed text styles, bullets, shapes, a group, a table, a chart and a hidden slide.
await click('Open');await a.locator('#source').setInputFiles('fixtures/complex.pptx');
await a.getByText('Imported 6 slides').waitFor();
for(const note of ['1 chart was drawn as a picture','1 table was turned into editable cells','1 hidden slide stays hidden'])assert(await a.getByText(note).isVisible(),note);
await click('OK');await a.getByText('Slide 1 of 6').waitFor();
const imported=(await download('Markdown outline')).toString();
for(const t of ['Quarterly review','18 percent','Second level point','Shape text','R1C2','Backup notes'])assert(imported.includes(t),t);
const deck=unzipSync(await download('PowerPoint (.pptx)')),slide=n=>strFromU8(deck['ppt/slides/slide'+n+'.xml']);
assert(slide(2).includes('b="1"')&&slide(2).includes('lvl="1"')&&slide(2).includes('<a:buChar'),'Rich text and bullets are kept');
assert(slide(3).includes('prst="rightArrow"')&&slide(3).includes('rot="1800000"')&&slide(3).includes('prst="star5"'),'Shapes and rotation are kept');
assert(slide(6).includes('show="0"'),'Hidden slide stays hidden');
await a.keyboard.press('ArrowDown');await a.keyboard.press('ArrowDown');await a.keyboard.press('ArrowDown');await a.keyboard.press('ArrowDown');
await a.getByText('Slide 5 of 6').waitFor();await click('Present from here');await a.keyboard.press('ArrowRight');
assert(!(await a.locator('#show').evaluate(d=>d.open)),'The slideshow skips the hidden last slide');
console.log('Complex PowerPoint import, summary, export and hidden slides passed');
if(process.argv.includes('--drive')){
 let version='7',updates=0,creates=0;
 const file=()=>({name:'Demo Slides',id:'demo',version,capabilities:{canEdit:true},mimeType:'application/vnd.google-apps.presentation'});
 await a.context().route('https://login.charlesmaus.com/presentation-drive.html**',r=>r.fulfill({contentType:'text/html',body:'<script>opener.postMessage({type:"cm-presentation-drive",nonce:new URLSearchParams(location.hash.slice(1)).get("nonce"),token:"test-only",expires:3600},"https://presentation.charlesmaus.com");close()</script>'}));
 await a.route('https://www.googleapis.com/**',r=>{
   const req=r.request(),path=new URL(req.url()).pathname;
   assert.equal(req.headers().authorization,'Bearer test-only');
   if(path.endsWith('/export'))return r.fulfill({body:bytes});
   if(path.startsWith('/upload/')){
     assert(req.postDataBuffer().includes('application/vnd.google-apps.presentation'));
     assert(req.postDataBuffer().includes('ppt/presentation.xml'));
     if(req.method()==='PATCH')updates++;else creates++;
   }
   return r.fulfill({json:path.endsWith('/files')?{files:[file()]}:file()});
 });
 await click('Google Drive');await click('Connect Google Drive');await click('Open presentations');await click('Demo Slides');
 await a.locator('#dialog').waitFor({state:'hidden'});
 version='8';await click('Google Drive');await click('Update original');await a.getByText(/original changed/).waitFor();assert.equal(updates,0);
 version='7';await click('Google Drive');await click('Update original');await a.getByText('Saved to Google Drive').waitFor();await click('Close');assert.equal(updates,1);
 await click('Google Drive');await click('Save as new Google Slides presentation');await a.getByText('Saved to Google Drive').waitFor();await click('Close');assert.equal(creates,1);
 console.log('Mock Drive imports, version check, update and create passed');
}
if(process.argv.includes('--live')){
 const b=await page('bob'),c=await page('charlie');
 await click('Share');await a.getByPlaceholder('Editor email').fill('bob@example.com');await click('Add editor');
 await a.getByText('bob@example.com',{exact:false}).first().waitFor();await click('Close');
 await Promise.all([b.goto(a.url()),c.goto(a.url())]);
 await c.getByText(/Ask the owner/).waitFor();await b.getByText('2 online').waitFor();
 await Promise.all([click('Text',a),click('Text',b)]);
 await Promise.all([a.locator('#edit').fill('Alice edit'),b.locator('#edit').fill('Bob edit')]);await pause(900);
 await b.reload();await b.locator('#board').waitFor();
 for(const p of [a,b]){
   await click('Export',p);const pending=p.waitForEvent('download');await click('Markdown outline',p);
   const md=readFileSync(await (await pending).path(),'utf8');
   assert(md.includes('Alice edit')&&md.includes('Bob edit'),md);
 }
 await click('Share');await click('Remove');await b.getByText(/Access removed/).waitFor();
 await click('End sharing and delete live copy');await a.getByText('Sharing ended').waitFor();
 console.log('Concurrent slides, reload, access checks and revocation passed');
}
assert.deepEqual(errors,[]);
}finally{await browser.close()}
