import {createElement,Undo2,Redo2,Type,ImagePlus,Square,Circle,Copy,Trash2,Plus,Play,ArrowUp,ArrowDown,BringToFront,SendToBack,AlignLeft,AlignCenter,AlignRight,Bold,Italic,ChevronLeft,ChevronRight,X,Palette,Download,FolderOpen,Cloud,Save,StickyNote,Maximize,EyeOff,Workflow,Images,Smartphone} from 'lucide';
import {get,set,del,keys,update} from 'idb-keyval';
import {shareButton,roomId,connect} from '../live/client.js';
import {catchUp,holdDraft,notice,offline,onConnection} from '../offline/client.js';
import {model,updateText,Y} from './model.js';
import {layout,shape,text,themes,fonts,font,ordered,uid,paint,clamp,picture,compress,output,hit} from './deck.js';
import {retext} from './text.js';
import {slideColors} from '../palettes-pages/colors.js';
import {restore} from './embedded-fonts.js';
import * as drive from './drive.js';
import {chooseDiagram} from '../diagrams-pages/insert.js';
import {choosePhoto} from '../photo-pages/photo-insert.js';
import '../photo-pages/photo-insert.css';
import * as connection from '../auth/google-drive.js';
import {host} from './remote-show.js';
import {onPhone} from './remote-link.js';
import code from './remote-qr.svg';
import './style.css';

const root=document.getElementById('root'), $=id=>document.getElementById(id);
const make=(tag,txt)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;return n};
let stop,doc,m,page,selected,editing,drag,prefix,key,linked,queued,theme=0,palette,dirty=false,timer,frame,locked=false,rev=0,showIndex=0,remote,account,thumbs=new Map();
// The colors in use: a palette from Color palettes, saved with the deck, or one of the built-in themes.
const look=()=>palette||themes[theme];
const name=()=>((roomId?doc.getMap('meta').get('title'):$('name').value)||'').trim()||'Untitled presentation';
const current=()=>m.pages.get(page);
const objects=()=>m.items(page);
const target=()=>selected&&current()?objects().get(selected):null;
const index=()=>m.list().findIndex(([id])=>id===page);
const run=fn=>async(...args)=>{
  if(locked)return;
  try{ $('alert').hidden=true;await fn(...args) }
  catch(e){$('dialog')?.close();if($('alert')){$('alert').textContent=e.message||String(e);$('alert').hidden=false}}
};
function btn(parent,label,icon,fn,hide=false){
  const b=make('button');b.title=label;b.setAttribute('aria-label',label);
  if(icon)b.append(createElement(icon));
  if(!hide)b.append(label);b.onclick=run(fn);parent.append(b);return b;
}
function row(){
  const r=make('div');r.className='line';$('dialog').append(r);return r;
}
function panel(title){
  const d=$('dialog');d.replaceChildren();
  const head=row();head.append(make('h2',title));btn(head,'Close',X,()=>d.close(),true);
  if(!d.open)d.showModal();return d;
}
function changed(remote=false){
  if(!roomId){
    dirty=true;rev++;$('state').textContent='Saving…';clearTimeout(timer);timer=setTimeout(run(save),550);
  }
  cancelAnimationFrame(frame);frame=requestAnimationFrame(render);
}
async function save(){
  if(roomId||locked)return;
  clearTimeout(timer);const r=rev;
  await set(key,{title:name(),slides:m.slides(),time:Date.now(),linked,queued,theme,palette});
  if(rev===r){dirty=false;$('state').textContent='Saved on this device'}
}
async function open(data={},id){
  if(dirty)await save();if(locked)return;
  const next=id||prefix+uid();
  // Another tab may be sending this draft to Google Drive. Wait, then use its result.
  const held=holdDraft(next);
  if(id){await held;data=await get(id)||data;if(locked)return}
  $('dialog').close();doc?.destroy();doc=new Y.Doc();key=next;linked=data.linked;queued=data.queued;theme=data.theme||0;palette=safeTheme(data.palette);
  $('name').value=data.title||'Untitled presentation';$('state').textContent=id?'Saved on this device':'On this device';
  m=model(doc,data.slides||[layout('Cover',look())],changed);choose(m.list()[0][0]);
  if(!id&&data.slides)changed();
  if(queued&&!offline())sendWaiting();
}
function choose(id){
  page=id;selected=editing=drag=null;render();
  $('slides').querySelector('.active')?.scrollIntoView({block:'nearest',inline:'nearest'});
}
function insert(slide){
  m.history.stopCapturing();choose(m.insert(slide,page));m.history.stopCapturing();
}
function add(o){
  m.history.stopCapturing();selected=m.add(page,o);editing=null;render();m.history.stopCapturing();
}
function place(n,o){
  Object.assign(n.style,{left:o.x/9.6+'%',top:o.y/5.4+'%',width:o.w/9.6+'%',height:o.h/5.4+'%'});
}
function syncText(input,value){
  if(input.value===value)return;
  const pos=input.selectionStart+value.length-input.value.length;
  input.value=value;if(input===document.activeElement)input.setSelectionRange(Math.max(0,pos),Math.max(0,pos));
}
function render(){
  if(locked||!m||!$('board'))return;
  const rows=m.list();
  if(!current()){page=rows[0]?.[0];editing=selected=null}
  const slide=current()?.toJSON();
  if(!slide){$('count').textContent='Add a slide to begin';$('board').getContext('2d').clearRect(0,0,1440,810);$('slides').replaceChildren();return}
  const strip=$('slides'),scroll=strip.scrollTop,left=strip.scrollLeft;
  strip.replaceChildren();
  const seen=new Map();
  rows.forEach(([id,s],i)=>{
    const b=btn(strip,'Slide '+(i+1),null,()=>choose(id),true);b.className='thumb'+(id===page?' active':'')+(s.hidden?' hidden-slide':'');
    // Thumbnails repaint only when their slide changed.
    const sig=JSON.stringify(s),old=thumbs.get(id),c=old?.sig===sig?old.canvas:make('canvas');
    if(c!==old?.canvas)paint(c,s,null,288);
    seen.set(id,{sig,canvas:c});
    b.append(String(i+1),c);
    b.draggable=true;b.ondragstart=e=>e.dataTransfer.setData('text/plain',id);
    b.ondragover=e=>e.preventDefault();b.ondrop=e=>{e.preventDefault();const k=e.dataTransfer.getData('text/plain');if(m.pages.has(k))m.move(k,i)};
  });
  thumbs=seen;strip.scrollTop=scroll;strip.scrollLeft=left;
  const o=slide.items[selected];
  if(!o)selected=editing=null;
  $('count').textContent='Slide '+(index()+1)+' of '+rows.length;
  $('undo').disabled=!m.history.canUndo();$('redo').disabled=!m.history.canRedo();
  $('bg').value=slide.bg;syncText($('notes'),slide.notes);
  $('hide').classList.toggle('active',!!slide.hidden);
  $('selection').hidden=!o||!!editing;
  $('edit').hidden=!editing;
  $('format').hidden=o?.kind!=='text';
  $('object').hidden=!o;
  $('fill').hidden=!o||o.kind==='image';
  if(o){
    place($('selection'),o);$('selection').style.transform=o.rot?'rotate('+o.rot+'deg)':'';
    if(o.fill)$('fill').value=/^#[\da-f]{6}$/i.test(o.fill)?o.fill:'#000000';
    if(o.kind==='text'){
      const family=$('family');
      if(![...family.options].some(x=>x.value===o.font))family.add(new Option(o.font,o.font));
      family.value=o.font;if(document.activeElement!==$('size'))$('size').value=Math.round(o.size*10)/10;
      for(const k of ['bold','italic'])$(k).classList.toggle('active',!!o[k]);
      if(editing){
        const el=$('edit'),unit=$('board').clientWidth/960,pad=o.pad||[0,0,0,0];place(el,o);syncText(el,o.text);
        Object.assign(el.style,{font:font(o),fontSize:o.size*unit+'px',lineHeight:'1.2',textAlign:o.paras?.[0]?.al||o.align,color:o.fill,transform:o.rot?'rotate('+o.rot+'deg)':'',padding:[pad[1],pad[2],pad[3],pad[0]].map(v=>v*unit+'px').join(' ')});
      }
    }
  }
  paint($('board'),slide,editing);
}
function begin(){
  if(target()?.get('kind')!=='text')return;
  editing=selected;render();$('edit').focus();$('edit').select();
}
function pointers(){
  const board=$('board');
  const point=e=>{const b=board.getBoundingClientRect();return [(e.clientX-b.left)*960/b.width,(e.clientY-b.top)*540/b.height]};
  let again=false;
  function start(e){
    if(e.button!==0)return;
    const before=selected;
    const [x,y]=point(e),resize=e.target===$('handle');
    if(!resize)selected=ordered(objects().toJSON()).reverse().find(([,o])=>!o.lock&&hit(o,x,y,4))?.[0];
    editing=null;
    again=e.pointerType==='touch'&&!resize&&!!selected&&selected===before;
    // Items in the same group (a shape and its text, a table) move together. Alt moves one item.
    const all=objects().toJSON(),me=all[selected];
    const members=me?.group&&!e.altKey&&!resize?Object.keys(all).filter(k=>all[k].group===me.group):[selected];
    drag=target()?{x,y,resize,o:target().toJSON(),members,start:Object.fromEntries(members.map(k=>[k,{x:all[k].x,y:all[k].y}]))}:null;
    m.history.stopCapturing();board.setPointerCapture(e.pointerId);render();
  }
  board.onpointerdown=$('handle').onpointerdown=start;
  board.onpointermove=e=>{
    if(!drag||!target())return;
    const [x,y]=point(e),dx=x-drag.x,dy=y-drag.y,{o,resize}=drag;
    if(Math.abs(dx)+Math.abs(dy)<2)return;
    again=false;
    const s=current().toJSON();
    if(resize){
      drag.preview={[selected]:{w:clamp(o.w+dx,Math.min(4,o.w),1920),h:clamp(o.h+dy,Math.min(4,o.h),1080)}};
    }else{
      // Keeps at least part of the object on the slide.
      const mx=clamp(dx,-o.x-o.w+12,948-o.x),my=clamp(dy,-o.y-o.h+12,528-o.y);
      drag.preview=Object.fromEntries(drag.members.filter(k=>s.items[k]).map(k=>[k,{x:drag.start[k].x+mx,y:drag.start[k].y+my}]));
    }
    for(const [k,v] of Object.entries(drag.preview))Object.assign(s.items[k],v);
    place($('selection'),s.items[selected]);paint(board,s);
  };
  board.onpointerup=()=>{
    if(drag?.preview&&target())doc.transact(()=>{for(const [k,v] of Object.entries(drag.preview)){const it=objects().get(k);if(it)for(const [p,n] of Object.entries(v))it.set(p,n)}});
    drag=null;m.history.stopCapturing();
  };
  board.onpointercancel=()=>{drag=null;render()};board.ondblclick=begin;
  // On a touch screen, tapping the selected text box again edits it.
  board.onclick=()=>{if(again){again=false;begin()}};
  $('edit').oninput=e=>{
    if(!editing||!target())return;
    const t=target(),next=e.target.value,extra=retext(t.toJSON(),next);
    doc.transact(()=>{updateText(t.get('text'),next);for(const [k,v] of Object.entries(extra))t.set(k,v)});
  };
  $('edit').onblur=()=>{editing=null;render()};
  $('notes').oninput=e=>updateText(current().get('notes'),e.target.value);
  new ResizeObserver(()=>{if(editing)render()}).observe(board);
}
function layouts(){
  const d=panel('New slide'),wrap=make('div');wrap.className='choices';d.append(wrap);
  for(const name of ['Cover','Title & body','Two columns','Section','Quote','Blank']){
    const slide=layout(name,look()),b=btn(wrap,name,null,()=>{d.close();insert(slide)});
    const c=make('canvas');b.prepend(c);paint(c,slide,null,352);
  }
}
// A shared deck's theme comes from someone else, so check it before drawing with it.
function safeTheme(value){
  return Array.isArray(value)&&value.length===5&&value.slice(1).every(c=>/^#[\da-f]{6}$/i.test(c))?[String(value[0]).slice(0,60),...value.slice(1)]:undefined;
}
function useTheme(next,i=0){
  const old=look();
  doc.transact(()=>{
    function recolor(map,k){const j=old.indexOf(map.get(k));if(j>0)map.set(k,next[j])}
    recolor(current(),'bg');objects().forEach(o=>recolor(o,'fill'));
  });
  theme=i;palette=themes.includes(next)?undefined:next;
  if(roomId)doc.transact(()=>{const meta=doc.getMap('meta');meta.set('theme',theme);if(palette)meta.set('palette',palette);else meta.delete('palette')});
  changed();$('dialog').close();
}
function themeMenu(){
  const d=panel('Theme');d.append(make('p','Choose colors for new slides and recolor matching elements on this slide.'));
  const choice=(p,run)=>{
    const b=btn(row(),p[0],null,run);
    if(p.join()===look().join())b.setAttribute('aria-pressed','true');
    for(const c of p.slice(1)){const sample=make('span');sample.style.cssText='width:24px;height:24px;border-radius:50%;border:1px solid #0002;background:'+c;b.append(sample)}
  };
  for(const [i,p] of themes.entries())choice(p,()=>useTheme(p,i));
  if(offline())return;
  const heading=make('h3','Your palettes'),note=make('p','Loading…');d.append(heading,note);
  window.cmSession.request('palettes-list').then(({palettes})=>{
    if(!d.contains(note))return;
    note.textContent=palettes.length?'Colors may be slightly darker or lighter, so text stays readable.':'';
    for(const p of palettes)choice([p.name,...slideColors(p.colors)],()=>useTheme([p.name,...slideColors(p.colors)]));
    const more=make('a',palettes.length?'Open Color palettes':'Make one in Color palettes');
    more.href='https://palettes.charlesmaus.com/';more.target='_blank';more.rel='noopener';more.style.color='var(--accent)';d.append(more);
  }).catch(e=>{
    if(!d.contains(note))return;
    // Someone without Color palettes only sees the built-in themes.
    if(/invite-only|unavailable|restricted/i.test(e.message)){heading.remove();note.remove()}
    else note.textContent='Your palettes can’t be reached right now. Close this and try again.';
  });
}
function present(i,step=1){
  const slides=m.slides(),d=$('show');
  // Hidden slides are skipped in the slideshow.
  while(i>=0&&i<slides.length&&slides[i].hidden)i+=step;
  if(i<0){i=slides.findIndex(s=>!s.hidden);if(i<0){d.close();return}}
  if(i>=slides.length){d.close();return}
  showIndex=Math.max(0,i);
  d.classList.remove('black');
  if(!d.open){
    d.showModal();document.documentElement.requestFullscreen?.().catch(()=>{});
    remote=host(account,{slides:m.slides,index:()=>showIndex,go:present,end:()=>d.close(),
      black:()=>d.classList.contains('black'),blank:on=>d.classList.toggle('black',on),
      phones(count){
        const b=$('phone');if(!b)return;
        b.classList.toggle('active',count>0);b.title=count?'Phone remote connected':'Phone remote';
        if(count&&$('dialog').querySelector('.remote-code'))$('dialog').close();
      }});
  }
  $('position').textContent=(showIndex+1)+' / '+slides.length;
  paint($('screen'),slides[showIndex],null,1920);
  remote.update();
}
async function remotePanel(){
  if(onPhone()){if(dirty)await save();location.assign('/?remote=1');return}
  const d=panel('Phone remote'),img=make('img');
  d.append(make('p','Scan this with your phone’s camera, or open Presentation on your phone and tap Remote. Sign in there as '+account+'.'));
  img.src=code;img.alt='QR code that opens the remote on your phone';img.className='remote-code';d.append(img);
  d.append(make('p',$('show').open?'Your phone joins this slideshow by itself.':'Then press Present here. Your phone shows your notes, a timer and the next slide.'));
}
function keysDown(e){
  if(locked||!m)return;
  const k=e.key,ctrl=e.ctrlKey||e.metaKey;
  if($('show').open&&!$('dialog').open){
    if(['ArrowRight',' ','PageDown','Enter'].includes(k))present(showIndex+1);
    else if(['ArrowLeft','PageUp','Backspace'].includes(k))present(showIndex-1,-1);
    else if(k==='Escape')$('show').close();
    e.preventDefault();return;
  }
  if($('dialog').open)return;
  if(ctrl&&k==='s'){e.preventDefault();if(!roomId)run(save)();return}
  if(k==='Escape'&&editing){$('edit').blur();return}
  if(e.target.matches('input,textarea,select,[contenteditable]'))return;
  if(ctrl&&k==='z'){e.preventDefault();if(e.shiftKey)m.history.redo();else m.history.undo()}
  else if(ctrl&&k==='y'){e.preventDefault();m.history.redo()}
  else if(ctrl&&k==='m'){e.preventDefault();insert(layout('Title & body',look()))}
  else if(ctrl&&k==='d'){e.preventDefault();duplicate()}
  else if(k==='F5'){e.preventDefault();present(0)}
  else if(k==='Escape'){selected=null;render()}
  else if(k==='Enter'&&target())begin();
  else if(['Delete','Backspace'].includes(k)&&target()){e.preventDefault();objects().delete(selected)}
  else if(k.startsWith('Arrow')){
    e.preventDefault();const v=['ArrowLeft','ArrowUp'].includes(k)?-1:1;
    if(target()){
      const x=['ArrowLeft','ArrowRight'].includes(k),prop=x?'x':'y';
      const step=v*(e.shiftKey?10:1),me=target().toJSON(),all=objects().toJSON();
      const ids=me.group&&!e.altKey?Object.keys(all).filter(id=>all[id].group===me.group):[selected];
      doc.transact(()=>ids.forEach(id=>objects().get(id).set(prop,objects().get(id).get(prop)+step)));
    }else choose(m.list()[clamp(index()+v,0,m.pages.size-1)][0]);
  }
}
function duplicate(){
  if(!target())return insert(current().toJSON());
  const {group,lock,...o}=target().toJSON();add({...o,x:Math.min(o.x+16,960-o.w),y:Math.min(o.y+16,540-o.h)});
}
async function imageFile(file){
  if(!file)return;
  const data=await compress(file),img=await picture(data);
  if(roomId&&data.length>900000)throw Error('Choose a smaller picture for live editing.');
  const ratio=Math.min(600/img.width,400/img.height),w=img.width*ratio,h=img.height*ratio;
  add({kind:'image',data,x:480-w/2,y:270-h/2,w,h});
}

// Imports a PowerPoint file and lists anything that could not come across.
async function importFile(title,bytes,linkedFile){
  const d=panel('Importing '+title+'…'),status=make('p','Reading slides…');d.append(status);
  const {slides,report}=await (await import('./import.js')).read(bytes,(n,total)=>{status.textContent='Reading slide '+n+' of '+total+'…'});
  if(locked)return;
  await open({title,linked:linkedFile,slides});
  if(!report.lost.length&&!report.notes.length)return;
  const r=panel('Imported '+report.slides+' slide'+(report.slides>1?'s':''));
  if(report.notes.length){const ul=make('ul');for(const n of report.notes)ul.append(make('li',n));r.append(ul)}
  if(report.lost.length){
    r.append(make('p','These could not be brought over. Keep the original file if you need them.'));
    const ul=make('ul');for(const n of report.lost)ul.append(make('li',n));r.append(ul);
  }
  r.append(make('p','Logos and backgrounds from the slide master are locked so they stay in place. Text and shapes move together; hold Alt to move one part.'));
  btn(row(),'OK',null,()=>r.close()).className='prime';
}
// Applies a text setting to the whole box, clearing per-word overrides.
function style(k,v){
  const t=target();if(!t)return;
  const o=t.toJSON(),key={fill:'c',font:'f',size:'sz',bold:'b',italic:'i'}[k];
  doc.transact(()=>{
    if(o.kind!=='text'&&k==='fill'){t.set('fill',v);t.delete('grad');t.delete('nofill');return}
    if(k==='align'&&o.paras){t.set('paras',o.paras.map(p=>{const {al,...rest}=p;return rest}))}
    if(key&&o.runs){
      // Size changes keep the relative sizes of words; other settings apply to every word.
      const ratio=k==='size'&&o.size?v/o.size:null;
      t.set('runs',o.runs.map(([len,st])=>{
        const {[key]:old,...rest}=st;
        return [len,ratio&&old?{...rest,sz:Math.round(old*ratio*10)/10}:rest];
      }));
    }
    t.set(k,v);
  });
}
async function drafts(){
  if(dirty)await save();
  const d=panel('Open presentation');
  btn(row(),'Import PowerPoint (.pptx)',FolderOpen,()=>$('source').click());
  d.append(make('p','Imports text with its formatting, shapes, pictures, tables, charts, SmartArt, backgrounds and notes. Check the slides before replacing an original.'));
  const saved=await Promise.all((await keys()).filter(k=>String(k).startsWith(prefix)).map(async k=>[k,await get(k)]));
  for(const [k,v] of saved.sort((a,b)=>b[1].time-a[1].time)){
    const r=row();btn(r,v.title+' · '+new Date(v.time).toLocaleString(),null,()=>open(v,k));
    btn(r,'Delete draft',Trash2,async()=>{
      if(!confirm('Delete this local copy? Shared and Drive copies will remain.'))return;
      if(key===k)await open();await del(k);await drafts();
    },true);
  }
}
async function download(ext){
  const file=name(),slides=ext==='png'?[current().toJSON()]:m.slides();
  const blob=await output(ext,file,slides),a=make('a');
  a.href=URL.createObjectURL(blob);a.download=file.replace(/[\\/:*?"<>|]/g,'_')+'.'+ext;
  $('dialog').close();document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
function exportsMenu(){
  panel('Export presentation');
  for(const [ext,label] of Object.entries({pptx:'PowerPoint (.pptx)',pdf:'PDF',png:'Current slide (.png)',md:'Markdown outline'}))
    btn(row(),label,Download,()=>download(ext));
}
// ---- Saving to Google Drive once the internet is back ----
// queued is 'copy' for a new Google Slides file or 'original' to replace the linked one.
async function queue(value){
  queued=value;await save();await driveMenu();
}
async function send(k){
  const item=k===key?{title:name(),slides:m.slides(),linked,queued}:await get(k);
  if(!item?.queued)return null;
  const done=value=>{
    if(k===key){queued=undefined;if(value)linked=value;return save()}
    return update(k,saved=>saved&&{...saved,queued:undefined,linked:value||saved.linked});
  };
  try{
    const bytes=await output('pptx',item.title,item.slides);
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
    for(const k of (await keys()).filter(k=>String(k).startsWith(prefix)))if(k!==key&&(await get(k))?.queued)waiting.push(k);
    if(!queued&&!waiting.length||locked)return;
    if(!await drive.resume())return notice('Connect Google Drive to send the files that are waiting.');
    if(queued)try{notice('“'+await send(key)+'” was sent to Google Drive.')}catch(e){if(!offline())notice(e.message)}
    await catchUp(waiting,send);
  })().catch(()=>{}).finally(()=>{sending=null});
}
async function publish(replace){
  if(replace&&!confirm('Replace the original Google Slides file? Unsupported layouts, animations, media and formatting may be lost. Save a copy if unsure.'))return;
  const currentKey=key,original=replace?linked:null,title=name(),slides=m.slides();
  const d=panel('Saving to Drive…');
  const bytes=await output('pptx',title,slides);
  if(locked||key!==currentKey||!d.open)return;
  const result=await drive.publish(bytes,title,original);
  if(locked||key!==currentKey)return;
  linked=result;queued=undefined;await save();panel('Saved to Google Drive');
  const link=make('a','Open in Google Slides');link.href='https://docs.google.com/presentation/d/'+encodeURIComponent(result.id)+'/edit';
  link.target='_blank';link.rel='noopener';link.style.color='var(--accent)';d.append(link);
}
async function browse(){
  const d=panel('Open Google Slides'),q=make('input'),r=row();
  q.placeholder='Search by name';r.append(q);btn(r,'Search',null,()=>list());
  d.append(make('p','Slides open as a PowerPoint conversion. Advanced layouts and media may change.'));
  async function list(token){
    const data=await drive.listDocs(q.value,token);
    if(locked||!d.contains(q))return;
    if(!token)while(d.children.length>3)d.lastChild.remove();
    $('more')?.remove();
    for(const file of data.files){
      btn(row(),file.name,FolderOpen,async()=>{
        const item=await drive.openDoc(file.id);
        if(d.open&&d.contains(q))await importFile(item.title,item.bytes,item.drive);
      });
    }
    if(data.nextPageToken){const r=row();r.id='more';btn(r,'More',null,()=>list(data.nextPageToken))}
    else if(!token&&!data.files.length)d.append(make('p','No presentations found.'));
  }
  await list();
}
async function driveMenu(){
  if(offline()){
    const d=panel('Google Drive');
    d.append(make('p',queued?'You’re offline. '+(queued==='original'?'The original Google Slides file will be updated':'A new Google Slides copy will be saved')+' once you’re back online.'
      :'You’re offline. Your work is saved on this device. It can go to Google Drive once you’re back online.'));
    if(queued)btn(row(),'Don’t save to Google Drive',X,()=>queue());
    else{
      btn(row(),'Save as new Google Slides presentation when online',Cloud,()=>queue('copy'));
      if(linked?.capabilities?.canEdit)btn(row(),'Update original when online',Save,()=>{
        if(confirm('Replace the original Google Slides file once you’re online? Unsupported layouts, animations, media and formatting may be lost. Save a copy if unsure.'))return queue('original');
      });
    }
    return;
  }
  await drive.resume();
  const d=panel('Google Drive');
  d.append(make('p','Drafts save on this device. Save a Google Slides copy when ready.'));
  if(!drive.connected())return btn(row(),'Connect Google Drive',Cloud,async()=>{await drive.connect();await driveMenu()});
  btn(row(),'Save as new Google Slides presentation',Cloud,()=>publish(false));
  if(linked?.capabilities?.canEdit)btn(row(),'Update original',Save,()=>publish(true));
  btn(row(),'Open presentations',FolderOpen,browse);
  btn(row(),'Choose from Google Drive',FolderOpen,async()=>{
    const id=await drive.pick();
    if(!id||locked)return;
    const item=await drive.openDoc(id);
    await importFile(item.title,item.bytes,item.drive);
  });
  btn(row(),'Disconnect',null,()=>{drive.disconnect();return driveMenu()});
}
function ui(host){
  const app=make('div');app.className='deck';host.append(app);
  app.innerHTML='<div class="top line" id="top"></div><div class="bar" id="bar"></div><div id="alert" role="alert" hidden></div><div class="body"><div class="rail"><div class="line" id="new"></div><div id="slides"></div></div><div class="workspace"><div class="desk"><div class="page"><canvas id="board" aria-label="Slide canvas"></canvas><div id="selection" hidden><span id="handle"></span></div><textarea id="edit" aria-label="Edit text" hidden></textarea></div></div><div class="line below" id="below"><span id="count"></span></div><textarea id="notes" rows="2" aria-label="Speaker notes" placeholder="Add speaker notes"></textarea></div></div><input type="file" id="source" accept=".pptx,.pptm,.ppsx,.ppsm,.potx,.potm" hidden><input type="file" id="image" accept="image/png,image/jpeg,image/webp" hidden><dialog id="dialog"></dialog><dialog id="show"><canvas id="screen"></canvas><div class="line" id="controls"><span id="position"></span></div></dialog>';
  const top=$('top'),bar=$('bar');
  $('alert').onclick=()=>$('alert').hidden=true;
  if(!roomId){
    top.innerHTML='<strong>Presentation</strong><input id="name" maxlength="160" aria-label="Presentation name"><span id="state" role="status"></span>';
    $('name').oninput=changed;
    btn(top,'New',Plus,()=>open());btn(top,'Open',FolderOpen,drafts);btn(top,'Save',Save,save,true);
    btn(top,'Google Drive',Cloud,driveMenu);
    shareButton(top,async()=>{
      await save();const data={title:name(),slides:m.slides(),theme,palette};
      if(new TextEncoder().encode(JSON.stringify(data)).length>1300000)throw Error('This deck is too large to share live. Reduce image sizes or split it into smaller decks.');
      return data;
    });
  }else top.append(make('strong','Presentation'));
  btn(top,'Export',Download,exportsMenu);btn(top,'Remote',Smartphone,remotePanel).title='Run the slideshow from your phone';btn(top,'Present',Play,()=>present(0)).className='prime';
  btn(bar,'Undo',Undo2,()=>m.history.undo(),true).id='undo';btn(bar,'Redo',Redo2,()=>m.history.redo(),true).id='redo';
  bar.append(make('i'));
  btn(bar,'Text',Type,()=>{add(text('Your text',180,190,580,120,36,current().get('bg')===look()[1]?look()[2]:look()[1]));begin()});
  btn(bar,'Image',ImagePlus,()=>$('image').click());
  btn(bar,'Photo',Images,async()=>{const picked=await choosePhoto(connection);if(picked&&!locked)await imageFile(picked.blob)}).title='Insert a photo from Photo editor';
  btn(bar,'Diagram',Workflow,async()=>{const picked=await chooseDiagram(connection);if(picked&&!locked)await imageFile(picked.blob)}).title='Insert a diagram from the Diagrams app';
  btn(bar,'Rectangle',Square,()=>add(shape('rect',290,166,350,200,look()[3])),true);
  btn(bar,'Ellipse',Circle,()=>add(shape('circle',350,140,260,260,look()[4])),true);
  bar.append(make('i'));
  btn(bar,'Theme',Palette,themeMenu);
  const bg=make('input');bg.id='bg';bg.type='color';bg.title='Slide background';bg.onchange=()=>doc.transact(()=>{current().set('bg',bg.value);current().delete('bgFill')});bar.append(bg);
  const object=make('div');object.id='object';object.className='line';bar.append(object);
  object.innerHTML='<i></i><input type="color" id="fill" title="Object color"><div class="line" id="format"><select id="family" aria-label="Font"></select><input id="size" type="number" min="6" max="240" aria-label="Font size"></div>';
  fonts.forEach(f=>$('family').add(new Option(f,f)));
  for(const [id,k] of [['fill','fill'],['family','font'],['size','size']])$(id).onchange=e=>target()&&style(k,k==='size'?clamp(+e.target.value,6,240):e.target.value);
  for(const [k,icon] of [['bold',Bold],['italic',Italic]])btn($('format'),k,icon,()=>style(k,!target().get(k)),true).id=k;
  for(const [k,icon] of [['left',AlignLeft],['center',AlignCenter],['right',AlignRight]])btn($('format'),'Align '+k,icon,()=>style('align',k),true);
  btn(object,'Bring to front',BringToFront,()=>target().set('z',ordered(objects().toJSON()).at(-1)[1].z+1),true);
  btn(object,'Send to back',SendToBack,()=>target().set('z',ordered(objects().toJSON())[0][1].z-1),true);
  btn(object,'Duplicate object',Copy,duplicate,true);btn(object,'Delete object',Trash2,()=>objects().delete(selected),true);
  btn($('new'),'New slide',Plus,layouts).className='prime';
  const below=$('below');
  btn(below,'Move slide up',ArrowUp,()=>m.move(page,Math.max(0,index()-1)),true);
  btn(below,'Move slide down',ArrowDown,()=>m.move(page,index()+1),true);
  btn(below,'Duplicate slide',Copy,()=>insert(current().toJSON()),true);
  btn(below,'Delete slide',Trash2,()=>{if(m.pages.size===1)throw Error('Keep at least one slide.');const i=index();m.pages.delete(page);choose(m.list()[Math.max(0,i-1)][0])},true);
  btn(below,'Hide slide in slideshow',EyeOff,()=>{const s=current();if(s.get('hidden'))s.delete('hidden');else s.set('hidden',true)},true).id='hide';
  btn(below,'Notes',StickyNote,()=>{$('notes').hidden=!$('notes').hidden});
  btn(below,'Present from here',Maximize,()=>present(index()),true);
  btn($('controls'),'Previous',ChevronLeft,()=>present(showIndex-1,-1),true);
  btn($('controls'),'Next',ChevronRight,()=>present(showIndex+1),true);
  btn($('controls'),'Phone remote',Smartphone,remotePanel,true).id='phone';
  btn($('controls'),'Exit slideshow',X,()=>$('show').close(),true);
  $('screen').onclick=()=>present(showIndex+1);
  $('show').onclose=()=>{remote?.stop();remote=null;if(document.fullscreenElement)document.exitFullscreen().catch(()=>{})};
  $('source').onchange=run(async e=>{const file=e.target.files[0];e.target.value='';if(file)await importFile(file.name.replace(/\.(pptx|pptm|ppsx|ppsm|potx|potm)$/i,''),await file.arrayBuffer())});
  $('image').onchange=run(async e=>{const file=e.target.files[0];e.target.value='';await imageFile(file)});
  pointers();addEventListener('keydown',keysDown,true);
}
export async function mount(email){
  account=email;prefix='cm-presentation:'+email+':';
  // Fonts kept from imported decks; redraw once they are ready.
  restore().then(n=>{if(n&&!locked){thumbs=new Map();render()}}).catch(()=>{});
  if(roomId){
    stop=connect(Y,email,(shared,host,seed)=>{
      doc=shared;ui(host);m=model(doc,seed?.slides,changed);choose(m.list()[0]?.[0]);
      // Everyone in a shared deck uses the same theme for new slides and objects.
      const meta=doc.getMap('meta');
      if(seed&&!meta.has('theme')){meta.set('theme',seed.theme||0);if(seed.palette)meta.set('palette',seed.palette)}
      const follow=()=>{theme=meta.get('theme')||0;palette=safeTheme(meta.get('palette'))};follow();meta.observe(follow);
    },async title=>{
      await set(prefix+uid(),{title,slides:m.slides(),time:Date.now(),theme,palette});
      alert('Saved on this device. Open the local copy from My files to save to Google Drive.');
    });
  }else{
    ui(root);await open();
    onConnection(away=>{if(!away)sendWaiting()});if(!offline())sendWaiting();
    document.addEventListener('visibilitychange',()=>{if(!locked&&document.hidden&&dirty)run(save)()});
    addEventListener('beforeunload',e=>{if(!locked&&dirty){e.preventDefault();e.returnValue=true}});
  }
}
// Shared files are kept in the live room, not on this device.
export async function keep(){if(!roomId&&dirty)await save()}
export function lock(){
  locked=true;clearTimeout(timer);remote?.stop();removeEventListener('keydown',keysDown,true);drive.lock();
  if(stop)stop();else doc?.destroy();
  root.replaceChildren();
}
