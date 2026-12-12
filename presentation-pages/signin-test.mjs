import {chromium} from 'playwright-core';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
 const hub='https://login.charlesmaus.com',app='https://presentation.charlesmaus.com';
 const published=process.argv.includes('--published');
 const ctx=await browser.newContext();
 const p=await ctx.newPage();
 p.setDefaultTimeout(20000);
 const calls=[];
 if(!published)for(const [site,folder] of [[hub,'../docs'],[app,'dist']]){
   await ctx.route(site+'/**',r=>{
     const path=new URL(r.request().url()).pathname;
     return r.fulfill({path:folder+(path==='/'?'/index.html':path)});
   });
 }
 let block=true,challenge;
 await ctx.route(hub+'/sso.html**',r=>block?r.fulfill({contentType:'text/html',body:'<script>onmessage=e=>e.source.postMessage({type:"cm-sso-response",id:e.data.id,session:null},e.origin)</script>'}):r.fallback());
 const ticket='test.'+'a'.repeat(43);
 await ctx.route('https://script.google.com/**',async r=>{
   const req=r.request();
   if(req.method()==='GET'){
     const state=new URL(req.url()).searchParams.get('state');
     return r.fulfill({contentType:'text/html',body:'<iframe src="https://test-script.googleusercontent.com/?state='+state+'"></iframe>'});
   }
   const {action,app,token,value,verifier}=req.postDataJSON();
   calls.push(app+' '+action);
   const acct={email:'test@example.com',theme:'light',appAccess:{presentation:true}};
   if(action==='app-session'){
     assert.equal(token,'test-hub');assert.equal(value.target,'presentation');
     if(value.challenge){
       challenge=value.challenge;
       return r.fulfill({json:{ticket:'presentation-proof'}});
     }
     await new Promise(resolve=>setTimeout(resolve,5200));
     return r.fulfill({json:{...acct,token:'test-app'}});
   }
   if(action==='exchange'){
     if(app==='login')assert.equal(token,ticket);
     else{
       assert.equal(token,'presentation-proof');
       assert.equal(createHash('sha256').update(verifier).digest('hex'),challenge);
     }
     return r.fulfill({json:{...acct,token:app==='login'?'test-hub':'test-app'}});
   }
   if(action==='account')assert.equal(token,app==='login'?'test-hub':'test-app');
   return r.fulfill({json:acct});
 });
 await ctx.route('https://test-script.googleusercontent.com/**',r=>r.fulfill({contentType:'text/html',body:'<script>top.opener.postMessage({type:"cm-apps-return",state:new URLSearchParams(location.search).get("state"),ticket:"'+ticket+'"},"'+hub+'")</script>'}));
 await p.goto(app+'/');
 await p.locator('#sign-in').click();
 await p.waitForURL(hub+'/**');
 await p.locator('#sign-in').click();
 await p.waitForURL(app+'/**');
 await p.locator('#board').waitFor();
 assert.equal(new URL(p.url()).hash,'');
 assert.deepEqual(calls.filter(c=>c.endsWith('exchange')),['login exchange','presentation exchange']);
 console.log('Signed-out login and direct handoff passed with background sign-in unavailable');
 await p.reload();await p.locator('#board').waitFor();
 await p.evaluate(()=>sessionStorage.clear());block=false;
 await p.reload();await p.locator('#board').waitFor();
 console.log('Reload and slow background sign-in passed');
}finally{await browser.close()}
