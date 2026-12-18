// Writes the deck as an editable PowerPoint file.
// pptxgenjs builds the package (masters, notes, pictures). Each slide object is then
// rewritten as full DrawingML, so rich text, preset and custom shapes, gradients,
// outlines, arrowheads, shadows, rotation and flips are kept.
import {unzipSync,zipSync,strToU8,strFromU8} from 'fflate';
import {ordered,color} from './deck.js';
import {paragraphs} from './text.js';

const EMU=12700;
const e=v=>Math.round((+v||0)*EMU);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');
const hex=v=>color(v).slice(1).toUpperCase();
const clr=(c,alpha)=>`<a:srgbClr val="${hex(c)}">${alpha!=null&&alpha<1?`<a:alpha val="${Math.round(alpha*100000)}"/>`:''}</a:srgbClr>`;
const geomName=o=>o.kind==='circle'?'ellipse':o.kind==='rect'?'rect':o.geom||'rect';

function geometry(o){
  if(o.path){
    const pts=v=>`<a:pt x="${Math.round(v[0])}" y="${Math.round(v[1])}"/>`;
    const paths=o.path.map(p=>{
      const W=p.w||o.w*EMU,H=p.h||o.h*EMU,k=p.w?1:EMU;
      const body=p.d.map(([c,...a])=>{
        const xy=[];for(let i=0;i<a.length;i+=2)xy.push([a[i]*k,a[i+1]*k]);
        if(c==='M')return `<a:moveTo>${pts(xy[0])}</a:moveTo>`;
        if(c==='L')return `<a:lnTo>${pts(xy[0])}</a:lnTo>`;
        if(c==='C')return `<a:cubicBezTo>${xy.map(pts).join('')}</a:cubicBezTo>`;
        if(c==='Q')return `<a:quadBezTo>${xy.map(pts).join('')}</a:quadBezTo>`;
        if(c==='A')return `<a:arcTo wR="${Math.round(a[0]*k)}" hR="${Math.round(a[1]*k)}" stAng="${Math.round(a[2])}" swAng="${Math.round(a[3])}"/>`;
        return '<a:close/>';
      }).join('');
      return `<a:path w="${Math.round(W)}" h="${Math.round(H)}"${p.nofill?' fill="none"':p.shade?` fill="${p.shade}"`:''}${p.nostroke?' stroke="0"':''}>${body}</a:path>`;
    }).join('');
    return `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="l" t="t" r="r" b="b"/><a:pathLst>${paths}</a:pathLst></a:custGeom>`;
  }
  const adj=Object.entries(o.adj||{}).map(([k,v])=>`<a:gd name="${esc(k)}" fmla="val ${Math.round(v)}"/>`).join('');
  return `<a:prstGeom prst="${esc(geomName(o))}"><a:avLst>${adj}</a:avLst></a:prstGeom>`;
}
function fill(o){
  if(o.nofill)return '<a:noFill/>';
  if(o.grad){
    const stops=o.grad.stops.map(([pos,c,a])=>`<a:gs pos="${Math.round(pos*100000)}">${clr(c,a*(o.alpha??1))}</a:gs>`).join('');
    const [fx,fy]=o.grad.focus||[.5,.5],f=v=>Math.round(v*100000);
    const shade=o.grad.radial?`<a:path path="${o.grad.radial==='rect'?'rect':'circle'}"><a:fillToRect l="${f(fx)}" t="${f(fy)}" r="${f(1-fx)}" b="${f(1-fy)}"/></a:path>`:`<a:lin ang="${Math.round((o.grad.angle||0)*60000)}" scaled="0"/>`;
    return `<a:gradFill rotWithShape="1"><a:gsLst>${stops}</a:gsLst>${shade}</a:gradFill>`;
  }
  return `<a:solidFill>${clr(o.fill,o.alpha)}</a:solidFill>`;
}
function line(l){
  if(!l)return '<a:ln><a:noFill/></a:ln>';
  const end=(tag,a)=>a?`<a:${tag} type="${esc(a.type)}" w="${esc(a.w||'med')}" len="${esc(a.len||'med')}"/>`:'';
  return `<a:ln w="${e(l.width||1)}"><a:solidFill>${clr(l.color,l.alpha)}</a:solidFill>${l.dash?`<a:prstDash val="${esc(l.dash)}"/>`:''}<a:round/>${end('headEnd',l.head)}${end('tailEnd',l.tail)}</a:ln>`;
}
function effects(o){
  const s=o.shadow;if(!s)return '';
  const dist=Math.hypot(s.dx||0,s.dy||0),dir=((Math.atan2(s.dy||0,s.dx||0)*180/Math.PI)+360)%360;
  return `<a:effectLst><a:outerShdw blurRad="${e(s.blur)}" dist="${e(dist)}" dir="${Math.round(dir*60000)}" algn="ctr" rotWithShape="0">${clr(s.color,s.alpha)}</a:outerShdw></a:effectLst>`;
}
function xfrm(o,text){
  const rot=o.rot?` rot="${Math.round(o.rot*60000)}"`:'';
  const flips=text?'':`${o.flipH?' flipH="1"':''}${o.flipV?' flipV="1"':''}`;
  return `<a:xfrm${rot}${flips}><a:off x="${e(o.x)}" y="${e(o.y)}"/><a:ext cx="${e(o.w)}" cy="${e(o.h)}"/></a:xfrm>`;
}
function runProps(st,tag='rPr'){
  let a=` lang="en-US" sz="${Math.round(Math.max(1,st.sz||18)*100)}"`;
  if(st.b)a+=' b="1"';else a+=' b="0"';
  if(st.i)a+=' i="1"';
  if(st.u)a+=` u="${st.u==='dbl'?'dbl':'sng'}"`;
  if(st.s)a+=' strike="sngStrike"';
  if(st.base)a+=` baseline="${Math.round(st.base*1000)}"`;
  if(st.caps)a+=` cap="${st.caps==='small'?'small':'all'}"`;
  if(st.sp)a+=` spc="${Math.round(st.sp*100)}"`;
  const font=esc(st.f||'Arial');
  return `<a:${tag}${a} dirty="0">${st.a===0?'<a:noFill/>':`<a:solidFill>${clr(st.c||'#000000',st.a)}</a:solidFill>`}${st.hl?`<a:highlight>${clr(st.hl)}</a:highlight>`:''}<a:latin typeface="${font}"/><a:cs typeface="${font}"/></a:${tag}>`;
}
function textBody(o){
  const pad=o.pad||[0,0,0,0];
  const anchor=({middle:'ctr',bottom:'b'})[o.valign]||'t';
  let x=`<p:txBody><a:bodyPr wrap="${o.wrap===false?'none':'square'}" lIns="${e(pad[0])}" tIns="${e(pad[1])}" rIns="${e(pad[2])}" bIns="${e(pad[3])}" anchor="${anchor}" rtlCol="0">${o.fit==='shrink'?'<a:normAutofit/>':'<a:noAutofit/>'}</a:bodyPr><a:lstStyle/>`;
  for(const para of paragraphs(o)){
    const p=para.props,al=({center:'ctr',right:'r',justify:'just'})[p.al||o.align]||'l';
    let attrs=` algn="${al}"`;
    if(p.lvl)attrs+=` lvl="${Math.min(8,p.lvl)}"`;
    if(p.ml)attrs+=` marL="${e(p.ml)}"`;
    if(p.ind)attrs+=` indent="${e(p.ind)}"`;
    let kids='';
    if(p.lp!=null)kids+=`<a:lnSpc><a:spcPts val="${Math.round(p.lp*100)}"/></a:lnSpc>`;
    else if(p.ls!=null)kids+=`<a:lnSpc><a:spcPct val="${Math.round(p.ls*100000)}"/></a:lnSpc>`;
    const spc=(tag,px,pct)=>px!=null?`<a:${tag}><a:spcPts val="${Math.round(px*100)}"/></a:${tag}>`:pct!=null?`<a:${tag}><a:spcPct val="${Math.round(pct*100000)}"/></a:${tag}>`:'';
    kids+=spc('spcBef',p.sb,p.sbp)+spc('spcAft',p.sa,p.sap);
    if(p.bu){
      if(p.bu.c)kids+=`<a:buClr>${clr(p.bu.c)}</a:buClr>`;
      if(p.bu.sz)kids+=`<a:buSzPct val="${Math.round(p.bu.sz*100000)}"/>`;
      if(p.bu.f)kids+=`<a:buFont typeface="${esc(p.bu.f)}"/>`;
      kids+=p.bu.auto?`<a:buAutoNum type="${esc(p.bu.auto)}"${p.bu.start>1?` startAt="${p.bu.start}"`:''}/>`:`<a:buChar char="${esc(p.bu.ch||'•')}"/>`;
    }else kids+='<a:buNone/>';
    x+=`<a:p><a:pPr${attrs}>${kids}</a:pPr>`;
    for(const piece of para.pieces){
      if(!piece.text)continue;
      x+=`<a:r>${runProps(piece.style)}<a:t>${esc(piece.text)}</a:t></a:r>`;
    }
    x+=runProps(para.endStyle,'endParaRPr')+'</a:p>';
  }
  return x+'</p:txBody>';
}
function shapeXml(o,id){
  const text=o.kind==='text';
  const name=text?'TextBox '+id:'Shape '+id;
  let x=`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr${text?' txBox="1"':''}/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(o,text)}`;
  if(text)x+='<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/>';
  else x+=geometry(o)+fill(o)+line(o.line)+effects(o);
  x+='</p:spPr>';
  if(text)x+=textBody(o);
  return x+'</p:sp>';
}
function pictureXml(o,id,rel){
  const alpha=o.alpha!=null&&o.alpha<1?`<a:alphaModFix amt="${Math.round(o.alpha*100000)}"/>`:'';
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Picture ${id}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>`+
    `<p:blipFill><a:blip r:embed="${esc(rel)}">${alpha}</a:blip><a:stretch><a:fillRect/></a:stretch></p:blipFill>`+
    `<p:spPr>${xfrm(o)}${o.geom||o.path?geometry(o):'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'}${o.matte?fill({fill:o.fill}):''}${o.line?line(o.line):''}${effects(o)}</p:spPr></p:pic>`;
}
function backgroundXml(slide){
  const g=slide.bgFill?.grad;if(!g||slide.bgFill.box)return null;
  return `<p:bg><p:bgPr>${fill({grad:g})}<a:effectLst/></p:bgPr></p:bg>`;
}

export async function toPptx(title,slides){
  const Pptx=(await import('pptxgenjs')).default;
  const deck=new Pptx();deck.layout='LAYOUT_WIDE';deck.title=title;deck.author='CM Apps';
  const plans=[];
  for(const slide of slides){
    const s=deck.addSlide();
    const items=ordered(slide.items).map(([,o])=>o);
    // A background that covers only part of the page (from a 4:3 deck) becomes the bottom object.
    const box=slide.bgFill?.box;
    if(box){
      const [x,y,w,h]=box;
      if(slide.bgFill.image)items.unshift({kind:'image',data:slide.bgFill.image,x,y,w,h});
      else if(slide.bgFill.grad)items.unshift({kind:'shape',geom:'rect',grad:slide.bgFill.grad,fill:slide.bgFill.grad.stops[0][1],x,y,w,h});
    }
    if(slide.bgFill?.image&&!box)s.background={data:slide.bgFill.image};
    else s.background={color:color(slide.bg).slice(1)};
    if(slide.hidden)s.hidden=true;
    if(slide.notes)s.addNotes(slide.notes);
    items.forEach((o,i)=>{
      const name='cm-item-'+i;
      if(o.kind==='image')s.addImage({data:o.data,x:o.x/72,y:o.y/72,w:Math.max(o.w,.1)/72,h:Math.max(o.h,.1)/72,objectName:name});
      else s.addShape('rect',{x:0,y:0,w:.1,h:.1,objectName:name});
    });
    plans.push({slide,items});
  }
  const bytes=await deck.write({outputType:'uint8array',compression:true});
  const files=unzipSync(bytes);
  plans.forEach(({slide,items},n)=>{
    const path='ppt/slides/slide'+(n+1)+'.xml';
    let xml=strFromU8(files[path]);
    const doc=new DOMParser().parseFromString(xml,'application/xml');
    const tree=doc.getElementsByTagNameNS('*','spTree')[0];
    let id=100;
    for(const node of [...tree.children]){
      const nv=node.getElementsByTagNameNS('*','cNvPr')[0],m=/^cm-item-(\d+)$/.exec(nv?.getAttribute('name')||'');
      if(!m)continue;
      const o=items[+m[1]];id++;
      let out;
      if(o.kind==='image'){
        const blip=node.getElementsByTagNameNS('*','blip')[0];
        const rel=blip.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','embed')||blip.getAttribute('r:embed');
        out=pictureXml(o,id,rel);
      }else out=shapeXml(o,id);
      const frag=new DOMParser().parseFromString(`<w xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">${out}</w>`,'application/xml');
      if(frag.getElementsByTagName('parsererror').length)throw Error('Could not write a slide object.');
      node.replaceWith(doc.importNode(frag.documentElement.firstElementChild,true));
    }
    const bg=backgroundXml(slide);
    if(bg){
      const csld=doc.getElementsByTagNameNS('*','cSld')[0];
      for(const old of [...csld.children].filter(c=>c.localName==='bg'))old.remove();
      const frag=new DOMParser().parseFromString(`<w xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">${bg}</w>`,'application/xml');
      csld.insertBefore(doc.importNode(frag.documentElement.firstElementChild,true),csld.firstElementChild);
    }
    files[path]=strToU8(new XMLSerializer().serializeToString(doc));
  });
  return new Blob([zipSync(files,{level:6})],{type:'application/vnd.openxmlformats-officedocument.presentationml.presentation'});
}
