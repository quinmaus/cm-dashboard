import {drawText,family} from './text.js';
export const themes=[
 ['Garden','#153e36','#fff9e9','#a4dcc3','#ffba78'],
 ['Dusk','#292540','#fff9ed','#b9aff9','#ff927a'],
 ['Ocean','#123558','#f2f7fc','#82ddec','#f8d35c'],
 ['Paper','#faf4e9','#322d28','#df8662','#eac862']
];
export const uid=()=>crypto.randomUUID();
export const ordered=map=>Object.entries(map).sort(([a,x],[b,y])=>x.z-y.z||a.localeCompare(b));
export const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
export const color=v=>/^#[\da-f]{6}$/i.test(v)?v:'#153e36';
export const fonts=['Arial','Georgia','Verdana','Times New Roman','Courier New'];
export const shape=(kind,x,y,w,h,fill)=>({kind,x,y,w,h,fill});
export const text=(value,x,y,w,h,size,fill,font='Arial')=>({...shape('text',x,y,w,h,fill),text:value,size,font,align:'left'});
// t is a position in themes, or a theme made from one of the person's palettes.
export function layout(type,t=0){
  const [,ink,paper,mint,gold]=Array.isArray(t)?t:themes[t],dark=['Cover','Section','Quote'].includes(type);
  let items=[];
  if(type==='Cover')items=[
    shape('rect',641,69,125,125,mint),shape('circle',766,69,125,125,gold),
    shape('circle',641,194,250,250,mint),shape('rect',766,194,125,250,gold),
    shape('circle',703.5,256.5,125,125,ink),
    shape('rect',65,91,66,6,gold),
    text('Presentation\ntitle',60,145,558,205,80,paper,'Georgia'),
    text('Add a subtitle',65,390,535,72,27,paper)
  ];
  if(type==='Section')items=[shape('circle',722,60,155,155,gold),text('Section title',64,228,815,200,74,paper,'Georgia')];
  if(type==='Title & body')items=[shape('rect',60,61,12,63,mint),text('Slide title',94,53,795,85,53,ink,'Georgia'),text('Add your main point here.',64,187,830,306,30,ink)];
  if(type==='Two columns')items=[text('Slide title',58,44,845,92,52,ink,'Georgia'),...([0,1].flatMap(i=>[shape('rect',60+435*i,165,395,8,i?gold:mint),text(i?'Second point':'First point',60+435*i,208,395,270,29,ink)]))];
  if(type==='Quote')items=[text('“',60,38,160,165,160,gold,'Georgia'),text('A thought worth sharing.',68,202,820,195,53,paper,'Georgia'),text('Source',70,435,790,54,22,mint)];
  return {bg:dark?ink:paper,notes:'',items:Object.fromEntries(items.map((v,z)=>[uid(),{...v,z}]))};
}
const cache=new Map();
export async function picture(data){
  if(!/^data:image\/(png|jpeg|webp|gif);base64,/i.test(data))throw Error('Unsupported picture.');
  if(!cache.has(data)){
    const img=new Image();img.src=data;
    if(cache.size>=240)cache.delete(cache.keys().next().value);
    cache.set(data,img.decode().then(()=>img));
  }
  return cache.get(data);
}
export async function compress(file){
  const bmp=await createImageBitmap(file),c=document.createElement('canvas'),context=c.getContext('2d',{willReadFrequently:true});
  const draw=longest=>{
    const ratio=Math.min(1,longest/Math.max(bmp.width,bmp.height));
    c.width=Math.max(1,bmp.width*ratio);c.height=Math.max(1,bmp.height*ratio);
    context.drawImage(bmp,0,0,c.width,c.height);
    return c.toDataURL('image/png');
  };
  try{
    let data=draw(1280);
    if(data.length<190000)return data;
    const pixels=context.getImageData(0,0,c.width,c.height).data;
    let clear=false;
    for(let i=3;i<pixels.length&&!clear;i+=4)clear=pixels[i]<250;
    if(!clear)return c.toDataURL('image/jpeg',.79);
    // JPEG would turn see-through parts black, so those pictures stay PNG and get smaller instead.
    for(const longest of [1000,800,640,480]){if(data.length<=850000)break;data=draw(longest)}
    return data;
  }finally{bmp.close()}
}
export function font(o){return (o.italic?'italic ':'')+(o.bold?'bold ':'')+clamp(o.size,1,400)+'px '+family(o.font)}
let shapes;
const geometry=()=>shapes??=import('./geometry.js');
const rgba=(c,a=1)=>{const [r,g,b]=[1,3,5].map(i=>parseInt(color(c).slice(i,i+2),16));return `rgba(${r},${g},${b},${a})`};
const mix=(c,t,to)=>{const [r,g,b]=[1,3,5].map(i=>parseInt(color(c).slice(i,i+2),16));const m=v=>Math.round(v*(1-t)+to*t);return `rgb(${m(r)},${m(g)},${m(b)})`};
const DASH={sysDot:[1,1],sysDash:[3,1],dash:[4,3],dashDot:[4,3,1,3],lgDash:[8,3],lgDashDot:[8,3,1,3],lgDashDotDot:[8,3,1,3,1,3],sysDashDot:[3,1,1,1],sysDashDotDot:[3,1,1,1,1,1],dot:[1,2]};
const rectCache=new Map();
// Rectangular gradients (path="rect") have no canvas equivalent, so they are drawn as a picture.
function rectGradient(ctx,g,w,h,alpha){
  const key=JSON.stringify([g,alpha,Math.round(w),Math.round(h)]);
  if(!rectCache.has(key)){
    if(rectCache.size>64)rectCache.delete(rectCache.keys().next().value);
    const W=Math.max(2,Math.min(256,Math.round(w))),H=Math.max(2,Math.min(256,Math.round(h)));
    const c=document.createElement('canvas');c.width=W;c.height=H;const x=c.getContext('2d'),img=x.createImageData(W,H);
    const stops=g.stops.map(([p,col,a])=>[p,[1,3,5].map(i=>parseInt(color(col).slice(i,i+2),16)),(a??1)*alpha]);
    const [fx,fy]=g.focus||[.5,.5];
    for(let j=0;j<H;j++)for(let i=0;i<W;i++){
      const u=(i+.5)/W,v=(j+.5)/H;
      const t=Math.max(u<fx?(fx-u)/(fx||1):(u-fx)/((1-fx)||1),v<fy?(fy-v)/(fy||1):(v-fy)/((1-fy)||1));
      let k=0;while(k<stops.length-2&&t>stops[k+1][0])k++;
      const [p0,c0,a0]=stops[k],[p1,c1,a1]=stops[Math.min(k+1,stops.length-1)],f=p1>p0?clamp((t-p0)/(p1-p0),0,1):0;
      const o=(j*W+i)*4;for(let n=0;n<3;n++)img.data[o+n]=c0[n]+(c1[n]-c0[n])*f;img.data[o+3]=255*(a0+(a1-a0)*f);
    }
    x.putImageData(img,0,0);rectCache.set(key,c);
  }
  const c=rectCache.get(key),pattern=ctx.createPattern(c,'no-repeat');
  pattern.setTransform(new DOMMatrix().scale(w/c.width,h/c.height));
  return pattern;
}
function gradient(ctx,g,w,h,alpha=1){
  if(g.radial==='rect')return rectGradient(ctx,g,w,h,alpha);
  let grad;
  if(g.radial){
    const [fx,fy]=g.focus||[.5,.5],cx=fx*w,cy=fy*h;
    grad=ctx.createRadialGradient(cx,cy,0,cx,cy,Math.hypot(Math.max(cx,w-cx),Math.max(cy,h-cy)));
  }
  else{
    const a=(g.angle||0)*Math.PI/180,dx=Math.cos(a),dy=Math.sin(a),len=Math.abs(w*dx)+Math.abs(h*dy);
    grad=ctx.createLinearGradient(w/2-dx*len/2,h/2-dy*len/2,w/2+dx*len/2,h/2+dy*len/2);
  }
  for(const [pos,c,a] of g.stops)grad.addColorStop(clamp(pos,0,1),rgba(c,(a??1)*alpha));
  return grad;
}
function arrow(ctx,end,l,back){
  if(!end||!l)return;
  const a=back?l.head:l.tail;if(!a)return;
  let {x,y,dx,dy}=end;if(back){dx=-dx;dy=-dy}
  const n=Math.hypot(dx,dy);if(!n)return;dx/=n;dy/=n;
  const lw=Math.max(l.width||1,1),size={sm:2,med:3,lg:5};
  const W=size[a.w]*lw,L=size[a.len]*lw,px=-dy,py=dx;
  ctx.save();ctx.setLineDash([]);ctx.fillStyle=ctx.strokeStyle;ctx.beginPath();
  if(a.type==='oval'){ctx.ellipse(x,y,L/2,W/2,Math.atan2(dy,dx),0,Math.PI*2);ctx.fill()}
  else if(a.type==='diamond'){ctx.moveTo(x+dx*L/2,y+dy*L/2);ctx.lineTo(x+px*W/2,y+py*W/2);ctx.lineTo(x-dx*L/2,y-dy*L/2);ctx.lineTo(x-px*W/2,y-py*W/2);ctx.closePath();ctx.fill()}
  else if(a.type==='arrow'){ctx.moveTo(x-dx*L+px*W/2,y-dy*L+py*W/2);ctx.lineTo(x,y);ctx.lineTo(x-dx*L-px*W/2,y-dy*L-py*W/2);ctx.lineWidth=lw;ctx.stroke()}
  else{ctx.moveTo(x,y);ctx.lineTo(x-dx*L+px*W/2,y-dy*L+py*W/2);if(a.type==='stealth')ctx.lineTo(x-dx*L*.6,y-dy*L*.6);ctx.lineTo(x-dx*L-px*W/2,y-dy*L-py*W/2);ctx.closePath();ctx.fill()}
  ctx.restore();
}
function shadow(ctx,o,unit){
  const s=o.shadow;if(!s)return;
  ctx.shadowColor=rgba(s.color,s.alpha??.4);ctx.shadowBlur=(s.blur||0)*unit;ctx.shadowOffsetX=(s.dx||0)*unit;ctx.shadowOffsetY=(s.dy||0)*unit;
}
const noShadow=ctx=>{ctx.shadowColor='transparent';ctx.shadowBlur=ctx.shadowOffsetX=ctx.shadowOffsetY=0};
function outlinePath(geo,o){
  const out=[];
  for(const p of geo.outline(o)){const path=new Path2D(),ends=geo.trace(path,p.d);out.push({...p,path2d:path,ends})}
  return out;
}
function stroke(ctx,o,paths){
  const l=o.line;if(!l)return;
  ctx.strokeStyle=rgba(l.color,l.alpha??1);ctx.lineWidth=Math.max(l.width||1,.4);ctx.lineJoin='round';ctx.lineCap=l.cap==='rnd'?'round':'butt';
  ctx.setLineDash(DASH[l.dash]?.map(v=>v*Math.max(l.width||1,1))||[]);
  for(const p of paths){
    if(p.nostroke)continue;
    ctx.stroke(p.path2d);
    if(!p.ends.closed){arrow(ctx,p.ends.start,l,true);arrow(ctx,p.ends.end,l,false)}
  }
  ctx.setLineDash([]);
}
function drawItem(ctx,o,img,geo,unit){
  const {x,y,w,h}=o;
  ctx.save();
  ctx.translate(x+w/2,y+h/2);
  if(o.rot)ctx.rotate(o.rot*Math.PI/180);
  if(o.kind!=='text'&&(o.flipH||o.flipV))ctx.scale(o.flipH?-1:1,o.flipV?-1:1);
  ctx.translate(-w/2,-h/2);
  if(o.kind==='text'){drawText(ctx,o);ctx.restore();return}
  shadow(ctx,o,unit);
  const fillStyle=o.grad?gradient(ctx,o.grad,w,h,o.alpha??1):rgba(o.fill,o.alpha??1);
  if(o.kind==='image'){
    const paths=(o.geom||o.path)&&geo?outlinePath(geo,o):null;
    if(o.matte&&!o.nofill){ctx.fillStyle=rgba(o.fill);if(paths)ctx.fill(paths[0].path2d);else ctx.fillRect(0,0,w,h);noShadow(ctx)}
    if(img){
      ctx.globalAlpha=o.alpha??1;
      if(paths){ctx.save();ctx.fill(paths[0].path2d);noShadow(ctx);ctx.clip(paths[0].path2d);ctx.drawImage(img,0,0,w,h);ctx.restore()}
      else ctx.drawImage(img,0,0,w,h);
      ctx.globalAlpha=1;
    }
    noShadow(ctx);
    if(o.line)stroke(ctx,o,paths||[{path2d:rectPath(w,h),ends:{closed:true}}]);
  }else if(o.kind==='circle'||o.kind==='rect'){
    const p=o.kind==='circle'?new Path2D():rectPath(w,h);
    if(o.kind==='circle')p.ellipse(w/2,h/2,Math.max(w/2,0),Math.max(h/2,0),0,0,Math.PI*2);
    if(!o.nofill){ctx.fillStyle=fillStyle;ctx.fill(p);noShadow(ctx)}
    stroke(ctx,o,[{path2d:p,ends:{closed:true}}]);
  }else if(o.kind==='shape'&&geo){
    const paths=outlinePath(geo,o);
    for(const p of paths){
      if(p.nofill||o.nofill)continue;
      const shade={darken:[.4,0],darkenLess:[.2,0],lighten:[.4,255],lightenLess:[.2,255]}[p.shade];
      ctx.fillStyle=shade&&!o.grad?mix(o.fill,shade[0],shade[1]):fillStyle;
      if(o.alpha!=null&&shade)ctx.globalAlpha=o.alpha;
      ctx.fill(p.path2d);ctx.globalAlpha=1;
      noShadow(ctx);
    }
    stroke(ctx,o,paths);
  }
  ctx.restore();
}
function rectPath(w,h){const p=new Path2D();p.rect(0,0,w,h);return p}
// Finds the topmost item under a point, following rotation.
export function hit(o,x,y,pad=0){
  let px=x-(o.x+o.w/2),py=y-(o.y+o.h/2);
  if(o.rot){const r=-o.rot*Math.PI/180,c=Math.cos(r),s=Math.sin(r);[px,py]=[px*c-py*s,px*s+py*c]}
  const hw=Math.max(o.w/2,pad),hh=Math.max(o.h/2,pad);
  return Math.abs(px)<=hw&&Math.abs(py)<=hh;
}
export async function paint(canvas,slide,skip=null,width=1440){
  const mark=Symbol();canvas.paintId=mark;
  const items=ordered(slide.items);
  const images=new Map();
  const needsGeo=items.some(([,o])=>o.kind==='shape'||(o.kind==='image'&&(o.geom||o.path)));
  const [geo]=await Promise.all([
    needsGeo?geometry():null,
    ...items.filter(([,o])=>o.kind==='image').map(async([id,o])=>images.set(id,await picture(o.data).catch(()=>null))),
    slide.bgFill?.image?picture(slide.bgFill.image).then(i=>images.set('bg',i)).catch(()=>null):null
  ]);
  if(canvas.paintId!==mark)return;
  canvas.width=width;canvas.height=width*9/16;
  const ctx=canvas.getContext('2d'),unit=width/960;ctx.scale(unit,unit);
  ctx.fillStyle=color(slide.bg);ctx.fillRect(0,0,960,540);
  // A deck with another page shape keeps its background inside the slide area (box).
  const [bx,by,bw,bh]=slide.bgFill?.box||[0,0,960,540];
  if(slide.bgFill?.grad){ctx.save();ctx.translate(bx,by);ctx.fillStyle=gradient(ctx,slide.bgFill.grad,bw,bh);ctx.fillRect(0,0,bw,bh);ctx.restore()}
  if(images.get('bg')){
    const img=images.get('bg');
    if(slide.bgFill.tile){ctx.fillStyle=ctx.createPattern(img,'repeat');ctx.fillRect(bx,by,bw,bh)}
    else ctx.drawImage(img,bx,by,bw,bh);
  }
  for(const [id,o] of items){
    if(id===skip)continue;
    try{drawItem(ctx,o,images.get(id),geo,unit)}catch(e){console.warn(e)}
  }
}
export async function output(type,title,slides){
  const canvas=document.createElement('canvas');
  if(type==='pptx')return (await import('./export.js')).toPptx(title,slides);
  if(type==='md')return new Blob([slides.map((s,i)=>'## Slide '+(i+1)+'\n\n'+ordered(s.items).map(([,o])=>o.text).filter(Boolean).join('\n\n')+(s.notes?'\n\nNotes\n\n'+s.notes:'')).join('\n\n---\n\n')],{type:'text/markdown'});
  if(type==='png'){await paint(canvas,slides[0],null,1920);return new Blob([Uint8Array.from(atob(canvas.toDataURL().split(',')[1]),c=>c.charCodeAt(0))],{type:'image/png'})}
  const {jsPDF}=await import('jspdf');
  const pdf=new jsPDF({unit:'pt',format:[960,540],orientation:'landscape'});
  for(const [i,s] of slides.entries()){
    if(i)pdf.addPage();await paint(canvas,s,null,1920);pdf.addImage(canvas.toDataURL('image/jpeg',.94),'JPEG',0,0,960,540);
  }
  return pdf.output('blob');
}
