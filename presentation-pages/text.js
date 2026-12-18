// Rich text layout for slide text boxes.
// A text item has text (paragraphs split by \n) and these optional fields:
//   runs:  [[length, style], ...] where style may hold b, i, u, s, c (color),
//          sz (size), f (font), base (superscript percent), caps, sp (letter spacing), hl (highlight)
//   paras: [{al, lvl, ml, ind, bu:{ch, f, c, sz, auto, start}, ls, lp, sb, sa}, ...] one per paragraph
//   pad: [left, top, right, bottom], valign: top|middle|bottom, wrap: false, fit: 'shrink'

const quote=f=>'"'+String(f||'Arial').replace(/["\\]/g,'')+'"';
const serif=/georgia|times|garamond|cambria|book|serif|palatino|baskerville|didot|bodoni|minion|caslon/i;
const mono=/courier|consola|lucida console|monospace|\bmono\b|mono$|menlo|\bcode\b/i;
export function family(f){
  return quote(f)+', '+(mono.test(f)?'"Courier New", monospace':serif.test(f)?'Georgia, serif':'Arial, sans-serif');
}
export function cssFont(style,size){
  return (style.i?'italic ':'')+(style.b?'bold ':'')+Math.max(1,size).toFixed(2)+'px '+family(style.f);
}
const roman=(n,upper)=>{
  let s='';for(const [v,r] of [[1000,'m'],[900,'cm'],[500,'d'],[400,'cd'],[100,'c'],[90,'xc'],[50,'l'],[40,'xl'],[10,'x'],[9,'ix'],[5,'v'],[4,'iv'],[1,'i']])while(n>=v){s+=r;n-=v}
  return upper?s.toUpperCase():s;
};
const alpha=(n,upper)=>{let s='';while(n>0){n--;s=String.fromCharCode(97+n%26)+s;n=Math.floor(n/26)}return upper?s.toUpperCase():s};
export function numbering(type='arabicPeriod',n=1){
  const base=/^roman(Lc|Uc)/.test(type)?roman(n,type.startsWith('romanUc')):/^alpha(Lc|Uc)/.test(type)?alpha(n,type.startsWith('alphaUc')):String(n);
  if(/ParenBoth$/.test(type))return '('+base+')';
  if(/ParenR$/.test(type))return base+')';
  if(/Plain$/.test(type))return base;
  if(/Minus$/.test(type))return '- '+base+' -';
  return base+'.';
}
// Splits the item into paragraphs of styled pieces.
export function paragraphs(o){
  const text=String(o.text??''),base={b:!!o.bold,i:!!o.italic,c:o.fill,sz:o.size,f:o.font};
  const styles=[];let pos=0;
  for(const [len,st] of o.runs||[]){styles.push([pos,pos+len,st]);pos+=len}
  const out=[];let start=0;
  const parts=text.split('\n');
  parts.forEach((line,i)=>{
    const end=start+line.length,pieces=[];
    let at=start;
    for(let k=0;k<styles.length&&at<end;k++){
      const [s,e,st]=styles[k];
      if(e<=at||s>=end)continue;
      if(s>at){pieces.push({text:text.slice(at,s),style:base});at=s}
      const stop=Math.min(e,end);
      pieces.push({text:text.slice(at,stop),style:{...base,...st}});at=stop;
    }
    if(at<end)pieces.push({text:text.slice(at,end),style:base});
    // An empty paragraph keeps the style of its paragraph mark, for its line height.
    const hit=styles.find(([s,e])=>s<=end&&end<e)||styles.findLast(([s])=>s<=end);
    const endStyle=hit?{...base,...hit[2]}:base;
    out.push({pieces,endStyle,props:(o.paras&&o.paras[i])||{},index:i});
    start=end+1;
  });
  return out;
}
const breakable=/[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
function words(pieces){
  // Groups pieces into words; a word ends after whitespace or a CJK character.
  const out=[];let word=[];
  for(const p of pieces){
    const tokens=p.text.match(/\t|[^\s\t\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]+|[ \u00a0\u3000]+|[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]|\s/g)||[];
    for(const t of tokens){
      if(t==='\t'){if(word.length)out.push(word);out.push([{text:t,style:p.style,tab:true}]);word=[];continue}
      const space=/^\s+$/.test(t);
      if(space){word.push({text:t,style:p.style,space:true});out.push(word);word=[];continue}
      if(breakable.test(t)&&word.length){out.push(word);word=[]}
      word.push({text:t,style:p.style});
      if(breakable.test(t)){out.push(word);word=[]}
    }
  }
  if(word.length)out.push(word);
  return out;
}
function prepare(ctx,piece,k){
  const st=piece.style;let size=(st.sz||18)*k;
  let text=piece.text;
  if(st.caps==='all')text=text.toUpperCase();
  if(st.caps==='small'){text=text.toUpperCase();size*=.8}
  const shift=st.base?-st.base/100*(st.sz||18)*k:0;
  if(st.base)size*=.67;
  ctx.font=cssFont(st,size);
  if('letterSpacing' in ctx)ctx.letterSpacing=(st.sp||0)*k+'px';
  return {text,size,shift,font:ctx.font,width:ctx.measureText(text).width,style:st,space:piece.space,tab:piece.tab,full:(st.sz||18)*k};
}
// Lays out the text at font scale k. Returns lines and total height.
export function layout(ctx,o,k=1,spacing=0){
  const pad=o.pad||[0,0,0,0],width=Math.max(1,o.w-pad[0]-pad[2]),wrap=o.wrap!==false;
  const paras=paragraphs(o),lines=[];let y=0,prevAfter=0;
  const counters=[];
  paras.forEach((para,pi)=>{
    const p=para.props,lvl=p.lvl||0;
    const ml=(p.ml||0),ind=(p.ind||0);
    const pieces=para.pieces.filter(x=>x.text);
    const firstStyle=pieces[0]?.style||para.endStyle;
    const fontSize=(firstStyle.sz||18)*k;
    // Bullets and automatic numbering
    let bullet=null;
    if(p.bu&&pieces.length){
      let text=p.bu.ch||'•';
      counters.length=Math.min(counters.length,lvl+1);
      if(!p.bu.auto)counters.length=Math.min(counters.length,lvl);
      if(p.bu.auto){
        const c=counters[lvl];
        const n=c&&c.type===p.bu.auto?c.n+1:(p.bu.start||1);
        counters[lvl]={type:p.bu.auto,n};text=numbering(p.bu.auto,n);
      }
      bullet=prepare(ctx,{text,style:{...firstStyle,f:p.bu.f||firstStyle.f,c:p.bu.c||firstStyle.c,sz:(p.bu.sz||1)*(firstStyle.sz||18),b:p.bu.auto?firstStyle.b:false,i:false,u:0,s:0,base:0,caps:0,hl:0}},k);
    }else if(!p.bu)counters.length=Math.min(counters.length,lvl);
    const before=p.sb!=null?p.sb*k:p.sbp!=null?p.sbp*fontSize:0;
    const after=p.sa!=null?p.sa*k:p.sap!=null?p.sap*fontSize:0;
    y+=pi?Math.max(0,before+prevAfter):before;prevAfter=after;
    const firstX=ml+ind;
    let textX=bullet?(ind<0?Math.max(ml,firstX+bullet.width):firstX+bullet.width+bullet.full*.25):firstX;
    if(bullet&&ind<0&&firstX+bullet.width>ml)textX=firstX+bullet.width+bullet.full*.2;
    let line={segs:[],x:textX,start:textX,width:0,bullet:bullet?{...bullet,x:firstX}:null};
    const finish=last=>{
      // Trailing spaces do not count for alignment.
      let w=line.width;for(let i=line.segs.length-1;i>=0&&line.segs[i].space;i--)w-=line.segs[i].width;
      const sizes=line.segs.map(s=>s.full).concat(line.bullet?[line.bullet.full]:[]);
      const max=sizes.length?Math.max(...sizes):(para.endStyle.sz||18)*k;
      const base=max*1.2;
      const h=p.lp!=null?p.lp*k:base*((p.ls??1)-spacing);
      lines.push({...line,used:w,max,height:Math.max(h,max*.3),top:y,align:p.al||o.align||'left',last,avail:width-line.start});
      y+=Math.max(h,max*.3);
    };
    const place=seg=>{seg.x=line.width;line.segs.push(seg);line.width+=seg.width};
    for(const word of words(pieces)){
      if(word[0].tab){
        const at=line.start+line.width,stop=(Math.floor(at/72)+1)*72;
        place({...prepare(ctx,{...word[0],text:''},k),width:stop-at,tab:true});continue;
      }
      const segs=word.map(w=>prepare(ctx,w,k));
      const ww=segs.reduce((a,s)=>a+(s.space?0:s.width),0);
      if(wrap&&line.segs.length&&line.start+line.width+ww>width+.5){
        finish(false);line={segs:[],x:ml,start:ml,width:0,bullet:null};
        if(segs[0].space)continue;
      }
      if(wrap&&line.start+ww>width&&!segs[0].space){
        // Breaks a word that is wider than the box.
        for(const s of segs){
          let rest=s.text;
          while(rest){
            let n=rest.length;
            ctx.font=s.font;
            while(n>1&&line.start+line.width+ctx.measureText(rest.slice(0,n)).width>width)n--;
            if(n<rest.length&&line.segs.length&&line.start+line.width+ctx.measureText(rest.slice(0,1)).width>width){finish(false);line={segs:[],x:ml,start:ml,width:0,bullet:null};continue}
            const part=rest.slice(0,n);place({...s,text:part,width:ctx.measureText(part).width});rest=rest.slice(n);
            if(rest){finish(false);line={segs:[],x:ml,start:ml,width:0,bullet:null}}
          }
        }
        continue;
      }
      for(const s of segs)place(s);
    }
    finish(true);
  });
  return {lines,height:y};
}
// Draws the text of an item in its own box coordinates (0,0 is the top left corner).
export function drawText(ctx,o){
  const pad=o.pad||[0,0,0,0],avail=o.h-pad[1]-pad[3];
  let k=1,spacing=0,result=layout(ctx,o);
  if(o.fit==='shrink'&&result.height>avail+.5){
    let lo=.2,hi=1;spacing=.1;
    for(let i=0;i<9;i++){const mid=(lo+hi)/2;if(layout(ctx,o,mid,spacing).height>avail)hi=mid;else lo=mid}
    k=lo;result=layout(ctx,o,k,spacing);
  }
  const {lines,height}=result;
  const top=pad[1]+(o.valign==='middle'?(avail-height)/2:o.valign==='bottom'?avail-height:0);
  ctx.textBaseline='alphabetic';ctx.textAlign='left';
  const left=pad[0],box=o.w-pad[0]-pad[2];
  for(const line of lines){
    const baseline=top+line.top+line.height-line.max*.27;
    let x=left+line.start,gap=0;
    const free=box-line.start-line.used;
    if(line.align==='center')x+=free/2;
    else if(line.align==='right')x+=free;
    else if(line.align==='justify'&&!line.last){const n=line.segs.filter(s=>s.space).length;if(n)gap=free/n}
    if(line.bullet){
      const b=line.bullet,bx=line.align==='center'?x-(line.start-b.x):line.align==='right'?x-(line.start-b.x):left+b.x;
      paint(ctx,b,bx,baseline);
    }
    let extra=0;
    for(const s of line.segs){paint(ctx,s,x+s.x+extra,baseline);if(s.space)extra+=gap}
  }
  if('letterSpacing' in ctx)ctx.letterSpacing='0px';
}
function paint(ctx,s,x,baseline){
  if(!s.text||s.tab)return;
  const st=s.style,y=baseline+s.shift;
  ctx.font=s.font;if('letterSpacing' in ctx)ctx.letterSpacing=(st.sp||0)+'px';
  if(st.hl){ctx.fillStyle=st.hl;ctx.fillRect(x,y-s.size*.92,s.width,s.size*1.18)}
  ctx.fillStyle=/^#[\da-f]{6}$/i.test(st.c)?st.c:'#202020';
  ctx.globalAlpha=st.a??1;
  ctx.fillText(s.text,x,y);
  const t=Math.max(.6,s.size/16);
  if(st.u)ctx.fillRect(x,y+s.size*.1,s.width,t);
  if(st.u==='dbl')ctx.fillRect(x,y+s.size*.1+t*2,s.width,t);
  if(st.s)ctx.fillRect(x,y-s.size*.3,s.width,t);
  ctx.globalAlpha=1;
}
// Keeps runs and paragraph settings lined up with the text after an edit.
export function retext(o,next){
  const before=String(o.text??'');
  if(!o.runs&&!o.paras)return {};
  let a=0,b=0;
  while(a<before.length&&before[a]===next[a])a++;
  while(b<before.length-a&&b<next.length-a&&before[before.length-1-b]===next[next.length-1-b])b++;
  const removed=before.slice(a,before.length-b),added=next.slice(a,next.length-b);
  const out={};
  if(o.runs){
    const chars=[];
    for(const [len,st] of o.runs)for(let i=0;i<len;i++)chars.push(st);
    while(chars.length<before.length)chars.push(chars.at(-1)||{});
    chars.length=before.length;
    const fill=chars[a-1]&&before[a-1]!=='\n'?chars[a-1]:chars[a]||chars[a-1]||{};
    chars.splice(a,removed.length,...Array(added.length).fill(fill));
    const runs=[];
    for(const st of chars){const last=runs.at(-1);if(last&&last[1]===st)last[0]++;else runs.push([1,st])}
    out.runs=runs.length?runs:[[0,fill]];
  }
  if(o.paras){
    const p0=before.slice(0,a).split('\n').length-1;
    const gone=removed.split('\n').length-1,made=added.split('\n').length-1;
    const keep=o.paras[p0]??{};
    out.paras=[...o.paras.slice(0,p0),...Array(made+1).fill(keep),...o.paras.slice(p0+gone+1)];
  }
  return out;
}
// Removes one style key from every run and paragraph, so a box-wide setting applies.
export function clearStyle(o,key){
  const out={};
  if(o.runs)out.runs=o.runs.map(([len,st])=>{const {[key]:_,...rest}=st;return [len,rest]});
  return out;
}
