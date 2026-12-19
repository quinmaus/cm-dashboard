// Pure chart logic: reading cells, grouping rows and building Chart.js settings.
// No DOM here, so it can be tested on its own.
export const TYPES={column:'Column',bar:'Bar',line:'Line',area:'Area',pie:'Pie',doughnut:'Doughnut',scatter:'Scatter'};
export const STACKABLE=new Set(['column','bar','area']);
export const ROUND=new Set(['pie','doughnut']);
export const PERIODS={exact:'Exact date',day:'Day',week:'Week',month:'Month',year:'Year'};
export const COMBINE={sum:'Add them up',average:'Average them',none:'Keep each row'};
// Validated categorical palette, fixed order, stepped separately for each mode.
export const PALETTE={
  light:['#257de0','#f47230','#00b894','#f2a600','#ee7fac','#008a17','#6a4ce2','#ec4647'],
  dark:['#338ced','#e76624','#00a888','#d28e05','#e24d8b','#0aac23','#9887ef','#eb6263']
};
export const MAX_SERIES=8,MAX_CATEGORIES=20,MAX_CELLS=10000;

// Reads numbers typed as text too: "$1,200", "45%", "(30)", "1 500".
export function number(v){
  if(typeof v==='number')return Number.isFinite(v)?v:null;
  if(typeof v!=='string')return null;
  let s=v.trim();
  const negative=/^\(.*\)$/.test(s);
  if(negative)s=s.slice(1,-1).trim();
  const percent=s.endsWith('%');
  s=s.replace(/[%$€£¥\s,\u00a0]/g,'');
  if(!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(s))return null;
  let n=Number(s);
  if(percent)n/=100;
  return negative?-n:n;
}

// Dates are spreadsheet serial numbers: days since 1899-12-30, with the time as a fraction.
const DAY=86400000,EPOCH=25569;
const serialOf=ms=>ms/DAY+EPOCH;
const msOf=serial=>Math.round((serial-EPOCH)*DAY);
const DATE_TEXT=/\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}|[A-Za-z]{3,}\.? \d{1,2}|\d{1,2} [A-Za-z]{3,}/;
// A date as a serial number, or null. raw is the cell value, text what the cell shows.
export function dateOf(raw,text){
  const t=String(text??'').trim();
  if(typeof raw==='number')return Number.isFinite(raw)&&number(t)===null&&DATE_TEXT.test(t)?raw:null;
  if(typeof raw!=='string')return null;
  const s=raw.trim();
  let m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?(Z|[+-]\d\d:?\d\d)?$/);
  if(m){
    if(m[7])return serialOf(Date.parse(s.replace(' ','T')));
    return serialOf(Date.UTC(+m[1],m[2]-1,+m[3],+(m[4]||0),+(m[5]||0),+(m[6]||0)));
  }
  m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,? (\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?$/);
  if(m){
    let h=+(m[4]||0);
    if(m[7])h=h%12+(/p/i.test(m[7])?12:0);
    return serialOf(Date.UTC(+m[3],m[1]-1,+m[2],h,+(m[5]||0),+(m[6]||0)));
  }
  return null;
}
// Start of the period that holds a date, as a serial number.
export function bucket(serial,period){
  if(period==='exact')return serial;
  const d=new Date(msOf(Math.floor(serial)));
  if(period==='week')d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));
  if(period==='month')d.setUTCDate(1);
  if(period==='year')d.setUTCMonth(0,1);
  return serialOf(d.getTime());
}
export function formatDate(serial,period='day',withTime=false){
  const d=new Date(msOf(serial)),utc={timeZone:'UTC'};
  if(period==='year')return d.toLocaleDateString(undefined,{...utc,year:'numeric'});
  if(period==='month')return d.toLocaleDateString(undefined,{...utc,month:'short',year:'numeric'});
  const day=d.toLocaleDateString(undefined,{...utc,month:'short',day:'numeric',year:'numeric'});
  if(period==='week')return 'Week of '+day;
  return withTime?day+' '+d.toLocaleTimeString(undefined,{...utc,hour:'numeric',minute:'2-digit'}):day;
}

export const columnName=c=>'Column '+(c>=26?String.fromCharCode(64+Math.floor(c/26)):'')+String.fromCharCode(65+c%26);
const blank=v=>v==null||String(v).trim()==='';
const yearLike=v=>/^(1[89]|20|21)\d\d$/.test(String(v).trim());

// Guesses whether the first row holds names and the first column holds labels.
export function detect(values,display){
  const width=values[0]?.length||0,height=values.length;
  const textIn=(cells)=>cells.some(v=>!blank(v)&&number(v)===null);
  const col0=display.slice(1).map(r=>r[0]).filter(v=>!blank(v));
  const labels=width>1&&(textIn(display.slice(1).map(r=>r[0]))||(col0.length>0&&col0.every(yearLike)));
  const headers=height>1&&textIn(values[0].slice(labels?1:0));
  return {headers,labels};
}

// Finds which column holds dates, if most of its filled cells are dates.
function dateColumn(rows,c){
  const filled=rows.filter(r=>!blank(r.raw[c]));
  if(filled.length<2)return null;
  const serials=filled.map(r=>dateOf(r.raw[c],r.text[c]));
  const found=serials.filter(v=>v!==null);
  if(found.length<filled.length*.8)return null;
  return {times:found.some(v=>v%1!==0)};
}

// Turns the cells of a range into labels and series. Blank rows are skipped.
// Repeated labels can be added up or averaged, dates can be grouped by period,
// and text-only tables count how often each value appears.
export function shape(values,display,spec){
  let rows=values.map((r,i)=>({raw:r,text:display[i]}));
  const head=spec.headers?rows.shift():null;
  rows=rows.filter(r=>r.raw.some(v=>!blank(v)));
  const width=values[0]?.length||0,notes=[];
  const columns=Array.from({length:width},(_,c)=>head?String(head.text[c]??'').trim()||columnName(c):columnName(c));
  let series=[];
  for(let c=spec.labels?1:0;c<width;c++){
    const data=rows.map(r=>number(r.raw[c]));
    if(data.every(v=>v===null))continue;
    series.push({name:head?String(head.text[c]??'').trim()||'Series '+(series.length+1):'Series '+(series.length+1),data});
  }
  // Which column the rows are grouped by: the counted column, or the label column.
  let count=Number.isInteger(spec.count)&&spec.count<width?spec.count:null;
  if(count===null&&!series.length&&spec.count!=='numbers')count=columns.findIndex((_,c)=>rows.some(r=>!blank(r.text[c])));
  if(count<0)count=null;
  const by=count!==null?count:spec.labels?0:null;
  const dates=by===null?null:dateColumn(rows,by);
  const period=dates?(PERIODS[spec.period]?spec.period:dates.times?'day':'exact'):null;
  const keyOf=r=>{
    if(dates){const s=dateOf(r.raw[by],r.text[by]);return s===null?null:bucket(s,period)}
    const v=String(r.text[by]??'').trim();
    return v||null;
  };
  const labelOf=k=>dates?formatDate(k,period,period==='exact'&&dates.times):k;
  const base={notes,columns,count,dates:!!dates,period,repeats:false,combine:null};
  if(count!==null){
    const tally=new Map();
    for(const r of rows){const k=keyOf(r);if(k!==null)tally.set(k,(tally.get(k)||0)+1)}
    let pairs=[...tally];
    if(dates)pairs.sort((a,b)=>a[0]-b[0]);
    else{
      pairs.sort((a,b)=>b[1]-a[1]);
      if(pairs.length>MAX_CATEGORIES){
        const rest=pairs.slice(MAX_CATEGORIES-1).reduce((sum,p)=>sum+p[1],0);
        notes.push(`Showing the ${MAX_CATEGORIES-1} most common of ${pairs.length} values; the rest are grouped as Other.`);
        pairs=[...pairs.slice(0,MAX_CATEGORIES-1),['Other',rest]];
      }
    }
    return {...base,labels:pairs.map(p=>labelOf(p[0])),series:[{name:'Count of '+columns[count],data:pairs.map(p=>p[1])}],
      x:dates?pairs.map(p=>p[0]):pairs.map((_,i)=>i+1)};
  }
  if(!rows.length)notes.push('This range has no rows with data.');
  else if(!series.length)notes.push('No numbers found. Include a column of numbers, or choose a column to count.');
  if(series.length>MAX_SERIES){notes.push(`Showing the first ${MAX_SERIES} of ${series.length} number columns.`);series=series.slice(0,MAX_SERIES)}
  if(by===null)return {...base,labels:rows.map((_,i)=>String(i+1)),series,x:rows.map((_,i)=>i+1)};
  const keys=rows.map(keyOf);
  const repeats=new Set(keys).size<keys.length;
  const combine=COMBINE[spec.combine]?spec.combine:repeats?'sum':'none';
  if(combine==='none'||!repeats){
    let order=rows.map((_,i)=>i);
    if(dates)order=order.filter(i=>keys[i]!==null).sort((a,b)=>keys[a]-keys[b]);
    return {...base,repeats,combine,labels:order.map(i=>dates?labelOf(keys[i]):String(rows[i].text[by]??'')),
      series:series.map(s=>({...s,data:order.map(i=>s.data[i])})),x:dates?order.map(i=>keys[i]):rows.map(r=>number(r.raw[by]))};
  }
  // Group rows that share a label (or a date period), in order of first appearance.
  const groups=new Map();
  keys.forEach((k,i)=>{if(k!==null)(groups.get(k)??groups.set(k,[]).get(k)).push(i)});
  let order=[...groups.keys()];
  if(dates)order.sort((a,b)=>a-b);
  const total=(s,idx)=>{
    const vals=idx.map(i=>s.data[i]).filter(v=>v!==null);
    if(!vals.length)return null;
    const sum=vals.reduce((a,b)=>a+b,0);
    return combine==='average'?sum/vals.length:sum;
  };
  return {...base,repeats,combine,labels:order.map(labelOf),
    series:series.map(s=>({name:s.name,data:order.map(k=>total(s,groups.get(k)))})),x:dates?order:order.map((_,i)=>i+1)};
}

// Evenly spaced dates between lo and hi on day, month or year boundaries, at most about 8.
export function timeTicks(lo,hi,unit){
  const out=[];
  if(unit==='day'){
    const step=Math.max(1,[1,2,7,14,28].find(d=>(hi-lo)/d<=8)||28);
    for(let v=Math.ceil(lo);v<=hi;v+=step)out.push(v);
  }else{
    const start=new Date(msOf(Math.floor(lo)));
    const months=unit==='year'?12:1;
    const total=(new Date(msOf(hi)).getUTCFullYear()-start.getUTCFullYear())*12+new Date(msOf(hi)).getUTCMonth()-start.getUTCMonth();
    const step=months*Math.max(1,Math.ceil(total/months/8));
    const d=new Date(Date.UTC(start.getUTCFullYear(),unit==='year'?0:start.getUTCMonth(),1));
    for(;;){
      const v=serialOf(d.getTime());
      if(v>hi)break;
      if(v>=lo)out.push(v);
      d.setUTCMonth(d.getUTCMonth()+step);
    }
  }
  return out.length?out:[lo,hi];
}

// Builds a Chart.js configuration for one chart.
export function config(spec,table,theme){
  const {palette,ink,muted,line,surface}=theme;
  const type=spec.type,stacked=STACKABLE.has(type)&&!!spec.stacked;
  // Reads its color from the options, so a theme change can update a chart in place.
  const background={id:'surface',beforeDraw(c,_,o){const g=c.ctx;g.save();g.globalCompositeOperation='destination-over';g.fillStyle=o.color;g.fillRect(0,0,c.width,c.height);g.restore()}};
  const font={family:'system-ui,sans-serif',size:12};
  const legendAuto=ROUND.has(type)||table.series.length>1;
  const legend=spec.legend&&spec.legend!=='auto'?spec.legend:'bottom';
  const plugins={
    surface:{color:surface},
    title:{display:!!spec.title,text:spec.title,color:ink,font:{...font,size:15,weight:'600'},padding:{bottom:10}},
    legend:{display:legend!=='none'&&(legendAuto||!!spec.legend&&spec.legend!=='auto'),position:legend==='none'?'bottom':legend,
      labels:{color:ink,font,boxWidth:12,boxHeight:12,useBorderRadius:true,borderRadius:3}},
    tooltip:{mode:ROUND.has(type)||type==='scatter'?'nearest':'index',intersect:ROUND.has(type)||type==='scatter'}
  };
  if(ROUND.has(type)){
    // One series; small slices past the seventh fold into "Other".
    const s=table.series[0]||{data:[]};
    let slices=table.labels.map((label,i)=>({label,value:s.data[i]})).filter(x=>x.value>0);
    if(slices.length>MAX_SERIES){
      const other=slices.slice(MAX_SERIES-1).reduce((sum,x)=>sum+x.value,0);
      slices=[...slices.slice(0,MAX_SERIES-1),{label:'Other',value:other}];
    }
    return {type,plugins:[background],data:{labels:slices.map(x=>x.label),datasets:[{label:s.name,data:slices.map(x=>x.value),
      backgroundColor:slices.map((_,i)=>palette[i]),borderColor:surface,borderWidth:2}]},
      options:{animation:false,maintainAspectRatio:false,plugins,cutout:type==='doughnut'?'58%':0}};
  }
  const title=text=>({display:!!text,text,color:muted,font:{...font,weight:'600'}});
  const axis=()=>({grid:{color:line,drawTicks:false},border:{display:false},ticks:{color:muted,font,padding:6},stacked});
  // Line, area and scatter charts of dates use a real time scale, so gaps between dates show.
  const timeline=table.dates&&(type==='line'||type==='area'||type==='scatter');
  const points=type==='scatter'||timeline;
  const datasets=table.series.map((s,i)=>{
    const color=palette[i];
    const data=points?s.data.map((y,j)=>({x:table.x[j],y})).filter(p=>p.x!=null&&(type!=='scatter'||p.y!==null)):s.data;
    if(type==='scatter')return {label:s.name,data,backgroundColor:color,borderColor:surface,borderWidth:2,pointRadius:5,pointHoverRadius:7};
    if(type==='line'||type==='area')return {label:s.name,data,borderColor:color,backgroundColor:color+(type==='area'?'55':''),
      borderWidth:2,pointRadius:table.labels.length>40?0:3,pointHoverRadius:5,tension:0,spanGaps:true,clip:6,
      fill:type==='area'?(stacked&&i?'-1':'origin'):false};
    return {label:s.name,data,backgroundColor:color,borderRadius:4,borderSkipped:stacked?false:'start',
      borderColor:surface,borderWidth:stacked?{top:2}:0,categoryPercentage:.8,barPercentage:.9};
  });
  const horizontal=type==='bar';
  const scales={x:{...axis(),title:title(spec.xTitle)},y:{...axis(),title:title(spec.yTitle)}};
  const category=horizontal?'y':'x',value=horizontal?'x':'y';
  if(points){
    scales.x.type='linear';
    if(timeline&&table.x.length){
      const lo=Math.min(...table.x),hi=Math.max(...table.x);
      const byPeriod={year:'year',month:'month'}[table.period];
      const unit=hi-lo>1100?'year':byPeriod||(hi-lo>62?'month':'day');
      Object.assign(scales.x,{min:lo,max:hi,afterBuildTicks:axis=>{axis.ticks=timeTicks(lo,hi,unit).map(value=>({value}))}});
      Object.assign(scales.x.ticks,{callback:v=>formatDate(v,unit),maxRotation:0,autoSkip:true,autoSkipPadding:12});
      plugins.tooltip.callbacks={title:items=>items[0]?formatDate(items[0].parsed.x,table.period,table.period==='exact'):''};
    }
  }else{
    scales[category].grid.display=false;
    scales[category].ticks.callback=function(v){const t=String(this.getLabelForValue(v));return t.length>28?t.slice(0,27)+'…':t};
  }
  scales[value].beginAtZero=type!=='line';
  if(table.count!=null)scales[value].ticks.precision=0;
  return {type:type==='column'||type==='bar'?'bar':type==='area'?'line':type,plugins:[background],
    data:{labels:points?undefined:table.labels,datasets},
    options:{animation:false,maintainAspectRatio:false,indexAxis:horizontal?'y':'x',plugins,scales,
      interaction:{mode:timeline?'nearest':plugins.tooltip.mode,axis:'x',intersect:plugins.tooltip.intersect}}};
}

// Cell references: "B2:D9" <-> {r1,c1,r2,c2}, zero-based.
export function parseA1(a1){
  const m=String(a1).toUpperCase().replace(/\$/g,'').match(/^([A-Z]{1,3})(\d+)(?::([A-Z]{1,3})(\d+))?$/);
  if(!m)return null;
  const col=s=>[...s].reduce((n,ch)=>n*26+ch.charCodeAt(0)-64,0)-1;
  const r1=+m[2]-1,c1=col(m[1]),r2=m[4]?+m[4]-1:r1,c2=m[3]?col(m[3]):c1;
  return {r1:Math.min(r1,r2),c1:Math.min(c1,c2),r2:Math.max(r1,r2),c2:Math.max(c1,c2)};
}
export function toA1({r1,c1,r2,c2}){
  const col=n=>{let s='';for(n++;n>0;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s};
  return col(c1)+(r1+1)+':'+col(c2)+(r2+1);
}
// Moves a range after rows or columns are inserted or removed. Returns null if all of it was removed.
export function shift(a1,axis,start,count,insert){
  const r=parseA1(a1);
  if(!r)return a1;
  const [lo,hi]=axis==='row'?['r1','r2']:['c1','c2'];
  if(insert){
    if(start<=r[lo]){r[lo]+=count;r[hi]+=count}
    else if(start<=r[hi])r[hi]+=count;
  }else{
    const end=start+count-1,gone=i=>i>=start&&i<=end,map=i=>i<start?i:i-count;
    const lo2=gone(r[lo])?start:map(r[lo]),hi2=gone(r[hi])?start-1:map(r[hi]);
    if(hi2<lo2)return null;
    r[lo]=lo2;r[hi]=hi2;
  }
  return toA1(r);
}
