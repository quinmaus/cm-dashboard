import {chromium} from "playwright-core";
import {readFileSync} from "node:fs";
import {unzipSync,strFromU8} from "fflate";
import assert from "node:assert/strict";
const browser=await chromium.launch({channel:"chrome",headless:true});
try{
const page=await browser.newPage({viewport:{width:1260,height:820}});
page.setDefaultTimeout(6000);
await page.route("https://login.charlesmaus.com/sso.html", route => route.fulfill({
  contentType:"text/html", body:`<script>addEventListener("message", ({source,origin,data})=>{
    source.postMessage({type:"cm-sso-response",id:data.id,session:{token:"test-only",email:"test@example.com"}},origin);
  })</script>`
}));
await page.route("https://script.google.com/**", route => route.fulfill({
  json:{email:"test@example.com",theme:"light",appAccess:{document:true,cal:true}}
}));
page.on("pageerror",e=>console.error(e.message));
page.on("console",m=>{if(m.type()==="error")console.error(m.text().slice(0,220))});
if(!process.argv[2]) await page.route("https://document.charlesmaus.com/**",route=>{
  const path=new URL(route.request().url()).pathname;
  return route.fulfill({path:"dist"+(path==="/"?"/index.html":path),headers:{"Content-Security-Policy":readFileSync("public/_headers","utf8").split("Content-Security-Policy: ")[1].trim()}});
});
await page.goto(process.argv[2]||"https://document.charlesmaus.com/");
await page.waitForTimeout(2200);
console.log((await page.locator("body").innerText()).slice(0,550));
await page.screenshot({path:"test.png"});
await page.mouse.click(360,370);
await page.keyboard.type("Document test ");
await page.keyboard.press("Control+b");
await page.keyboard.type("bold");
await page.waitForTimeout(1500);
const download=page.waitForEvent("download");
await page.getByTitle("Download Word file").click();
const bytes=readFileSync(await (await download).path());
const xml=strFromU8(unzipSync(bytes)["word/document.xml"]);
assert(xml.includes("Document test") && xml.includes("bold") && xml.includes("<w:b"));
console.log("Word download and bold text OK");
await page.reload();
await page.getByTitle("Open a document").click();
await page.locator(".items b").first().click();
await page.waitForTimeout(900);
const restored=page.waitForEvent("download");
await page.getByTitle("Download Word file").click();
assert(strFromU8(unzipSync(readFileSync(await (await restored).path()))["word/document.xml"]).includes("Document test"));
console.log("Draft recovered");
await page.mouse.click(360,370);
await page.keyboard.press("Control+End");
await page.keyboard.press("Control+Enter");
await page.keyboard.type("Second page");
await page.waitForTimeout(1300);
for(const label of [/PDF/i,/Markdown/i]){
  await page.getByText("File",{exact:true}).first().click();
  await page.getByText("Export",{exact:true}).first().hover();
  const event=page.waitForEvent("download",{timeout:15000});
  await page.getByText(label).first().click();
  const result=await event;
  const data=readFileSync(await result.path());
  if(result.suggestedFilename().endsWith(".pdf")){
    assert(data.toString("ascii",0,4)==="%PDF" && data.length>10000);
    assert.equal(data.toString("latin1").match(/\/Type\s*\/Page\b/g)?.length,2);
  } else assert(data.toString().includes("Document test"));
  console.log(result.suggestedFilename(),data.length);
}
let version="7",updates=0,creates=0;
const file=()=>({name:"Test Google Doc",id:"example",mimeType:"application/vnd.google-apps.document",version,capabilities:{canEdit:true},modifiedTime:new Date().toISOString()});
await page.context().route("https://login.charlesmaus.com/document-drive.html**",route=>route.fulfill({
  contentType:"text/html",body:'<script>opener.postMessage({type:"cm-document-drive",nonce:new URLSearchParams(location.hash.slice(1)).get("nonce"),token:"test-only",expires:3600},"https://document.charlesmaus.com");close()</script>'
}));
await page.route("https://www.googleapis.com/**",route=>{
 const r=route.request(),path=new URL(r.url()).pathname;
 assert.equal(r.headers().authorization,"Bearer test-only");
 if(path.endsWith("/export"))return route.fulfill({body:bytes});
 if(path.startsWith("/upload/")){
   assert(r.postDataBuffer().includes("application/vnd.google-apps.document"));
   assert(r.postDataBuffer().includes("word/document.xml"));
   if(r.method()==="PATCH")updates++;else if(r.method()==="POST")creates++;
   return route.fulfill({json:file()});
 }
 return route.fulfill({json:path.endsWith("/files")?{files:[file()]}:file()});
});
const click=label=>page.getByRole("button",{name:label,exact:true}).click();
await click("Google Drive");
await click("Connect Google Drive");
await page.locator(".items b").first().click();
await page.waitForTimeout(1200);
await click("Google Drive");
await click("Update original");
version="8";
await click("Replace original");
await page.getByText(/original changed/).waitFor();
assert.equal(updates,0);
version="7";
await click("Replace original");
await click("Keep editing");
assert.equal(updates,1);
await click("Google Drive");
await click("Save as new Google Doc");
await click("Keep editing");
assert.equal(creates,1);
console.log("Mock Drive open, conflict, replace and create passed");
}finally{await browser.close()}
