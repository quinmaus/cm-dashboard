import {chromium} from "playwright-core";
import {readFileSync} from "node:fs";
import Excel from "exceljs";
import assert from "node:assert/strict";
const browser=await chromium.launch({channel:"chrome",headless:true});
try{
const page=await browser.newPage({viewport:{width:1260,height:820}});
page.setDefaultTimeout(12000);
await page.route("https://login.charlesmaus.com/sso.html", route => route.fulfill({
  contentType:"text/html", body:`<script>addEventListener("message", ({source,origin,data})=>{
    source.postMessage({type:"cm-sso-response",id:data.id,session:{token:"test-only",email:"test@example.com"}},origin);
  })</script>`
}));
await page.route("https://script.google.com/**", route => route.fulfill({
  json:{email:"test@example.com",theme:"light",appAccess:{spreadsheet:true,cal:true}}
}));
page.on("pageerror",e=>console.error(e.message));
page.on("console",m=>{if(m.type()==="error")console.error(m.text().slice(0,220))});
if(!process.argv[2]) await page.route("https://spreadsheet.charlesmaus.com/**",route=>{
  const path=new URL(route.request().url()).pathname;
  return route.fulfill({path:"dist"+(path==="/"?"/index.html":path),headers:{"Content-Security-Policy":readFileSync("public/_headers","utf8").split("Content-Security-Policy: ")[1].trim()}});
});
await page.goto(process.argv[2]||"https://spreadsheet.charlesmaus.com/");
await page.waitForTimeout(2200);
console.log((await page.locator("body").innerText()).slice(0,550));
const click=label=>page.getByRole("button",{name:label,exact:true}).first().click();
page.on('dialog',d=>d.accept());
const download=async label=>{
  const pending=page.waitForEvent('download');
  await click(label);
  return readFileSync(await (await pending).path());
};
await page.locator('#title').fill('Test workbook');
await page.mouse.click(289,250);
for(const val of ['12','18','=SUM(A1:A2)']){
  await page.keyboard.type(val,{delay:65});await page.keyboard.press('Enter');await page.waitForTimeout(250);
}
await page.waitForTimeout(1400);
const bytes=await download('Excel');
async function check(data){
  const wb=new Excel.Workbook();
  await wb.xlsx.load(data);
  const ws=wb.worksheets[0];
  console.log(ws.getCell('A1').value,ws.getCell('A2').value,ws.getCell('A3').value);
  assert.equal(ws.getCell('A3').formula,'SUM(A1:A2)');
  assert.equal(ws.getCell('A3').result,30);
}
await check(bytes);
await page.reload();
await click('Open');
await page.locator('#panel button').filter({hasText:'Test workbook'}).first().click();
await page.waitForTimeout(800);
await check(await download('Excel'));
for(const type of ['CSV','PDF','Markdown']){
  await click('Export');
  const data=await download(type);
  console.log(type,data.length);
  assert(type==='PDF'?data.toString().startsWith('%PDF'):data.toString().includes('30'));
}
await click('Open');
await page.locator('#source').setInputFiles({name:'Costs.csv',mimeType:'text/csv',buffer:Buffer.from('Item,Cost\nPaper,24\nPens,6')});
await page.waitForTimeout(900);
await click('Export');assert((await download('CSV')).toString().includes('Paper,24'));
await page.mouse.click(386,343);
await click('Charts');
await page.locator('.chart-float canvas').first().waitFor();
assert.equal(await page.locator('#charts .chart-card').count(),1);
assert.equal(await page.locator('#charts .chart-range').inputValue(),'A1:B3');
assert.equal(await page.locator('#charts select[aria-label="Chart type"]').inputValue(),'column');
await page.locator('#charts select[aria-label="Chart type"]').selectOption('pie');
await page.locator('#charts input[placeholder="Chart title"]').fill('Costs');
if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'/chart.png'});
await page.waitForTimeout(1000);
const charted=new Excel.Workbook();await charted.xlsx.load(await download('Excel'));
assert.equal(charted.worksheets.at(-1).name,'Charts');
assert.equal(charted.worksheets.at(-1).getImages().length,1);
assert.equal(charted.worksheets.at(-1).getCell('A1').value,'Costs (Sheet1!A1:B3)');
await page.reload();await click('Open');
await page.locator('#panel button').filter({hasText:'Costs'}).first().click();
await page.waitForTimeout(800);await click('Charts');
assert.equal(await page.locator('#charts select[aria-label="Chart type"]').inputValue(),'pie');
assert.equal(await page.locator('.chart-float').count(),1);
assert.equal(await page.locator('#charts input[placeholder="Chart title"]').inputValue(),'Costs');
console.log('Charts panel, saving and Excel pictures passed');
// Text-only tables chart how often each value appears.
const emails=['a@example.com','a@example.com','a@example.com','b@example.com','b@example.com','c@example.com'];
await click('Open');
await page.locator('#source').setInputFiles({name:'Activity.csv',mimeType:'text/csv',buffer:Buffer.from('Administrator email,Activity\n'+emails.map((e,i)=>e+',Signed in '+i).join('\n'))});
await page.waitForTimeout(900);
assert.equal(await page.locator('#charts .chart-card').count(),0);
await page.mouse.click(298,295);
await page.getByRole('button',{name:'Add from selection'}).click();
await page.locator('.chart-float canvas').first().waitFor();
assert.equal(await page.locator('#charts .chart-range').inputValue(),'A1:B7');
assert.equal(await page.locator('#charts select[aria-label="Chart type"]').inputValue(),'bar');
assert.match(await page.locator('#charts .chart-measure option:checked').innerText(),/Administrator email/);
assert.match(await page.locator('.chart-float canvas').getAttribute('aria-label'),/Count of Administrator email/);
await page.getByLabel('Appearance').selectOption({label:'Dark'}).catch(()=>{});
await page.waitForTimeout(500);
if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'/count.png'});
await page.getByLabel('Appearance').selectOption({label:'Light'}).catch(()=>{});
console.log('Counting text values passed');
// Dates group by day; charts can be dragged, deleted with the Delete key and brought back with undo.
await click('Open');
await page.locator('#source').setInputFiles({name:'Log.csv',mimeType:'text/csv',buffer:Buffer.from('Date,Admin,Minutes\n2026-11-02 09:30,a,10\n2026-11-02 11:30,b,13\n2026-11-05 08:00,a,16\n2026-12-01 10:00,b,22')})
await page.waitForTimeout(900);
await page.mouse.click(298,295);
await page.getByRole('button',{name:'Add from selection'}).click();
await page.locator('.chart-float canvas').waitFor();
assert.equal(await page.locator('#charts select[aria-label="Chart type"]').inputValue(),'line');
assert.equal(await page.locator('#charts select[aria-label="Group dates by"]').inputValue(),'day');
const before=await page.locator('.chart-float').boundingBox();
await page.mouse.move(before.x+120,before.y+150);await page.mouse.down();await page.mouse.move(before.x+80,before.y+260,{steps:8});await page.mouse.up();
await page.waitForTimeout(400);
assert((await page.locator('.chart-float').boundingBox()).y>before.y+60);
await page.mouse.click(before.x+60,before.y+150);await page.waitForTimeout(200);
await page.keyboard.press('Delete');await page.waitForTimeout(500);
assert.equal(await page.locator('.chart-float').count(),0);assert.equal(await page.locator('#charts .chart-card').count(),0);
await page.keyboard.press('Control+z');await page.waitForTimeout(700);
assert.equal(await page.locator('.chart-float').count(),1);assert.equal(await page.locator('#charts .chart-card').count(),1);
await page.locator('#charts').getByRole('button',{name:'Close'}).click();
console.log('Dates, moving and deleting charts passed');
let version="7",updates=0,creates=0;
const file=()=>({name:"Test Google Sheet",id:"example",mimeType:"application/vnd.google-apps.spreadsheet",version,capabilities:{canEdit:true},modifiedTime:new Date().toISOString()});
await page.context().route("https://login.charlesmaus.com/spreadsheet-drive.html**",route=>route.fulfill({
  contentType:"text/html",body:'<script>opener.postMessage({type:"cm-spreadsheet-drive",nonce:new URLSearchParams(location.hash.slice(1)).get("nonce"),token:"test-only",expires:3600},"https://spreadsheet.charlesmaus.com");close()</script>'
}));
await page.route("https://www.googleapis.com/**",route=>{
 const r=route.request(),path=new URL(r.url()).pathname;
 assert.equal(r.headers().authorization,"Bearer test-only");
 if(path.endsWith("/export"))return route.fulfill({body:bytes});
 if(path.startsWith("/upload/")){
   assert(r.postDataBuffer().includes("application/vnd.google-apps.spreadsheet"));
   assert(r.postDataBuffer().includes("xl/workbook.xml"));
   if(r.method()==="PATCH")updates++;else if(r.method()==="POST")creates++;
   return route.fulfill({json:file()});
 }
 return route.fulfill({json:path.endsWith("/files")?{files:[file()]}:file()});
});
await click('Google Drive');await click('Connect Google Drive');
await click('Open app spreadsheets');await click('Test Google Sheet');await page.waitForTimeout(1100);
await check(await download('Excel'));
version='8';await click('Google Drive');await click('Update original');
await page.getByText(/original changed/).waitFor();assert.equal(updates,0);
version='7';await click('Google Drive');await click('Update original');await page.locator('#panel').getByRole('button',{name:'Close'}).click();assert.equal(updates,1);
await click('Google Drive');await click('Save as new Google Sheet');await page.locator('#panel').getByRole('button',{name:'Close'}).click();assert.equal(creates,1);
console.log('Spreadsheet import, export, local recovery, mock Drive and conflicts passed');
} finally {await browser.close()}
