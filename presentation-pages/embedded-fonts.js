// Fonts embedded in PowerPoint files.
// PowerPoint stores them as Embedded OpenType (.fntdata). Imported fonts are kept in this
// browser's storage and registered on start, so decks that use them draw with the real typeface.
import {get,set,keys} from 'idb-keyval';

const PREFIX='cm-presentation.font:';
const VARIANTS={regular:['normal','normal'],bold:['bold','normal'],italic:['normal','italic'],boldItalic:['bold','italic']};
const added=new Set();

// Returns the TrueType or OpenType bytes inside an embedded font, or null when it can't be used.
export function sfnt(bytes){
  if(!bytes||bytes.length<12)return null;
  const tag=String.fromCharCode(...bytes.subarray(0,4));
  if(tag==='\0\x01\0\0'||tag==='OTTO'||tag==='true'||tag==='ttcf')return bytes;
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const total=view.getUint32(0,true),size=view.getUint32(4,true),flags=view.getUint32(12,true);
  if(view.getUint16(34,true)!==0x504c||total>bytes.length||size>total)return null;
  // Fonts whose license forbids embedding are left alone.
  if((view.getUint16(32,true)&0xf)===0x2)return null;
  // MicroType Express compression isn't supported.
  if(flags&0x4)return null;
  const data=bytes.slice(total-size,total);
  if(flags&0x10000000)for(let i=0;i<data.length;i++)data[i]^=0x50;
  const head=String.fromCharCode(...data.subarray(0,4));
  return head==='\0\x01\0\0'||head==='OTTO'||head==='true'?data:null;
}

async function register(family,variant,data){
  const id=family+':'+variant;
  if(added.has(id))return true;
  const [weight,style]=VARIANTS[variant]||VARIANTS.regular;
  try{
    const face=new FontFace(family,data,{weight,style});
    await face.load();document.fonts.add(face);added.add(id);return true;
  }catch{return false}
}

// Registers fonts read from a deck and keeps them for later visits. Returns the family names that work.
export async function install(list){
  const ok=new Set();
  for(const {family,variant,data} of list){
    if(!await register(family,variant,data))continue;
    ok.add(family);
    try{await set(PREFIX+family+':'+variant,data)}catch{}
  }
  return [...ok];
}

// Registers every font kept from earlier imports.
export async function restore(){
  let count=0;
  for(const k of await keys()){
    if(!String(k).startsWith(PREFIX))continue;
    const [family,variant]=String(k).slice(PREFIX.length).split(/:(?=[^:]*$)/);
    if(added.has(family+':'+variant))continue;
    const data=await get(k);
    if(data&&await register(family,variant,data))count++;
  }
  return count;
}
