import {shareButton} from "../live/client.js";
import React, {useEffect, useRef, useState} from "react";
import {createRoot} from "react-dom/client";
import {DocxEditor} from "@docx-editor.dev/react";
import "@docx-editor.dev/core/styles/editor.css";
import {get, set, del, keys, update, createStore} from "idb-keyval";
import {Cloud, CloudOff, Copy, Download, FilePlus2, FolderOpen, FileText, Upload, Trash2, X, Search, Check, Menu, RefreshCw, TriangleAlert, Unlink} from "lucide-react";
import * as drive from "./drive";
import {catchUp, holdDraft, offline, onConnection} from "../offline/client.js";
import {menu} from "./export";
import {insertRows} from "./diagram.jsx";
import {titleBarButtons} from "./citations.jsx";
import {MAX_SNAPSHOT} from "./collab.js";
import {PhoneMenu, PhoneView, usePhone} from "./phone.jsx";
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

const syncDelay = 4000;
const notSaved = "Not saved — download a copy";
const syncLabels = {
  syncing: "Syncing to Google Drive…",
  synced: "Synced to Google Drive",
  offline: "Offline — saved on this device, syncs to Google Drive later",
  pending: "Changes will sync to Google Drive",
  reconnect: "Drive sync paused — reconnect",
  conflict: "Drive sync paused — conflict",
  error: "Drive sync failed — edits saved on this device",
};

function App(){
  const phone = usePhone();
  const [finding, setFinding] = useState(false);
  const [theme, setTheme] = useState(document.documentElement.dataset.theme || "light");
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(document.documentElement.dataset.theme || "light"));
    observer.observe(document.documentElement, {attributes:true, attributeFilter:["data-theme"]});
    return () => observer.disconnect();
  }, []);
  const [doc, setDoc] = useState(empty);
  const [status, report] = useState("On this device");
  const [sync, setSync] = useState("");
  const [modal, show] = useState("");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [local, setLocal] = useState([]);
  const [files, setFiles] = useState([]);
  const [nextPage, next] = useState("");
  const [query, search] = useState("");
  const [filter, setFilter] = useState("");
  const [conflict, setConflict] = useState(null);
  const [, refresh] = useState(0);
  const editor = useRef(), input = useRef(), timer = useRef(), dirty = useRef(0), queue = useRef(Promise.resolve());
  const syncTimer = useRef(), syncQueue = useRef(Promise.resolve()), edits = useRef(0), synced = useRef(0);
  const current = useRef(doc);
  const share=useRef();
  useEffect(()=>{
    shareButton(share.current,async()=>{
      await persist(true);
      const bytes=await serialize();
      if(bytes.length>MAX_SNAPSHOT)throw Error("This document is too large to share live. Remove large images, then try again.");
      let docx="";
      for(let i=0;i<bytes.length;i+=0x8000)docx+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
      return {title:current.current.title,docx:btoa(docx)};
    });
  },[]);
  const [away, setAway] = useState(offline);
  const active = drive.connected();
  const name = doc.title.trim() || "Untitled document";
  useEffect(()=>{document.title = name + " · CM Document"},[name]);
  useEffect(()=>{
    const warn = e => { if (dirty.current) {e.preventDefault();e.returnValue=true} };
    const save = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="s") {
        e.preventDefault(); e.stopPropagation();
        run(async()=>{ await persist(true); if(linkedSync())await syncNow(); });
      }
    };
    const flush = ()=>{
      if(!document.hidden) return;
      if(dirty.current) persist().catch(storageError);
      if(syncTimer.current && linkedSync()){ clearTimeout(syncTimer.current); syncNow().catch(()=>{}); }
    };
    // Drive connects by itself through the CM Apps sign-in, and recovers after a network problem.
    if(!offline()) catchUpDrive();
    const forgetConnection = onConnection(value=>{
      setAway(value);
      if(!value) return catchUpDrive();
      clearTimeout(syncTimer.current); syncTimer.current=null;
      if(waiting()) setSync("offline");
    });
    keepDraft = () => persist();
    holdDraft(current.current.key);
    const tick = setInterval(async ()=>{
      if(offline() || !linkedSync() || drive.connected()) return;
      const back = await drive.resume().catch(()=>false);
      if(!back) return setSync("reconnect");
      refresh(n=>n+1);
      checkDrive(current.current).catch(()=>{});
    },30000);
    addEventListener("beforeunload",warn);
    addEventListener("keydown",save,true);
    document.addEventListener("visibilitychange",flush);
    return ()=>{ clearInterval(tick); forgetConnection(); removeEventListener("beforeunload",warn); removeEventListener("keydown",save,true); document.removeEventListener("visibilitychange",flush); };
  },[]);
  function changeDoc(value) { current.current=value; setDoc(value); }
  function storageError(){report(notSaved);}
  // Linked to a Google Doc, or waiting for the internet to create one.
  const waiting = () => linkedSync() || Boolean(current.current.queued);
  const linkedSync = () => Boolean(current.current.drive && current.current.autoSync === true);
  async function run(fn){
    fail(""); wait(true);
    try { await fn(); } catch(e){ if(!(e instanceof drive.Conflict)) fail(e.message || String(e)); }
    finally { wait(false); }
  }
  function close(){ show(""); fail(""); }
  function changed(){
    dirty.current++;
    edits.current++;
    report("Saving locally…");
    clearTimeout(timer.current);
    timer.current=setTimeout(()=>persist().catch(storageError),950);
    if(current.current.drive && !current.current.unsynced) changeDoc({...current.current, unsynced:true});
    if(linkedSync()) scheduleSync();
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
  // Store link or sync details for a draft without re-reading the editor.
  async function storeRecord(value){
    const saved = await get(value.key, drafts);
    if(saved) await set(value.key, {...saved, title:value.title, drive:value.drive, autoSync:value.autoSync, unsynced:value.unsynced, queued:value.queued}, drafts);
  }

  // ---- Google Drive sync ----
  function scheduleSync(){
    clearTimeout(syncTimer.current);
    if(offline()){ setSync("offline"); return; }
    if(!drive.connected()){ setSync("reconnect"); return; }
    setSync(s => s==="conflict" ? s : "pending");
    syncTimer.current=setTimeout(()=>{ syncTimer.current=null; syncNow().catch(()=>{}); }, syncDelay);
  }
  // Uploads the current document to its linked Google Doc. Runs one at a time.
  function syncNow({force=false}={}){
    clearTimeout(syncTimer.current); syncTimer.current=null;
    const job = async ()=>{
      const snapshot=current.current;
      if(!snapshot.drive) return;
      if(offline()) return setSync("offline");
      if(!drive.connected()){ setSync("reconnect"); throw new drive.NeedsConnection("Reconnect Google Drive to keep syncing."); }
      const revision=edits.current;
      setSync("syncing");
      try{
        const bytes=await serialize();
        // The latest edit here always replaces the Google Doc (no conflict prompt).
        const linked=await drive.save(bytes, snapshot.title.trim() || "Untitled document", snapshot.drive, {force:true});
        if(current.current.key!==snapshot.key) return;
        synced.current=revision;
        const clean=edits.current===revision;
        const value={...current.current, drive:linked, unsynced:!clean};
        changeDoc(value);
        await storeRecord(value);
        setConflict(null);
        if(clean) setSync("synced"); else scheduleSync();
      }catch(e){
        if(current.current.key!==snapshot.key) return;
        if(e instanceof drive.Conflict){ setConflict(e.latest); setSync("conflict"); show("conflict"); }
        else if(e instanceof drive.NeedsConnection) setSync("reconnect");
        else setSync(offline() ? "offline" : "error");
        throw e;
      }
    };
    syncQueue.current=syncQueue.current.catch(()=>{}).then(job);
    return syncQueue.current;
  }
  async function reconnect(){
    await drive.connect();
    refresh(n=>n+1);
    if(current.current.queued) await createDoc();
    else if(current.current.drive){
      if(current.current.unsynced) await syncNow();
      else await checkDrive(current.current);
    }
  }
  // Sends what was edited without internet: this draft first, then the closed ones.
  async function catchUpDrive(){
    try{
      const connected=await drive.resume();
      refresh(n=>n+1);
      const item=current.current;
      if(waiting() && !connected) return setSync("reconnect");
      if(!connected) return;
      if(item.queued) await createDoc();
      else if(linkedSync()) await checkDrive(item);
    }catch(e){ if(waiting()) setSync(offline() ? "offline" : "error"); }
    await catchUp(await keys(drafts), sendDraft).catch(()=>{});
  }
  // Sends a closed draft from its saved copy, which always replaces the Google Doc.
  async function sendDraft(key){
    const item=await get(key,drafts);
    const ready=item && key!==current.current.key && (item.queued || item.drive && item.autoSync===true && item.unsynced);
    if(!ready) return null;
    const linked=await drive.save(item.bytes, item.title.trim() || "Untitled document", item.drive || null, {force:true});
    await update(key, latest => latest && {...latest, drive:linked, autoSync:true, queued:undefined, unsynced:latest.stamp!==item.stamp}, drafts);
    return item.title.trim() || "Untitled document";
  }
  async function saveWhenOnline(on){
    const value={...current.current, queued:on || undefined};
    changeDoc(value); dirty.current++;
    await persist(true);
    setSync(on ? "offline" : "");
    close();
  }
  // When a linked draft opens, pull newer content from Google Docs.
  async function checkDrive(item){
    if(!item.drive) return;
    if(offline()) { setSync("offline"); return; }
    if(!await drive.resume().catch(()=>false)) { setSync("reconnect"); return; }
    const latest=await drive.changedSince(item.drive);
    if(current.current.key!==item.key) return;
    if(!latest){ setSync(item.unsynced ? "pending" : "synced"); if(item.unsynced && linkedSync()) scheduleSync(); return; }
    if(item.unsynced){ if(linkedSync()) await syncNow(); return; }
    await loadFromDrive(item);
  }
  async function loadFromDrive(item=current.current){
    const opened=await drive.openDoc(item.drive.id);
    const value={...item, bytes:opened.bytes, title:opened.title, drive:opened.drive, unsynced:false, rev:(item.rev||0)+1};
    await set(value.key,{...value,stamp:Date.now()},drafts);
    edits.current=synced.current=0; dirty.current=0;
    changeDoc(value);
    setConflict(null);
    setSync("synced");
    report("Updated from Google Docs");
  }
  async function keepGoogleVersion(){
    // Keep the local edits as a separate draft so nothing is lost.
    const bytes=await serialize();
    const copyKey=crypto.randomUUID();
    await set(copyKey,{key:copyKey,title:name+" (my edits)",bytes,stamp:Date.now()},drafts);
    await loadFromDrive();
    close();
  }
  async function saveMineAsCopy(){
    const bytes=await serialize();
    const linked=await drive.save(bytes, name+" (copy)", null);
    const value={...current.current, title:name+" (copy)", drive:linked, autoSync:true, unsynced:false};
    changeDoc(value); dirty.current++;
    await persist(true);
    setConflict(null); setSync("synced"); close();
  }

  // saved: the item was just read from this device.
  async function switchTo(item, {saved=false}={}){
    await persist();
    clearTimeout(syncTimer.current); syncTimer.current=null;
    const left=current.current;
    // Another tab may be sending this draft to Google Drive. Wait, then use its result.
    const held=holdDraft(item.key);
    if(saved){ await held; item=await get(item.key,drafts) || item; }
    // Drafts linked by the older version stored Drive's capabilities object.
    if(item.drive && item.drive.canEdit===undefined) item={...item, drive:{...item.drive, canEdit:item.drive.capabilities?.canEdit!==false}};
    dirty.current=0; edits.current=synced.current=0;
    changeDoc(item);
    setConflict(null);
    setSync(item.queued ? "offline" : item.drive ? (item.unsynced ? "pending" : "synced") : "");
    report(item.stamp ? "Saved on this device" : item.drive ? "Opened from Google Drive" : "On this device");
    close();
    if(item.queued && !offline()) catchUpDrive();
    // Edits made just before leaving a linked draft still reach its Google Doc.
    else if(left.key!==item.key && left.unsynced && left.autoSync && drive.connected()) held.then(()=>catchUp([left.key], sendDraft)).catch(()=>{});
    if(item.drive && item.stamp && item.autoSync===true) checkDrive(item).catch(e=>{ if(!(e instanceof drive.NeedsConnection)) fail(e.message); });
  }
  async function library(){
    show("library");setFilter("");
    await persist();
    const items=[];
    for(const store of [drafts, undefined]){
      for(const key of await keys(store)){
        const entry=await get(key, store);
        if(entry?.key===key && !items.some(item=>item.key===key)){
          items.push({key,title:entry.title,stamp:entry.stamp,store,linked:!!entry.drive});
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
    if(offline()) return;
    run(async()=>{ if(await drive.resume()) await list("",""); });
  }
  async function connect(){
    await drive.connect();
    refresh(n=>n+1);
    search("");await list("","");
    if(current.current.drive && current.current.unsynced && linkedSync()) syncNow().catch(()=>{});
  }
  async function openFromDrive(id){
    const opened=await drive.openDoc(id);
    const existing=[];
    for(const key of await keys(drafts)){
      const entry=await get(key,drafts);
      if(entry?.drive?.id===id) existing.push(entry);
    }
    // Reuse the draft already linked to this Doc instead of making duplicates.
    const reuse=existing.sort((a,b)=>b.stamp-a.stamp)[0];
    // Unsynced edits in that draft win; opening it checks Drive for conflicts.
    if(reuse?.unsynced) return switchTo(reuse,{saved:true});
    const item={...(reuse||empty()), ...opened, autoSync: reuse ? reuse.autoSync : false, unsynced:false, rev:(reuse?.rev||0)+1};
    await switchTo(item);
    await set(item.key,{...item,stamp:Date.now()},drafts);
    setSync(item.autoSync ? "synced" : "");
    if(!reuse) show("opened");
  }
  async function pick(){
    const id=await drive.pick();
    refresh(n=>n+1);
    if(id) await openFromDrive(id);
  }
  async function createInDrive(){ await createDoc(); close(); }
  async function createDoc(){
    const {key,title}=current.current, revision=edits.current;
    const bytes=await serialize();
    const linked=await drive.save(bytes, title.trim() || "Untitled document", null);
    const link={drive:linked, autoSync:true, queued:undefined};
    // Another draft was opened during the upload.
    if(current.current.key!==key) return update(key, saved => saved && {...saved, ...link, unsynced:false}, drafts);
    const clean=edits.current===revision;
    changeDoc({...current.current, ...link, unsynced:!clean}); dirty.current++;
    synced.current=revision;
    await persist(true);
    if(clean) setSync("synced"); else scheduleSync();
  }
  async function setAutoSync(on){
    const value={...current.current, autoSync:on};
    changeDoc(value); await storeRecord(value);
    if(on && value.unsynced) await syncNow();
    if(!on){ clearTimeout(syncTimer.current); setSync(""); }
    else if(!value.unsynced) setSync("synced");
  }
  async function unlink(){
    const value={...current.current, drive:undefined, autoSync:undefined, unsynced:undefined};
    clearTimeout(syncTimer.current);
    changeDoc(value); await storeRecord(value);
    setSync(""); setConflict(null);
  }

  const syncOn = Boolean(doc.drive && doc.autoSync === true);
  const label = status===notSaved ? status : away && sync!=="offline" ? "Offline — " + status.charAt(0).toLowerCase() + status.slice(1) : doc.drive && !syncOn ? status + " · Drive sync off" : (sync && syncLabels[sync]) || status;
  const titles={library:"Documents",drive:"Google Drive",conflict:"Sync conflict",opened:"Opened from Google Drive",menu:"Menu"};
  return <>
    <nav className="cmNav" aria-label="Document controls">
      {phone && <button onClick={()=>show("menu")} disabled={busy} title="Menu" aria-label="Menu"><Menu/></button>}
      <a className="brand" href="https://login.charlesmaus.com/" target="_blank" rel="noopener" title="CM Apps"><img src="/mark.svg" alt=""/>CM Document</a>
      <button className="wide" onClick={()=>run(()=>switchTo(empty()))} disabled={busy} title="New document"><FilePlus2/><span>New</span></button>
      <button onClick={()=>run(library)} disabled={busy} title="Open a document"><FolderOpen/><span>Open</span></button>
      <div className={"saveState"+(["reconnect","conflict","error"].includes(sync)?" warn":"")} role="status">{label}</div>
      {sync==="reconnect" && (syncOn || doc.queued) && <button className="syncFix" disabled={busy} onClick={()=>run(reconnect)} title="Reconnect Google Drive"><RefreshCw/><span>Reconnect Drive</span></button>}
      {sync==="conflict" && <button className="syncFix" disabled={busy} onClick={()=>show("conflict")} title="Resolve sync conflict"><TriangleAlert/><span>Resolve</span></button>}
      {sync==="error" && syncOn && <button className="syncFix" disabled={busy} onClick={()=>run(()=>syncNow())} title="Retry Drive sync"><RefreshCw/><span>Retry sync</span></button>}
      <button className="wide" onClick={()=>run(download)} disabled={busy} title="Download Word file"><Download/><span>Word</span></button>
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
      <DocxEditor key={doc.key+":"+(doc.rev||0)} ref={editor} document={doc.bytes} fonts={fonts} mode="edit" colorMode={theme}
        title={doc.title} onTitleChange={title=>{changeDoc({...current.current,title});changed()}}
        onChange={event=>{if(event.source!=="load" && event.source!=="refresh")changed()}}
        onSave={()=>run(async()=>{ await persist(true); if(linkedSync())await syncNow(); })} onOpen={()=>run(library)}
        menu={{...menu, children: insertRows}} renderTitleBarRight={titleBarButtons}
        rulers={!phone} navigation={{open:finding,onOpenChange:setFinding,toggle:!phone}}><PhoneView/></DocxEditor>
    </main>
    {modal && <Modal title={titles[modal]} close={close} busy={busy}>
      {modal==="menu" && <PhoneMenu onNew={()=>run(()=>switchTo(empty()))} onDownload={()=>run(async()=>{await download();close()})}
        onFind={()=>{close();setFinding(true)}}/>}
      {modal==="library" && <>
        <div className="actions">
          <button className="primary" onClick={()=>input.current.click()}><Upload/>Open .docx</button>
          <button onClick={driveMenu}><Cloud/>Google Drive</button>
          <button onClick={()=>run(()=>switchTo(empty()))}><FilePlus2/>Blank</button>
        </div>
        <h3>Saved in this browser</h3>
        <p>Drafts autosave for this account in this browser. Drafts linked to Google Drive also sync there.</p>
        {local.length>0 && <input type="search" placeholder="Search this device" aria-label="Search this device" value={filter} onChange={e=>setFilter(e.target.value)}/>}
        <div className="items">{local.filter(item=>(item.title||"").toLowerCase().includes(filter.toLowerCase())).map(item=>
          <div key={item.key}><button onClick={()=>run(async()=>{
            const record=await get(item.key, item.store);
            if(!record)throw Error("This draft is no longer available.");
            if(doc.key===record.key)close();else await switchTo(record,{saved:true})
          })}>{item.linked?<Cloud/>:<FileText/>}<b>{item.title || "Untitled document"}</b><small>{date(item.stamp)}</small></button>
          <button title="Delete local draft" onClick={()=>run(async()=>{
            if(!confirm("Delete this browser copy? Google Drive files stay unchanged."))return;
            await del(item.key, item.store);
            if(item.key===doc.key)await switchTo(empty());
            setLocal(old=>old.filter(x=>x.key!==item.key));
          })}><Trash2/></button></div>)}</div>
        {!local.length && <p>No local drafts yet.</p>}
      </>}
      {modal==="drive" && <>
        <h3>{name}</h3>
        {doc.drive ? <div className="linkBox">
          <p>Linked to <a target="_blank" rel="noopener" href={docUrl(doc.drive)}>{doc.drive.name} ↗</a></p>
          <label className="check"><input type="checkbox" checked={syncOn} disabled={!doc.drive.canEdit} onChange={e=>run(()=>setAutoSync(e.target.checked))}/>
            Sync my changes to this Google Doc automatically</label>
          {!doc.drive.canEdit && <p>You can only view this Google Doc, so changes can't sync back. Save a copy to your Drive instead.</p>}
          <div className="actions">
            {active && !away && doc.drive.canEdit && <button className="primary" onClick={()=>run(()=>syncNow())}><RefreshCw/>Sync now</button>}
            {active && !away && !doc.drive.canEdit && <button className="primary" onClick={()=>run(saveMineAsCopy)}><Copy/>Save a copy to Drive</button>}
            <button onClick={()=>run(unlink)} title="Stop syncing this draft with Google Drive"><Unlink/>Unlink</button>
          </div>
        </div> : away ? <div className="actions">
          <button className={doc.queued ? "" : "primary"} onClick={()=>run(()=>saveWhenOnline(!doc.queued))}><Cloud/>{doc.queued ? "Don’t save to Google Drive" : "Save to Google Drive when online"}</button>
        </div> : active && <div className="actions">
          <button className="primary" onClick={()=>run(createInDrive)}><Cloud/>Save to Google Drive</button>
          <span className="hint">Creates a Google Doc and keeps it in sync as you type.</span>
        </div>}
        {away ? <p>You’re offline. {syncOn ? "Your changes go to this Google Doc once you’re back online." : doc.queued ? "This document will be saved to Google Drive once you’re back online." : "Google Docs can be opened once you’re back online."}</p> : !active ? <>
          <p>Connect once to save documents to Google Drive and keep them in sync. CM Document can only see Google Docs you create or choose with it.</p>
          <div className="actions">
            <button className="primary" onClick={()=>run(connect)}><Cloud/>Connect Google Drive</button>
            <button onClick={()=>run(pick)}><FolderOpen/>Open from Google Drive</button>
          </div>
        </> : <>
          <h3>Open a Google Doc</h3>
          <div className="actions"><button onClick={()=>run(pick)}><FolderOpen/>Choose from Google Drive…</button></div>
          <h4>Recently used with CM Document</h4>
          <form onSubmit={e=>{e.preventDefault();run(()=>list())}}><input aria-label="Search Drive" placeholder="Search Google Docs" type="search" value={query} onChange={e=>{search(e.target.value);next("")}}/><button aria-label="Search"><Search/></button></form>
          <div className="items">{files.map(file=><div key={file.id}><button onClick={()=>run(()=>openFromDrive(file.id))}>
            <FileText/><b>{file.name}</b><small>{date(file.modifiedTime)}</small></button></div>)}
          {nextPage && <button onClick={()=>run(()=>list(nextPage))}>Load more</button>}</div>
          {!busy && !files.length && <p>No Google Docs here yet. Use Choose from Google Drive to open one.</p>}
        </>}
        {active && !away && <button onClick={()=>{drive.disconnect();setFiles([]);setSync(s=>doc.drive?"reconnect":s);close()}}><CloudOff/>Disconnect Drive</button>}
      </>}
      {modal==="opened" && doc.drive && <>
        <h3><Check/>{doc.drive.name}</h3>
        <p>Should your edits here sync back to this Google Doc automatically? Syncing replaces the Doc's content with this version, so Google Docs comments and suggestions on it may be lost.</p>
        <div className="actions">
          <button className="primary" onClick={()=>run(async()=>{await setAutoSync(true);close()})}><RefreshCw/>Keep in sync</button>
          <button onClick={()=>run(async()=>{await setAutoSync(false);close()})}>Not now</button>
        </div>
      </>}
      {modal==="conflict" && doc.drive && <>
        <p><strong>{doc.drive.name}</strong> was changed in Google Docs{conflict?.modifiedTime ? " on "+date(conflict.modifiedTime) : ""} after your last sync, and you've also made edits here. Choose which version to keep.</p>
        <div className="choices">
          <button className="primary" onClick={()=>run(keepGoogleVersion)}><Cloud/><span><b>Use the Google Docs version</b><small>Your edits here are kept as a separate draft in Open.</small></span></button>
          <button onClick={()=>run(async()=>{await syncNow({force:true});close()})}><Upload/><span><b>Keep mine</b><small>Replace the Google Doc with this version.</small></span></button>
          <button onClick={()=>run(saveMineAsCopy)}><Copy/><span><b>Keep both</b><small>Save mine as a new Google Doc and link to it.</small></span></button>
        </div>
      </>}
      {error && <p role="alert" className="cmError">{error}</p>}
    </Modal>}
  </>
}
let drafts, root, keepDraft;
export function mount(email) {
  drafts = createStore("cm-document-" + email, "drafts");
  root = createRoot(document.getElementById("root"));
  root.render(<App/>);
}
export const keep = () => keepDraft();
export function lock() {
  drive.disconnect();
  root.unmount();
}
