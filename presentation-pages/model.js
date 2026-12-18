import * as Y from 'yjs';
import {uid,ordered} from './deck.js';
export {Y};

function node(source){
  const m=new Y.Map();
  for(const [k,v] of Object.entries(source)){
    if(k==='text'||k==='notes')m.set(k,new Y.Text(v));
    // Arrays (runs, paragraph settings, gradient stops, paths) are stored as plain values.
    else m.set(k,v&&typeof v==='object'&&!Array.isArray(v)?node(v):v);
  }
  return m;
}
export function updateText(t,next){
  const before=t.toString();
  if(before===next)return;
  let a=0,b=0;
  while(a<before.length&&before[a]===next[a])a++;
  while(b<before.length-a&&b<next.length-a&&before[before.length-1-b]===next[next.length-1-b])b++;
  t.doc.transact(()=>{
    if(before.length>a+b)t.delete(a,before.length-a-b);
    if(next.length>a+b)t.insert(a,next.slice(a,next.length-b));
  });
}
export function model(doc,seed,redraw){
  const pages=doc.getMap('slides');
  if(seed&&!pages.size)doc.transact(()=>seed.forEach((s,z)=>pages.set(uid(),node({...s,z}))));
  const history=new Y.UndoManager(pages,{captureTimeout:380});
  const list=()=>ordered(pages.toJSON());
  const slides=()=>list().map(([,s])=>s);
  const items=id=>pages.get(id).get('items');
  function insert(data,after){
    const id=uid(),rows=list(),i=rows.findIndex(([k])=>k===after);
    const z=i<0?rows.length:rows[i+1]?(rows[i][1].z+rows[i+1][1].z)/2:rows[i][1].z+1;
    pages.set(id,node({...data,z}));return id;
  }
  function add(id,item){
    const k=uid(),map=items(id);
    map.set(k,node({...item,z:Math.max(-1,...Array.from(map.values(),v=>v.get('z')))+1}));return k;
  }
  function move(id,to){
    const ids=list().map(([k])=>k).filter(k=>k!==id);
    ids.splice(to,0,id);
    doc.transact(()=>ids.forEach((k,i)=>pages.get(k).set('z',i)));
  }
  pages.observeDeep((changes,tx)=>redraw(tx.origin==='network'));
  return {pages,items,list,slides,history,move,insert,add};
}
