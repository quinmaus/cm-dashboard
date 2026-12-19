// Keeps a shared workbook in the normal Spreadsheet editor in step with the
// live room. Cells merge one by one; sheet layout (sizes, names, merges,
// styles) and each chart sync as a whole, so the last change wins.
export function split(data){
  const cells=new Map();
  const sheets={};
  for(const id of data.sheetOrder){
    const {cellData,...sheet}=data.sheets[id];
    sheets[id]=sheet;
    for(const [r,row] of Object.entries(cellData||{}))for(const [c,cell] of Object.entries(row||{})){
      if(!cell)continue;
      const value={...cell};
      if(typeof value.s==='string')value.s=data.styles[value.s];
      if(value.f){delete value.v;delete value.t}
      cells.set(JSON.stringify([id,+r,+c]),JSON.stringify(value));
    }
  }
  return {cells,layout:JSON.stringify({...data,id:'shared',name:'Shared',sheets,styles:{}})};
}

// doc: the room's Y.Doc. seed: {data,charts} when this browser created the room.
// book()/setBook(): the editor's current workbook. graphs: the Charts panel.
// edited(): called after the grid changes, local or remote.
export function share({doc,seed,api,book,setBook,graphs,panel,edited}){
  const entries=doc.getMap('workbook'),charts=doc.getMap('charts');
  let baseline,chartBase=new Map(),applying=false,waiting=false,timer,chartTimer;
  if(seed&&!entries.has('layout'))doc.transact(()=>{
    const initial=split(seed.data);
    entries.set('layout',initial.layout);
    initial.cells.forEach((v,k)=>entries.set(k,v));
    (seed.charts||[]).forEach((s,i)=>charts.set(s.id,JSON.stringify({...s,order:i})));
  });
  function rebuild(){
    const data=JSON.parse(entries.get('layout'));
    for(const sheet of Object.values(data.sheets))sheet.cellData={};
    for(const [key,v] of entries){
      if(key==='layout')continue;
      const [id,r,c]=JSON.parse(key);
      if(data.sheets[id])(data.sheets[id].cellData[r]??={})[c]=JSON.parse(v);
    }
    if(book())api.disposeUnit(book().getId());
    const next=api.createWorkbook({...data,id:crypto.randomUUID()});
    setBook(next);
    baseline=split(next.save());
    next.onCommandExecuted(cmd=>{
      if(applying||cmd.type!==2)return;
      edited(cmd);
      clearTimeout(timer);timer=setTimeout(push,60);
    });
  }
  function push(){
    if(applying||!book())return;
    const current=split(book().save());
    doc.transact(()=>{
      if(current.layout!==baseline.layout)entries.set('layout',current.layout);
      for(const [key,value] of current.cells)if(baseline.cells.get(key)!==value)entries.set(key,value);
      for(const key of baseline.cells.keys())if(!current.cells.has(key))entries.delete(key);
    },'local');
    baseline=current;
  }
  const changes=new Set();
  function apply(){
    if(!book())return;
    if(book().isCellEditing()){if(!waiting){waiting=true;setTimeout(()=>{waiting=false;apply()},150)}return}
    push();
    applying=true;
    try{
      if(changes.has('layout'))rebuild();
      else for(const key of changes){
        const [id,r,c]=JSON.parse(key);
        if(!book().getSheetBySheetId(id))continue;
        const value=entries.has(key)?JSON.parse(entries.get(key)):null;
        api.syncExecuteCommand('sheet.mutation.set-range-values',{unitId:book().getId(),subUnitId:id,
          cellValue:{[r]:{[c]:value?{v:null,t:null,f:null,p:null,s:null,...value}:null}}});
      }
      changes.clear();baseline=split(book().save());
    }finally{applying=false}
    edited();
  }
  // Charts: one entry per chart, ordered by position in the panel.
  const chartValues=()=>new Map(graphs.list.map((s,i)=>[s.id,JSON.stringify({...s,order:i})]));
  function pushCharts(){
    const current=chartValues();
    doc.transact(()=>{
      for(const [id,v] of current)if(chartBase.get(id)!==v)charts.set(id,v);
      for(const id of chartBase.keys())if(!current.has(id))charts.delete(id);
    },'local');
    chartBase=current;
  }
  function pullCharts(){
    clearTimeout(chartTimer);
    // Wait while someone is typing in a chart card, so the card isn't rebuilt under them.
    if(panel.contains(document.activeElement)&&document.activeElement.matches('input,select')){chartTimer=setTimeout(pullCharts,400);return}
    pushCharts();
    const list=Array.from(charts.values(),v=>JSON.parse(v)).sort((a,b)=>a.order-b.order||(a.id<b.id?-1:1));
    graphs.load(list.map(({order,...s})=>s));
    chartBase=chartValues();
  }
  rebuild();
  pullCharts();
  entries.observe((event,tx)=>{
    if(tx.origin!=='network')return;
    event.keysChanged.forEach(k=>changes.add(k));
    apply();
  });
  charts.observe((event,tx)=>{if(tx.origin==='network')pullCharts()});
  return {
    charts:pushCharts,
    dispose(){clearTimeout(timer);clearTimeout(chartTimer)}
  };
}
