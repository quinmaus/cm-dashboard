// Charts float on the sheet like Google Sheets charts: drag to move, drag a corner
// to resize. Their settings live in the Charts panel. Each chart's settings save
// with the draft; its place on the sheet saves in the workbook itself.
import {createElement,useEffect,useRef} from 'react';
import {TYPES,STACKABLE,PERIODS,COMBINE,PALETTE,MAX_CELLS,detect,shape,config,parseA1,toA1,shift} from './chart-data.js';
export {number,detect,shape,config} from './chart-data.js';

const KEY='cm-chart',SIZE={width:480,height:300};
const MUTATIONS={'sheet.mutation.insert-row':['row',true],'sheet.mutation.remove-rows':['row',false],
  'sheet.mutation.insert-col':['col',true],'sheet.mutation.remove-col':['col',false]};

function colors(){
  const css=getComputedStyle(document.documentElement);
  const pick=(name,fallback)=>css.getPropertyValue(name).trim()||fallback;
  const dark=document.documentElement.dataset.theme==='dark';
  return {dark,palette:PALETTE[dark?'dark':'light'],ink:pick('--ink',dark?'#efefef':'#191919'),
    muted:pick('--muted',dark?'#9c9c9c':'#666'),line:pick('--line',dark?'#333':'#e3e3e3'),surface:pick('--surface',dark?'#191919':'#fff')};
}
const LIGHT={palette:PALETTE.light,ink:'#191919',muted:'#666666',line:'#e3e3e3',surface:'#ffffff',dark:false};

let Chart;
async function library(){return Chart??=(await import('chart.js/auto')).default}

// One Univer component draws every chart; it hands its box to whichever charts() instance is current.
let current=null;
function Float({data}){
  const ref=useRef(null),id=data?.id;
  useEffect(()=>current?.attach(id,ref.current),[id]);
  return createElement('div',{ref,className:'chart-float'});
}
const registered=new WeakSet();

export function charts({host,book,changed,report}){
  let list=[],cards=new Map(),timer,placing=0;
  const views=new Map(),trash=new Map();
  const el=(tag,props={},...kids)=>{
    const e=document.createElement(tag);
    for(const [k,v] of Object.entries(props))k.includes('-')||k==='role'?e.setAttribute(k,v):e[k]=v;
    e.append(...kids);return e;
  };
  const sheetOf=spec=>book()?.getSheetBySheetId(spec.sheet);
  function read(spec){
    const sheet=sheetOf(spec);
    if(!sheet)return {error:'The sheet for this chart was deleted.'};
    if(!spec.range)return {error:'The cells for this chart were deleted. Select new cells and choose Use selection.',sheet};
    const range=sheet.getRange(spec.range);
    if(range.getWidth()*range.getHeight()>MAX_CELLS)return {error:'Charts can use up to 10,000 cells.',sheet};
    return {values:range.getValues(),display:range.getDisplayValues(),sheet};
  }
  const table=spec=>{
    const data=read(spec);
    return data.error?{labels:[],series:[],notes:[data.error],sheet:data.sheet}:{...shape(data.values,data.display,spec),sheet:data.sheet};
  };
  function fromSelection(){
    const sheet=book().getActiveSheet();
    let range=sheet.getActiveRange();
    // With one cell selected, chart the sheet's whole table.
    if(!range||range.getWidth()*range.getHeight()<2)range=sheet.getDataRange();
    if(!range||range.getWidth()*range.getHeight()<2)throw Error('Select the cells to chart first, including any header row and label column.');
    if(range.getWidth()*range.getHeight()>MAX_CELLS)throw Error('Select up to 10,000 cells for a chart.');
    return {sheet:sheet.getSheetId(),range:range.getA1Notation()};
  }

  // On the sheet.
  function place(spec,at){
    const sheet=sheetOf(spec);
    if(!sheet||sheet.getFloatDomById?.(spec.id))return;
    if(!at){
      // Just right of the data, level with its top row.
      const r=parseA1(spec.range)||{r1:0,c2:-1};
      // Positions count from the sheet's corner, headers included.
      const cfg=sheet.getSheet?.().getConfig?.()||{};
      let x=(cfg.rowHeader?.hidden?0:cfg.rowHeader?.width??46)+16,y=cfg.columnHeader?.hidden?0:cfg.columnHeader?.height??20;
      for(let c=0;c<=r.c2;c++)x+=sheet.getColumnWidth(c);
      for(let i=0;i<r.r1;i++)y+=sheet.getRowHeight(i);
      at={left:x,top:y,...SIZE};
    }
    placing++;
    try{sheet.addFloatDomToPosition({componentKey:KEY,allowTransform:true,data:{id:spec.id},
      initPosition:{startX:at.left,startY:at.top,endX:at.left+at.width,endY:at.top+at.height}},spec.id)}
    finally{placing--}
  }
  function unplace(spec){
    const sheet=sheetOf(spec);
    if(!sheet?.getFloatDomById?.(spec.id))return;
    placing++;try{sheet.removeFloatDom(spec.id)}finally{placing--}
  }
  // Places charts that aren't on the sheet yet, and removes leftovers of deleted charts.
  function sync(){
    if(!book())return;
    const ids=new Set(list.map(s=>s.id));
    for(const sheet of book().getSheets())for(const f of sheet.getAllFloatDoms?.()||[])
      if(f.componentKey===KEY&&!ids.has(f.id)){placing++;try{sheet.removeFloatDom(f.id)}finally{placing--}}
    list.forEach(s=>place(s));
  }
  function attach(id,box){
    if(!box)return;
    const spec=list.find(s=>s.id===id);
    const canvas=el('canvas',{role:'img'}),edit=el('button',{type:'button',className:'chart-edit',textContent:'Edit',title:'Edit chart'});
    edit.onclick=e=>{e.stopPropagation();focus(id)};
    // Keep clicks on the button from starting a drag.
    edit.onpointerdown=e=>e.stopPropagation();
    box.replaceChildren(canvas,edit);
    const view={box,canvas,graph:null,kind:null};
    views.get(id)?.graph?.destroy();
    views.set(id,view);
    if(spec)library().then(()=>draw(spec));
    return ()=>{if(views.get(id)===view){view.graph?.destroy();views.delete(id)}};
  }

  async function add(){
    const at=fromSelection(),data=read(at);
    const guess=detect(data.values,data.display);
    const t=shape(data.values,data.display,{...guess,count:null});
    const type=t.dates?t.count!=null?'column':'line':t.count!==null?'bar':guess.labels&&guess.headers&&data.values.length>13?'line':'column';
    const spec={id:crypto.randomUUID(),...at,...guess,count:null,type,title:'',stacked:false};
    list.push(spec);place(spec);changed();await render();
    focus(spec.id);
  }
  function remove(spec){
    unplace(spec);
    list=list.filter(s=>s!==spec);changed();render();
  }
  function update(spec,patch){Object.assign(spec,patch);changed();draw(spec)}
  function focus(id){
    if(host.hidden){host.hidden=false;render().then(()=>focus(id));return}
    const card=cards.get(id)?.card;
    if(!card)return;
    card.scrollIntoView({block:'nearest'});
    card.classList.remove('flash');void card.offsetWidth;card.classList.add('flash');
  }

  // The panel.
  function card(spec){
    const title=el('input',{value:spec.title,placeholder:'Chart title','aria-label':'Chart title',maxLength:120});
    title.oninput=()=>update(spec,{title:title.value});
    const select=(label,options,value,onchange)=>{
      const s=el('select',{'aria-label':label});
      for(const [v,text] of Object.entries(options))s.add(new Option(text,v,false,v===value));
      s.onchange=()=>onchange(s.value);return s;
    };
    const stacked=toggle('Stacked','stacked');
    const type=select('Chart type',TYPES,spec.type,v=>{update(spec,{type:v});stacked.hidden=!STACKABLE.has(v)});
    stacked.hidden=!STACKABLE.has(spec.type);
    const range=el('input',{value:spec.range||'','aria-label':'Cells','title':'Cells, for example A1:C8',className:'chart-range'});
    range.onchange=()=>{
      const r=parseA1(range.value.trim());
      if(!r){range.value=spec.range||'';return report(Error('Enter cells like A1:C8.'))}
      update(spec,{range:toA1(r)});range.value=spec.range;
    };
    const use=el('button',{textContent:'Use selection',type:'button'});
    use.onclick=()=>{
      try{
        const at=fromSelection(),moved=at.sheet!==spec.sheet;
        if(moved)unplace(spec);
        range.value=at.range;update(spec,at);
        if(moved)place(spec);
      }catch(e){report(e)}
    };
    function toggle(label,key){
      const box=el('input',{type:'checkbox',checked:!!spec[key]});
      box.onchange=()=>update(spec,{[key]:box.checked});
      return el('label',{},box,' '+label);
    }
    const measure=el('select',{'aria-label':'What to chart',className:'chart-measure'});
    measure.onchange=()=>update(spec,{count:measure.value==='auto'?'numbers':Number(measure.value)});
    const combine=select('Repeated labels',COMBINE,spec.combine||'sum',v=>update(spec,{combine:v}));
    const period=select('Group dates by',PERIODS,spec.period||'exact',v=>update(spec,{period:v}));
    const combineRow=el('div',{className:'chart-row',hidden:true},el('span',{textContent:'Repeated labels'}),combine);
    const periodRow=el('div',{className:'chart-row',hidden:true},el('span',{textContent:'Group dates by'}),period);
    const axisTitle=(label,key)=>{
      const i=el('input',{value:spec[key]||'',placeholder:label,'aria-label':label,maxLength:80});
      i.oninput=()=>update(spec,{[key]:i.value});return i;
    };
    const legend=select('Legend',{auto:'Legend: automatic',bottom:'Legend: bottom',top:'Legend: top',right:'Legend: right',none:'No legend'},spec.legend||'auto',v=>update(spec,{legend:v}));
    const more=el('details',{className:'chart-more'},el('summary',{textContent:'Axis titles and legend'}),
      el('div',{className:'chart-row'},axisTitle('Horizontal axis title','xTitle')),
      el('div',{className:'chart-row'},axisTitle('Vertical axis title','yTitle')),
      el('div',{className:'chart-row'},legend));
    const show=el('button',{textContent:'Show',type:'button',title:'Go to the sheet with this chart'});
    show.onclick=()=>{const s=sheetOf(spec);if(s){book().setActiveSheet(s);place(spec)}};
    const png=el('button',{textContent:'PNG',type:'button',title:'Download as PNG'});
    png.onclick=async()=>{const blob=await picture(spec);if(blob)download(blob,(spec.title||'Chart').replace(/[\\/:*?"<>|]/g,'_')+'.png')};
    const del=el('button',{textContent:'Remove',type:'button'});
    del.onclick=()=>remove(spec);
    const note=el('p',{className:'chart-note',role:'status'}),where=el('small');
    const cardEl=el('section',{className:'chart-card'},
      el('div',{className:'chart-row'},title,type),note,
      el('div',{className:'chart-row'},el('span',{textContent:'Chart'}),measure),
      combineRow,periodRow,
      el('div',{className:'chart-row'},where,range,use),
      el('div',{className:'chart-row chart-options'},toggle('Headers in first row','headers'),toggle('Labels in first column','labels'),stacked),
      more,
      el('div',{className:'chart-row chart-actions'},show,png,del));
    return {card:cardEl,note,where,measure,combineRow,combine,periodRow,period};
  }
  function draw(spec){
    const t=table(spec),view=views.get(spec.id),c=cards.get(spec.id);
    if(c){
      c.where.textContent=t.sheet?t.sheet.getSheetName()+' ·':'';
      c.note.textContent=t.notes.join(' ');
      const options=[['auto','Numbers in each column'],...(t.columns||[]).map((name,i)=>[String(i),'How often each '+name+' appears'])];
      const chosen=t.count!=null?String(t.count):'auto';
      c.measure.replaceChildren(...options.map(([v,label])=>new Option(label,v,false,v===chosen)));
      c.combineRow.hidden=!t.repeats||t.count!=null;
      if(t.combine)c.combine.value=t.combine;
      c.periodRow.hidden=!t.dates;
      if(t.period)c.period.value=t.period;
    }
    if(!view||!Chart)return;
    view.canvas.setAttribute('aria-label',(spec.title||TYPES[spec.type]+' chart')+(t.series.length?': '+t.series.map(s=>s.name).join(', '):''));
    view.box.dataset.empty=t.series.length?'':t.notes[0]||'No data';
    const cfg=config(spec,t,colors());
    const points=!cfg.data.labels;
    // Rebuild when the chart type changes; otherwise update in place to keep hover smooth.
    if(view.graph&&view.kind===spec.type&&view.points===points){
      view.graph.data=cfg.data;view.graph.options=cfg.options;view.graph.update('none');
    }else{
      view.graph?.destroy();view.graph=new Chart(view.canvas,cfg);view.kind=spec.type;view.points=points;
    }
  }
  async function render(){
    await library();
    cards=new Map();
    if(host.hidden){list.forEach(draw);return}
    const header=el('header',{},el('h2',{textContent:'Charts'}),
      Object.assign(el('button',{textContent:'Add from selection',type:'button',className:'primary'}),{onclick:()=>add().catch(report)}),
      Object.assign(el('button',{textContent:'Close',type:'button'}),{onclick:()=>{host.hidden=true}}));
    host.replaceChildren(header);
    host.append(el('p',{className:'chart-empty',textContent:list.length
      ?'Drag a chart to move it, or drag its corner to resize it. Click a chart and press Delete to remove it.'
      :'Select a table, including its header row and label column, then choose Add from selection. The chart appears on the sheet, updates as you edit and saves with this spreadsheet.'}));
    for(const spec of list){const c=card(spec);cards.set(spec.id,c);host.append(c.card);draw(spec)}
  }
  async function picture(spec,theme=colors()){
    await library();
    const t=table(spec);
    if(!t.series.length)return null;
    const canvas=el('canvas',{width:960,height:540});
    const cfg=config(spec,t,theme);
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
  new MutationObserver(()=>list.forEach(draw)).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  const self={
    get list(){return list},
    // Registers the on-sheet chart component with a new editor.
    setup(api){current=self;if(!registered.has(api)){api.registerComponent(KEY,Float);registered.add(api)}},
    attach,
    load(saved=[]){list=saved.map(s=>({...s}));trash.clear();sync();return render()},
    async show(){
      const empty=!list.length;
      host.hidden=false;await render();
      if(empty){try{await add()}catch{/* empty sheet: the panel explains what to do */}}
    },
    toggle(){if(host.hidden)return this.show();host.hidden=true},
    // Follows rows and columns as they're inserted or removed, and notices charts deleted on the sheet.
    command(cmd){
      const move=MUTATIONS[cmd?.id],p=cmd?.params;
      if(move&&p?.range){
        const [axis,insert]=move;
        const start=axis==='row'?p.range.startRow:p.range.startColumn,end=axis==='row'?p.range.endRow:p.range.endColumn;
        let touched=false;
        for(const spec of list)if(spec.sheet===p.subUnitId&&spec.range){
          const next=shift(spec.range,axis,start,end-start+1,insert);
          if(next!==spec.range){spec.range=next;touched=true}
        }
        if(touched){changed();render()}
      }
      if(!placing&&/drawing/i.test(cmd?.id||'')&&book()){
        // A chart's box was deleted on the sheet (Delete key): drop the chart, but keep it for undo.
        const gone=list.filter(s=>{const sh=sheetOf(s);return sh&&!sh.getFloatDomById?.(s.id)});
        for(const s of gone)trash.set(s.id,s);
        const back=[...trash.values()].filter(s=>sheetOf(s)?.getFloatDomById?.(s.id)&&!list.includes(s));
        for(const s of back)trash.delete(s.id);
        if(gone.length||back.length){list=list.filter(s=>!gone.includes(s)).concat(back);changed();render()}
      }
    },
    // Redraws shortly after cells change.
    refresh(){if(!list.length)return;clearTimeout(timer);timer=setTimeout(()=>list.forEach(draw),150)},
    // Light-mode pictures for Excel and Google Sheets.
    async pictures(){
      const out=[];
      for(const spec of list){
        const blob=await picture(spec,LIGHT);
        const sheet=sheetOf(spec);
        if(blob)out.push({title:spec.title||TYPES[spec.type]+' chart',source:(sheet?.getSheetName()||'')+'!'+spec.range,png:await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(blob)})});
      }
      return out;
    },
    dispose(){clearTimeout(timer);for(const v of views.values())v.graph?.destroy();views.clear();cards=new Map();if(current===self)current=null}
  };
  return self;
}
