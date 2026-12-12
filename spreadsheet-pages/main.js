import {shareButton} from "../live/client.js";
import {engine} from './engine.js';
import {parse, excel, flat} from './formats.js';
import * as drive from './drive.js';
import {set,get,del,keys} from 'idb-keyval';
import './style.css';

const root=document.getElementById('root');
const by=id=>document.getElementById(id);
let api,book,linked,prefix,key,timer,locked=false,dirty=false,revision=0;
const title=()=>by('title').value.trim()||'Untitled spreadsheet';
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
  try{
    await set(key,{title:title(),data,linked,time:Date.now()});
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
  if(book)api.disposeUnit(book.getId());
  key=id||prefix+crypto.randomUUID();
  linked=item.linked;
  by('title').value=item.title||'Untitled spreadsheet';
  by('state').textContent=id?'Saved on this device':'On this device';
  book=api.createWorkbook({...item.data,id:crypto.randomUUID(),name:title()});
  book.onCommandExecuted(cmd=>{if(cmd.type===2)changed()});
  if(item.data&&!id)changed();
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
  if(type==='xlsx')return download(await excel(book.save()),type);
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
async function publish(replace){
  if(replace&&!confirm('Replace the original Google Sheet? Charts, comments, protected ranges and unsupported formatting or formulas may be lost. Save a new copy to preserve the original.'))return;
  await finish();
  const current=key;
  const original=replace?linked:null;
  const name=title();
  const bytes=await excel(book.save());
  if(locked||current!==key)return;
  const result=await drive.publish(bytes,name,original);
  if(locked||current!==key)return;
  linked=result;changed();await save();
  panel('Saved to Google Drive');
  const a=document.createElement('a');
  a.href='https://docs.google.com/spreadsheets/d/'+result.id+'/edit';
  a.textContent='Open in Google Sheets';a.target='_blank';a.rel='noopener';row(a);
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
    for(const file of result.files)row(button(file.name,async()=>{
      const doc=await drive.openDoc(file.id);
      await open({title:doc.title,data:await parse(doc.bytes),linked:doc.drive});
    }));
    if(!result.files.length&&!page)info('No spreadsheets found.');
    if(result.nextPageToken){row(button('More',()=>list(result.nextPageToken)));dlg.lastChild.id='more'}
  }
  row(input,button('Search',()=>list()));await list();
}
function driveMenu(){
  panel('Google Drive');
  info('Drafts save locally. Choose when to upload an Excel conversion to Google Sheets. Some advanced features may change.');
  if(!drive.connected()){
    row(button('Connect Google Drive',async()=>{await drive.authorize();driveMenu()}));
    return;
  }
  row(button('Save as new Google Sheet',()=>publish(false)));
  if(linked?.capabilities?.canEdit)row(button('Update original',()=>publish(true)));
  row(button('Open app spreadsheets',browse));
  if(!drive.connected().all)row(button('Browse existing Google Sheets (full Drive access)',async()=>{
    await drive.authorize(true);await browse();
  }));
  row(button('Disconnect',()=>{drive.disconnect();driveMenu()}));
}
async function chart(){
  await finish();
  const range=book.getActiveSheet().getActiveRange();
  if(!range||range.getWidth()<2||range.getHeight()<2||range.getWidth()*range.getHeight()>10000)
    throw Error('Select a table including headers, labels and at least one numeric column, up to 10,000 cells.');
  const [head,...rows]=range.getValues();
  const {default:Chart}=await import('chart.js/auto');
  if(locked)return;
  const dlg=panel('Chart from selection');
  const canvas=document.createElement('canvas'),type=document.createElement('select');
  for(const t of ['bar','line','pie'])type.add(new Option(t,t));
  row(type,button('Download PNG',()=>canvas.toBlob(blob=>download(blob,'png'))));
  dlg.append(canvas);
  let graph;
  function draw(){
    graph?.destroy();
    graph=new Chart(canvas,{type:type.value,data:{labels:rows.map(r=>r[0]),datasets:head.slice(1).map((label,i)=>({label,data:rows.map(r=>Number(r[i+1]))}))},options:{animation:false,responsive:false}});
  }
  canvas.width=860;canvas.height=510;type.onchange=draw;draw();
  dlg.addEventListener('close',()=>graph.destroy(),{once:true});
}
export async function mount(email){
  prefix='cm-spreadsheet:'+email+':';
  root.innerHTML='<div class="sheet-app"><div class="sheet-tools"><strong>Spreadsheet</strong><input id="title" aria-label="Spreadsheet title" maxlength="180"><span role="status" id="state"></span></div><div id="problem" role="alert" hidden></div><div id="grid"></div><dialog id="panel"></dialog><input type="file" id="source" accept=".xlsx,.csv" hidden></div>';
  const tools=root.querySelector('.sheet-tools');
  for(const [label,fn] of Object.entries({New:()=>open(),Open:drafts,Save:async()=>{await finish();await save()},Chart:chart,Excel:()=>exportFile('xlsx'),Export:exportsMenu,'Google Drive':driveMenu}))tools.append(button(label,fn));
  tools.lastChild.className='primary';
  shareButton(tools,async()=>{await finish();await save();return {title:title(),data:book.save()}});
  by('title').oninput=changed;
  by('source').onchange=run(async e=>{
    const file=e.target.files[0];e.target.value='';
    if(!file)return;
    const data=await parse(await file.arrayBuffer(),/\.csv$/i.test(file.name));
    await open({title:file.name.replace(/\.(xlsx|csv)$/i,''),data});
  });
  api=engine();await open();
  addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){
      e.preventDefault();e.stopPropagation();run(async()=>{await finish();await save()})();
    }
  },true);
  addEventListener('beforeunload',e=>{if(!locked&&(dirty||book.isCellEditing())){e.preventDefault();e.returnValue=true}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&dirty)save().catch(report)});
}
export function lock(){
  locked=true;clearTimeout(timer);drive.disconnect();
  by('panel')?.close();
  if(book)api.disposeUnit(book.getId());
  root.replaceChildren();
}
