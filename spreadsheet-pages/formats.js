import Papa from 'papaparse';

function value(v) {
  if(v instanceof Date) return {v:v.getTime()/86400000+25569,t:2,s:{n:{pattern:'yyyy-mm-dd hh:mm'}}};
  if(typeof v==='boolean') return {t:3,v:Number(v)};
  if(typeof v==='number') return {t:2,v};
  return {v:String(v?.text ?? v?.error ?? v?.richText?.map(t=>t.text).join('') ?? v ?? ''),t:1};
}
function color(c) {return c?.argb ? {rgb:'#'+c.argb.slice(-6)} : undefined}
function sheet(data,name) {
  const id=crypto.randomUUID();
  data.sheetOrder.push(id);
  return data.sheets[id]={id,name,rowCount:1000,columnCount:26,cellData:{},rowData:{},columnData:{},mergeData:[]};
}
function place(s,r,c,cell) {
  s.rowCount=Math.max(s.rowCount,r+1);
  s.columnCount=Math.max(s.columnCount,c+1);
  (s.cellData[r]??={})[c]=cell;
}
export async function parse(bytes,csv=false) {
  const data={sheets:{},sheetOrder:[]};
  if(csv) {
    const ws=sheet(data,'Sheet1');
    const rows=Papa.parse(new TextDecoder().decode(bytes),{skipEmptyLines:false});
    if(rows.errors.some(e=>e.type==='Quotes')) throw Error('Check the quotation marks in this CSV.');
    rows.data.forEach((row,r)=>row.forEach((v,c)=>{
      if(v!=='')place(ws,r,c,value(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v)&&v.length<16?Number(v):v));
    }));
    return data;
  }
  const Excel=(await import('exceljs')).default;
  const book=new Excel.Workbook();
  await book.xlsx.load(bytes);
  book.eachSheet(ws=>{
    const s=sheet(data,ws.name);
    ws.columns?.forEach((col,i)=>{if(col.width) s.columnData[i]={w:Math.round(col.width*7+5),hd:+!!col.hidden}});
    ws.eachRow((row,r)=>{
      if(row.height||row.hidden)s.rowData[r-1]={h:(row.height||15)*4/3,hd:+!!row.hidden};
      row.eachCell((cell,c)=>{
        if(cell.isMerged&&cell.master!==cell)return;
        const out=value(cell.formula?cell.result:cell.value);
        if(cell.formula){out.f='='+cell.formula; if(cell.result==null){delete out.v;delete out.t}}
        const font=cell.font||{};
        out.s={...out.s,ff:font.name,fs:font.size,bl:+!!font.bold,it:+!!font.italic,ul:{s:+!!font.underline},
          cl:color(font.color),bg:color(cell.fill?.fgColor),ht:{left:1,center:2,right:3}[cell.alignment?.horizontal]};
        if(cell.numFmt)out.s.n={pattern:cell.numFmt};
        place(s,r-1,c-1,out);
      });
    });
    for(const merge of ws.model.merges||[]) {
      const [a,b]=merge.split(':').map(ref=>ws.getCell(ref));
      s.mergeData.push({startRow:a.row-1,endRow:b.row-1,startColumn:a.col-1,endColumn:b.col-1});
    }
  });
  if(!data.sheetOrder.length)throw Error('No worksheets found.');
  return data;
}
function argb(c) {
  const hex=c?.rgb?.replace('#','');
  if(/^[\da-f]{6}$/i.test(hex))return {argb:'FF'+hex};
}
export async function excel(data,pictures=[]) {
  const Excel=(await import('exceljs')).default;
  const book=new Excel.Workbook();
  book.calcProperties.fullCalcOnLoad=true;
  for(const id of data.sheetOrder){
    const s=data.sheets[id],ws=book.addWorksheet(s.name);
    for(const [i,col] of Object.entries(s.columnData||{})){
      const dst=ws.getColumn(+i+1);
      if(col.w)dst.width=Math.max(1,(col.w-5)/7);
      dst.hidden=!!col.hd;
    }
    for(const [i,row] of Object.entries(s.rowData||{})){
      const dst=ws.getRow(+i+1);
      if(row.h)dst.height=row.h*.75;
      dst.hidden=!!row.hd;
    }
    for(const [r,row] of Object.entries(s.cellData||{})) for(const [c,src] of Object.entries(row||{})){
      if(!src)continue;
      const cell=ws.getCell(+r+1,+c+1);
      const v=src.p?.body?.dataStream?.trimEnd() ?? (src.t===3?!!src.v:src.v);
      cell.value=src.f?{formula:src.f.replace(/^=/,''),result:v}:v;
      const st=typeof src.s==='string'?data.styles[src.s]:src.s;
      if(!st)continue;
      cell.font={name:st.ff||'Calibri',size:st.fs||11,bold:!!st.bl,italic:!!st.it,underline:!!st.ul?.s,color:argb(st.cl)};
      if(argb(st.bg))cell.fill={type:'pattern',pattern:'solid',fgColor:argb(st.bg)};
      if(st.n?.pattern)cell.numFmt=st.n.pattern;
      cell.alignment={horizontal:[undefined,'left','center','right'][st.ht],wrapText:st.tb===3};
    }
    for(const m of s.mergeData||[])ws.mergeCells(m.startRow+1,m.startColumn+1,m.endRow+1,m.endColumn+1);
  }
  // Excel and Google Sheets can't read our charts, so they travel as pictures on their own tab.
  if(pictures.length){
    const names=new Set(book.worksheets.map(w=>w.name.toLowerCase()));
    let name='Charts';
    for(let n=2;names.has(name.toLowerCase());n++)name='Charts '+n;
    const ws=book.addWorksheet(name);
    pictures.forEach((p,i)=>{
      const top=i*24;
      ws.getCell(top+1,1).value=p.title+(p.source?' ('+p.source+')':'');
      ws.getCell(top+1,1).font={bold:true};
      ws.addImage(book.addImage({base64:p.png,extension:'png'}),{tl:{col:0,row:top+1},ext:{width:720,height:405}});
    });
  }
  return book.xlsx.writeBuffer();
}
export async function flat(type,rows) {
  if(type==='csv')return '\ufeff'+Papa.unparse(rows,{escapeFormulae:true});
  const [head,...body]=rows;
  if(type==='md'){
    const line=row=>'| '+row.map(x=>String(x??'').replaceAll('|','\\|').replace(/\r?\n/g,'<br>')).join(' | ')+' |';
    return [line(head),line(head.map(()=>'---')),...body.map(line)].join('\n');
  }
  const {jsPDF}=await import('jspdf'),{autoTable}=await import('jspdf-autotable');
  const pdf=new jsPDF({orientation:head.length>5?'landscape':'portrait'});
  autoTable(pdf,{head:[head],body,horizontalPageBreak:true,headStyles:{fillColor:[25,89,74]},styles:{fontSize:9}});
  return pdf.output('blob');
}
