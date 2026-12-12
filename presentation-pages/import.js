import {unzipSync,strFromU8} from 'fflate';
import {uid,shape,text,compress,fonts} from './deck.js';

const all=(node,tag)=>[...node?.getElementsByTagNameNS('*',tag)||[]];
const first=(node,tag)=>all(node,tag)[0];
const attr=(node,key)=>node?.getAttribute(key);
const fill=(node,fallback)=>{const c=attr(first(first(node,'solidFill'),'srgbClr'),'val');return /^[0-9a-f]{6}$/i.test(c)?'#'+c:fallback};
export async function parse(bytes){
  let size=0;
  const files=unzipSync(new Uint8Array(bytes),{filter:f=>{
    if(!/^ppt\/(slides\/|media\/|notesSlides\/|_rels\/|presentation.xml)/.test(f.name))return false;
    size+=f.originalSize;if(size>80000000)throw Error('Choose a smaller presentation.');
    return true;
  }});
  const xml=path=>files[path]?new DOMParser().parseFromString(strFromU8(files[path]),'application/xml'):null;
  const rels=path=>Object.fromEntries(all(xml(path),'Relationship').map(r=>[attr(r,'Id'),attr(r,'Target')]));
  const doc=xml('ppt/presentation.xml'),links=rels('ppt/_rels/presentation.xml.rels');
  const dims=first(doc,'sldSz'),sx=960/(+attr(dims,'cx')||12192000),sy=540/(+attr(dims,'cy')||6858000);
  const slides=[];
  for(const ref of all(doc,'sldId')){
    const file=links[attr(ref,'r:id')]?.split('/').pop();
    const page=xml('ppt/slides/'+file);
    if(!page)continue;
    const refs=rels('ppt/slides/_rels/'+file+'.rels');
    const slide={bg:fill(first(page,'bg'),'#ffffff'),items:{},notes:''};
    const note=Object.values(refs).find(x=>x.includes('notesSlides/'));
    if(note)for(const sp of all(xml('ppt/notesSlides/'+note.split('/').pop()),'sp')){
      if(attr(first(sp,'ph'),'type')==='body')slide.notes=all(sp,'p').map(p=>all(p,'t').map(n=>n.textContent).join('')).join('\n');
    }
    let z=0;
    for(const node of first(page,'spTree')?.children||[]){
      if(!['sp','pic'].includes(node.localName))continue;
      const tr=first(node,'xfrm'),off=first(tr,'off'),ext=first(tr,'ext');
      const x=off?attr(off,'x')*sx:55,y=off?attr(off,'y')*sy:55+z*100;
      const w=attr(ext,'cx')*sx||850,h=attr(ext,'cy')*sy||95;
      const add=o=>slide.items[uid()]={...o,z:z++};
      if(node.localName==='pic'){
        const path=refs[attr(first(node,'blip'),'r:embed')];
        const file=files['ppt/media/'+path?.split('/').pop()];
        if(file&&/\.(png|jpe?g|gif|webp)$/i.test(path)){
          const data=await compress(new Blob([file])).catch(()=>null);
          if(data)add({kind:'image',x,y,w,h,data});
        }
        continue;
      }
      const style=first(node,'spPr'),bg=fill(style,null);
      if(bg)add(shape(attr(first(style,'prstGeom'),'prst')==='ellipse'?'circle':'rect',x,y,w,h,bg));
      const body=first(node,'txBody'),run=first(body,'rPr')||first(body,'defRPr');
      const content=all(body,'p').map(p=>all(p,'t').map(el=>el.textContent).join('')).join('\n');
      if(content){
        const font=attr(first(run,'latin'),'typeface');
        const item=text(content,x,y,w,h,+attr(run,'sz')/100||28,fill(run,'#202020'),fonts.includes(font)?font:'Arial');
        add({...item,bold:attr(run,'b')==='1',italic:attr(run,'i')==='1',align:({ctr:'center',r:'right'})[attr(first(body,'pPr'),'algn')]||'left'});
      }
    }
    slides.push(slide);
  }
  if(!slides.length)throw Error('No readable slides found. Choose a .pptx file.');
  return slides;
}
