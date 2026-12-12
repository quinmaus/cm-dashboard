import * as Y from 'yjs';
import {connect} from '../live/client.js';
import {engine} from './engine.js';
import {set} from 'idb-keyval';
import './style.css';
let stop,book,api,timer;

function split(data){
  const cells=new Map();
  const sheets={};
  for(const id of data.sheetOrder){
    const {cellData,...sheet}=data.sheets[id];
    sheets[id]=sheet;
    for(const [r,row] of Object.entries(cellData||{}))for(const [c,cell] of Object.entries(row||{})){
      if(!cell)continue;
      const value={...cell};
      if(typeof value.s==='string')value.s=data.styles[value.s];
      if(value.f){delete value.v;delete value.t}
      cells.set(JSON.stringify([id,+r,+c]),JSON.stringify(value));
    }
  }
  return {cells,layout:JSON.stringify({...data,id:'shared',name:'Shared',sheets,styles:{}})};
}
export function mount(email){
  stop=connect(Y,email,(doc,container,seed)=>{
    container.innerHTML='<div id="grid"></div>';
    api=engine();
    const entries=doc.getMap('workbook');
    let baseline,applying=false,waiting=false;
    if(seed&&!entries.has('layout')){
      const initial=split(seed.data);
      entries.set('layout',initial.layout);
      initial.cells.forEach((v,k)=>entries.set(k,v));
    }
    function rebuild(){
      const data=JSON.parse(entries.get('layout'));
      for(const sheet of Object.values(data.sheets))sheet.cellData={};
      for(const [key,v] of entries){
        if(key==='layout')continue;
        const [id,r,c]=JSON.parse(key);
        if(data.sheets[id])(data.sheets[id].cellData[r]??={})[c]=JSON.parse(v);
      }
      if(book)api.disposeUnit(book.getId());
      book=api.createWorkbook({...data,id:crypto.randomUUID()});
      baseline=split(book.save());
      book.onCommandExecuted(cmd=>{
        if(applying||cmd.type!==2)return;
        clearTimeout(timer);timer=setTimeout(push,60);
      });
    }
    function push(){
      if(applying||!book)return;
      const current=split(book.save());
      doc.transact(()=>{
        if(current.layout!==baseline.layout)entries.set('layout',current.layout);
        for(const [key,value] of current.cells)if(baseline.cells.get(key)!==value)entries.set(key,value);
        for(const key of baseline.cells.keys())if(!current.cells.has(key))entries.delete(key);
      },'local');
      baseline=current;
    }
    rebuild();
    const changes=new Set();
    function apply(){
      if(!book)return;
      if(book.isCellEditing()){if(!waiting){waiting=true;setTimeout(()=>{waiting=false;apply()},150)}return}
      push();
      applying=true;
      try{
        if(changes.has('layout'))rebuild();
        else for(const key of changes){
          const [id,r,c]=JSON.parse(key);
          if(!book.getSheetBySheetId(id))continue;
          const value=entries.has(key)?JSON.parse(entries.get(key)):null;
          api.syncExecuteCommand('sheet.mutation.set-range-values',{unitId:book.getId(),subUnitId:id,
            cellValue:{[r]:{[c]:value?{v:null,t:null,f:null,p:null,s:null,...value}:null}}});
        }
        changes.clear();baseline=split(book.save());
      }finally{applying=false}
    }
    entries.observe((event,tx)=>{
      if(tx.origin!=='network')return;
      event.keysChanged.forEach(k=>changes.add(k));
      apply();
    });
  },async title=>{
    if(book.isCellEditing())await book.endEditingAsync(true);
    await set('cm-spreadsheet:'+email+':'+crypto.randomUUID(),{title,data:book.save(),time:Date.now()});
    alert('Saved on this device. Use My files → Open to export the copy or save it to Google Drive.');
  });
}
export function lock(){clearTimeout(timer);stop?.();if(book)api.disposeUnit(book.getId());book=null;document.getElementById('root').replaceChildren()}
