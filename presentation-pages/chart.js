// Draws a PowerPoint chart from the values cached in the chart part.
// Supports column, bar, line, area, pie, doughnut, radar and scatter charts.
import {family} from './text.js';

const kids=(n,name)=>n?[...n.children].filter(c=>!name||c.localName===name):[];
const kid=(n,name)=>n?[...n.children].find(c=>c.localName===name):undefined;
const at=(n,...names)=>names.reduce((a,name)=>kid(a,name),n);
const deep=(n,name)=>n?[...n.getElementsByTagNameNS('*',name)]:[];
const val=(n,d=null)=>{const v=n?.getAttribute('val');return v==null?d:v};
const on=n=>!!n&&!['0','false'].includes(val(n,'1'));

function cache(ref){
  if(!ref)return {pts:[],fmt:null};
  const c=deep(ref,'numCache')[0]||deep(ref,'strCache')[0];
  if(!c){
    const lit=kid(ref,'numLit')||kid(ref,'strLit');
    if(!lit){const v=at(ref,'v');return {pts:v?[v.textContent]:[],fmt:null}}
    return read(lit);
  }
  // Multi-level categories: use the innermost level.
  const lvl=deep(ref,'lvl')[0];
  if(lvl&&!kids(c,'pt').length)return read(lvl);
  return read(c);
  function read(c){
    const count=+val(kid(c,'ptCount'),0),pts=Array(count).fill(null);
    for(const p of kids(c,'pt')){const i=+p.getAttribute('idx');pts[i]=at(p,'v')?.textContent??null}
    return {pts,fmt:at(c,'formatCode')?.textContent||null};
  }
}
function format(v,code){
  if(v==null||isNaN(v))return '';
  code=(code||'General').split(';')[0];
  if(code==='General'){const a=Math.abs(v);return a>=1e6||a&&a<1e-3?v.toPrecision(3):String(+v.toFixed(a<10?2:a<1000?1:0))}
  const pct=code.includes('%'),dec=(/0\.(0+)/.exec(code)?.[1]||'').length;
  const n=pct?v*100:v;
  let s=Math.abs(n).toLocaleString('en-US',{minimumFractionDigits:dec,maximumFractionDigits:dec,useGrouping:code.includes(',')});
  const pre=(/^[^#0?]*/.exec(code.replace(/\[[^\]]*\]|"|\\|_.|\*./g,''))?.[0]||'').replace(/[()]/g,'');
  const post=(/[^#0?.,%]*$/.exec(code.replace(/\[[^\]]*\]|"|\\|_.|\*./g,''))?.[0]||'').replace(/[()]/g,'');
  return (n<0?'-':'')+pre+s+(pct?'%':'')+post;
}
function nice(min,max,count=5){
  if(min===max){max=min+1;if(min>0)min=0}
  const span=max-min,raw=span/count,mag=10**Math.floor(Math.log10(raw)),f=raw/mag;
  const step=(f<=1?1:f<=2?2:f<=2.5?2.5:f<=5?5:10)*mag;
  return {min:Math.floor(min/step+1e-9)*step,max:Math.ceil(max/step-1e-9)*step,step};
}

export async function renderChart(doc,ctx,w,h){
  const space=doc.documentElement,chart=kid(space,'chart'),plot=kid(chart,'plotArea');
  if(!plot)return null;
  const scale=Math.min(3,Math.max(1,1400/Math.max(w,h)))*1.5;
  const W=Math.max(10,Math.round(w*scale)),H=Math.max(10,Math.round(h*scale));
  const c=document.createElement('canvas');c.width=W;c.height=H;
  const g=c.getContext('2d');g.scale(scale,scale);
  const color=(node,fallback)=>{const f=kid(node,'solidFill');const col=f&&ctx.colorIn(f);return col?col.hex:fallback};
  const k=ctx.k;
  const defR=deep(kid(space,'txPr'),'defRPr')[0];
  const baseSize=(+defR?.getAttribute('sz')||1000)/100*k;
  const font=ctx.theme.minor,ink=mix(ctx.scheme('tx1'),ctx.scheme('bg1'),.35),gridColor=mix(ctx.scheme('tx1'),ctx.scheme('bg1'),.85);
  const setFont=(size,bold)=>{g.font=(bold?'bold ':'')+size+'px '+family(font)};
  // Chart area background
  const areaFill=kid(kid(space,'spPr'),'solidFill');
  if(areaFill&&ctx.colorIn(areaFill)){g.fillStyle=ctx.colorIn(areaFill).hex;g.fillRect(0,0,w,h)}
  const accents=['accent1','accent2','accent3','accent4','accent5','accent6'].map(a=>ctx.scheme(a));
  // Chart styles 1-48: in each group of 8, style 1 is gray, 2 uses all accents and 3-8 use shades of one accent.
  const styleNode=deep(space,'style').find(n=>/^\d+$/.test(val(n,'')));
  const style=styleNode?((+val(styleNode)>100?+val(styleNode)-100:+val(styleNode))-1)%8:1;
  const total=Math.max(1,kids(plot).filter(n=>/Chart$/.test(n.localName)).reduce((a,g)=>a+kids(g,'ser').length,0));
  const shades=(base,i,n)=>{const t=n>1?i/(n-1):.5;return t<.5?mix(base,'#000000',(.5-t)*.8):mix(base,'#ffffff',(t-.5)*.9)};
  let points=0;
  const auto=(i,n=total)=>{
    if(style===0)return shades('#808080',i,n);
    if(style>1)return shades(accents[style-2],i,n);
    const base=accents[i%6],round=Math.floor(i/6);return round?mix(base,round%2?'#000000':'#ffffff',.25*Math.ceil(round/2)):base;
  };
  // Series from every chart group
  const groups=[];let si=0;
  for(const grp of kids(plot)){
    const type=grp.localName;
    if(!/Chart$/.test(type))continue;
    const series=kids(grp,'ser').map(s=>{
      const idx=+val(kid(s,'idx'),si);si++;
      const name=cache(kid(s,'tx')).pts[0]??('Series '+(idx+1));
      const cats=cache(kid(s,'cat')||kid(s,'xVal'));
      const vals=cache(kid(s,'val')||kid(s,'yVal'));
      const sp=kid(s,'spPr');
      const fallback=auto(idx);
      const fill=color(sp,null),line=color(kid(sp,'ln'),null);
      const points={};
      for(const d of kids(s,'dPt'))points[+val(kid(d,'idx'),0)]=color(kid(d,'spPr'),null);
      return {name,cats:cats.pts,catFmt:cats.fmt,vals:vals.pts.map(v=>v==null||v===''?null:+v),fmt:vals.fmt,fill:fill||line||fallback,line:line||fill||fallback,points,
        marker:val(at(s,'marker','symbol'))!=='none',labels:on(at(s,'dLbls','showVal'))||on(at(grp,'dLbls','showVal')),pctLabels:on(at(s,'dLbls','showPercent'))||on(at(grp,'dLbls','showPercent')),
        noLine:!!kid(kid(sp,'ln'),'noFill')};
    });
    if(!series.length)continue;
    groups.push({type:type.replace(/3D/,''),node:grp,series,dir:val(kid(grp,'barDir'),'col'),grouping:val(kid(grp,'grouping'),'clustered'),axes:kids(grp,'axId').map(a=>val(a)),vary:on(kid(grp,'varyColors'))});
  }
  if(!groups.length)return null;
  // Title
  let top=6,bottom=h-6,left=6,right=w-6;
  const titleNode=kid(chart,'title');
  let title=null;
  if(titleNode&&!on(kid(chart,'autoTitleDeleted'))){
    title=deep(titleNode,'t').map(t=>t.textContent).join('')||(groups.length===1&&groups[0].series.length===1?groups[0].series[0].name:null)||deep(titleNode,'v').map(v=>v.textContent).join('');
  }else if(!titleNode&&!on(kid(chart,'autoTitleDeleted'))&&groups.length===1&&groups[0].series.length===1&&/pie|doughnut/i.test(groups[0].type))title=groups[0].series[0].name;
  if(title){
    const rpr=deep(titleNode,'defRPr')[0]||deep(titleNode,'rPr')[0];
    const size=(+rpr?.getAttribute('sz')||1400)/100*k;
    setFont(size,rpr?.getAttribute('b')!=='0');g.fillStyle=color(rpr,ink);g.textAlign='center';g.textBaseline='top';
    g.fillText(title,w/2,top,w-12);top+=size*1.5;
  }
  const size=baseSize;setFont(size);
  // Legend
  const legend=kid(chart,'legend');
  const pie=/^(pie|doughnut|ofPie)Chart$/.test(groups[0].type);
  if(pie)points=groups[0].series[0].vals.length;
  const entries=pie?groups[0].series[0].cats.map((c2,i)=>({name:c2??String(i+1),color:groups[0].series[0].points[i]||auto(i,points)})):groups.flatMap(gr=>gr.series.map(s=>({name:s.name,color:/line|scatter|radar/i.test(gr.type)?s.line:s.fill,line:/line|scatter|radar/i.test(gr.type)})));
  if(legend&&entries.length){
    const pos=val(kid(legend,'legendPos'),'r');setFont(size);
    const sw=size*.8,gap=size*.5;
    if(pos==='r'||pos==='l'){
      const lw=Math.min(w*.35,Math.max(...entries.map(e=>g.measureText(String(e.name)).width))+sw+gap*2);
      const lh=entries.length*size*1.4;let y=(top+bottom)/2-lh/2;
      const x=pos==='r'?right-lw:left;
      for(const e of entries){drawKey(g,e,x,y+size*.2,sw);g.fillStyle=ink;g.textAlign='left';g.textBaseline='top';g.fillText(String(e.name),x+sw+gap,y,lw-sw-gap);y+=size*1.4}
      if(pos==='r')right-=lw+gap;else left+=lw+gap;
    }else{
      const widths=entries.map(e=>g.measureText(String(e.name)).width+sw+gap*2.5);
      const rows=[[]];let rw=0;
      widths.forEach((wd,i)=>{if(rw+wd>w-12&&rows.at(-1).length){rows.push([]);rw=0}rows.at(-1).push(i);rw+=wd});
      const lh=rows.length*size*1.4;let y=pos==='t'?top:bottom-lh;
      for(const r of rows){
        let x=w/2-r.reduce((a,i)=>a+widths[i],0)/2;
        for(const i of r){const e=entries[i];drawKey(g,e,x,y+size*.2,sw);g.fillStyle=ink;g.textAlign='left';g.textBaseline='top';g.fillText(String(e.name),x+sw+gap*.6,y);x+=widths[i]}
        y+=size*1.4;
      }
      if(pos==='t')top+=lh+gap;else bottom-=lh+gap;
    }
  }
  if(pie){drawPie(g,groups[0],{left,top,right,bottom},i=>auto(i,points),size,ink,ctx);return c.toDataURL('image/png')}
  // Axes
  const axes={};
  for(const a of kids(plot)){
    if(!/Ax$/.test(a.localName))continue;
    axes[val(kid(a,'axId'))]={node:a,type:a.localName,pos:val(kid(a,'axPos'),'l'),deleted:on(kid(a,'delete')),grid:!!kid(a,'majorGridlines'),fmt:kid(a,'numFmt')?.getAttribute('formatCode'),reverse:val(at(a,'scaling','orientation'))==='maxMin',min:val(at(a,'scaling','min')),max:val(at(a,'scaling','max'))};
  }
  const horizontal=groups.some(gr=>gr.type==='barChart'&&gr.dir==='bar');
  // Value ranges per value axis
  const ranges={};
  for(const gr of groups){
    const vAx=gr.axes.map(id=>axes[id]).find(a=>a?.type==='valAx'&&(gr.type!=='scatterChart'||['l','r'].includes(a.pos)))||Object.values(axes).find(a=>a.type==='valAx');
    gr.vAx=vAx;const id=gr.axes.find(i=>axes[i]===vAx)??'v';
    const r=ranges[id]??={min:Infinity,max:-Infinity,fmt:vAx?.fmt||gr.series[0].fmt,ax:vAx};
    gr.range=r;
    const n=Math.max(...gr.series.map(s=>s.vals.length));
    if(/stacked/i.test(gr.grouping)&&gr.type!=='lineChart'||gr.grouping==='stacked'){
      for(let i=0;i<n;i++){
        let pos=0,neg=0;for(const s of gr.series){const v=s.vals[i]||0;if(v>0)pos+=v;else neg+=v}
        if(gr.grouping==='percentStacked'){r.min=Math.min(r.min,neg<0?-1:0);r.max=Math.max(r.max,1);r.fmt='0%'}
        else{r.min=Math.min(r.min,neg);r.max=Math.max(r.max,pos)}
      }
    }else for(const s of gr.series)for(const v of s.vals)if(v!=null){r.min=Math.min(r.min,v);r.max=Math.max(r.max,v)}
  }
  for(const r of Object.values(ranges)){
    if(!isFinite(r.min)){r.min=0;r.max=1}
    if(r.min>0)r.min=0;
    const n=nice(r.min,r.max);
    r.min=r.ax?.min!=null?+r.ax.min:n.min;r.max=r.ax?.max!=null?+r.ax.max:n.max;r.step=n.step;
    if(r.max<=r.min)r.max=r.min+1;
  }
  const scatter=groups.find(gr=>gr.type==='scatterChart'||gr.type==='bubbleChart');
  const cats=groups[0].series.reduce((a,s)=>s.cats.length>a.length?s.cats:a,[]);
  const count=Math.max(cats.length,...groups.flatMap(gr=>gr.series.map(s=>s.vals.length)));
  // Leaves room for labels
  const main=Object.values(ranges)[0],second=Object.values(ranges)[1];
  setFont(size);
  const labelW=r=>r&&!r.ax?.deleted?Math.max(...[r.min,r.max,(r.min+r.max)/2].map(v=>g.measureText(format(v,r.fmt)).width))+size*.6:0;
  const catW=Math.min(w*.3,Math.max(0,...cats.map(c2=>g.measureText(String(c2??'')).width))+size*.6);
  const catAxis=Object.values(axes).find(a=>a.type==='catAx'||a.type==='dateAx');
  const showCats=!catAxis?.deleted;
  let area;
  if(horizontal)area={left:left+(showCats?catW:0),right:right-size,top:top+size*.5,bottom:bottom-(main.ax?.deleted?0:size*1.6)};
  else area={left:left+labelW(main),right:right-(second?labelW(second):size),top:top+size*.6,bottom:bottom-(showCats||scatter?size*1.7:size*.4)};
  if(area.right-area.left<10||area.bottom-area.top<10)return c.toDataURL('image/png');
  const plotFill=kid(kid(plot,'spPr'),'solidFill');
  if(plotFill&&ctx.colorIn(plotFill)){g.fillStyle=ctx.colorIn(plotFill).hex;g.fillRect(area.left,area.top,area.right-area.left,area.bottom-area.top)}
  const vpos=(r,v)=>horizontal?area.left+(v-r.min)/(r.max-r.min)*(area.right-area.left):area.bottom-(v-r.min)/(r.max-r.min)*(area.bottom-area.top);
  // Gridlines and value labels
  g.lineWidth=.75;setFont(size);g.fillStyle=ink;
  for(const [i,r] of Object.values(ranges).slice(0,2).entries()){
    for(let v=r.min;v<=r.max+r.step*.001;v+=r.step){
      const p=vpos(r,v);
      if(i===0&&(r.ax?.grid??true)){g.strokeStyle=gridColor;g.beginPath();if(horizontal){g.moveTo(p,area.top);g.lineTo(p,area.bottom)}else{g.moveTo(area.left,p);g.lineTo(area.right,p)}g.stroke()}
      if(r.ax?.deleted)continue;
      g.fillStyle=ink;
      if(horizontal){g.textAlign='center';g.textBaseline='top';g.fillText(format(v,r.fmt),p,area.bottom+size*.4)}
      else{g.textAlign=i?'left':'right';g.textBaseline='middle';g.fillText(format(v,r.fmt),i?area.right+size*.3:area.left-size*.3,p)}
    }
  }
  // Category axis line and labels
  const band=(horizontal?area.bottom-area.top:area.right-area.left)/Math.max(1,count);
  const cpos=i=>horizontal?(catAxis?.reverse?area.top+band*(i+.5):area.bottom-band*(i+.5)):area.left+band*(i+.5);
  g.strokeStyle=mix(ink,'#ffffff',.4);g.lineWidth=1;g.beginPath();
  const zero=vpos(main,Math.max(main.min,Math.min(main.max,0)));
  if(horizontal){g.moveTo(zero,area.top);g.lineTo(zero,area.bottom)}else{g.moveTo(area.left,zero);g.lineTo(area.right,zero)}
  g.stroke();
  if(showCats&&!scatter){
    g.fillStyle=ink;
    const every=horizontal?Math.max(1,Math.ceil(size*1.2/band)):Math.max(1,Math.ceil((Math.max(...cats.map(c2=>g.measureText(String(c2??'')).width),1)+size)/band));
    for(let i=0;i<count;i+=every){
      const label=formatCat(cats[i],groups[0].series[0].catFmt);
      if(horizontal){g.textAlign='right';g.textBaseline='middle';g.fillText(label,area.left-size*.4,cpos(i),catW)}
      else{g.textAlign='center';g.textBaseline='top';g.fillText(label,cpos(i),area.bottom+size*.4,band*every)}
    }
  }
  // Series
  for(const gr of groups){
    const r=gr.range;
    if(gr.type==='barChart'){
      const gap=+val(kid(gr.node,'gapWidth'),150)/100,stacked=gr.grouping!=='clustered'&&gr.grouping!=='standard';
      const overlap=+val(kid(gr.node,'overlap'),stacked?100:0)/100;
      const n=gr.series.length,slots=stacked?1:n-(n-1)*overlap;
      const bw=band/(slots+gap);
      const base=[],neg=[];
      gr.series.forEach((s,si2)=>{
        for(let i=0;i<s.vals.length;i++){
          let v=s.vals[i];if(v==null)continue;
          let from=0;
          if(gr.grouping==='percentStacked'){const tot=gr.series.reduce((a,t)=>a+Math.abs(t.vals[i]||0),0)||1;v/=tot}
          if(stacked){if(v>=0){from=base[i]||0;base[i]=from+v}else{from=neg[i]||0;neg[i]=from+v}}
          const off=stacked?0:si2*bw*(1-overlap);
          const start=cpos(i)-(horizontal?-1:1)*(band/2-bw*gap/2)+(horizontal?-1:1)*off;
          const a=vpos(r,from),b=vpos(r,from+v);
          g.fillStyle=s.points[i]||(gr.vary&&n===1?auto(i):s.fill);
          if(horizontal)g.fillRect(Math.min(a,b),start-bw,Math.abs(b-a),bw);
          else g.fillRect(start,Math.min(a,b),bw,Math.abs(b-a));
          if(s.labels){
            setFont(size*.9);const label=format(s.vals[i],s.fmt);
            if(stacked){
              // Stacked bars show the value in the middle of each piece.
              g.fillStyle=contrast(s.points[i]||(gr.vary&&n===1?auto(i):s.fill));g.textAlign='center';g.textBaseline='middle';
              if(horizontal)g.fillText(label,(a+b)/2,start-bw/2);else g.fillText(label,start+bw/2,(a+b)/2);
            }else{
              g.fillStyle=ink;g.textAlign=horizontal?'left':'center';g.textBaseline=horizontal?'middle':'bottom';
              if(horizontal)g.fillText(label,b+size*.3,start-bw/2);else g.fillText(label,start+bw/2,b-size*.2);
            }
          }
        }
      });
    }else if(/^(line|area|radar|stock)Chart$/.test(gr.type)||gr.type==='scatterChart'||gr.type==='bubbleChart'){
      const xr=scatter&&gr===scatter?(()=>{const xs=gr.series.flatMap(s=>s.cats.map(Number)).filter(v=>isFinite(v));const n2=nice(Math.min(...xs,0),Math.max(...xs,1));return n2})():null;
      const xpos=(s,i)=>xr?area.left+((+s.cats[i])-xr.min)/(xr.max-xr.min)*(area.right-area.left):cpos(i);
      const stacked=gr.grouping==='stacked'||gr.grouping==='percentStacked';
      const base=[];
      const list=gr.type==='areaChart'?[...gr.series]:gr.series;
      for(const s of list){
        const pts=[];
        for(let i=0;i<s.vals.length;i++){
          let v=s.vals[i];if(v==null)continue;
          if(gr.grouping==='percentStacked'){const tot=gr.series.reduce((a,t)=>a+Math.abs(t.vals[i]||0),0)||1;v/=tot}
          const from=stacked?base[i]||0:0;if(stacked)base[i]=from+v;
          pts.push([xpos(s,i),vpos(r,from+v),vpos(r,from)]);
        }
        if(!pts.length)continue;
        if(gr.type==='areaChart'){
          g.fillStyle=s.fill;g.globalAlpha=stacked?1:.85;g.beginPath();g.moveTo(pts[0][0],pts[0][2]);
          for(const p of pts)g.lineTo(p[0],p[1]);
          for(const p of [...pts].reverse())g.lineTo(p[0],p[2]);
          g.closePath();g.fill();g.globalAlpha=1;
        }else{
          if(!s.noLine){
            g.strokeStyle=s.line;g.lineWidth=2.25*k;g.lineJoin='round';g.beginPath();
            pts.forEach((p,i)=>i?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]));g.stroke();
          }
          const markers=gr.type==='scatterChart'||(gr.type==='lineChart'&&on(kid(gr.node,'marker'))&&s.marker);
          if(markers){g.fillStyle=s.line;for(const p of pts){g.beginPath();g.arc(p[0],p[1],2.5*k,0,Math.PI*2);g.fill()}}
        }
        if(s.labels){g.fillStyle=ink;setFont(size*.9);g.textAlign='center';g.textBaseline='bottom';s.vals.forEach((v,i)=>{if(v!=null)g.fillText(format(v,s.fmt),xpos(s,i),vpos(r,v)-size*.4)})}
      }
      if(xr){g.fillStyle=ink;setFont(size);g.textAlign='center';g.textBaseline='top';for(let v=xr.min;v<=xr.max+xr.step*.001;v+=xr.step)g.fillText(format(v,null),area.left+(v-xr.min)/(xr.max-xr.min)*(area.right-area.left),area.bottom+size*.4)}
    }
  }
  return c.toDataURL('image/png');
}
function formatCat(v,fmt){
  if(v==null)return '';
  if(fmt&&/[dmy]/i.test(fmt)&&!isNaN(+v)){
    const d=new Date(Date.UTC(1899,11,30)+(+v)*86400000);
    return /m{3}/i.test(fmt)?d.toLocaleDateString('en-US',{month:'short',year:/y/i.test(fmt)?'2-digit':undefined,timeZone:'UTC'}):d.toLocaleDateString('en-US',{timeZone:'UTC'});
  }
  return String(v);
}
function drawKey(g,e,x,y,s){
  g.fillStyle=e.color;g.strokeStyle=e.color;
  if(e.line){g.lineWidth=2;g.beginPath();g.moveTo(x,y+s/2);g.lineTo(x+s,y+s/2);g.stroke()}
  else g.fillRect(x,y,s,s);
}
function drawPie(g,gr,box,auto,size,ink,ctx){
  const s=gr.series[0],vals=s.vals.map(v=>Math.max(0,v||0)),total=vals.reduce((a,b)=>a+b,0)||1;
  const cx=(box.left+box.right)/2,cy=(box.top+box.bottom)/2,r=Math.max(4,Math.min(box.right-box.left,box.bottom-box.top)/2-size*.5);
  const hole=gr.type==='doughnutChart'?(+val(kid(gr.node,'holeSize'),50))/100:0;
  let a=-Math.PI/2+(+val(kid(gr.node,'firstSliceAng'),0))*Math.PI/180;
  const bg=ctx.scheme('bg1');
  vals.forEach((v,i)=>{
    const sweep=v/total*Math.PI*2;
    g.fillStyle=s.points[i]||auto(i);g.beginPath();g.moveTo(cx,cy);g.arc(cx,cy,r,a,a+sweep);g.closePath();g.fill();
    g.strokeStyle=bg;g.lineWidth=1;g.stroke();
    if((s.labels||s.pctLabels)&&v){
      const mid=a+sweep/2,lr=hole?r*(1+hole)/2:r*.65;
      g.fillStyle=contrast(s.points[i]||auto(i));g.font=size+'px sans-serif';g.textAlign='center';g.textBaseline='middle';
      g.fillText(s.pctLabels?Math.round(v/total*100)+'%':format(s.vals[i],s.fmt),cx+Math.cos(mid)*lr,cy+Math.sin(mid)*lr);
    }
    a+=sweep;
  });
  if(hole){g.save();g.globalCompositeOperation='destination-out';g.beginPath();g.arc(cx,cy,r*hole,0,Math.PI*2);g.fill();g.restore()}
}
function contrast(hex){const [r,g2,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));return r*.3+g2*.59+b*.11>150?'#202020':'#ffffff'}
function mix(a,b,t){
  const p=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
  const x=p(a),y=p(b);
  return '#'+x.map((v,i)=>Math.round(v*(1-t)+y[i]*t).toString(16).padStart(2,'0')).join('');
}
