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
export function layout(type,t=0){
  const [,ink,paper,mint,gold]=themes[t],dark=['Cover','Section','Quote'].includes(type);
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
    if(cache.size>=48)cache.delete(cache.keys().next().value);
    cache.set(data,img.decode().then(()=>img));
  }
  return cache.get(data);
}
export async function compress(file){
  const bmp=await createImageBitmap(file);
  const ratio=Math.min(1,1280/Math.max(bmp.width,bmp.height));
  const c=document.createElement('canvas');
  c.width=bmp.width*ratio;c.height=bmp.height*ratio;
  c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);bmp.close();
  const data=c.toDataURL('image/png');
  return data.length<190000?data:c.toDataURL('image/jpeg',.79);
}
export function font(o){return (o.italic?'italic ':'')+(o.bold?'bold ':'')+clamp(o.size,6,240)+'px '+(fonts.includes(o.font)?o.font:'Arial')}
export async function paint(canvas,slide,skip=null,width=1440){
  const mark=Symbol();canvas.paintId=mark;
  const items=ordered(slide.items);
  const images=new Map();
  await Promise.all(items.filter(([,o])=>o.kind==='image').map(async([id,o])=>images.set(id,await picture(o.data).catch(()=>null))));
  if(canvas.paintId!==mark)return;
  canvas.width=width;canvas.height=width*9/16;
  const ctx=canvas.getContext('2d');ctx.scale(width/960,width/960);
  ctx.fillStyle=color(slide.bg);ctx.fillRect(0,0,960,540);
  for(const [id,o] of items){
    if(id===skip)continue;
    const {x,y,w,h}=o;
    ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();ctx.fillStyle=color(o.fill);
    if(o.kind==='image'){if(images.get(id))ctx.drawImage(images.get(id),x,y,w,h)}
    else if(o.kind==='circle'){ctx.beginPath();ctx.ellipse(x+w/2,y+h/2,w/2,h/2,0,0,Math.PI*2);ctx.fill()}
    else if(o.kind==='text'){
      ctx.font=font(o);ctx.textAlign=o.align||'left';ctx.textBaseline='middle';
      let top=y+o.size*.6;
      const line=s=>{ctx.fillText(s,x+(o.align==='center'?w/2:o.align==='right'?w:0),top);top+=o.size*1.2};
      for(const para of o.text.split('\n')){
        let s='';
        for(const part of para.split(/(?<=\s)/)){
          if(s&&ctx.measureText(s+part).width>w){line(s.trimEnd());s=''}
          s+=part;
        }
        line(s);
      }
    }else ctx.fillRect(x,y,w,h);
    ctx.restore();
  }
}
export async function output(type,title,slides){
  const canvas=document.createElement('canvas');
  if(type==='pptx'){
    const Pptx=(await import('pptxgenjs')).default;
    const deck=new Pptx();deck.layout='LAYOUT_WIDE';deck.title=title;deck.author='CM Apps';
    for(const slide of slides){
      const s=deck.addSlide();s.background={color:color(slide.bg).slice(1)};
      if(slide.notes)s.addNotes(slide.notes);
      for(const [,o] of ordered(slide.items)){
        const box={x:o.x/72,y:o.y/72,w:o.w/72,h:o.h/72};
        const fill=color(o.fill).slice(1);
        if(o.kind==='text')s.addText(o.text,{...box,fontSize:o.size,fontFace:o.font,color:fill,align:o.align,bold:o.bold,italic:o.italic,margin:0,valign:'top',paraSpaceAfter:0,breakLine:false});
        else if(o.kind==='image')s.addImage({...box,data:o.data});
        else s.addShape(o.kind==='circle'?'ellipse':'rect',{...box,fill:{color:fill},line:{transparency:100}});
      }
    }
    return deck.write({outputType:'blob',compression:true});
  }
  if(type==='md')return new Blob([slides.map((s,i)=>'## Slide '+(i+1)+'\n\n'+ordered(s.items).map(([,o])=>o.text).filter(Boolean).join('\n\n')+(s.notes?'\n\nNotes\n\n'+s.notes:'')).join('\n\n---\n\n')],{type:'text/markdown'});
  if(type==='png'){await paint(canvas,slides[0],null,1920);return new Blob([Uint8Array.from(atob(canvas.toDataURL().split(',')[1]),c=>c.charCodeAt(0))],{type:'image/png'})}
  const {jsPDF}=await import('jspdf');
  const pdf=new jsPDF({unit:'pt',format:[960,540],orientation:'landscape'});
  for(const [i,s] of slides.entries()){
    if(i)pdf.addPage();await paint(canvas,s,null,1920);pdf.addImage(canvas.toDataURL('image/jpeg',.94),'JPEG',0,0,960,540);
  }
  return pdf.output('blob');
}
