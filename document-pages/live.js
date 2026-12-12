import * as Y from 'yjs';
import {connect} from '../live/client.js';
import Quill from 'quill';
import 'quill/dist/quill.snow.css';
import {QuillBinding} from 'y-quill';
import {createStore,set} from 'idb-keyval';
import './style.css';
let stop,editor,binding;
export function mount(email){
  stop=connect(Y,email,(doc,container,seed)=>{
    const node=document.createElement('div');container.append(node);
    editor=new Quill(node,{theme:'snow',formats:['header','bold','italic','underline','strike','list','align'],
      modules:{toolbar:[[{header:[1,2,3,false]}],['bold','italic','underline','strike'],[{list:'ordered'},{list:'bullet'}],[{align:[]}],['clean']],history:{userOnly:true}}});
    const text=doc.getText('body');
    if(seed&&!text.length){
      const delta=editor.clipboard.convert({html:seed.html});
      text.applyDelta(delta.ops);
    }
    binding=new QuillBinding(text,editor);
  },async title=>{
    const {Document,Paragraph,TextRun,Packer}=await import('docx');
    const children=[];
    let runs=[];
    for(const op of editor.getContents().ops){
      const a=op.attributes||{};
      const lines=String(op.insert).split('\n');
      lines.forEach((line,i)=>{
        if(i){
          children.push(new Paragraph({children:runs,alignment:a.align,heading:a.header?'Heading'+a.header:undefined,
            bullet:a.list?{level:0}:undefined}));
          runs=[];
        }
        if(line)runs.push(new TextRun({text:line,bold:a.bold,italics:a.italic,underline:a.underline?{}:undefined,strike:a.strike}));
      });
    }
    const file=await Packer.toBlob(new Document({sections:[{children}]}));
    const key=crypto.randomUUID();
    await set(key,{key,title,bytes:new Uint8Array(await file.arrayBuffer()),stamp:Date.now()},createStore('cm-document-'+email,'drafts'));
    alert('Saved to Open → Documents on this device. Open the copy there to export or save to Google Drive.');
  });
}
export function lock(){stop?.();binding?.destroy();document.getElementById('root').replaceChildren()}
