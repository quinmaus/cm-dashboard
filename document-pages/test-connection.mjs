import {chromium} from "playwright-core";
const browser=await chromium.launch({channel:"chrome",headless:true});
try{
 const page=await browser.newPage();
 page.setDefaultTimeout(15000);
 await page.goto("https://document.charlesmaus.com/");
 await page.getByRole("button",{name:"Google Drive",exact:true}).click();
 const connect=page.waitForEvent("popup");
 await page.getByRole("button",{name:"Connect Google Drive"}).click();
 const bridge=await connect;
 await bridge.waitForLoadState("domcontentloaded");
 console.log((await bridge.locator("body").innerText()).slice(0,190));
 const consent=bridge.waitForEvent("popup");
 await bridge.getByRole("button",{name:"Continue with Google"}).click();
 const google=await consent;
 await google.waitForTimeout(2400);
 console.log(new URL(google.url()).origin,await google.title());
 console.log((await google.locator("body").innerText()).slice(0,250));
}finally{await browser.close()}
