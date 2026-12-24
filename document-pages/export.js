// The editor mounts only nearby pages. Bring each page into view before
// capturing it, and restore the reader's position even if conversion fails.
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));

// The open editor, set by phone.jsx.
export const view = {editor: null, exporting: false};

// Pages are captured at the size they are drawn, so draw them at 100% first.
async function pdf() {
  const {editor} = view, zoom = editor?.getZoom(), mode = editor?.getZoomMode();
  if (!editor || zoom === 1) return capture();
  view.exporting = true;
  try {
    editor.setZoom(1);
    await frame(); await frame();
    return await capture();
  } finally {
    if (mode.type === "fit") editor.setZoomMode(mode); else editor.setZoom(zoom);
    view.exporting = false;
  }
}

async function capture() {
  const [{jsPDF},{default:render}] = await Promise.all([import("jspdf"),import("html2canvas-pro")]);
  const pages = Array.from(document.querySelectorAll("main .docx-pages > .docx-page"));
  if (!pages.length) throw Error("Wait until the document has finished opening.");
  const progress = document.createElement("dialog");
  progress.className = "cmDialog";
  progress.oncancel = event => event.preventDefault();
  document.body.append(progress);
  progress.showModal();
  const positions = [];
  for(let el=pages[0].parentElement;el;el=el.parentElement) {
    if(el.scrollHeight>el.clientHeight || el.scrollWidth>el.clientWidth) positions.push([el,el.scrollLeft,el.scrollTop]);
  }
  let output;
  try {
    for (const [i,page] of pages.entries()) {
      progress.textContent = "Preparing page " + (i+1) + " of " + pages.length;
      page.scrollIntoView({behavior:"instant",block:"center"});
      await frame();
      for(let j=0;j<120 && page.dataset.materialized!=="true";j++)await frame();
      if (!page.isConnected || page.dataset.materialized!=="true") throw Error("A page is unavailable. Try again after layout finishes.");
      await document.fonts.ready;
      await Promise.all(Array.from(page.querySelectorAll("img"),image=>image.decode().catch(()=>{})));
      const size=[page.offsetWidth*.75,page.offsetHeight*.75];
      const orientation=size[0]>size[1]?"landscape":"portrait";
      if(!output)output=new jsPDF({orientation,unit:"pt",format:size,compress:true});
      else output.addPage(size,orientation);
      const canvas=await render(page,{backgroundColor:"#fff",logging:false,scale:2,
        onclone:(_,element)=>{
          for(let el=element;el;el=el.parentElement){
            el.style.transform="none";
            el.style.zoom="1";
            el.style.overflow="visible";
          }
          element.style.boxShadow="none";
        }});
      output.addImage(canvas.toDataURL("image/jpeg",.96),"JPEG",0,0,...size);
      canvas.width=canvas.height=0;
    }
    return {bytes:new Uint8Array(output.output("arraybuffer"))};
  } finally {
    for(const [el,x,y] of positions)el.scrollTo(x,y);
    progress.close();
    progress.remove();
  }
}

export const menu={
  reportIssue:false,
  printSettings:false,
  exporters:{
    pdf,
    markdown:async bytes=>(await import("@docx-editor.dev/docx-to-markdown")).exportMarkdown(bytes)
  }
};
