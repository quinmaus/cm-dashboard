import {shareButton} from "../live/client.js";
import React, {useEffect, useRef, useState} from "react";
import {createRoot} from "react-dom/client";
import {DocxEditor} from "@docx-editor.dev/react";
import "@docx-editor.dev/core/styles/editor.css";
import {get, set, del, keys, createStore} from "idb-keyval";
import {Cloud, Download, FilePlus2, FolderOpen, FileText, Upload, Trash2, X, Search, ExternalLink, Check, ArrowLeft} from "lucide-react";
import * as drive from "./drive";
import {menu} from "./export";
import "./style.css";

const fonts = [];
const empty = () => ({key: crypto.randomUUID(), title: "Untitled document", bytes:"blank"});
const date = stamp => new Date(stamp).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
const fileName = title => (title.trim() || "Untitled document").replace(/[<>:"/\\|?*]/g,"_") + ".docx";
const docUrl = file => "https://docs.google.com/document/d/" + file.id + "/edit";

function Modal({title, close, children, busy}) {
  const ref = useRef();
  useEffect(() => { ref.current.showModal(); },[]);
  return <dialog className="cmDialog" ref={ref} aria-label={title} onCancel={e=>{e.preventDefault(); if(!busy)close()}}>
    <header><h2>{title}</h2><button aria-label="Close" disabled={busy} onClick={close}><X/></button></header>
    <fieldset disabled={busy}>{children}</fieldset>
    {busy && <p role="status">Working…</p>}
  </dialog>
}

function App(){
  const [theme, setTheme] = useState(document.documentElement.dataset.theme || "light");
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(document.documentElement.dataset.theme || "light"));
    observer.observe(document.documentElement, {attributes:true, attributeFilter:["data-theme"]});
    return () => observer.disconnect();
  }, []);
  const [doc, setDoc] = useState(empty);
  const [status, report] = useState("On this device");
  const [modal, show] = useState("");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [local, setLocal] = useState([]);
  const [files, setFiles] = useState([]);
  const [nextPage, next] = useState("");
  const [query, search] = useState("");
  const [filter, setFilter] = useState("");
  const [recent, setRecent] = useState("");
  const editor = useRef(), input = useRef(), timer = useRef(), dirty = useRef(0), queue = useRef(Promise.resolve());
  const current = useRef(doc);
  const share=useRef();
  useEffect(()=>{
    shareButton(share.current,async()=>{
      await persist(true);
      const mammoth=await import("mammoth/mammoth.browser.js");
      const bytes=await serialize();
      const {value}=await mammoth.default.convertToHtml({arrayBuffer:bytes.buffer},{convertImage:mammoth.default.images.imgElement(()=>Promise.resolve({src:""}))});
      return {title:current.current.title,html:value};
    });
  },[]);
  const active = drive.connected();
  const name = doc.title.trim() || "Untitled document";
  useEffect(()=>{document.title = name + " · CM Document"},[name]);
  useEffect(()=>{
    const warn = e => { if (dirty.current) {e.preventDefault();e.returnValue=true} };
    const save = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="s") {
        e.preventDefault(); e.stopPropagation();
        run(()=>persist(true));
      }
    };
    const flush = ()=>{ if(document.hidden && dirty.current) persist().catch(storageError) };
    addEventListener("beforeunload",warn);
    addEventListener("keydown",save,true);
    document.addEventListener("visibilitychange",flush);
    return ()=>{ removeEventListener("beforeunload",warn); removeEventListener("keydown",save,true); document.removeEventListener("visibilitychange",flush); };
  },[]);
  function changeDoc(value) { current.current=value; setDoc(value); }
  function storageError(){report("Not saved — download a copy");}
  async function run(fn){
    fail(""); wait(true);
    try { await fn(); } catch(e){ fail(e.message || String(e)); }
    finally { wait(false); }
  }
  function close(){ show(""); fail(""); }
  function changed(){
    dirty.current++;
    report("Saving locally…");
    clearTimeout(timer.current);
    timer.current=setTimeout(()=>persist().catch(storageError),950);
  }
  async function serialize(){
    const buffer = await editor.current?.save();
    if (!buffer) throw Error("Wait for the document to finish opening.");
    return new Uint8Array(buffer);
  }
  function persist(force=false){
    clearTimeout(timer.current);
    const save = async ()=>{
      if (!force && !dirty.current) return;
      const revision=dirty.current, snapshot=current.current;
      const bytes=await serialize();
      await set(snapshot.key,{...snapshot,bytes,stamp:Date.now()}, drafts);
      if(current.current.key===snapshot.key && dirty.current===revision){
        dirty.current=0;
        report("Saved on this device");
      }
    };
    queue.current=queue.current.catch(()=>{}).then(save);
    return queue.current;
  }
  async function switchTo(item){
    await persist();
    dirty.current=0;
    changeDoc(item);
    report(item.stamp ? "Saved on this device" : item.drive ? "Opened from Drive" : "On this device");
    close();
  }
  async function library(){
    show("library");setFilter("");
    await persist();
    const items=[];
    for(const store of [drafts, undefined]){
      for(const key of await keys(store)){
        const entry=await get(key, store);
        if(entry?.key===key && !items.some(item=>item.key===key)){
          items.push({key,title:entry.title,stamp:entry.stamp,store});
        }
      }
    }
    setLocal(items.sort((a,b)=>b.stamp-a.stamp));
  }
  async function download(){
    const bytes=await serialize();
    const link=document.createElement("a");
    link.href=URL.createObjectURL(new Blob([bytes],{type:drive.word}));
    link.download=fileName(doc.title);
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }
  async function list(page="", text=query){
    if(!page){next("");setFiles([])}
    const data=await drive.listDocs(text,page);
    setFiles(old=>page?[...old,...data.files]:data.files);
    next(data.nextPageToken);
  }
  function driveMenu(){
    show("drive");fail("");search("");setFiles([]);next("");
    if(drive.connected())run(()=>list("",""));
  }
  async function connect(all){
    await drive.authorize(all);
    search("");await list("","");
  }
  async function publish(update){
    const bytes=await serialize();
    const result=await drive.publish(bytes, name, update ? doc.drive : null);
    changeDoc({...doc,drive:result});
    show("saved");
    dirty.current++;
    await persist(true).catch(storageError);
  }
  const titles={library:"Documents",drive:"Google Drive",replace:"Update the original?",saved:"Saved to Google Drive"};
  return <>
    <nav className="cmNav" aria-label="Document controls">
      <a className="brand" href="https://login.charlesmaus.com/" target="_blank" rel="noopener" title="CM Apps"><img src="/mark.svg" alt=""/>CM Document</a>
      <button onClick={()=>run(()=>switchTo(empty()))} disabled={busy} title="New document"><FilePlus2/><span>New</span></button>
      <button onClick={()=>run(library)} disabled={busy} title="Open a document"><FolderOpen/><span>Open</span></button>
      <div className="saveState" role="status">{status}</div>
      <button onClick={()=>run(download)} disabled={busy} title="Download Word file"><Download/><span>Word</span></button>
      <div ref={share}/><button className="primary" disabled={busy} onClick={driveMenu} title="Open or save in Google Drive"><Cloud/> <span>Google Drive</span></button>
    </nav>
    <input hidden type="file" ref={input} accept=".docx" onChange={e=>{
      const file=e.target.files[0];e.target.value="";
      if(file) run(async()=>{
        if(!/\.docx$/i.test(file.name))throw Error("Choose a .docx file.");
        await switchTo({...empty(),title:file.name.replace(/\.docx$/i,""),bytes:new Uint8Array(await file.arrayBuffer())});
      });
    }}/>
    {!modal && error && <div className="cmError" role="alert">{error}<button onClick={()=>fail("")}>Dismiss</button></div>}
    <main inert={busy || !!modal}>
      <DocxEditor key={doc.key} ref={editor} document={doc.bytes} fonts={fonts} mode="edit" colorMode={theme}
        title={doc.title} onTitleChange={title=>{changeDoc({...current.current,title});changed()}}
        onChange={event=>{if(event.source!=="load" && event.source!=="refresh")changed()}}
        onSave={()=>run(()=>persist(true))} onOpen={()=>run(library)}
        menu={menu} />
    </main>
    {modal && <Modal title={titles[modal]} close={close} busy={busy}>
      {modal==="library" && <>
        <div className="actions">
          <button className="primary" onClick={()=>input.current.click()}><Upload/>Open .docx</button>
          <button onClick={driveMenu}><Cloud/>Google Drive</button>
          <button onClick={()=>run(()=>switchTo(empty()))}><FilePlus2/>Blank</button>
        </div>
        <h3>Saved in this browser</h3>
        <p>Drafts autosave for this account in this browser. Older device drafts are shared within this browser profile.</p>
        {local.length>0 && <input type="search" placeholder="Search this device" aria-label="Search this device" value={filter} onChange={e=>setFilter(e.target.value)}/>}
        <div className="items">{local.filter(item=>item.title.toLowerCase().includes(filter.toLowerCase())).map(item=>
          <div key={item.key}><button onClick={()=>run(async()=>{
            const record=await get(item.key, item.store);
            if(!record)throw Error("This draft is no longer available.");
            if(doc.key===record.key)close();else await switchTo(record)
          })}><FileText/><b>{item.title || "Untitled document"}</b><small>{date(item.stamp)}</small></button>
          <button title="Delete local draft" onClick={()=>run(async()=>{
            if(!confirm("Delete this browser copy? Drive files will stay unchanged."))return;
            await del(item.key, item.store);
            if(item.key===doc.key)await switchTo(empty());
            setLocal(old=>old.filter(x=>x.key!==item.key));
          })}><Trash2/></button></div>)}</div>
        {!local.length && <p>No local drafts yet.</p>}
      </>}
      {modal==="drive" && <>
        <h3>{name}</h3>
        <p>Edits autosave in this browser only. Save to Drive when ready. Word conversion can change formatting, comments and other Google Docs features.</p>
        {!active ? <>
          <button className="primary" onClick={()=>run(()=>connect(false))}><Cloud/>Connect Google Drive</button>
          <p>Limited access to documents created with the app.</p>
        </> : <>
          <div className="actions">
            <button className="primary" onClick={()=>run(()=>publish(false))}><Cloud/>Save as new Google Doc</button>
            {doc.drive?.capabilities?.canEdit && <button onClick={()=>show("replace")}>Update original</button>}
          </div>
          {doc.drive && <p>Linked to <a target="_blank" rel="noopener" href={docUrl(doc.drive)}>{doc.drive.name} ↗</a></p>}
          <h3>{active.all?"Google Docs":"Docs available to this app"}</h3>
          <form onSubmit={e=>{e.preventDefault();run(()=>list())}}><input aria-label="Search Drive" placeholder="Search Google Docs" type="search" value={query} onChange={e=>{search(e.target.value);next("")}}/><button aria-label="Search"><Search/></button></form>
          <div className="items">{files.map(file=><div key={file.id}><button onClick={()=>run(async()=>{
            const opened=await drive.openDoc(file.id);
            await switchTo({...empty(),...opened});
          })}><FileText/><b>{file.name}</b><small>{date(file.modifiedTime)}</small></button></div>)}
          {nextPage && <button onClick={()=>run(()=>list(nextPage))}>Load more</button>}</div>
          {!busy && !files.length && <p>No matching Google Docs.</p>}
        </>}
        {!active?.all && <><button onClick={()=>run(()=>connect(true))}><FolderOpen/>Browse existing Google Docs</button>
          <p>Optional. Requires full Drive permission from Google to edit files created outside CM Document.</p></>}
        {active && <button onClick={()=>{drive.disconnect();setFiles([]);close()}}>Disconnect Drive</button>}
      </>}
      {modal==="replace" && <>
        <p>This replaces the contents of <strong>{doc.drive.name}</strong> with the edited Word copy and sets its name to <strong>{name}</strong>. Comments, suggestions, tabs, links and layout may be lost. Avoid updating while collaborators are editing.</p>
        <div className="actions"><button className="primary" onClick={()=>run(()=>publish(false))}>Save a new copy</button>
          <button onClick={()=>run(()=>publish(true))}>Replace original</button>
          <button onClick={driveMenu}><ArrowLeft/>Back</button></div>
      </>}
      {modal==="saved" && <><h3><Check/>{doc.drive.name}</h3><p>Further edits stay on this device until you save to Drive again.</p>
        <div className="actions"><a className="primary" href={docUrl(doc.drive)} target="_blank" rel="noopener">Open in Google Docs <ExternalLink/></a>
        <button onClick={close}>Keep editing</button></div></>}
      {error && <p role="alert" className="cmError">{error}</p>}
    </Modal>}
  </>
}
let drafts, root;
export function mount(email) {
  drafts = createStore("cm-document-" + email, "drafts");
  root = createRoot(document.getElementById("root"));
  root.render(<App/>);
}
export function lock() {
  drive.disconnect();
  root.unmount();
}
