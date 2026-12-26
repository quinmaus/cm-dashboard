import * as Y from 'yjs';
import {shareButton,roomId,connect} from "../live/client.js";
import {share} from './live.js';
import {engine} from './engine.js';
import {parse, excel, flat} from './formats.js';
import {charts} from './charts.js';
import * as drive from './drive.js';
import {catchUp,holdDraft,notice,offline,onConnection} from '../offline/client.js';
import {set,get,del,keys,update} from 'idb-keyval';
import './style.css';

const root=document.getElementById('root');
const by=id=>document.getElementById(id);
let api,book,graphs,linked,queued,prefix,key,timer,stop,shared,live,locked=false,dirty=false,revision=0;
const title=()=>((shared?shared.getMap('meta').get('title'):by('title').value)||'').trim()||'Untitled spreadsheet';
function report(err){
  by('problem').hidden=false;
  by('problem').textContent=err.message||String(err);
}
const run=fn=>async(...args)=>{
  if(locked)return;
  by('problem').hidden=true;
  try{await fn(...args)}catch(err){report(err);by('panel').close()}
};
function button(label,fn){
  const b=document.createElement('button');
  b.textContent=label;b.onclick=run(fn);return b;
}
function panel(name){
  const dialog=by('panel');
  const header=document.createElement('header'),h=document.createElement('h2');
  h.textContent=name;
  header.append(h,button('Close',()=>dialog.close()));
  dialog.replaceChildren(header);
  if(!dialog.open)dialog.showModal();
  return dialog;
}
function row(...items){
  const r=document.createElement('div');r.className='sheet-row';
  r.append(...items);by('panel').append(r);
}
function info(text){
  const p=document.createElement('p');p.textContent=text;by('panel').append(p);
}
function download(data,ext){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(data instanceof Blob?data:new Blob([data]));
  a.download=title().replace(/[\\/:*?"<>|]/g,'_')+'.'+ext;
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
function changed(){
  if(locked)return;
  if(live)return live.charts();
  dirty=true;revision++;
  by('state').textContent='Saving…';
  clearTimeout(timer);
  timer=setTimeout(()=>save().catch(report),750);
}
async function save(){
  if(!book||locked)return;
  clearTimeout(timer);
  const current=revision;
  const data=book.save();
  data.name=title();
  const id=key,item={title:title(),data,linked,queued,charts:graphs.list,time:Date.now()};
  try{
    // A closed file has no charts on screen, so one waiting for Google Drive keeps their pictures.
    if(queued)item.pictures=await graphs.pictures();
    await set(id,item);
    if(current===revision){
      dirty=false;
      by('state').textContent='Saved on this device';
    }
  }catch(e){
    by('state').textContent='Save failed';
    throw Error('Local storage is unavailable. Download an Excel copy before leaving.');
  }
}
async function finish(){
  if(book?.isCellEditing())await book.endEditingAsync(true);
  if(dirty)await save();
}
async function open(item={},id){
  await finish();
  if(locked)return;
  by('panel').close();
  const next=id||prefix+crypto.randomUUID();
  // Another tab may be sending this file to Google Drive. Wait, then use its result.
  const held=holdDraft(next);
  if(id){await held;item=await get(id)||item;if(locked)return}
  if(book)api.disposeUnit(book.getId());
  key=next;
  linked=item.linked;queued=item.queued;
  by('title').value=item.title||'Untitled spreadsheet';
  by('state').textContent=id?'Saved on this device':'On this device';
  book=api.createWorkbook({...item.data,id:crypto.randomUUID(),name:title()});
  graphs.load(item.charts);
  book.onCommandExecuted(cmd=>{if(cmd.type===2){graphs.command(cmd);changed();graphs.refresh()}});
  if(item.data&&!id)changed();
  if(queued&&!offline())sendWaiting();
}
async function drafts(){
  await finish();
  const dlg=panel('Open spreadsheet');
  row(button('Import Excel or CSV',()=>by('source').click()));
  const files=await Promise.all((await keys()).filter(k=>typeof k==='string'&&k.startsWith(prefix)).map(async k=>[k,await get(k)]));
  if(!files.length)info('Your saved spreadsheets will appear here.');
  if(!dlg.open||locked)return;
  for(const [id,item] of files.sort((a,b)=>b[1].time-a[1].time)){
    const b=button(item.title,()=>open(item,id)),date=document.createElement('small');
    date.textContent=new Date(item.time).toLocaleString();b.append(date);
    row(b,button('Delete',async()=>{
      if(!confirm('Delete this local draft? Drive copies will stay in Drive.'))return;
      if(id===key)await open();
      await del(id);await drafts();
    }));
  }
}
async function exportFile(type){
  await finish();
  by('panel').close();
  if(type==='xlsx')return download(await excel(book.save(),await graphs.pictures()),type);
  const range=book.getActiveSheet().getDataRange();
  if(range.getWidth()*range.getHeight()>1000000)throw Error('Use Excel for large sheets.');
  download(await flat(type,range.getDisplayValues()),type);
}
function exportsMenu(){
  panel('Export');
  row(button('Excel workbook (.xlsx)',()=>exportFile('xlsx')));
  info('Export the active sheet with its current values.');
  for(const [type,label] of [['csv','CSV'],['pdf','PDF'],['md','Markdown']])row(button(label,()=>exportFile(type)));
}
// ---- Saving to Google Drive once the internet is back ----
// queued is 'copy' for a new Google Sheet or 'original' to replace the linked one.
async function queue(value){
  await finish();queued=value;await save();await driveMenu();
}
async function send(id){
  const item=id===key?{title:title(),data:book.save(),pictures:await graphs.pictures(),linked,queued}:await get(id);
  if(!item?.queued)return null;
  const done=value=>{
    if(id===key){queued=undefined;if(value)linked=value;return save()}
    return update(id,saved=>saved&&{...saved,queued:undefined,pictures:undefined,linked:value||saved.linked});
  };
  try{
    const bytes=await excel(item.data,item.pictures);
    await done(await drive.publish(bytes,item.title,item.queued==='original'?item.linked:null));
  }catch(e){
    // Trying again can't help when the original was changed, so ask for a copy instead.
    if(!e.conflict)throw Error('“'+item.title+'” is still waiting for Google Drive. '+(e.message||''));
    await done();
    throw Error('“'+item.title+'” wasn’t saved to Google Drive because the original changed or is read-only. Open it and save a new copy.');
  }
  return item.title;
}
let sending;
function sendWaiting(){
  return sending||=(async()=>{
    const waiting=[];
    for(const id of (await keys()).filter(k=>typeof k==='string'&&k.startsWith(prefix)))if(id!==key&&(await get(id))?.queued)waiting.push(id);
    if(!queued&&!waiting.length||locked)return;
    if(!await drive.resume())return notice('Connect Google Drive to send the files that are waiting.');
    if(queued)try{notice('“'+await send(key)+'” was sent to Google Drive.')}catch(e){if(!offline())notice(e.message)}
    await catchUp(waiting,send);
  })().catch(()=>{}).finally(()=>{sending=null});
}
async function publish(replace){
  if(replace&&!confirm('Replace the original Google Sheet? Charts, comments, protected ranges and unsupported formatting or formulas may be lost. Save a new copy to preserve the original.'))return;
  await finish();
  const current=key;
  const original=replace?linked:null;
  const name=title();
  const bytes=await excel(book.save(),await graphs.pictures());
  if(locked||current!==key)return;
  const result=await drive.publish(bytes,name,original);
  if(locked||current!==key)return;
  linked=result;queued=undefined;changed();await save();
  panel('Saved to Google Drive');
  const a=document.createElement('a');
  a.href='https://docs.google.com/spreadsheets/d/'+result.id+'/edit';
  a.textContent='Open in Google Sheets';a.target='_blank';a.rel='noopener';row(a);
}
async function openGoogle(id){
  const doc=await drive.openDoc(id);
  await open({title:doc.title,data:await parse(doc.bytes),linked:doc.drive});
}
async function browse(){
  const dlg=panel('Google Sheets');
  const input=document.createElement('input');input.placeholder='Search by name';
  async function list(page=''){
    const q=input.value;
    const result=await drive.listDocs(q,page);
    if(locked||!dlg.open||!dlg.contains(input))return;
    if(!page)while(dlg.children.length>2)dlg.lastChild.remove();
    by('more')?.remove();
    for(const file of result.files)row(button(file.name,()=>openGoogle(file.id)));
    if(!result.files.length&&!page)info('No spreadsheets found.');
    if(result.nextPageToken){row(button('More',()=>list(result.nextPageToken)));dlg.lastChild.id='more'}
  }
  row(input,button('Search',()=>list()));await list();
}
async function driveMenu(){
  if(offline()){
    panel('Google Drive');
    info(queued?'You’re offline. '+(queued==='original'?'The original Google Sheet will be updated':'A new Google Sheet will be saved')+' once you’re back online.'
      :'You’re offline. Your work is saved on this device. It can go to Google Drive once you’re back online.');
    if(queued)return row(button('Don’t save to Google Drive',()=>queue()));
    row(button('Save as new Google Sheet when online',()=>queue('copy')));
    if(linked?.capabilities?.canEdit)row(button('Update original when online',()=>{
      if(confirm('Replace the original Google Sheet once you’re online? Charts, comments, protected ranges and unsupported formatting or formulas may be lost. Save a new copy to preserve the original.'))return queue('original');
    }));
    return;
  }
  await drive.resume();
  panel('Google Drive');
  info('Drafts save locally. Choose when to upload an Excel conversion to Google Sheets. Some advanced features may change.');
  if(!drive.connected()){
    row(button('Connect Google Drive',async()=>{await drive.connect();await driveMenu()}));
    return;
  }
  row(button('Save as new Google Sheet',()=>publish(false)));
  if(linked?.capabilities?.canEdit)row(button('Update original',()=>publish(true)));
  row(button('Open app spreadsheets',browse));
  row(button('Choose from Google Drive',async()=>{
    const id=await drive.pick();
    if(id&&!locked)await openGoogle(id);
  }));
  row(button('Disconnect',()=>{drive.disconnect();return driveMenu()}));
}
// The same editor serves local files and live shared copies. A shared copy
// has no local file buttons: its name, people and Save local copy are in the
// live bar above.
function ui(host){
  host.insertAdjacentHTML('beforeend','<div class="sheet-app"><div class="sheet-tools"><strong>Spreadsheet</strong></div><div id="problem" role="alert" hidden></div><div class="sheet-body"><div id="grid"></div><aside id="charts" aria-label="Charts" hidden></aside></div><dialog id="panel"></dialog><input type="file" id="source" accept=".xlsx,.csv" hidden></div>');
  const tools=host.querySelector('.sheet-tools');
  const views={Charts:()=>graphs.toggle(),Excel:()=>exportFile('xlsx'),Export:exportsMenu};
  if(!roomId)tools.insertAdjacentHTML('beforeend','<input id="title" aria-label="Spreadsheet title" maxlength="180"><span role="status" id="state"></span>');
  const actions=roomId?views:{New:()=>open(),Open:drafts,Save:async()=>{await finish();await save()},...views,'Google Drive':driveMenu};
  for(const [label,fn] of Object.entries(actions))tools.append(button(label,fn));
  if(roomId)return;
  tools.lastChild.className='primary';
  shareButton(tools,async()=>{await finish();await save();return {title:title(),data:book.save(),charts:graphs.list}});
  by('title').oninput=changed;
  by('source').onchange=run(async e=>{
    const file=e.target.files[0];e.target.value='';
    if(!file)return;
    const data=await parse(await file.arrayBuffer(),/\.csv$/i.test(file.name));
    await open({title:file.name.replace(/\.(xlsx|csv)$/i,''),data});
  });
}
export async function mount(email){
  prefix='cm-spreadsheet:'+email+':';
  if(roomId){
    stop=connect(Y,email,(doc,host,seed)=>{
      shared=doc;ui(host);
      graphs=charts({host:by('charts'),book:()=>book,changed:()=>changed(),report});
      api=engine();graphs.setup(api);
      live=share({doc,seed,api,book:()=>book,setBook:b=>{book=b},graphs,panel:by('charts'),edited:cmd=>{graphs.command(cmd);graphs.refresh()}});
    },async name=>{
      await finish();
      await set(prefix+crypto.randomUUID(),{title:name,data:book.save(),charts:graphs.list,time:Date.now()});
      alert('Saved on this device. Use My files → Open to export the copy or save it to Google Drive.');
    });
    addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();e.stopPropagation()}},true);
    return;
  }
  ui(root);
  graphs=charts({host:by('charts'),book:()=>book,changed:()=>changed(),report});
  api=engine();graphs.setup(api);await open();
  onConnection(away=>{if(!away)sendWaiting()});if(!offline())sendWaiting();
  // Forms links here with the Google Sheet that holds a form's answers.
  const sheet=new URLSearchParams(location.search).get('sheet');
  if(sheet){
    history.replaceState(null,'',location.pathname);
    run(async()=>{if(await drive.resume())await openGoogle(sheet);else await driveMenu()})();
  }
  addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){
      e.preventDefault();e.stopPropagation();run(async()=>{await finish();await save()})();
    }
  },true);
  addEventListener('beforeunload',e=>{if(!locked&&(dirty||book.isCellEditing())){e.preventDefault();e.returnValue=true}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&dirty)save().catch(report)});
}
// Shared files are kept in the live room, not on this device.
export async function keep(){if(!roomId)await finish()}
export function lock(){
  locked=true;clearTimeout(timer);drive.lock();
  by('panel')?.close();
  graphs?.dispose();live?.dispose();
  if(book)api.disposeUnit(book.getId());
  book=null;stop?.();
  root.replaceChildren();
}
