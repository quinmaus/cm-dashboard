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
// ---- Google Drive sync (mocked Google) ----
let stamp=Date.parse("2026-01-01T00:00:00Z"),updates=0,creates=0,exports=0,failNext="",lastName="";
const iso=()=>new Date(stamp).toISOString();
const file=(id="example",name="Test Google Doc")=>({name,id,mimeType:"application/vnd.google-apps.document",capabilities:{canEdit:true},modifiedTime:iso()});
await page.context().route("https://login.charlesmaus.com/document-drive.html**",route=>route.fulfill({contentType:"text/html",
  body:'<script>const h=new URLSearchParams(location.hash.slice(1));opener.postMessage({type:"cm-document-drive",nonce:h.get("nonce"),token:"test-only",expires:3600,file:h.get("pick")?{id:"picked"}:undefined},"https://document.charlesmaus.com");close()</script>'}));
await page.route("https://www.googleapis.com/**",route=>{
 const r=route.request(),url=new URL(r.url()),path=url.pathname,id=path.split("/files/")[1]?.split("/")[0];
 assert.equal(r.headers().authorization,"Bearer test-only");
 if(failNext && path.startsWith("/upload/")){const code=failNext;failNext="";return route.fulfill({status:code,json:{error:{code,message:"mock",errors:[{reason:code===401?"authError":"backendError"}]}}})}
 if(path.endsWith("/export")){exports++;return route.fulfill({body:bytes})}
 if(path.startsWith("/upload/")){
   const body=r.postDataBuffer();
   assert(body.includes("word/document.xml"));
   lastName=JSON.parse(body.toString("latin1").split("\r\n\r\n")[1].split("\r\n")[0]).name;
   stamp+=1000;
   if(r.method()==="PATCH")updates++;else{creates++;return route.fulfill({json:file("created",lastName)})}
   return route.fulfill({json:file(id)});
 }
 if(path.endsWith("/files"))return route.fulfill({json:{files:[file()]}});
 return route.fulfill({json:file(id,id==="picked"?"Picked Doc":"Test Google Doc")});
});
const click=label=>page.getByRole("button",{name:label,exact:true}).click();
const status=text=>page.locator(".saveState").filter({hasText:text}).waitFor({timeout:15000});
const typeMore=async text=>{await page.mouse.click(360,370);await page.keyboard.press("Control+End");await page.keyboard.type(text)};

await click("Google Drive");
await click("Connect Google Drive");
await page.locator(".items b").first().click();
await click("Keep in sync");
await status("Synced to Google Drive");
assert.equal(exports,1);
console.log("Opened a Google Doc and turned on sync");

await typeMore(" synced edit");
await status("Synced to Google Drive").then(()=>page.waitForTimeout(100));
await page.waitForFunction(()=>document.querySelector(".saveState").textContent.includes("Syncing")||true);
await page.waitForTimeout(6000);
await status("Synced to Google Drive");
assert.equal(updates,1);
console.log("Automatic sync after typing passed");

failNext=503;
await typeMore(" retry");
await page.waitForTimeout(9000);
await status("Synced to Google Drive");
assert.equal(updates,2);
console.log("Transient Google error retried");

stamp+=60000; // someone edits in Google Docs
await typeMore(" conflict");
await page.getByText("Choose which version to keep").waitFor({timeout:15000});
assert.equal(updates,2);
await page.getByRole("button",{name:/Keep mine/}).click();
await status("Synced to Google Drive");
assert.equal(updates,3);
console.log("Conflict detected, kept mine");

stamp+=60000;
await typeMore(" second conflict");
await page.getByText("Choose which version to keep").waitFor({timeout:15000});
await page.getByRole("button",{name:/Use the Google Docs version/}).click();
await status("Synced to Google Drive");
assert.equal(exports,2);
await page.getByTitle("Open a document").click();
await page.getByText(/\(my edits\)/).first().waitFor();
await page.keyboard.press("Escape");
console.log("Conflict resolved with Google's version, local edits kept as a draft");

failNext=401;
await typeMore(" after expiry");
await page.getByRole("button",{name:"Reconnect Drive"}).waitFor({timeout:15000});
await page.getByRole("button",{name:"Reconnect Drive"}).click();
await status("Synced to Google Drive");
assert.equal(updates,4);
console.log("Expired token: reconnect resumed sync");

await page.reload();
await page.waitForTimeout(2500);
await click("Google Drive");
assert(await page.getByRole("button",{name:"Save to Google Drive"}).isVisible(),"connection kept after reload");
await click("Save to Google Drive");
await status("Synced to Google Drive");
assert.equal(creates,1);
await typeMore(" new doc edit");
await page.waitForTimeout(6500);
assert.equal(updates,5);
console.log("Connection survived reload; new Google Doc created and synced");

await click("Google Drive");
await page.getByRole("button",{name:/Choose from Google Drive/}).click();
await page.getByText("Picked Doc").first().waitFor();
await click("Not now");
assert.equal(exports,3);
await typeMore(" not synced");
await page.waitForTimeout(6000);
assert.equal(updates,5);
await status("Drive sync off");
console.log("Picker open and sync-off mode passed");
}finally{await browser.close()}
