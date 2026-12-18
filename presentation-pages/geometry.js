// Draws PowerPoint shape outlines. Preset shapes follow the guide formulas in
// ECMA-376 presetShapeDefinitions.xml (stored as presets.json).
import presets from './presets.json';

const deg=v=>v/60000*Math.PI/180;
const builtins=(w,h)=>{
  const ss=Math.min(w,h),ls=Math.max(w,h);
  return {w,h,l:0,t:0,r:w,b:h,hc:w/2,vc:h/2,ss,ls};
};
function lookup(vars,name){
  if(name in vars)return vars[name];
  const n=+name;if(!isNaN(n))return n;
  let m=/^(w|h|ss|ls)d(\d+)$/.exec(name);if(m)return vars[m[1]]/+m[2];
  m=/^(\d*)cd(\d+)$/.exec(name);if(m)return (+m[1]||1)*21600000/+m[2];
  return 0;
}
function formula(vars,text){
  const [op,...args]=text.trim().split(/\s+/),[x,y,z]=args.map(a=>lookup(vars,a));
  switch(op){
    case '*/':return x*y/z;
    case '+-':return x+y-z;
    case '+/':return (x+y)/z;
    case '?:':return x>0?y:z;
    case 'abs':return Math.abs(x);
    case 'at2':return Math.atan2(y,x)*180/Math.PI*60000;
    case 'cat2':return x*Math.cos(Math.atan2(z,y));
    case 'sat2':return x*Math.sin(Math.atan2(z,y));
    case 'cos':return x*Math.cos(deg(y));
    case 'sin':return x*Math.sin(deg(y));
    case 'tan':return x*Math.tan(deg(y));
    case 'max':return Math.max(x,y);
    case 'min':return Math.min(x,y);
    case 'mod':return Math.sqrt(x*x+y*y+z*z);
    case 'pin':return y<x?x:y>z?z:y;
    case 'sqrt':return Math.sqrt(x);
    case 'val':return x;
  }
  return 0;
}
export const known=name=>!!presets[name];
// Evaluates a list of guides ([name, formula] pairs) for a custom shape of size w by h.
export function evaluate(guides,w,h){
  const vars=builtins(w,h);
  for(const [name,f] of guides)vars[name]=formula(vars,f);
  return name=>lookup(vars,name);
}

// Returns the guide values for a preset at the given size.
function guides(def,w,h,adj){
  const vars=builtins(w,h);
  for(const [name,f] of def.av||[])vars[name]=adj&&adj[name]!=null?+adj[name]:formula(vars,f);
  for(const [name,f] of def.gd||[])vars[name]=formula(vars,f);
  return vars;
}

// Resolves a preset or custom path list into numeric commands in box pixels.
export function outline(o){
  const w=Math.max(o.w,0.01),h=Math.max(o.h,0.01);
  if(o.path)return o.path.map(p=>scale(p,w,h));
  const def=presets[o.geom]||presets.rect,vars=guides(def,w,h,o.adj);
  return (def.path||[]).map(p=>{
    const d=p.d.map(([c,...a])=>[c,...a.map(v=>lookup(vars,v))]);
    return scale({...p,d},w,h);
  });
}
function scale(p,w,h){
  const sx=p.w?w/p.w:1,sy=p.h?h/p.h:1;
  if(sx===1&&sy===1)return p;
  const d=p.d.map(([c,...a])=>{
    if(c==='A')return [c,a[0]*sx,a[1]*sy,a[2],a[3]];
    return [c,...a.map((v,i)=>i%2?v*sy:v*sx)];
  });
  return {...p,d,w:0,h:0};
}
// The text box inside a preset (for example the inner rectangle of an ellipse).
export function textBox(o){
  const def=presets[o.geom];
  if(!def?.rect||o.path)return {x:0,y:0,w:o.w,h:o.h};
  const vars=guides(def,o.w,o.h,o.adj),[l,t,r,b]=def.rect.map(v=>lookup(vars,v));
  return {x:l,y:t,w:r-l,h:b-t};
}
// Builds a Path2D (or any object with the canvas path methods) from commands.
// Also returns the start and end points with their directions for arrowheads.
export function trace(target,d){
  let x=0,y=0,sx=0,sy=0,last=null;
  const ends={};
  const note=(px,py,nx,ny)=>{
    if(!ends.start)ends.start={x:px,y:py,dx:nx-px,dy:ny-py};
    last={x:nx,y:ny,dx:nx-px,dy:ny-py};
  };
  for(const [c,...a] of d){
    if(c==='M'){x=sx=a[0];y=sy=a[1];target.moveTo(x,y)}
    else if(c==='L'){note(x,y,a[0],a[1]);x=a[0];y=a[1];target.lineTo(x,y)}
    else if(c==='C'){
      if(!ends.start)ends.start={x,y,dx:a[0]-x,dy:a[1]-y};
      target.bezierCurveTo(...a);last={x:a[4],y:a[5],dx:a[4]-a[2],dy:a[5]-a[3]};x=a[4];y=a[5];
    }else if(c==='Q'){
      if(!ends.start)ends.start={x,y,dx:a[0]-x,dy:a[1]-y};
      target.quadraticCurveTo(...a);last={x:a[2],y:a[3],dx:a[2]-a[0],dy:a[3]-a[1]};x=a[2];y=a[3];
    }else if(c==='A'){
      const [wR,hR,st,sw]=a;
      const param=v=>Math.atan2(wR*Math.sin(deg(v)),hR*Math.cos(deg(v)));
      let t0=param(st),t1=param(st+sw);
      if(Math.abs(sw)>=21600000)t1=t0+Math.sign(sw)*Math.PI*2;
      else if(sw>0)while(t1<t0)t1+=Math.PI*2;
      else while(t1>t0)t1-=Math.PI*2;
      const cx=x-wR*Math.cos(t0),cy=y-hR*Math.sin(t0);
      if(wR>0&&hR>0)target.ellipse(cx,cy,wR,hR,0,t0,t1,sw<0);
      const nx=cx+wR*Math.cos(t1),ny=cy+hR*Math.sin(t1);
      const s=Math.sign(sw)||1;
      if(!ends.start)ends.start={x,y,dx:-s*wR*Math.sin(t0),dy:s*hR*Math.cos(t0)};
      last={x:nx,y:ny,dx:-s*wR*Math.sin(t1),dy:s*hR*Math.cos(t1)};
      x=nx;y=ny;
    }else if(c==='Z'){target.closePath();x=sx;y=sy;ends.closed=true}
  }
  if(ends.start&&ends.start.dx===0&&ends.start.dy===0)ends.start=null;
  ends.end=last;return ends;
}
// Flattens commands into points, for export as a PowerPoint custom shape.
export function points(d){
  const out=[];
  const rec={
    moveTo:(x,y)=>out.push({x,y,moveTo:true}),lineTo:(x,y)=>out.push({x,y}),
    bezierCurveTo:(a,b,c,e,x,y)=>out.push({x,y,curve:{type:'cubic',x1:a,y1:b,x2:c,y2:e}}),
    quadraticCurveTo:(a,b,x,y)=>out.push({x,y,curve:{type:'quadratic',x1:a,y1:b}}),
    ellipse(cx,cy,rx,ry,r,t0,t1,ccw){
      const n=Math.max(4,Math.ceil(Math.abs(t1-t0)/(Math.PI/12)));
      for(let i=1;i<=n;i++){const t=t0+(t1-t0)*i/n;out.push({x:cx+rx*Math.cos(t),y:cy+ry*Math.sin(t)})}
    },
    closePath:()=>out.push({close:true})
  };
  trace(rec,d);return out;
}
