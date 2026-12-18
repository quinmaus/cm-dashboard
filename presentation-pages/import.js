// Reads a PowerPoint (.pptx) file into slides for the editor.
// It follows the slide, layout and master chain the way PowerPoint does, so theme colors,
// fonts, backgrounds, placeholder positions and text styles come through.
import {unzipSync,strFromU8} from 'fflate';
import {uid} from './deck.js';
import {sfnt,install} from './embedded-fonts.js';
import {known,textBox,evaluate} from './geometry.js';

const EMU=12700;
const kids=(n,name)=>n?[...n.children].filter(c=>!name||c.localName===name):[];
const kid=(n,name)=>n?[...n.children].find(c=>c.localName===name):undefined;
const at=(n,...names)=>names.reduce((a,name)=>kid(a,name),n);
const deep=(n,name)=>n?[...n.getElementsByTagNameNS('*',name)]:[];
const attr=(n,k)=>n?.getAttribute?.(k)??null;
const num=(n,k,d=null)=>{const v=attr(n,k);return v==null||v===''||isNaN(+v)?d:+v};
const rid=(n,k='embed')=>n?(n.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships',k)||attr(n,'r:'+k)):null;
const on=v=>v==='1'||v==='true'||v==='on';

// Colors
const hex2=v=>Math.round(Math.max(0,Math.min(255,v))).toString(16).padStart(2,'0');
const toHex=([r,g,b])=>'#'+hex2(r)+hex2(g)+hex2(b);
const fromHex=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
const lin=c=>{c/=255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4};
const gam=c=>255*(c<=.0031308?c*12.92:1.055*c**(1/2.4)-.055);
function toHsl([r,g,b]){
  r/=255;g/=255;b/=255;const max=Math.max(r,g,b),min=Math.min(r,g,b),l=(max+min)/2;
  if(max===min)return [0,0,l];
  const d=max-min,s=l>.5?d/(2-max-min):d/(max+min);
  const h=max===r?(g-b)/d+(g<b?6:0):max===g?(b-r)/d+2:(r-g)/d+4;
  return [h*60,s,l];
}
function fromHsl([h,s,l]){
  h=((h%360)+360)%360;s=Math.max(0,Math.min(1,s));l=Math.max(0,Math.min(1,l));
  const c=(1-Math.abs(2*l-1))*s,x=c*(1-Math.abs(h/60%2-1)),m=l-c/2;
  const [r,g,b]=h<60?[c,x,0]:h<120?[x,c,0]:h<180?[0,c,x]:h<240?[0,x,c]:h<300?[x,0,c]:[c,0,x];
  return [(r+m)*255,(g+m)*255,(b+m)*255];
}
let probe;
function named(name){
  probe??=document.createElement('canvas').getContext('2d');
  const css=String(name).replace(/^dk/,'dark').replace(/^lt/,'light').replace(/^med/,'medium').toLowerCase();
  probe.fillStyle='#010203';probe.fillStyle=css;
  return probe.fillStyle==='#010203'?'#000000':probe.fillStyle;
}
const SYS={windowText:'#000000',window:'#ffffff',btnFace:'#f0f0f0',highlight:'#0078d7',highlightText:'#ffffff',grayText:'#6d6d6d',menuText:'#000000',btnText:'#000000'};

export class Package{
  constructor(bytes){
    let size=0;
    const head=new Uint8Array(bytes.slice?bytes.slice(0,8):bytes);
    if(head[0]===0xd0&&head[1]===0xcf)throw Error('This is an older PowerPoint (.ppt) file. Open it in PowerPoint or Google Slides and save it as .pptx first.');
    if(head[0]!==0x50||head[1]!==0x4b)throw Error('This file is not a PowerPoint (.pptx) presentation.');
    this.files=unzipSafe(new Uint8Array(bytes),{filter:f=>{
      if(/\.(mp4|m4v|mov|wmv|avi|mpg|mpeg|mp3|wav|m4a|wma|bin|xlsx|xlsm|docx|ole)$/i.test(f.name))return false;
      size+=f.originalSize;if(size>150000000)throw Error('Choose a smaller presentation.');
      return true;
    }});
    this.cache=new Map();
  }
  xml(path){
    if(!this.cache.has(path)){
      const f=this.files[path];
      this.cache.set(path,f?new DOMParser().parseFromString(strFromU8(f),'application/xml'):null);
    }
    return this.cache.get(path);
  }
  rels(path){
    const dir=path.split('/').slice(0,-1).join('/'),name=path.split('/').pop();
    const doc=this.xml(dir+'/_rels/'+name+'.rels'),out={};
    for(const r of deep(doc,'Relationship')){
      const target=attr(r,'Target')||'';
      out[attr(r,'Id')]={type:attr(r,'Type')||'',external:attr(r,'TargetMode')==='External',path:attr(r,'TargetMode')==='External'?target:resolve(dir,target)};
    }
    return out;
  }
}
function unzipSafe(...args){
  try{return unzipSync(...args)}
  catch(e){if(/smaller/.test(e.message))throw e;throw Error('This presentation file is damaged or incomplete. Try saving it again from PowerPoint.')}
}
function resolve(dir,target){
  const parts=(target.startsWith('/')?target.slice(1):dir+'/'+target).split('/'),out=[];
  for(const p of parts){if(p==='..')out.pop();else if(p&&p!=='.')out.push(p)}
  return out.join('/');
}

class Theme{
  constructor(doc){
    this.colors={};
    for(const c of kids(at(deep(doc,'themeElements')[0],'clrScheme'))){
      const v=kid(c,'srgbClr')?attr(kid(c,'srgbClr'),'val'):attr(kid(c,'sysClr'),'lastClr')||SYS[attr(kid(c,'sysClr'),'val')]?.slice(1);
      this.colors[c.localName]='#'+(v||'000000').toLowerCase();
    }
    const fonts=deep(doc,'fontScheme')[0];
    this.major=attr(at(fonts,'majorFont','latin'),'typeface')||'Calibri Light';
    this.minor=attr(at(fonts,'minorFont','latin'),'typeface')||'Calibri';
    const fmt=deep(doc,'fmtScheme')[0];
    this.fills=kids(kid(fmt,'fillStyleLst'));this.bgFills=kids(kid(fmt,'bgFillStyleLst'));
    this.lines=kids(kid(fmt,'lnStyleLst'));this.effects=kids(kid(fmt,'effectStyleLst'));
  }
}

// One part of the chain: a slide, layout or master, with its relationships.
class Part{
  constructor(pkg,path){
    this.pkg=pkg;this.path=path;this.doc=pkg.xml(path);this.rels=pkg.rels(path);
    this.root=this.doc?.documentElement;this.tree=at(this.root,'cSld','spTree');
  }
  rel(id){return this.rels[id]}
  find(type){return Object.values(this.rels).find(r=>r.type.endsWith('/'+type))?.path}
  placeholders(){
    const out=[];
    const walk=n=>{for(const c of kids(n)){const ph=at(c,'nvSpPr','nvPr','ph')||at(c,'nvPicPr','nvPr','ph')||at(c,'nvGraphicFramePr','nvPr','ph');if(ph)out.push({node:c,type:attr(ph,'type')||'obj',idx:attr(ph,'idx'),hasIdx:ph.hasAttribute('idx')});if(c.localName==='grpSp')walk(c)}};
    walk(this.tree);return out;
  }
}
const masterType=t=>({ctrTitle:'title',subTitle:'body',obj:'body',chart:'body',tbl:'body',clipArt:'body',dgm:'body',media:'body',pic:'body'})[t]||t;
function match(list,type,idx,loose){
  if(!list)return null;
  if(idx!=null){
    const both=list.find(p=>p.idx===idx&&p.type===type);if(both)return both.node;
    const same=list.find(p=>p.idx===idx);if(same&&(!loose||same.type===type||masterType(same.type)===masterType(type)))return same.node;
  }
  const t=list.find(p=>p.type===type);if(t)return t.node;
  if(loose)return list.find(p=>p.type===masterType(type))?.node||null;
  return list.find(p=>masterType(p.type)===masterType(type)&&type!=='obj')?.node||null;
}

// Settings for one slide: theme, color map and its layout and master.
class Context{
  constructor(reader,slide,layout,master){
    Object.assign(this,{reader,slide,layout,master});
    this.theme=reader.theme(master);
    const map=at(master.root,'clrMap');
    this.map={};for(const a of map?.attributes||[])this.map[a.localName]=a.value;
    for(const part of [layout,slide]){
      const o=at(part?.root,'clrMapOvr','overrideClrMapping');
      if(o)for(const a of o.attributes)this.map[a.localName]=a.value;
    }
    this.k=reader.k;
    this.layoutPh=layout?.placeholders()||[];this.masterPh=master?.placeholders()||[];
  }
  scheme(name){
    const n=this.map[name]||name;
    return this.theme.colors[n]||this.theme.colors[name]||'#000000';
  }
  // Reads a color element such as srgbClr or schemeClr with its modifiers.
  color(node,ph){
    if(!node)return null;
    let c=null;const n=node.localName;
    if(n==='srgbClr')c=/^[\da-f]{6}$/i.test(attr(node,'val'))?'#'+attr(node,'val').toLowerCase():'#000000';
    else if(n==='schemeClr')c=attr(node,'val')==='phClr'?(ph?.hex||'#000000'):this.scheme(attr(node,'val'));
    else if(n==='sysClr')c=attr(node,'lastClr')?'#'+attr(node,'lastClr'):SYS[attr(node,'val')]||'#000000';
    else if(n==='prstClr')c=named(attr(node,'val'));
    else if(n==='scrgbClr')c=toHex(['r','g','b'].map(k=>gam(num(node,k,0)/100000)));
    else if(n==='hslClr')c=toHex(fromHsl([num(node,'hue',0)/60000,num(node,'sat',0)/100000,num(node,'lum',0)/100000]));
    else return null;
    let alpha=n==='schemeClr'&&attr(node,'val')==='phClr'?ph?.alpha??1:1,rgb=fromHex(c);
    for(const m of kids(node)){
      const v=num(m,'val',0)/100000;
      switch(m.localName){
        case 'alpha':alpha=v;break;
        case 'alphaMod':alpha*=v;break;
        case 'alphaOff':alpha+=v;break;
        case 'lumMod':{const h=toHsl(rgb);h[2]*=v;rgb=fromHsl(h);break}
        case 'lumOff':{const h=toHsl(rgb);h[2]+=v;rgb=fromHsl(h);break}
        case 'satMod':{const h=toHsl(rgb);h[1]*=v;rgb=fromHsl(h);break}
        case 'satOff':{const h=toHsl(rgb);h[1]+=v;rgb=fromHsl(h);break}
        case 'sat':{const h=toHsl(rgb);h[1]=v;rgb=fromHsl(h);break}
        case 'lum':{const h=toHsl(rgb);h[2]=v;rgb=fromHsl(h);break}
        case 'hue':{const h=toHsl(rgb);h[0]=num(m,'val',0)/60000;rgb=fromHsl(h);break}
        case 'hueOff':{const h=toHsl(rgb);h[0]+=num(m,'val',0)/60000;rgb=fromHsl(h);break}
        case 'hueMod':{const h=toHsl(rgb);h[0]*=v;rgb=fromHsl(h);break}
        case 'tint':rgb=rgb.map(x=>gam(1-(1-lin(x))*v));break;
        case 'shade':rgb=rgb.map(x=>gam(lin(x)*v));break;
        case 'comp':{const h=toHsl(rgb);h[0]+=180;rgb=fromHsl(h);break}
        case 'inv':rgb=rgb.map(x=>255-x);break;
        case 'gray':{const g=rgb[0]*.3+rgb[1]*.59+rgb[2]*.11;rgb=[g,g,g];break}
        case 'red':rgb[0]=v*255;break;case 'green':rgb[1]=v*255;break;case 'blue':rgb[2]=v*255;break;
        case 'redMod':rgb[0]*=v;break;case 'greenMod':rgb[1]*=v;break;case 'blueMod':rgb[2]*=v;break;
      }
    }
    return {hex:toHex(rgb),alpha:Math.max(0,Math.min(1,alpha))};
  }
  colorIn(node,ph){for(const c of kids(node)){const r=this.color(c,ph);if(r)return r}return null}
  // Reads a fill (solidFill, gradFill, blipFill, pattFill, noFill, grpFill) found among the children.
  fill(node,ph,part){
    for(const f of kids(node)){
      switch(f.localName){
        case 'noFill':return {type:'none'};
        case 'solidFill':{const c=this.colorIn(f,ph)||{hex:'#000000',alpha:1};return {type:'solid',...c}}
        case 'gradFill':{
          const stops=kids(kid(f,'gsLst'),'gs').map(g=>{const c=this.colorIn(g,ph)||{hex:'#000000',alpha:1};return [num(g,'pos',0)/100000,c.hex,+c.alpha.toFixed(3)]}).sort((a,b)=>a[0]-b[0]);
          if(!stops.length)return {type:'none'};
          const lin=kid(f,'lin'),path=kid(f,'path');
          const out={type:'grad',stops,angle:lin?num(lin,'ang',0)/60000:90,radial:!!path&&attr(path,'path')!=='shape'?attr(path,'path'):path?'circle':null};
          // The focus of a radial gradient, as fractions of the box.
          const ftr=kid(path,'fillToRect');
          if(ftr){const fx=(num(ftr,'l',0)+100000-num(ftr,'r',0))/200000,fy=(num(ftr,'t',0)+100000-num(ftr,'b',0))/200000;if(Math.abs(fx-.5)>.01||Math.abs(fy-.5)>.01)out.focus=[+fx.toFixed(3),+fy.toFixed(3)]}
          return out;
        }
        case 'pattFill':{const c=this.colorIn(kid(f,'fgClr'),ph)||{hex:'#000000',alpha:1},b=this.colorIn(kid(f,'bgClr'),ph)||{hex:'#ffffff',alpha:1};return {type:'solid',hex:mix(c.hex,b.hex,.5),alpha:c.alpha}}
        case 'blipFill':return {type:'image',node:f,part:part||this.slide,ph};
        case 'grpFill':return {type:'group'};
      }
    }
    return null;
  }
  // Theme fill style by index, used by fillRef and bgRef.
  styleFill(idx,ph){
    if(!idx)return {type:'none'};
    const list=idx>=1000?this.theme.bgFills:this.theme.fills,node=list[(idx>=1000?idx-1000:idx)-1];
    if(!node)return null;
    const wrap={children:[node]};
    return this.fill(wrap,ph,this.theme.part||this.master);
  }
  line(ln,ph){
    if(!ln)return null;
    const fill=this.fill(ln,ph);
    const out={};
    if(ln.hasAttribute('w'))out.width=num(ln,'w')/EMU*this.k;
    if(fill)out.fill=fill;
    const dash=attr(kid(ln,'prstDash'),'val');if(dash)out.dash=dash;
    for(const end of ['headEnd','tailEnd']){
      const e=kid(ln,end);
      if(e&&attr(e,'type')&&attr(e,'type')!=='none')out[end==='headEnd'?'head':'tail']={type:attr(e,'type'),w:attr(e,'w')||'med',len:attr(e,'len')||'med'};
      else if(e)out[end==='headEnd'?'head':'tail']=null;
    }
    if(attr(ln,'cap'))out.cap=attr(ln,'cap');
    return out;
  }
  styleLine(ref){
    if(!ref)return null;
    const idx=num(ref,'idx',0);if(!idx)return null;
    const node=this.theme.lines[idx-1];if(!node)return null;
    return this.line(node,this.colorIn(ref));
  }
}
const mix=(a,b,t)=>toHex(fromHex(a).map((v,i)=>v*(1-t)+fromHex(b)[i]*t));

// Converts a fill to the item fields used by the editor.
function solid(fill){return fill?.type==='solid'?fill:fill?.type==='grad'?{hex:fill.stops[0][1],alpha:fill.stops[0][2]}:null}

class Reader{
  constructor(bytes){
    this.pkg=new Package(bytes);
    const rels=this.pkg.rels('_rels/.rels');
    this.main=Object.values(rels).find(r=>r.type.endsWith('/officeDocument'))?.path||'ppt/presentation.xml';
    this.pres=new Part(this.pkg,this.main);
    const size=at(this.pres.root,'sldSz');
    this.cx=num(size,'cx',12192000);this.cy=num(size,'cy',6858000);
    this.k=Math.min(960/(this.cx/EMU),540/(this.cy/EMU));
    this.ox=(960-this.cx/EMU*this.k)/2;this.oy=(540-this.cy/EMU*this.k)/2;
    this.parts=new Map();this.themes=new Map();this.images=new Map();this.average=new Map();
    this.report={slides:0,hidden:0,charts:0,tables:0,diagrams:0,groups:0,skipped:new Map(),media:0,animations:0,equations:0};
    this.defaults=at(this.pres.root,'defaultTextStyle');
  }
  part(path){if(!path)return null;if(!this.parts.has(path))this.parts.set(path,new Part(this.pkg,path));return this.parts.get(path)}
  theme(master){
    const path=master?.find('theme');
    if(!this.themes.has(path)){const t=new Theme(this.pkg.xml(path));t.part=this.part(path);this.themes.set(path,t)}
    return this.themes.get(path);
  }
  skip(what){this.report.skipped.set(what,(this.report.skipped.get(what)||0)+1)}
  tableStyles(){
    if(this.styles!==undefined)return this.styles;
    const path=Object.values(this.pres.rels).find(r=>r.type.endsWith('/tableStyles'))?.path;
    const doc=this.pkg.xml(path);this.styles={};
    for(const s of deep(doc,'tblStyle'))this.styles[attr(s,'styleId')]=s;
    this.styles.def=attr(doc?.documentElement,'def');
    return this.styles;
  }
}

// Text style chain: the level settings from each source, lowest priority first.
function levelStyles(list,lvl){
  if(!list)return [];
  return [kid(list,'defPPr'),kid(list,'lvl'+(lvl+1)+'pPr')].filter(Boolean);
}
function chainFor(ctx,ph,shapeChain,lvl){
  // shapeChain: lstStyle elements from master placeholder, layout placeholder and the shape itself.
  const out=[];
  if(ph){
    const t=ph.type,ts=at(ctx.master.root,'txStyles');
    const style=['title','ctrTitle'].includes(t)?kid(ts,'titleStyle'):['dt','ftr','sldNum','hdr'].includes(t)?kid(ts,'otherStyle'):kid(ts,'bodyStyle');
    out.push(...levelStyles(style,lvl));
  }else{
    out.push(...levelStyles(ctx.reader.defaults,lvl));
  }
  for(const l of shapeChain)out.push(...levelStyles(l,lvl));
  return out;
}
const fontName=(ctx,f)=>!f?null:f==='+mj-lt'||f==='+mj-ea'||f==='+mj-cs'?ctx.theme.major:f.startsWith('+')?ctx.theme.minor:f;

function runStyle(ctx,nodes,base){
  // Applies run property elements (defRPr or rPr) in order.
  const st={...base};
  for(const r of nodes){
    if(!r)continue;
    if(r.hasAttribute('sz'))st.sz=num(r,'sz')/100*ctx.k;
    if(r.hasAttribute('b'))st.b=on(attr(r,'b'));
    if(r.hasAttribute('i'))st.i=on(attr(r,'i'));
    if(r.hasAttribute('u'))st.u=attr(r,'u')==='none'?0:attr(r,'u').startsWith('dbl')?'dbl':1;
    if(r.hasAttribute('strike'))st.s=attr(r,'strike')!=='noStrike'?1:0;
    if(r.hasAttribute('baseline'))st.base=num(r,'baseline')/1000;
    if(r.hasAttribute('cap'))st.caps=attr(r,'cap')==='none'?0:attr(r,'cap');
    if(r.hasAttribute('spc'))st.sp=num(r,'spc')/100*ctx.k;
    const fill=ctx.fill(r);
    if(fill?.type==='solid'||fill?.type==='grad'){const c=solid(fill);st.c=c.hex;st.a=c.alpha<1?c.alpha:undefined}
    else if(fill?.type==='none')st.a=0;
    const latin=attr(kid(r,'latin'),'typeface');
    if(latin)st.f=fontName(ctx,latin);
    const hl=ctx.colorIn(kid(r,'highlight'));if(hl)st.hl=hl.hex;
    if(kid(r,'hlinkClick')&&!fill){st.c=ctx.scheme('hlink');st.u=st.u??1}
  }
  return st;
}
function paraStyle(ctx,nodes){
  const p={};let bu=null,buc=null,bsz=null,bf=null;
  for(const n of nodes){
    if(n.hasAttribute('algn'))p.al=({ctr:'center',r:'right',just:'justify',dist:'justify',justLow:'justify',thaiDist:'justify'})[attr(n,'algn')]||'left';
    if(n.hasAttribute('marL'))p.ml=num(n,'marL')/EMU*ctx.k;
    if(n.hasAttribute('indent'))p.ind=num(n,'indent')/EMU*ctx.k;
    const ln=kid(n,'lnSpc');
    if(ln){const pct=num(kid(ln,'spcPct'),'val'),pts=num(kid(ln,'spcPts'),'val');if(pct!=null){p.ls=pct/100000;delete p.lp}if(pts!=null){p.lp=pts/100*ctx.k;delete p.ls}}
    for(const [tag,key] of [['spcBef','sb'],['spcAft','sa']]){
      const s=kid(n,tag);if(!s)continue;
      const pct=num(kid(s,'spcPct'),'val'),pts=num(kid(s,'spcPts'),'val');
      if(pts!=null){p[key]=pts/100*ctx.k;delete p[key+'p']}
      if(pct!=null){p[key+'p']=pct/100000;delete p[key]}
    }
    if(kid(n,'buNone'))bu=null;
    if(kid(n,'buChar'))bu={ch:attr(kid(n,'buChar'),'char')};
    if(kid(n,'buAutoNum'))bu={auto:attr(kid(n,'buAutoNum'),'type')||'arabicPeriod',start:num(kid(n,'buAutoNum'),'startAt',1)};
    if(kid(n,'buBlip'))bu={ch:'•'};
    if(kid(n,'buClr'))buc=ctx.colorIn(kid(n,'buClr'))?.hex;
    if(kid(n,'buClrTx'))buc=null;
    if(kid(n,'buSzPct'))bsz=num(kid(n,'buSzPct'),'val')/100000;
    if(kid(n,'buSzTx'))bsz=null;
    if(kid(n,'buFont'))bf=attr(kid(n,'buFont'),'typeface');
    if(kid(n,'buFontTx'))bf=null;
  }
  if(bu){
    if(buc)bu.c=buc;if(bsz)bu.sz=bsz;
    if(bf){
      bu.f=fontName(ctx,bf);
      // Symbol fonts: map the common private use characters to Unicode.
      if(bu.ch&&/wingdings|symbol|webdings/i.test(bf)){bu.ch=({'§':'■','Ø':'➢','ü':'✓','q':'❑','v':'❖','n':'■','l':'●','o':'○','à':'➔','è':'➜','Ü':'➢','':'•','':'•'})[bu.ch]||'•';delete bu.f}
    }
    p.bu=bu;
  }
  return p;
}

// Builds a text item's fields from a txBody, following the inheritance chain.
function readText(ctx,body,chain,ph,fontRef){
  const paras=[],runs=[];let text='';
  const lvlCache=new Map();
  const levels=lvl=>{
    if(!lvlCache.has(lvl)){
      const list=chainFor(ctx,ph,chain,lvl),own=chain.flatMap(l=>levelStyles(l,lvl));
      let base={c:'#000000',sz:18*ctx.k,f:ctx.theme.minor};
      if(ph&&['title','ctrTitle'].includes(ph.type))base.f=ctx.theme.major;
      // The presentation or master defaults come first, then the shape style's font, then the shape's own list styles.
      let run=runStyle(ctx,list.filter(n=>!own.includes(n)).map(n=>kid(n,'defRPr')),base);
      if(fontRef){if(fontRef.color)run.c=fontRef.color;if(fontRef.font)run.f=fontRef.font}
      run=runStyle(ctx,own.map(n=>kid(n,'defRPr')),run);
      lvlCache.set(lvl,{run,para:paraStyle(ctx,list)});
    }
    return lvlCache.get(lvl);
  };
  const ps=kids(body,'p');
  ps.forEach((p,i)=>{
    const pPr=kid(p,'pPr'),lvl=num(pPr,'lvl',0),{run,para}=levels(lvl);
    const props={...para,...paraStyle(ctx,pPr?[pPr]:[])};
    if(lvl)props.lvl=lvl;
    // Without a margin from any style, each level indents by half an inch.
    if(lvl&&props.ml==null)props.ml=lvl*457200/EMU*ctx.k;
    if(pPr&&kid(pPr,'buNone'))delete props.bu;
    const pRun=runStyle(ctx,[kid(pPr,'defRPr')],run);
    if(i){text+='\n';runs.push([1,runStyle(ctx,[kid(ps[i-1],'endParaRPr')],levels(num(kid(ps[i-1],'pPr'),'lvl',0)).run)])}
    let soft=false;
    for(const r of kids(p)){
      const name=r.localName;
      if(name==='r'||name==='fld'){
        let t=at(r,'t')?.textContent??'';
        if(name==='fld'&&attr(r,'type')==='slidenum'&&ctx.number)t=String(ctx.number);
        t=t.replace(/[\r\n\v]/g,' ');
        if(!t)continue;
        text+=t;runs.push([t.length,runStyle(ctx,[kid(r,'rPr')],pRun)]);
      }else if(name==='br'){
        // A line break inside a paragraph becomes a new paragraph without its bullet.
        text+='\n';runs.push([1,runStyle(ctx,[kid(r,'rPr')],pRun)]);
        paras.push(soft?{...props,bu:undefined,sb:0,sbp:undefined}:{...props,sa:0,sap:undefined});soft=true;
      }else if(name==='m'||name==='oMathPara'||name==='oMath')ctx.reader.report.equations++;
    }
    const end=soft?{...props,bu:undefined,sb:0,sbp:undefined}:props;
    for(const k of Object.keys(end))if(end[k]===undefined)delete end[k];
    paras.push(end);
    if(!kids(p).some(r=>r.localName==='r'||r.localName==='fld')&&!soft){
      // Empty paragraph: its size comes from endParaRPr.
      runs.push([0,runStyle(ctx,[kid(p,'endParaRPr')],pRun)]);
    }
  });
  // Merges neighbouring runs with the same style.
  const merged=[];
  for(const [len,st] of runs){
    for(const k of Object.keys(st))if(st[k]===undefined||st[k]===0||st[k]===false)delete st[k];
    const last=merged.at(-1);
    if(last&&JSON.stringify(last[1])===JSON.stringify(st))last[0]+=len;
    else if(len||!merged.length||!last[0])merged.push([len,st]);
    else merged.push([len,st]);
  }
  return {text,runs:merged.filter((r,i)=>r[0]||i===merged.length-1||!merged.length),paras};
}

// 2D transform helpers: [a,b,c,d,e,f] maps (x,y) to (a*x+c*y+e, b*x+d*y+f).
const mul=(m,n)=>[m[0]*n[0]+m[2]*n[1],m[1]*n[0]+m[3]*n[1],m[0]*n[2]+m[2]*n[3],m[1]*n[2]+m[3]*n[3],m[0]*n[4]+m[2]*n[5]+m[4],m[1]*n[4]+m[3]*n[5]+m[5]];
const apply=(m,x,y)=>[m[0]*x+m[2]*y+m[4],m[1]*x+m[3]*y+m[5]];
const rotate=(deg,cx,cy)=>{const r=deg*Math.PI/180,c=Math.cos(r),s=Math.sin(r);return mul(mul([1,0,0,1,cx,cy],[c,s,-s,c,0,0]),[1,0,0,1,-cx,-cy])};
const flip=(h,v,cx,cy)=>mul(mul([1,0,0,1,cx,cy],[h?-1:1,0,0,v?-1:1,0,0]),[1,0,0,1,-cx,-cy]);

// Places a box given in the parent's EMU space onto the slide.
function place(m,xfrm,fallback){
  const off=kid(xfrm,'off'),ext=kid(xfrm,'ext');
  const x=num(off,'x',fallback?.x??0),y=num(off,'y',fallback?.y??0),w=num(ext,'cx',fallback?.w??0),h=num(ext,'cy',fallback?.h??0);
  const rot=num(xfrm,'rot',fallback?.rot??0)/60000,fh=xfrm?on(attr(xfrm,'flipH')):!!fallback?.fh,fv=xfrm?on(attr(xfrm,'flipV')):!!fallback?.fv;
  const [cx,cy]=apply(m,x+w/2,y+h/2);
  let det=m[0]*m[3]-m[1]*m[2],a=m[0],b=m[1];
  const sx=Math.hypot(m[0],m[1]),sy=Math.hypot(m[2],m[3]);
  let flipH=fh,angle;
  if(det<0){a=-a;b=-b;flipH=!flipH;angle=Math.atan2(b,a)*180/Math.PI-rot}
  else angle=Math.atan2(b,a)*180/Math.PI+rot;
  angle=((angle%360)+360)%360;
  if(Math.abs(angle-Math.round(angle))<.01)angle=Math.round(angle);
  return {x:cx-w*sx/2,y:cy-h*sy/2,w:w*sx,h:h*sy,rot:angle,flipH,flipV:fv,raw:{x,y,w,h,rot:rot*60000,fh,fv}};
}
function rawBox(xfrm){
  if(!xfrm||!kid(xfrm,'off'))return null;
  const off=kid(xfrm,'off'),ext=kid(xfrm,'ext');
  return {x:num(off,'x',0),y:num(off,'y',0),w:num(ext,'cx',0),h:num(ext,'cy',0),rot:num(xfrm,'rot',0),fh:on(attr(xfrm,'flipH')),fv:on(attr(xfrm,'flipV'))};
}

// Image handling: decodes, crops and stores pictures as data URLs.
// A box is bold or italic as a whole only when all of its text is; otherwise runs say so themselves.
const every=(t,k)=>{let at=0,seen=false;for(const [len,st] of t.runs||[]){const piece=t.text.slice(at,at+len);at+=len;if(!piece.trim())continue;seen=true;if(!st[k])return false}return seen||!!t.runs?.[0]?.[1]?.[k]};
// Older Office pictures (EMF/WMF, often pasted Excel ranges or Visio drawings) are drawn with
// emf-converter, which is only loaded when a deck contains one.
async function metafile(bytes){
  const {convertMetafileToDataUrl}=await import('emf-converter');
  const url=await convertMetafileToDataUrl(bytes,{maxWidth:2048,maxHeight:2048});
  if(!url)throw new Error('metafile');
  const img=new Image();img.src=url;await img.decode();return img;
}
async function decode(bytes,path){
  if(/\.(emf|wmf|emz|wmz)$/i.test(path))return metafile(bytes);
  const type=/\.svg$/i.test(path)?'image/svg+xml':/\.png$/i.test(path)?'image/png':/\.gif$/i.test(path)?'image/gif':/\.bmp$/i.test(path)?'image/bmp':/\.webp$/i.test(path)?'image/webp':'image/jpeg';
  const blob=new Blob([bytes],{type});
  if(type==='image/svg+xml'){
    const url=URL.createObjectURL(blob);
    try{const img=new Image();img.src=url;await img.decode();return img}finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}
  }
  return createImageBitmap(blob);
}
async function picture(reader,part,blip,opts={}){
  const id=rid(blip,'embed')||rid(blip,'link');
  let path=part.rel(id)?.path;
  // Prefer an SVG version when one is attached.
  const svg=deep(blip,'svgBlip')[0];
  const svgPath=svg&&part.rel(rid(svg,'embed'))?.path;
  if(!path||!reader.pkg.files[path]){
    if(svgPath&&reader.pkg.files[svgPath])path=svgPath;
    else{if(path)reader.skip('linked picture');return null}
  }
  const ext=(path.split('.').pop()||'').toLowerCase();
  if(['emf','wmf','tif','tiff','wdp','jxr','pict'].includes(ext)&&svgPath&&reader.pkg.files[svgPath])path=svgPath;
  return media(reader,path,opts);
}
async function media(reader,path,opts={}){
  const ext=(path.split('.').pop()||'').toLowerCase();
  if(['tif','tiff','wdp','jxr','pict'].includes(ext)){reader.skip(ext.toUpperCase()+' picture');return null}
  const crop=opts.crop||[0,0,0,0];
  const key=[path,crop.join(','),opts.gray,opts.bright,opts.contrast,opts.alpha,opts.duo,opts.clear,Math.round(opts.w||0),Math.round(opts.h||0)].join('|');
  if(!reader.images.has(key))reader.images.set(key,(async()=>{
    let img;
    try{img=await decode(reader.pkg.files[path],path)}catch{reader.skip('unreadable picture');return null}
    const iw=img.width,ih=img.height;
    if(!iw||!ih)return null;
    const sx=iw*crop[0],sy=ih*crop[1],sw=iw*(1-crop[0]-crop[2]),sh=ih*(1-crop[1]-crop[3]);
    // Keep about twice the displayed size, up to 2048 pixels.
    const target=Math.max(64,Math.min(2048,Math.max((opts.w||960)*2,(opts.h||540)*2)));
    const ratio=Math.min(1,target/Math.max(Math.abs(sw),Math.abs(sh)));
    const c=document.createElement('canvas');c.width=Math.max(1,Math.round(Math.abs(sw)*ratio));c.height=Math.max(1,Math.round(Math.abs(sh)*ratio));
    const g=c.getContext('2d');
    const filters=[];
    if(opts.gray)filters.push('grayscale(1)');
    if(opts.bright)filters.push('brightness('+(1+opts.bright)+')');
    if(opts.contrast)filters.push('contrast('+(1+opts.contrast)+')');
    if(filters.length)g.filter=filters.join(' ');
    // Cropping outside the picture (negative values) leaves transparent margins.
    g.drawImage(img,sx,sy,sw,sh,0,0,c.width,c.height);
    img.close?.();
    if(opts.duo||opts.clear){
      // Recolors the picture: duotone maps dark to light between two colors; clrChange makes one color transparent.
      const d=g.getImageData(0,0,c.width,c.height),px=d.data;
      const hx=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
      const [a,b]=opts.duo?opts.duo.map(hx):[],cl=opts.clear&&hx(opts.clear);
      for(let i=0;i<px.length;i+=4){
        if(cl&&Math.abs(px[i]-cl[0])<8&&Math.abs(px[i+1]-cl[1])<8&&Math.abs(px[i+2]-cl[2])<8){px[i+3]=0;continue}
        if(a){const t=(px[i]*.3+px[i+1]*.59+px[i+2]*.11)/255;px[i]=a[0]+(b[0]-a[0])*t;px[i+1]=a[1]+(b[1]-a[1])*t;px[i+2]=a[2]+(b[2]-a[2])*t}
      }
      g.putImageData(d,0,0);
    }
    let opaque=ext==='jpg'||ext==='jpeg';
    if(!opaque){
      const s=document.createElement('canvas');s.width=s.height=48;const sg=s.getContext('2d');sg.drawImage(c,0,0,48,48);
      const d=sg.getImageData(0,0,48,48).data;opaque=true;
      for(let i=3;i<d.length;i+=4)if(d[i]<250){opaque=false;break}
    }
    const png=c.toDataURL('image/png');
    const out=!opaque||png.length<120000?png:c.toDataURL('image/jpeg',.86);
    const one=document.createElement('canvas');one.width=one.height=1;const og=one.getContext('2d');og.drawImage(c,0,0,1,1);
    const [r,gg,bb]=og.getImageData(0,0,1,1).data;reader.average.set(out,'#'+[r,gg,bb].map(v=>v.toString(16).padStart(2,'0')).join(''));
    return out;
  })());
  return reader.images.get(key);
}
function blipOptions(blipFill,box,ctx,ph){
  const blip=kid(blipFill,'blip'),src=kid(blipFill,'srcRect');
  const crop=['l','t','r','b'].map(k=>num(src,k,0)/100000);
  const o={crop,w:box?.w,h:box?.h};
  if(kid(blip,'grayscl'))o.gray=1;
  const duo=kid(blip,'duotone');
  if(duo&&ctx){const cs=kids(duo).map(c=>ctx.color(c,ph)).filter(Boolean);if(cs.length===2)o.duo=[cs[0].hex,cs[1].hex]}
  const change=kid(blip,'clrChange');
  if(change&&ctx){const from=ctx.colorIn(kid(change,'clrFrom')),to=ctx.colorIn(kid(change,'clrTo'));if(from&&to&&to.alpha<.5)o.clear=from.hex}
  const lum=kid(blip,'lum');if(lum){o.bright=num(lum,'bright',0)/100000;o.contrast=num(lum,'contrast',0)/100000}
  const a=kid(blip,'alphaModFix');if(a)o.alpha=num(a,'amt',100000)/100000;
  // Stretch fill rectangle (fillRect) insets, as a crop with negative values.
  const fr=at(blipFill,'stretch','fillRect');
  if(fr)['l','t','r','b'].forEach((k,i)=>{const v=num(fr,k,0)/100000;if(v)o.crop[i]-=v*(1-crop[0]-crop[2]+0)});
  return o;
}

// Converts a fill into item fields for a shape.
async function shapeFill(reader,ctx,fill,o,parentFill){
  if(fill?.type==='group')fill=parentFill;
  if(!fill||fill.type==='none')return false;
  if(fill.type==='solid'){o.fill=fill.hex;if(fill.alpha<1)o.alpha=+fill.alpha.toFixed(3);return true}
  if(fill.type==='grad'){
    o.fill=fill.stops[0][1];o.grad={angle:fill.angle,stops:fill.stops};if(fill.radial)o.grad.radial=fill.radial;if(fill.focus)o.grad.focus=fill.focus;
    return true;
  }
  if(fill.type==='image'){
    const opts=blipOptions(fill.node,o,ctx,fill.ph);
    if(fill.slideCrop){
      // A shape filled with the slide background shows the part of the picture behind it.
      const [bx,by,bw,bh]=[reader.ox,reader.oy,960-2*reader.ox,540-2*reader.oy];
      opts.crop=[(o.x-bx)/bw,(o.y-by)/bh,1-(o.x+o.w-bx)/bw,1-(o.y+o.h-by)/bh];
    }
    const data=await picture(reader,fill.part,kid(fill.node,'blip'),opts);
    if(!data)return false;
    o.image=data;if(opts.alpha!=null&&opts.alpha<1)o.alpha=opts.alpha;
    if(kid(fill.node,'tile'))o.tile=1;
    return true;
  }
  return false;
}

class SlideBuilder{
  constructor(reader,ctx,number){
    this.reader=reader;this.ctx=ctx;this.items=[];this.number=number;ctx.number=number;
  }
  add(o){
    for(const k of Object.keys(o))if(o[k]===undefined||o[k]===null)delete o[k];
    if(!(o.w>=0&&o.h>=0&&isFinite(o.x)&&isFinite(o.y)))return;
    this.items.push(o);
  }
  // Walks a shape tree. part is the slide, layout or master the shapes belong to.
  async tree(node,part,m,opts={}){
    for(const c of kids(node)){
      try{await this.node(c,part,m,opts)}
      catch(e){console.warn('Skipped a shape',e);this.reader.skip('unreadable shape')}
    }
  }
  async node(c,part,m,opts){
    const name=c.localName;
    if(name==='AlternateContent'){
      const choice=kid(c,'Choice'),fallback=kid(c,'Fallback');
      const req=attr(choice,'Requires')||'';
      const use=choice&&/^(p14|a14|p15|v|p159|a16|p16)$/.test(req)&&!deep(choice,'contentPart').length&&!deep(choice,'m').length?choice:fallback||choice;
      if(use)await this.tree(use,part,m,opts);
      return;
    }
    if(name==='sp'||name==='cxnSp')return this.shape(c,part,m,opts);
    if(name==='pic')return this.pic(c,part,m,opts);
    if(name==='grpSp')return this.group(c,part,m,opts);
    if(name==='graphicFrame')return this.frame(c,part,m,opts);
    if(name==='contentPart'){this.reader.skip('ink drawing');return}
  }
  async group(g,part,m,opts){
    const x=at(g,'grpSpPr','xfrm');
    if(!x){await this.tree(g,part,m,opts);return}
    this.reader.report.groups++;
    const off=kid(x,'off'),ext=kid(x,'ext'),co=kid(x,'chOff'),ce=kid(x,'chExt');
    const X=num(off,'x',0),Y=num(off,'y',0),W=num(ext,'cx',0),H=num(ext,'cy',0);
    const cx=num(co,'x',X),cy=num(co,'y',Y),cw=num(ce,'cx',W)||1,ch=num(ce,'cy',H)||1;
    const rot=num(x,'rot',0)/60000,fh=on(attr(x,'flipH')),fv=on(attr(x,'flipV'));
    let t=mul([1,0,0,1,X,Y],[W/cw,0,0,H/ch,0,0]);t=mul(t,[1,0,0,1,-cx,-cy]);
    let around=mul(rotate(rot,X+W/2,Y+H/2),flip(fh,fv,X+W/2,Y+H/2));
    const fill=this.ctx.fill(at(g,'grpSpPr'),null,part);
    const group=opts.group||uid();
    await this.tree(g,part,mul(m,mul(around,t)),{...opts,group,groupFill:fill?.type==='group'?opts.groupFill:fill||opts.groupFill});
  }
  // Finds the layout and master placeholders this shape inherits from.
  inherit(c,part){
    const ph=at(c,'nvSpPr','nvPr','ph')||at(c,'nvPicPr','nvPr','ph')||at(c,'nvGraphicFramePr','nvPr','ph')||at(c,'nvCxnSpPr','nvPr','ph');
    if(!ph)return {ph:null,chain:[]};
    const info={type:attr(ph,'type')||'obj',idx:attr(ph,'idx')};
    const ctx=this.ctx,out={ph:info,chain:[]};
    if(part===ctx.slide){
      out.layout=match(ctx.layoutPh,info.type,info.idx,false);
      const ltype=out.layout?attr(at(out.layout,'nvSpPr','nvPr','ph')||at(out.layout,'nvPicPr','nvPr','ph'),'type')||'obj':info.type;
      out.master=match(ctx.masterPh,masterType(ltype),null,true)||match(ctx.masterPh,masterType(info.type),info.idx,true);
    }else if(part===ctx.layout){
      out.master=match(ctx.masterPh,masterType(info.type),info.idx,true);
    }
    return out;
  }
  async shape(c,part,m,opts){
    const ctx=this.ctx,reader=this.reader;
    const inh=this.inherit(c,part);
    // Empty placeholders are not shown in a slideshow.
    if(inh.ph&&part===ctx.slide&&!deep(kid(c,'txBody'),'t').some(t=>t.textContent.trim()))return;
    const sources=[inh.master,inh.layout,c].filter(Boolean);
    const spPr=n=>kid(n,'spPr');
    // Position: the first one found from the shape up to the master.
    let box=null;for(const s of [c,inh.layout,inh.master]){const b=rawBox(kid(spPr(s),'xfrm'));if(b){box=b;break}}
    if(!box)return;
    const xf=kid(spPr(c),'xfrm');
    const p=place(m,xf&&kid(xf,'off')?xf:null,box);
    // Geometry
    let geom='rect',adj=null,path=null;
    for(const s of sources){
      const g=kid(spPr(s),'prstGeom'),cg=kid(spPr(s),'custGeom');
      if(g){geom=attr(g,'prst')||'rect';adj=readAdj(g);path=null}
      if(cg){path=custom(cg,box);geom='custom'}
    }
    if(geom!=='custom'&&!known(geom))geom='rect';
    // Fill and line: each level (master, layout, slide) applies its style references, then its own settings.
    let fill=null,line=null,style=null;
    for(const s of sources){
      const st=kid(s,'style');
      if(st){
        style=st;
        const fr=kid(st,'fillRef');if(fr)fill=ctx.styleFill(num(fr,'idx',0),ctx.colorIn(fr));
        const sl=ctx.styleLine(kid(st,'lnRef'));if(sl||kid(st,'lnRef'))line=sl;
      }
      const f=attr(s,'useBgFill')==='1'?(ctx.bgFill?.type==='image'?{...ctx.bgFill,slideCrop:true}:ctx.bgFill)||{type:'solid',hex:ctx.scheme('bg1'),alpha:1}:ctx.fill(spPr(s),null,s===c?part:s===inh.layout?ctx.layout:ctx.master);if(f)fill=f;
      const l=kid(spPr(s),'ln');
      if(l){const r=ctx.line(l,line?.fill?.type==='solid'?line.fill:null);line={...(line||{}),...r};if(r.fill)line.fill=r.fill}
    }
    const o={kind:'shape',geom,x:p.x,y:p.y,w:p.w,h:p.h};
    if(adj)o.adj=adj;if(path)o.path=path;
    if(p.rot)o.rot=p.rot;if(p.flipH)o.flipH=true;if(p.flipV)o.flipV=true;
    if(opts.group)o.group=opts.group;if(opts.lock)o.lock=true;
    const filled=await shapeFill(reader,ctx,fill,o,opts.groupFill);
    if(fill?.type==='image'&&o.image){o.kind='image';o.data=o.image;delete o.image;delete o.fill}
    // Open paths (lines, arcs, connectors) have no fill.
    const ln=line&&line.fill&&line.fill.type!=='none'?line:null;
    if(ln){
      const c2=solid(ln.fill);
      o.line={color:c2?.hex||'#000000',width:+(ln.width??.75*ctx.k).toFixed(2)};
      if(c2&&c2.alpha<1)o.line.alpha=+c2.alpha.toFixed(3);
      if(ln.dash&&ln.dash!=='solid')o.line.dash=ln.dash;
      if(ln.head)o.line.head=ln.head;if(ln.tail)o.line.tail=ln.tail;
    }
    const effects=[...sources].reverse().map(s=>kid(spPr(s),'effectLst')).find(Boolean)||(style&&effectRef(ctx,kid(style,'effectRef')));
    const sh=shadow(ctx,effects);if(sh)o.shadow=sh;
    if(filled||o.line){
      if(o.kind==='shape'&&geom==='rect'&&!o.line&&!o.grad&&!o.rot&&!o.alpha&&!o.shadow){o.kind='rect';delete o.geom;delete o.adj}
      else if(o.kind==='shape'&&geom==='ellipse'&&!o.line&&!o.grad&&!o.rot&&!o.alpha&&!o.shadow){o.kind='circle';delete o.geom;delete o.adj}
      if(!o.fill&&o.kind!=='image')o.fill=o.line?.color||'#000000';
      if(!filled&&o.kind!=='image')o.nofill=true;
      this.add(o);
    }
    // Text
    const body=kid(c,'txBody');
    if(!body||(inh.ph&&part!==ctx.slide))return;
    const fontRef=style&&kid(style,'fontRef');
    const fr=fontRef?{color:ctx.colorIn(fontRef)?.hex,font:attr(fontRef,'idx')==='major'?ctx.theme.major:attr(fontRef,'idx')==='minor'?ctx.theme.minor:null}:null;
    const lists=sources.map(s=>at(s,'txBody','lstStyle')).filter(Boolean);
    const t=readText(ctx,body,lists,inh.ph,fr);
    if(!t.text.trim())return;
    if(inh.ph?.type==='sldNum'&&/^\s*(\d+|‹#›|<#>)\s*$/.test(t.text))t.text=t.text.replace(/\d+|‹#›|<#>/,String(this.number)),t.runs=[[t.text.length,t.runs[0]?.[1]||{}]];
    // Body settings: insets, anchor, wrapping and autofit, from the master up.
    const bp={};
    for(const s of sources){
      const b=at(s,'txBody','bodyPr');if(!b)continue;
      for(const a of b.attributes)bp[a.localName]=a.value;
      for(const k of ['normAutofit','spAutoFit','noAutofit'])if(kid(b,k))bp.fit=k;
    }
    const geo=o.kind==='shape'||o.kind==='rect'||o.kind==='circle'?{geom:geom==='custom'?'rect':geom,adj,w:p.w,h:p.h}:{geom:'rect',w:p.w,h:p.h};
    const tb=textBox(geo);
    const ins=['lIns','tIns','rIns','bIns'].map((k,i)=>(bp[k]!=null?+bp[k]:i%2?45720:91440)/EMU*ctx.k);
    const first=t.runs.find(r=>r[0])?.[1]||t.runs[0]?.[1]||{};
    const item={kind:'text',text:t.text,runs:t.runs,paras:t.paras,size:first.sz||18*ctx.k,fill:first.c||'#000000',font:first.f||ctx.theme.minor,bold:every(t,'b'),italic:every(t,'i'),align:t.paras[0]?.al||'left'};
    item.pad=ins.map(v=>+v.toFixed(2));
    item.valign=({ctr:'middle',b:'bottom'})[bp.anchor]||'top';
    if(bp.wrap==='none')item.wrap=false;
    if(bp.fit==='normAutofit')item.fit='shrink';
    let w=tb.w,h=tb.h,dx=tb.x+tb.w/2-p.w/2,dy=tb.y+tb.h/2-p.h/2;
    if(p.flipH)dx=-dx;if(p.flipV)dy=-dy;
    let rot=p.rot||0;
    if(p.flipV)rot=(rot+180)%360;
    const vert=bp.vert;
    if(vert==='vert'||vert==='eaVert'||vert==='wordArtVert'||vert==='mongolianVert'){[w,h]=[h,w];rot=(rot+90)%360}
    else if(vert==='vert270'){[w,h]=[h,w];rot=(rot+270)%360}
    const r=(p.rot||0)*Math.PI/180,cx=p.x+p.w/2+dx*Math.cos(r)-dy*Math.sin(r),cy=p.y+p.h/2+dx*Math.sin(r)+dy*Math.cos(r);
    Object.assign(item,{x:cx-w/2,y:cy-h/2,w,h});
    if(rot)item.rot=rot;
    // Text in a shape moves with it.
    if(filled||o.line){o.group??=uid();item.group=o.group}else if(opts.group)item.group=opts.group;
    if(opts.lock)item.lock=true;
    this.add(item);
  }
  async pic(c,part,m,opts){
    const ctx=this.ctx,inh=this.inherit(c,part);
    let box=rawBox(at(c,'spPr','xfrm'));
    if(!box)for(const s of [inh.layout,inh.master]){box=rawBox(at(s,'spPr','xfrm'));if(box)break}
    if(!box)return;
    const p=place(m,at(c,'spPr','xfrm')&&kid(at(c,'spPr','xfrm'),'off')?at(c,'spPr','xfrm'):null,box);
    const nv=at(c,'nvPicPr','nvPr');
    if(kid(nv,'videoFile')||kid(nv,'audioFile')||deep(nv,'media').length)this.reader.report.media++;
    const bf=kid(c,'blipFill'),opts2=blipOptions(bf,p,ctx);
    const data=await picture(this.reader,part,kid(bf,'blip'),opts2);
    if(!data)return;
    const o={kind:'image',x:p.x,y:p.y,w:p.w,h:p.h,data};
    if(p.rot)o.rot=p.rot;if(p.flipH)o.flipH=true;if(p.flipV)o.flipV=true;
    if(opts2.alpha!=null&&opts2.alpha<1)o.alpha=opts2.alpha;
    // A fill behind a transparent picture.
    const back=solid(ctx.fill(kid(c,'spPr')));if(back){o.fill=back.hex;o.matte=true}
    const g=at(c,'spPr','prstGeom');
    if(g&&attr(g,'prst')!=='rect'&&known(attr(g,'prst'))){o.geom=attr(g,'prst');const a=readAdj(g);if(a)o.adj=a}
    const cg=at(c,'spPr','custGeom');if(cg){o.geom='custom';o.path=custom(cg,box)}
    const ln=at(c,'spPr','ln'),style=kid(c,'style');
    let line=style?ctx.styleLine(kid(style,'lnRef')):null;
    if(ln)line={...(line||{}),...ctx.line(ln)};
    const lf=line?.fill&&line.fill.type!=='none'?solid(line.fill):null;
    if(lf)o.line={color:lf.hex,width:+(line.width??.75*ctx.k).toFixed(2),...(line.dash&&line.dash!=='solid'?{dash:line.dash}:{})};
    const sh=shadow(ctx,at(c,'spPr','effectLst'));if(sh)o.shadow=sh;
    if(opts.group)o.group=opts.group;if(opts.lock)o.lock=true;
    this.add(o);
  }
  async frame(c,part,m,opts){
    const xf=kid(c,'xfrm'),box=rawBox(xf);
    const data=at(c,'graphic','graphicData'),uri=attr(data,'uri')||'';
    if(!box)return;
    const p=place(m,xf,box);
    if(uri.endsWith('/table'))return this.table(kid(data,'tbl'),p,part,opts);
    if(uri.endsWith('/chart')){
      const ref=kid(data,'chart'),path=part.rel(rid(ref,'id'))?.path;
      const doc=this.reader.pkg.xml(path);
      if(!doc){this.reader.skip('chart');return}
      const {renderChart}=await import('./chart.js');
      const img=await renderChart(doc,this.ctx,p.w,p.h).catch(e=>{console.warn(e);return null});
      if(!img){this.reader.skip('chart');return}
      this.reader.report.charts++;
      this.add({kind:'image',x:p.x,y:p.y,w:p.w,h:p.h,data:img,chart:true,group:opts.group,lock:opts.lock||undefined});
      return;
    }
    if(uri.endsWith('/diagram')){
      // SmartArt: PowerPoint saves a drawn copy of the diagram, which reads like normal shapes.
      const ids=kid(data,'relIds'),dm=part.rel(rid(ids,'dm'))?.path;
      let drawing=null;
      const dataDoc=this.reader.pkg.xml(dm);
      const ext=deep(dataDoc,'dataModelExt')[0];
      if(ext&&attr(ext,'relId'))drawing=part.rel(attr(ext,'relId'))?.path;
      if(!drawing){const all=Object.values(part.rels).filter(r=>r.type.endsWith('/diagramDrawing'));if(all.length===1)drawing=all[0].path}
      const doc=this.reader.pkg.xml(drawing);
      if(!doc){this.reader.skip('SmartArt graphic');return}
      this.reader.report.diagrams++;
      const dpart=this.reader.part(drawing);
      const tree=deep(doc,'spTree')[0];
      const t=mul(m,[1,0,0,1,box.x,box.y]);
      const group=opts.group||uid();
      // Diagram shapes use dsp:txXfrm for their text box.
      for(const sp of kids(tree)){
        try{await this.diagramShape(sp,dpart,t,{...opts,group})}catch(e){console.warn(e)}
      }
      return;
    }
    if(uri.endsWith('/ole')||deep(data,'oleObj').length){
      const pic=deep(data,'pic')[0];
      let d=null;
      if(pic)d=await picture(this.reader,part,deep(pic,'blip')[0],{w:p.w,h:p.h});
      else{
        // Older files keep the preview picture in a VML drawing.
        const spid=attr(deep(data,'oleObj')[0],'spid'),vml=part.find('vmlDrawing');
        const doc=spid&&this.reader.pkg.xml(vml);
        const shape=doc&&[...doc.getElementsByTagName('*')].find(n=>n.localName==='shape'&&(attr(n,'id')===spid||attr(n,'o:spid')===spid));
        const img=shape&&[...shape.getElementsByTagName('*')].find(n=>n.localName==='imagedata');
        const rel=img&&this.reader.pkg.rels(vml)[attr(img,'o:relid')||attr(img,'r:id')];
        if(rel?.path&&this.reader.pkg.files[rel.path]){d=await media(this.reader,rel.path,{w:p.w,h:p.h});if(!d)return}
      }
      if(d){this.add({kind:'image',x:p.x,y:p.y,w:p.w,h:p.h,data:d,group:opts.group});return}
      this.reader.skip('embedded object');return;
    }
    this.reader.skip(uri.includes('chartex')?'chart':uri.includes('model3d')?'3D model':'unsupported object');
  }
  async diagramShape(sp,part,m,opts){
    if(sp.localName==='grpSp'){for(const c of kids(sp))if(['sp','grpSp'].includes(c.localName))await this.diagramShape(c,part,m,opts);return}
    if(sp.localName!=='sp')return;
    const before=this.items.length;
    const tx=kid(sp,'txXfrm');
    await this.shape(sp,part,m,{...opts});
    // Moves the text to the diagram's text box.
    if(tx){
      const text=this.items.slice(before).find(i=>i.kind==='text');
      if(text){
        const q=place(m,tx,rawBox(tx));
        const r=text.rot||0;
        Object.assign(text,{x:q.x,y:q.y,w:q.w,h:q.h});
        if(q.rot)text.rot=q.rot;else if(!r)delete text.rot;
      }
    }
  }
  async table(tbl,p,part,opts){
    if(!tbl)return;
    this.reader.report.tables++;
    const ctx=this.ctx,k=p.w/Math.max(1,kids(kid(tbl,'tblGrid'),'gridCol').reduce((a,g)=>a+num(g,'w',0),0));
    const cols=kids(kid(tbl,'tblGrid'),'gridCol').map(g=>num(g,'w',0)*k);
    const rows=kids(tbl,'tr');
    const sumH=rows.reduce((a,r)=>a+num(r,'h',0),0)||1;
    const heights=rows.map(r=>num(r,'h',0)*(sumH*k<p.h?p.h/sumH:k));
    const pr=kid(tbl,'tblPr'),styles=this.reader.tableStyles();
    const sid=at(pr,'tableStyleId')?.textContent||styles.def;
    const style=styles[sid]||builtinTable(sid);
    const flag=n=>on(attr(pr,n));
    const group=opts.group||uid();
    const edges=new Map();
    const xs=[p.x];for(const w of cols)xs.push(xs.at(-1)+w);
    const ys=[p.y];for(const h of heights)ys.push(ys.at(-1)+h);
    const nr=rows.length,nc=cols.length;
    rows.forEach((tr,ri)=>{
      kids(tr,'tc').forEach((tc,ci)=>{
        if(on(attr(tc,'hMerge'))||on(attr(tc,'vMerge')))return;
        const span=num(tc,'gridSpan',1),rspan=num(tc,'rowSpan',1);
        const x0=xs[ci],x1=xs[Math.min(nc,ci+span)],y0=ys[ri],y1=ys[Math.min(nr,ri+rspan)];
        // Style parts that apply to this cell, lowest priority first.
        const parts=['wholeTbl'];
        if(flag('bandRow')){const r=ri-(flag('firstRow')?1:0);if(r>=0&&!(flag('lastRow')&&ri===nr-1))parts.push(r%2?'band2H':'band1H')}
        if(flag('bandCol')){const c=ci-(flag('firstCol')?1:0);if(c>=0&&!(flag('lastCol')&&ci===nc-1))parts.push(c%2?'band2V':'band1V')}
        if(flag('lastCol')&&ci+span-1===nc-1)parts.push('lastCol');
        if(flag('firstCol')&&ci===0)parts.push('firstCol');
        if(flag('lastRow')&&ri+rspan-1===nr-1)parts.push('lastRow');
        if(flag('firstRow')&&ri===0)parts.push('firstRow');
        let fill=null,txt={},borders={};
        for(const name of parts){
          const sp=kid(style,name);if(!sp)continue;
          const ts=kid(sp,'tcStyle'),tt=kid(sp,'tcTxStyle');
          const f=ctx.fill(ts,null,ctx.master)||(kid(ts,'fillRef')?ctx.styleFill(num(kid(ts,'fillRef'),'idx',0),ctx.colorIn(kid(ts,'fillRef'))):null);
          if(f)fill=f;
          const fill2=kid(ts,'fill');if(fill2){const f2=ctx.fill(fill2,null,ctx.master);if(f2)fill=f2}
          if(tt){
            if(attr(tt,'b'))txt.b=attr(tt,'b')==='on';
            if(attr(tt,'i'))txt.i=attr(tt,'i')==='on';
            const col=ctx.colorIn(tt)||ctx.colorIn(kid(tt,'fontRef'));if(col)txt.c=col.hex;
          }
          const bd=kid(ts,'tcBdr');
          for(const side of kids(bd)){
            const ln=kid(side,'ln')?ctx.line(kid(side,'ln')):kid(side,'lnRef')?ctx.styleLine(kid(side,'lnRef')):null;
            if(!ln)continue;
            const names={left:['L'],right:['R'],top:['T'],bottom:['B'],insideH:ri>0?['T']:[],insideV:ci>0?['L']:[]}[side.localName]||[];
            const names2={insideH:ri+rspan<nr?['B']:[],insideV:ci+span<nc?['R']:[]}[side.localName]||[];
            for(const n of [...names,...names2])borders[n]=ln;
            if(side.localName==='left'&&ci>0)delete borders.L;
            if(side.localName==='right'&&ci+span<nc)delete borders.R;
            if(side.localName==='top'&&ri>0)delete borders.T;
            if(side.localName==='bottom'&&ri+rspan<nr)delete borders.B;
          }
        }
        const tcPr=kid(tc,'tcPr');
        const own=ctx.fill(tcPr,null,part);if(own)fill=own;
        for(const [tag,n] of [['lnL','L'],['lnR','R'],['lnT','T'],['lnB','B']]){const l=kid(tcPr,tag);if(l)borders[n]=ctx.line(l)}
        const cell={kind:'rect',x:x0,y:y0,w:x1-x0,h:y1-y0,group,lock:true};
        if(fill&&fill.type!=='none'){const s=solid(fill);if(s){cell.fill=s.hex;if(s.alpha<1){cell.kind='shape';cell.geom='rect';cell.alpha=s.alpha}if(fill.type==='grad'){cell.kind='shape';cell.geom='rect';cell.grad={angle:fill.angle,stops:fill.stops}}this.add(cell)}}
        for(const [side,ln] of Object.entries(borders)){
          const s=ln?.fill&&ln.fill.type!=='none'?solid(ln.fill):null;
          if(!s)continue;
          const [ax,ay,bx,by]={L:[x0,y0,x0,y1],R:[x1,y0,x1,y1],T:[x0,y0,x1,y0],B:[x0,y1,x1,y1]}[side];
          const key=[ax,ay,bx,by].map(v=>v.toFixed(1)).join();
          edges.set(key,{kind:'shape',geom:'line',x:ax,y:ay,w:bx-ax,h:by-ay,fill:s.hex,nofill:true,line:{color:s.hex,width:+(ln.width??1).toFixed(2),...(ln.dash&&ln.dash!=='solid'?{dash:ln.dash}:{})},group,lock:true});
        }
        const body=kid(tc,'txBody');
        if(body){
          const t=readText(ctx,body,[],null,{color:txt.c||ctx.scheme('tx1')});
          if(txt.b!=null||txt.i!=null)t.runs=t.runs.map(([l,st])=>[l,{...(txt.b?{b:true}:{}),...(txt.i?{i:true}:{}),...st}]);
          if(t.text.trim()){
            const first=t.runs.find(r=>r[0])?.[1]||{};
            const pad=[num(tcPr,'marL',91440),num(tcPr,'marT',45720),num(tcPr,'marR',91440),num(tcPr,'marB',45720)].map(v=>+(v/EMU*ctx.k).toFixed(2));
            this.add({kind:'text',x:x0,y:y0,w:x1-x0,h:y1-y0,text:t.text,runs:t.runs,paras:t.paras,size:first.sz||18*ctx.k,fill:first.c||'#000000',font:first.f||ctx.theme.minor,bold:every(t,'b'),italic:every(t,'i'),align:t.paras[0]?.al||'left',pad,valign:({ctr:'middle',b:'bottom'})[attr(tcPr,'anchor')]||'top',group});
          }
        }
      });
    });
    for(const e of edges.values())this.add(e);
  }
}
// PowerPoint's built-in table styles are not always saved in the file. Without one, use
// "Medium Style 2" in the accent the style id names (the default style for new tables).
const ACCENTS={'{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}':1,'{21E4AEA4-8DFA-4A89-87EB-49C32662AFE8}':2,'{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}':3,'{00A15C55-8517-42AA-B614-E9B94910E393}':4,'{7DF18680-E054-41AD-8BC1-D1AEF772440D}':5,'{93296810-A885-4BE3-A3E7-6D5BEEA58F35}':6,'{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}':0};
function builtinTable(id){
  if(!id)return null;
  const n=ACCENTS[id]??1,c=n?'accent'+n:'dk1';
  const xml=`<tblStyle xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
    <wholeTbl><tcTxStyle><a:schemeClr val="dk1"/></tcTxStyle><tcStyle><tcBdr>${['left','right','top','bottom','insideH','insideV'].map(s=>`<${s}><a:ln w="12700"><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></a:ln></${s}>`).join('')}</tcBdr><fill><a:solidFill><a:schemeClr val="${c}"><a:tint val="20000"/></a:schemeClr></a:solidFill></fill></tcStyle></wholeTbl>
    <band1H><tcStyle><fill><a:solidFill><a:schemeClr val="${c}"><a:tint val="40000"/></a:schemeClr></a:solidFill></fill></tcStyle></band1H>
    <band1V><tcStyle><fill><a:solidFill><a:schemeClr val="${c}"><a:tint val="40000"/></a:schemeClr></a:solidFill></fill></tcStyle></band1V>
    <lastCol><tcTxStyle b="on"><a:schemeClr val="lt1"/></tcTxStyle><tcStyle><fill><a:solidFill><a:schemeClr val="${c}"/></a:solidFill></fill></tcStyle></lastCol>
    <firstCol><tcTxStyle b="on"><a:schemeClr val="lt1"/></tcTxStyle><tcStyle><fill><a:solidFill><a:schemeClr val="${c}"/></a:solidFill></fill></tcStyle></firstCol>
    <lastRow><tcTxStyle b="on"><a:schemeClr val="lt1"/></tcTxStyle><tcStyle><fill><a:solidFill><a:schemeClr val="${c}"/></a:solidFill></fill></tcStyle></lastRow>
    <firstRow><tcTxStyle b="on"><a:schemeClr val="lt1"/></tcTxStyle><tcStyle><fill><a:solidFill><a:schemeClr val="${c}"/></a:solidFill></fill></tcStyle></firstRow></tblStyle>`;
  return new DOMParser().parseFromString(xml,'application/xml').documentElement;
}
function readAdj(g){
  const out={};let any=false;
  for(const gd of kids(kid(g,'avLst'),'gd')){const m=/^val\s+(-?[\d.]+)/.exec(attr(gd,'fmla')||'');if(m){out[attr(gd,'name')]=+m[1];any=true}}
  return any?out:null;
}
// Custom geometry: evaluated into fixed path commands.
function custom(cg,box){
  const out=[];
  // Guides may use formulas; evaluate them for the shape's size in EMU.
  const gds=[...kids(kid(cg,'avLst'),'gd'),...kids(kid(cg,'gdLst'),'gd')].map(g=>[attr(g,'name'),attr(g,'fmla')||'val 0']);
  const v=evaluate(gds,box?.w||0,box?.h||0);
  for(const p of kids(kid(cg,'pathLst'),'path')){
    const w=num(p,'w',0)||box?.w||1,h=num(p,'h',0)||box?.h||1,d=[];
    const pt=n=>[v(attr(n,'x')||'0'),v(attr(n,'y')||'0')];
    for(const c of kids(p)){
      const pts=kids(c,'pt').flatMap(pt);
      if(c.localName==='moveTo')d.push(['M',...pts]);
      else if(c.localName==='lnTo')d.push(['L',...pts]);
      else if(c.localName==='cubicBezTo')d.push(['C',...pts]);
      else if(c.localName==='quadBezTo')d.push(['Q',...pts]);
      else if(c.localName==='arcTo')d.push(['A',...['wR','hR','stAng','swAng'].map(k=>v(attr(c,k)||'0'))]);
      else if(c.localName==='close')d.push(['Z']);
    }
    const q={d,w,h};
    if(attr(p,'fill')==='none')q.nofill=1;else if(attr(p,'fill'))q.shade=attr(p,'fill');
    if(attr(p,'stroke')==='false')q.nostroke=1;
    out.push(q);
  }
  return out;
}
function effectRef(ctx,ref){
  const idx=num(ref,'idx',0);if(!idx)return null;
  return kid(ctx.theme.effects[idx-1],'effectLst');
}
function shadow(ctx,lst){
  const s=kid(lst,'outerShdw');if(!s)return null;
  const c=ctx.colorIn(s)||{hex:'#000000',alpha:.4};
  const dist=num(s,'dist',0)/EMU*ctx.k,dir=num(s,'dir',0)/60000*Math.PI/180;
  return {color:c.hex,alpha:+c.alpha.toFixed(3),blur:+(num(s,'blurRad',0)/EMU*ctx.k).toFixed(2),dx:+(dist*Math.cos(dir)).toFixed(2),dy:+(dist*Math.sin(dir)).toFixed(2)};
}

// Background: slide, then layout, then master.
async function background(reader,ctx){
  for(const part of [ctx.slide,ctx.layout,ctx.master]){
    const bg=at(part?.root,'cSld','bg');if(!bg)continue;
    let fill=null;
    const pr=kid(bg,'bgPr'),ref=kid(bg,'bgRef');
    if(pr)fill=ctx.fill(pr,null,part);
    else if(ref)fill=ctx.styleFill(num(ref,'idx',0),ctx.colorIn(ref));
    if(!fill)continue;
    ctx.bgFill=fill;
    if(fill.type==='solid')return {bg:fill.hex};
    if(fill.type==='grad')return {bg:fill.stops[0][1],bgFill:{grad:{angle:fill.angle,stops:fill.stops,...(fill.radial?{radial:fill.radial}:{}),...(fill.focus?{focus:fill.focus}:{})},...frame(reader)}};
    if(fill.type==='image'){
      const opts=blipOptions(fill.node,{w:960,h:540},ctx,fill.ph);
      const data=await picture(reader,fill.part,kid(fill.node,'blip'),opts);
      // The bars beside a 4:3 slide take the picture's average color.
      if(data)return {bg:reader.average.get(data)||ctx.scheme('bg1'),bgFill:{image:data,...(kid(fill.node,'tile')?{tile:1}:{}),...frame(reader)}};
    }
    if(fill.type==='none')return {bg:'#ffffff'};
  }
  return {bg:ctx.scheme('bg1')||'#ffffff'};
}

// The slide area inside the 16:9 page, when the deck has another shape.
function frame(reader){
  if(Math.abs(reader.ox)<.5&&Math.abs(reader.oy)<.5)return {};
  return {box:[reader.ox,reader.oy,960-2*reader.ox,540-2*reader.oy].map(v=>+v.toFixed(2))};
}
function notesText(pkg,path){
  const doc=pkg.xml(path);if(!doc)return '';
  for(const sp of deep(doc,'sp')){
    const ph=deep(sp,'ph')[0];
    if(attr(ph,'type')==='body')return kids(kid(sp,'txBody'),'p').map(p=>deep(p,'t').map(n=>n.textContent).join('')).join('\n').trim();
  }
  return '';
}

export async function read(bytes,progress){
  const reader=new Reader(bytes);
  await embeddedFonts(reader);
  const ids=kids(at(reader.pres.root,'sldIdLst'),'sldId');
  const slides=[];
  let n=0;
  for(const ref of ids){
    n++;
    const path=reader.pres.rel(rid(ref,'id'))?.path;
    const slide=reader.part(path);
    if(!slide?.root)continue;
    const layout=reader.part(slide.find('slideLayout'));
    const master=reader.part(layout?.find('slideMaster'));
    if(!master?.root){reader.skip('slide without a master');continue}
    const ctx=new Context(reader,slide,layout,master);
    const bg=await background(reader,ctx);
    const b=new SlideBuilder(reader,ctx,n);
    const base=[reader.k/EMU,0,0,reader.k/EMU,reader.ox,reader.oy];
    // Master and layout decorations come first and stay locked.
    const showMaster=attr(slide.root,'showMasterSp')!=='0'&&attr(layout?.root,'showMasterSp')!=='0';
    const showLayout=attr(slide.root,'showMasterSp')!=='0';
    if(showMaster)await b.tree(nonPlaceholders(master.tree),master,base,{lock:true});
    if(showLayout&&layout?.tree)await b.tree(nonPlaceholders(layout.tree),layout,base,{lock:true});
    await b.tree(slide.tree,slide,base);
    const out={...bg,notes:notesText(reader.pkg,slide.find('notesSlide')),items:{}};
    if(attr(slide.root,'show')==='0'){out.hidden=true;reader.report.hidden++}
    if(at(slide.root,'timing'))reader.report.animations++;
    b.items.forEach((o,z)=>{out.items[uid()]={...o,z}});
    slides.push(out);reader.report.slides++;
    progress?.(n,ids.length);
  }
  if(!slides.length)throw Error('No readable slides found. Choose a .pptx file.');
  return {slides,report:summary(reader)};
}
// Installs the fonts the deck carries, so text draws in its real typeface.
async function embeddedFonts(reader){
  const list=[];
  for(const f of deep(at(reader.pres.root,'embeddedFontLst'),'embeddedFont')){
    const family=attr(kid(f,'font'),'typeface');
    if(!family)continue;
    for(const variant of ['regular','bold','italic','boldItalic']){
      const path=reader.pres.rel(rid(kid(f,variant),'id'))?.path;
      const data=path&&sfnt(reader.pkg.files[path]);
      if(data)list.push({family,variant,data});
      else if(path)reader.skip('embedded font');
    }
  }
  if(!list.length)return;
  const ok=await install(list);
  reader.report.fonts=ok.length;
}
function nonPlaceholders(tree){
  const wrap=document.implementation.createDocument(null,'tree');
  const root=wrap.documentElement;
  for(const c of kids(tree)){
    if(['nvGrpSpPr','grpSpPr'].includes(c.localName))continue;
    if(deep(c,'ph').length&&['sp','pic','graphicFrame'].includes(c.localName))continue;
    root.append(c.cloneNode(true));
  }
  return root;
}
function summary(reader){
  const r=reader.report,notes=[];
  if(r.charts)notes.push(r.charts+' chart'+(r.charts>1?'s were':' was')+' drawn as a picture');
  if(r.diagrams)notes.push(r.diagrams+' SmartArt graphic'+(r.diagrams>1?'s were':' was')+' turned into shapes');
  if(r.tables)notes.push(r.tables+' table'+(r.tables>1?'s were':' was')+' turned into editable cells');
  if(r.fonts)notes.push(r.fonts+' embedded font'+(r.fonts>1?'s were':' was')+' added to this browser');
  if(r.hidden)notes.push(r.hidden+' hidden slide'+(r.hidden>1?'s stay':' stays')+' hidden');
  const lost=[];
  for(const [what,count] of r.skipped)lost.push(count+' '+what+(count>1&&!what.endsWith('s')?'s':''));
  if(r.media)lost.push(r.media+' video or audio clip'+(r.media>1?'s':'')+' (the preview picture is kept)');
  if(r.animations)lost.push('animations on '+r.animations+' slide'+(r.animations>1?'s':''));
  if(r.equations)lost.push(r.equations+' equation'+(r.equations>1?'s':''));
  return {slides:r.slides,notes,lost};
}
// Kept for older callers: returns only the slides.
export async function parse(bytes){return (await read(bytes)).slides}
