// Charts that live beside the grid, update as cells change and save with the draft.
const TYPES={column:'Column',bar:'Bar',line:'Line',area:'Area',pie:'Pie',doughnut:'Doughnut',scatter:'Scatter'};
const STACKABLE=new Set(['column','bar','area']);
const ROUND=new Set(['pie','doughnut']);
// Validated categorical palette, fixed order, stepped separately for each mode.
const PALETTE={
  light:['#257de0','#f47230','#00b894','#f2a600','#ee7fac','#008a17','#6a4ce2','#ec4647'],
  dark:['#338ced','#e76624','#00a888','#d28e05','#e24d8b','#0aac23','#9887ef','#eb6263']
};
const MAX_SERIES=8,MAX_CATEGORIES=20,MAX_CELLS=10000,A1=/^\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?$/i;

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
const columnName=c=>'Column '+(c>=26?String.fromCharCode(64+Math.floor(c/26)):'')+String.fromCharCode(65+c%26);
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

// Turns the cells of a range into labels and series. Blank rows are skipped.
export function shape(values,display,spec){
  let rows=values.map((r,i)=>({raw:r,text:display[i]}));
  const head=spec.headers?rows.shift():null;
  rows=rows.filter(r=>r.raw.some(v=>!blank(v)));
  const first=spec.labels?1:0,width=values[0]?.length||0;
  const labels=rows.map((r,i)=>spec.labels?String(r.text[0]??''):String(i+1));
  let series=[];
  for(let c=first;c<width;c++){
    const data=rows.map(r=>number(r.raw[c]));
    if(data.every(v=>v===null))continue;
    series.push({name:head?String(head.text[c]??'').trim()||'Series '+(series.length+1):'Series '+(series.length+1),data});
  }
  const notes=[];
  const columns=Array.from({length:width},(_,c)=>head?String(head.text[c]??'').trim()||columnName(c):columnName(c));
  // Text-only tables (names, emails, statuses) chart how often each value appears.
  let count=Number.isInteger(spec.count)&&spec.count<width?spec.count:null;
  if(count===null&&!series.length&&spec.count!=='numbers')count=columns.findIndex((_,c)=>rows.some(r=>!blank(r.text[c])));
  if(count!==null&&count>=0){
    const tally=new Map();
    for(const r of rows){const v=String(r.text[count]??'').trim();if(v)tally.set(v,(tally.get(v)||0)+1)}
    let pairs=[...tally].sort((a,b)=>b[1]-a[1]);
    if(pairs.length>MAX_CATEGORIES){
      const rest=pairs.slice(MAX_CATEGORIES-1).reduce((sum,p)=>sum+p[1],0);
      notes.push(`Showing the ${MAX_CATEGORIES-1} most common of ${pairs.length} values; the rest are grouped as Other.`);
      pairs=[...pairs.slice(0,MAX_CATEGORIES-1),['Other',rest]];
    }
    return {labels:pairs.map(p=>p[0]),series:[{name:'Count of '+columns[count],data:pairs.map(p=>p[1])}],notes,columns,count,x:pairs.map((_,i)=>i+1)};
  }
  if(!rows.length)notes.push('This range has no rows with data.');
  else if(!series.length)notes.push('No numbers found. Include a column of numbers, or choose a column to count.');
  if(series.length>MAX_SERIES){notes.push(`Showing the first ${MAX_SERIES} of ${series.length} number columns.`);series=series.slice(0,MAX_SERIES)}
  return {labels,series,notes,columns,count:null,x:spec.labels?rows.map(r=>number(r.raw[0])):rows.map((r,i)=>i+1)};
}

function colors(){
  const css=getComputedStyle(document.documentElement);
  const pick=(name,fallback)=>css.getPropertyValue(name).trim()||fallback;
  const dark=document.documentElement.dataset.theme==='dark';
  return {dark,palette:PALETTE[dark?'dark':'light'],ink:pick('--ink',dark?'#efefef':'#191919'),
    muted:pick('--muted',dark?'#9c9c9c':'#666'),line:pick('--line',dark?'#333':'#e3e3e3'),surface:pick('--surface',dark?'#191919':'#fff')};
}

// Builds a Chart.js configuration for one chart.
export function config(spec,table,theme){
  const {palette,ink,muted,line,surface}=theme;
  const type=spec.type,stacked=STACKABLE.has(type)&&!!spec.stacked;
  const background={id:'surface',beforeDraw(c){const g=c.ctx;g.save();g.globalCompositeOperation='destination-over';g.fillStyle=surface;g.fillRect(0,0,c.width,c.height);g.restore()}};
  const font={family:'system-ui,sans-serif',size:12};
  const plugins={
    title:{display:!!spec.title,text:spec.title,color:ink,font:{...font,size:15,weight:'600'},padding:{bottom:10}},
    legend:{display:ROUND.has(type)||table.series.length>1,position:'bottom',labels:{color:ink,font,boxWidth:12,boxHeight:12,useBorderRadius:true,borderRadius:3}},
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
  const axis={grid:{color:line,drawTicks:false},border:{display:false},ticks:{color:muted,font,padding:6},stacked};
  const axisFor=()=>({...axis,ticks:{...axis.ticks}});
  const datasets=table.series.map((s,i)=>{
    const color=palette[i];
    if(type==='scatter')return {label:s.name,data:s.data.map((y,j)=>({x:table.x[j],y})).filter(p=>p.x!==null&&p.y!==null),
      backgroundColor:color,borderColor:surface,borderWidth:2,pointRadius:5,pointHoverRadius:7};
    if(type==='line'||type==='area')return {label:s.name,data:s.data,borderColor:color,backgroundColor:color+(type==='area'?'55':''),
      borderWidth:2,pointRadius:table.labels.length>40?0:3,pointHoverRadius:5,tension:0,spanGaps:true,
      fill:type==='area'?(stacked&&i?'-1':'origin'):false};
    return {label:s.name,data:s.data,backgroundColor:color,borderRadius:4,borderSkipped:stacked?false:'start',
      borderColor:surface,borderWidth:stacked?{top:2}:0,categoryPercentage:.8,barPercentage:.9};
  });
  const horizontal=type==='bar';
  const scales=type==='scatter'?{x:{...axisFor(),type:'linear'},y:axisFor()}:{x:{...axisFor(),grid:{display:horizontal,color:line}},y:{...axisFor(),grid:{display:!horizontal,color:line}}};
  scales[horizontal?'x':'y'].beginAtZero=type!=='line';
  if(table.count!=null&&type!=='scatter')scales[horizontal?'x':'y'].ticks.precision=0;
  if(type!=='scatter')scales[horizontal?'y':'x'].ticks.callback=function(v){const t=String(this.getLabelForValue(v));return t.length>28?t.slice(0,27)+'…':t};
  return {type:type==='column'||type==='bar'?'bar':type==='area'?'line':type,plugins:[background],
    data:{labels:table.labels,datasets},
    options:{animation:false,maintainAspectRatio:false,indexAxis:horizontal?'y':'x',plugins,scales,
      interaction:{mode:plugins.tooltip.mode,intersect:plugins.tooltip.intersect}}};
}

let Chart;
async function library(){return Chart??=(await import('chart.js/auto')).default}

export function charts({host,book,changed,report}){
  let list=[],cards=new Map(),timer;
  const el=(tag,props={},...kids)=>{
    const e=document.createElement(tag);
    for(const [k,v] of Object.entries(props))k.includes('-')||k==='role'?e.setAttribute(k,v):e[k]=v;
    e.append(...kids);return e;
  };
  const sheetOf=spec=>book().getSheetBySheetId(spec.sheet);
  function read(spec){
    const sheet=sheetOf(spec);
    if(!sheet)return {error:'The sheet for this chart was deleted.'};
    const range=sheet.getRange(spec.range);
    if(range.getWidth()*range.getHeight()>MAX_CELLS)return {error:'Charts can use up to 10,000 cells.'};
    return {values:range.getValues(),display:range.getDisplayValues(),sheet};
  }
  function fromSelection(){
    const sheet=book().getActiveSheet();
    let range=sheet.getActiveRange();
    // With one cell selected, chart the sheet's whole table.
    if(!range||range.getWidth()*range.getHeight()<2)range=sheet.getDataRange();
    if(!range||range.getWidth()*range.getHeight()<2)throw Error('Select the cells to chart first, including any header row and label column.');
    if(range.getWidth()*range.getHeight()>MAX_CELLS)throw Error('Select up to 10,000 cells for a chart.');
    return {sheet:sheet.getSheetId(),range:range.getA1Notation()};
  }
  async function add(){
    const at=fromSelection(),{values,display}=read(at);
    const guess=detect(values,display);
    const table=shape(values,display,{...guess,count:null});
    const type=table.count!==null?'bar':guess.labels&&guess.headers&&values.length>13?'line':'column';
    const spec={id:crypto.randomUUID(),...at,...guess,count:null,type,title:'',stacked:false};
    list.push(spec);changed();await render();
    cards.get(spec.id)?.card.scrollIntoView({block:'nearest'});
  }
  function update(spec,patch){Object.assign(spec,patch);changed();draw(spec)}
  function card(spec){
    const title=el('input',{value:spec.title,placeholder:'Chart title','aria-label':'Chart title',maxLength:120});
    title.oninput=()=>update(spec,{title:title.value});
    const type=el('select',{'aria-label':'Chart type'});
    for(const [v,label] of Object.entries(TYPES))type.add(new Option(label,v,false,v===spec.type));
    const range=el('input',{value:spec.range,'aria-label':'Cells','title':'Cells, for example A1:C8',className:'chart-range'});
    range.onchange=()=>{
      const v=range.value.trim().toUpperCase();
      if(!A1.test(v)){range.value=spec.range;return report(Error('Enter cells like A1:C8.'))}
      update(spec,{range:v});
    };
    const use=el('button',{textContent:'Use selection',type:'button'});
    use.onclick=()=>{try{const at=fromSelection();range.value=at.range;update(spec,at)}catch(e){report(e)}};
    const toggle=(label,key)=>{
      const box=el('input',{type:'checkbox',checked:!!spec[key]});
      box.onchange=()=>update(spec,{[key]:box.checked});
      return el('label',{},box,' '+label);
    };
    const stacked=toggle('Stacked','stacked');
    const measure=el('select',{'aria-label':'What to chart',className:'chart-measure'});
    measure.onchange=()=>update(spec,{count:measure.value==='auto'?'numbers':Number(measure.value)});
    type.onchange=()=>{update(spec,{type:type.value});stacked.hidden=!STACKABLE.has(type.value)};
    stacked.hidden=!STACKABLE.has(spec.type);
    const png=el('button',{textContent:'PNG',type:'button',title:'Download as PNG'});
    png.onclick=async()=>{const blob=await picture(spec);if(blob)download(blob,(spec.title||'Chart').replace(/[\\/:*?"<>|]/g,'_')+'.png')};
    const remove=el('button',{textContent:'Remove',type:'button'});
    remove.onclick=()=>{list=list.filter(s=>s!==spec);changed();render()};
    const canvas=el('canvas',{role:'img'}),note=el('p',{className:'chart-note',role:'status'}),where=el('small');
    const cardEl=el('section',{className:'chart-card'},
      el('div',{className:'chart-row'},title,type),
      el('div',{className:'chart-canvas'},canvas),note,
      el('div',{className:'chart-row'},el('span',{textContent:'Chart'}),measure),
      el('div',{className:'chart-row'},where,range,use),
      el('div',{className:'chart-row chart-options'},toggle('Headers in first row','headers'),toggle('Labels in first column','labels'),stacked),
      el('div',{className:'chart-row chart-actions'},png,remove));
    return {card:cardEl,canvas,note,where,measure,graph:null};
  }
  function draw(spec){
    const view=cards.get(spec.id);
    if(!view||!Chart)return;
    const data=read(spec);
    view.where.textContent=data.sheet?data.sheet.getSheetName()+' ·':'';
    const table=data.error?{labels:[],series:[],notes:[data.error]}:shape(data.values,data.display,spec);
    view.note.textContent=table.notes.join(' ');
    const options=[['auto','Numbers in each column'],...(table.columns||[]).map((name,c)=>[String(c),'How often each '+name+' appears'])];
    const chosen=table.count!=null?String(table.count):'auto';
    view.measure.replaceChildren(...options.map(([v,label])=>new Option(label,v,false,v===chosen)));
    view.canvas.setAttribute('aria-label',(spec.title||TYPES[spec.type]+' chart')+(table.series.length?': '+table.series.map(s=>s.name).join(', '):''));
    const cfg=config(spec,table,colors());
    // Rebuild when the chart type changes; otherwise update in place to keep hover smooth.
    if(view.graph&&view.graph.config.type===cfg.type&&view.kind===spec.type){
      view.graph.data=cfg.data;view.graph.options=cfg.options;view.graph.update('none');
    }else{
      view.graph?.destroy();view.graph=new Chart(view.canvas,cfg);view.kind=spec.type;
    }
  }
  async function render(){
    await library();
    for(const view of cards.values())view.graph?.destroy();
    cards=new Map();
    const header=el('header',{},el('h2',{textContent:'Charts'}),
      Object.assign(el('button',{textContent:'Add from selection',type:'button',className:'primary'}),{onclick:()=>add().catch(report)}),
      Object.assign(el('button',{textContent:'Close',type:'button'}),{onclick:()=>{host.hidden=true}}));
    host.replaceChildren(header);
    if(!list.length)host.append(el('p',{className:'chart-empty',textContent:'Select a table, including its header row and label column, then choose Add from selection. Charts update as you edit and save with this spreadsheet.'}));
    for(const spec of list){const view=card(spec);cards.set(spec.id,view);host.append(view.card);draw(spec)}
  }
  async function picture(spec,theme=colors()){
    await library();
    const data=read(spec);
    if(data.error)return null;
    const table=shape(data.values,data.display,spec);
    if(!table.series.length)return null;
    const canvas=el('canvas',{width:960,height:540});
    const cfg=config(spec,table,theme);
    cfg.options.responsive=false;cfg.options.devicePixelRatio=1.5;
    const graph=new Chart(canvas,cfg);
    const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));
    graph.destroy();
    return blob;
  }
  function download(blob,name){
    const a=el('a',{href:URL.createObjectURL(blob),download:name});
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  new MutationObserver(()=>{if(!host.hidden)list.forEach(draw)}).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  return {
    get list(){return list},
    load(saved=[]){list=saved.map(s=>({...s}));if(!host.hidden)render();},
    async show(){
      const empty=!list.length;
      host.hidden=false;await render();
      if(empty){try{await add()}catch{/* empty sheet: the panel explains what to do */}}
    },
    toggle(){return host.hidden?this.show():(host.hidden=true)},
    // Redraws shortly after cells change.
    refresh(){if(host.hidden||!list.length)return;clearTimeout(timer);timer=setTimeout(()=>list.forEach(draw),200)},
    // Light-mode pictures for Excel and Google Sheets.
    async pictures(){
      const light={palette:PALETTE.light,ink:'#191919',muted:'#666666',line:'#e3e3e3',surface:'#ffffff',dark:false};
      const out=[];
      for(const spec of list){
        const blob=await picture(spec,light);
        const sheet=sheetOf(spec);
        if(blob)out.push({title:spec.title||TYPES[spec.type]+' chart',source:(sheet?.getSheetName()||'')+'!'+spec.range,png:await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(blob)})});
      }
      return out;
    },
    dispose(){clearTimeout(timer);for(const view of cards.values())view.graph?.destroy();cards=new Map()}
  };
}
