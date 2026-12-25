// Citations in the Document editor. The sources come from the Citations app (../citations-pages).
// Each citation is a Word content control whose tag holds its source ids, and each bibliography
// paragraph is one too, so both can be found again and updated, also in another style.
import React, {useEffect, useMemo, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {useDocxEditor} from "@docx-editor.dev/react";
import {contentControlPropertiesOf, findNode, paragraphOffsetIndex, readOoxmlPackage} from "@docx-editor.dev/core/store";
import {strToU8, zipSync} from "fflate";
import {Quote, X} from "lucide-react";
import * as connection from "../auth/google-drive.js";
import {bibliography, inText, styles, text} from "../citations-pages/cite.js";
import {active, load, NeedsDrive} from "../citations-pages/library.js";
import {ChecklistButton} from "./checklist.jsx";

const CITE = "cm-cite:", ENTRY = "cm-bib:", HEADING = "cm-bib-heading:";
const LIMIT = 5; // Word allows 64 characters in a tag
const BODY = {kind: "body"};
const STYLE = "cm-document-citation-style";
const APP = "https://citations.charlesmaus.com/";

// ---- Reading the document ----
const attr = (node, name) => node?.attributes.find(a => a.localName === name)?.value;
const child = (node, name) => node?.children?.find(n => n.localName === name);
function paragraphs(surface) {
  const part = surface.session.partFor(BODY);
  return surface.session.paragraphIdsIn(BODY).map(id => findNode(part, id)).filter(node => node?.kind === "paragraph").map(node => {
    const index = paragraphOffsetIndex(node);
    const controls = node.children.filter(n => n.kind === "contentControl")
      .map(n => ({id: n.id, tag: contentControlPropertiesOf(n).tag || "", ...index.spanOf(n)}));
    return {id: node.id, node, length: index.length, controls};
  });
}
// The text of a node, with one character for each tab or line break so that offsets match.
const words = node => node.kind === "textValue" ? node.value : node.kind === "tab" ? "\t" : node.kind === "hardBreak" ? "\n"
  : ["paragraphProperties", "runProperties", "instrText", "deletedText"].includes(node.kind) ? "" : (node.children || []).map(words).join("");
// The ids of the document's top-level blocks, so a table's cells aren't mistaken for the main text.
function topLevel(surface) {
  const find = node => node.kind === "body" ? node : (node.children || []).map(find).find(Boolean);
  return (find(surface.session.partFor(BODY).root)?.children || []).map(({id, kind}) => ({id, kind}));
}
export function readDocument(surface) {
  const list = paragraphs(surface), citations = [], entries = [];
  let heading = null, style = "";
  for (const p of list) for (const control of p.controls) {
    const {tag} = control;
    if (tag.startsWith(CITE)) {
      const [ids, page = ""] = tag.slice(CITE.length).split("|");
      citations.push({...control, paragraph: p, ids: ids.split(",").filter(Boolean), page});
    } else if (tag.startsWith(ENTRY)) entries.push({...control, paragraph: p, source: tag.slice(ENTRY.length)});
    else if (tag.startsWith(HEADING)) { heading ||= {...control, paragraph: p}; style = tag.slice(HEADING.length); }
  }
  return {list, citations, entries, heading, style: Object.hasOwn(styles, style) ? style : ""};
}

// ---- Building the bibliography ----
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const escape = value => value.replace(/[&<>"]/g, c => "&#" + c.charCodeAt(0) + ";").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const attributes = (node, names) => names.map(name => [name, attr(node, name)]).filter(([, value]) => value !== undefined).map(([name, value]) => ` w:${name}="${escape(value)}"`).join("");

// The font, size and line spacing of the last ordinary text, so the bibliography matches it.
function look(list) {
  const plain = list.filter(p => p.length && !p.controls.some(c => c.tag.startsWith(ENTRY) || c.tag.startsWith(HEADING))).at(-1);
  const run = plain?.node.children.find(n => n.kind === "run" && child(n, "rPr"));
  const rPr = child(run, "rPr"), spacing = child(child(plain?.node, "pPr"), "spacing");
  const font = attributes(child(rPr, "rFonts"), ["ascii", "hAnsi", "cs", "asciiTheme", "hAnsiTheme", "cstheme"]);
  const size = attributes(child(rPr, "sz"), ["val"]), space = attributes(spacing, ["before", "after", "line", "lineRule"]);
  return {font: font && `<w:rFonts${font}/>`, size: size && `<w:sz${size}/><w:szCs${size}/>`, spacing: space && `<w:spacing${space}/>`};
}
function build(paragraphList) {
  const body = paragraphList.map(({tag, runs, properties = "", bold, font = "", size = ""}) => `<w:p>${properties && `<w:pPr>${properties}</w:pPr>`}<w:sdt><w:sdtPr><w:alias w:val="Bibliography"/><w:tag w:val="${escape(tag)}"/><w:id w:val="${1 + Math.floor(Math.random() * 2147483646)}"/></w:sdtPr><w:sdtContent>${
    runs.map(({text, italic}) => `<w:r><w:rPr>${font}${bold ? "<w:b/>" : ""}${italic ? "<w:i/>" : ""}${size}</w:rPr><w:t xml:space="preserve">${escape(text)}</w:t></w:r>`).join("")}</w:sdtContent></w:sdt></w:p>`).join("");
  const read = readOoxmlPackage(zipSync({
    "[Content_Types].xml": strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    "_rels/.rels": strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${body}</w:body></w:document>`),
  }));
  if (!read.ok) throw Error("The bibliography could not be created.");
  const find = node => node.kind === "paragraph" ? [node] : (node.children || []).flatMap(find);
  return find(read.package.parts.get("/word/document.xml").root);
}

// ---- Changing the document. Every action is one undo step. ----
const tagFor = (ids, page) => CITE + ids.join(",") + (page ? "|" + page : "");
const cleanPage = value => value.replace(/[^\p{L}\p{N}\s.,–-]/gu, "").trim().slice(0, 14);
const italics = (paragraphId, start, runs) => {
  let at = start;
  return runs.flatMap(({text, italic}) => {
    const from = at;
    at += text.length;
    return [{op: "setRunProperties", paragraphId, start: from, end: at, properties: [{localName: "i", attributes: {val: italic ? "1" : "0"}}]}];
  });
};
const citationOps = (paragraphId, offset, runs, tag) => [
  {op: "insertText", paragraphId, offset, text: text(runs)},
  ...italics(paragraphId, offset, runs),
  {op: "insertContentControl", paragraphId, start: offset, end: offset + text(runs).length, type: "richText", tag, alias: "Citation", lock: "contentLocked"},
];
const controlText = (p, control) => words(p.node.children.find(n => n.id === control.id));

// Rewrites the citations and the bibliography from the sources as they are now. `extra` is a new
// citation at {paragraphId, offset}. Sources from someone else's list are left as they are.
export function update(surface, sources, style, {extra, addBibliography = false} = {}) {
  const state = readDocument(surface), known = new Map(sources.map(source => [source.id, source]));
  const cited = [...new Set([...state.citations.flatMap(c => c.ids), ...(extra?.ids || [])])];
  const used = cited.filter(id => known.has(id)).map(id => known.get(id));
  const missing = cited.filter(id => !known.has(id));
  const ops = [];
  // Work from the end of each paragraph, so earlier positions stay right.
  const edits = state.citations.filter(c => c.ids.every(id => known.has(id))).flatMap(c => {
    const runs = inText(c.ids, style, used, c.page);
    if (c.paragraph.id === extra?.paragraphId && c.start < extra.offset && c.end > extra.offset) extra.offset = c.end;
    return [{paragraphId: c.paragraph.id, at: c.start, ops: [
      {op: "removeContentControl", controlId: c.id, keepContent: true},
      {op: "insertText", paragraphId: c.paragraph.id, offset: c.end, text: text(runs)},
      {op: "deleteText", paragraphId: c.paragraph.id, start: c.start, end: c.end},
      ...italics(c.paragraph.id, c.start, runs),
      {op: "insertContentControl", paragraphId: c.paragraph.id, start: c.start, end: c.start + text(runs).length, type: "richText", tag: tagFor(c.ids, c.page), alias: "Citation", lock: "contentLocked"},
    ], same: controlText(c.paragraph, c) === text(runs) && state.style === style, shift: text(runs).length - (c.end - c.start)}];
  }).filter(edit => !edit.same);
  let caret = null;
  if (extra) {
    const p = state.list.find(p => p.id === extra.paragraphId);
    if (!p) throw Error("Click in the main text where the citation belongs, then try again.");
    const before = words(p.node)[extra.offset - 1], space = extra.offset && before && !/[\s(\u00a0]/.test(before) ? " " : "";
    const runs = inText(extra.ids, style, used, extra.page), length = space.length + text(runs).length;
    edits.push({paragraphId: p.id, at: extra.offset, ops: [
      ...(space ? [{op: "insertText", paragraphId: p.id, offset: extra.offset, text: space}] : []),
      ...citationOps(p.id, extra.offset + space.length, runs, tagFor(extra.ids, extra.page))]});
    const moved = edits.filter(edit => edit.shift && edit.paragraphId === p.id && edit.at < extra.offset).reduce((sum, edit) => sum + edit.shift, 0);
    caret = {paragraphId: p.id, offset: extra.offset + moved + length};
  }
  edits.sort((a, b) => b.at - a.at);
  ops.push(...edits.flatMap(edit => edit.ops));

  if (state.heading || state.entries.length || addBibliography) {
    if (!state.heading && !state.entries.length) {
      const names = Object.values(styles).map(({heading}) => heading.toLowerCase()).concat("bibliography");
      if (state.list.some(p => names.includes(words(p.node).trim().toLowerCase()))) {
        throw Error("This document already has a bibliography that Citations didn't make, or that lost its links in Google Docs. Delete it, then try again.");
      }
    }
    const {font, size, spacing} = look(state.list);
    const heading = {tag: HEADING + style, runs: [{text: styles[style].heading, italic: false}], bold: style === "apa", font, size,
      properties: `<w:keepNext/><w:pageBreakBefore/>${spacing}<w:jc w:val="center"/>`};
    const fresh = bibliography(used, style).map(({id, runs}) => ({tag: ENTRY + id, runs, font, size, properties: `${spacing}<w:ind w:left="720" w:hanging="720"/>`}));
    const [title, ...built] = build([heading, ...fresh]);
    const kept = state.entries.filter(entry => missing.includes(entry.source)).map(entry => ({node: entry.paragraph.node, sort: controlText(entry.paragraph, entry)}));
    const all = [...built.map((node, i) => ({node, sort: text(fresh[i].runs), fresh: i})), ...kept];
    // Fresh entries are already in order. Kept ones go where their text belongs.
    if (kept.length) all.sort((a, b) => a.fresh !== undefined && b.fresh !== undefined ? a.fresh - b.fresh : a.sort.localeCompare(b.sort));
    const blocks = [title, ...all.map(({node}) => node)];
    const old = [...new Map([state.heading, ...state.entries].filter(Boolean).map(item => [item.paragraph.id, item])).values()];
    // Inserting at the end of a paragraph needs a first block that carries that paragraph's own look.
    const lead = p => {
      const props = p.node.children.find(n => n.kind === "paragraphProperties");
      return {...title, children: props ? [{...props, children: props.children.filter(n => n.localName !== "sectPr")}] : []};
    };
    const top = topLevel(surface);
    if (old.length) {
      // The new one goes before the paragraph that follows. That paragraph gets a new id, so if the
      // cursor is in it, or nothing follows, the new one goes after the old one instead.
      const after = old.at(-1).paragraph, next = top[top.findIndex(({id}) => id === after.id) + 1];
      const {anchor, head} = surface.state().selection, busy = [anchor.paragraphId, head.paragraphId, extra?.paragraphId];
      ops.push(next?.kind === "paragraph" && !busy.includes(next.id)
        ? {op: "insertFragment", paragraphId: next.id, offset: 0, blocks, lastMarkCovered: true}
        : {op: "insertFragment", paragraphId: after.id, offset: after.length, blocks: [lead(after), ...blocks], lastMarkCovered: true});
      // Text someone typed next to an entry stays.
      for (const item of old) ops.push(item.start === 0 && item.end === item.paragraph.length
        ? {op: "deleteBlock", blockId: item.paragraph.id} : {op: "removeContentControl", controlId: item.id, keepContent: false});
    } else {
      const lastId = top.filter(({kind}) => kind === "paragraph").at(-1)?.id;
      const last = state.list.find(p => p.id === lastId);
      const first = last.length || edits.some(edit => edit.paragraphId === last.id) ? [lead(last)] : [];
      const grown = edits.filter(edit => edit.paragraphId === last.id).reduce((sum, edit) => sum + (edit.shift || 0), 0);
      const added = extra?.paragraphId === last.id ? caret.offset - extra.offset - edits.filter(e => e.shift && e.paragraphId === last.id && e.at < extra.offset).reduce((s, e) => s + e.shift, 0) : 0;
      ops.push({op: "insertFragment", paragraphId: last.id, offset: last.length + grown + added, blocks: [...first, ...blocks], lastMarkCovered: true});
    }
  }
  if (ops.length) {
    const result = surface.applyAutomationOps(() => ops, BODY, undefined, false, selection => caret ? {...selection, anchor: caret, head: caret} : selection);
    if (result.rejected) throw Error("The document couldn't be changed here. Click somewhere else in the text and try again.");
  }
  return {missing: missing.length, cited: used.length};
}

// ---- The button and its window ----
export function CitationsButton() {
  const editor = useDocxEditor();
  const [allowed, setAllowed] = useState(false), [open, setOpen] = useState(false);
  const place = useRef(null);
  useEffect(() => {
    let live = true;
    // The button is only for people who have the Citations app.
    window.cmSession.navigationAccess().then(access => { if (live) setAllowed(Boolean(access?.appAccess?.citations)); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!allowed) return null;
  function start() {
    const surface = editor.surface;
    surface.flushPendingInput();
    const {anchor, head} = surface.state().selection, inBody = surface.storyScope().kind === "body";
    const ids = surface.session.paragraphIdsIn(BODY);
    const order = point => [ids.indexOf(point.paragraphId), point.offset];
    const [a, b] = [order(anchor), order(head)];
    // With text selected, the citation goes after it.
    place.current = inBody ? a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]) ? anchor : head : null;
    setOpen(true);
  }
  return <div className="cmChecklist cmCitations" onMouseDown={e => e.preventDefault()}>
    <button type="button" disabled={!editor?.surface || !editor.snapshot().editable} onClick={start} aria-haspopup="dialog" title="Add a citation or a bibliography"><Quote/><span>Citations</span></button>
    {open && createPortal(<CitationsWindow editor={editor} place={place.current} close={() => setOpen(false)}/>, document.body)}
  </div>;
}

function CitationsWindow({editor, place, close}) {
  const dialog = useRef();
  const found = useMemo(() => readDocument(editor.surface), []);
  const [model, setModel] = useState(null), [needsDrive, setNeedsDrive] = useState(false);
  const [error, setError] = useState(""), [busy, setBusy] = useState(true);
  const [style, setStyle] = useState(() => found.style || (Object.hasOwn(styles, localStorage.getItem(STYLE)) ? localStorage.getItem(STYLE) : "apa"));
  const [project, setProject] = useState(""), [query, setQuery] = useState(""), [page, setPage] = useState("");
  const [picked, setPicked] = useState([]);
  const hasBibliography = Boolean(found.heading || found.entries.length);
  const run = async job => {
    setBusy(true); setError("");
    try { await job(); }
    catch (e) { if (e instanceof NeedsDrive) setNeedsDrive(true); else setError(e.message || String(e)); }
    finally { setBusy(false); }
  };
  const read = async () => {
    if (!await connection.resume()) throw new NeedsDrive();
    setModel(await load()); setNeedsDrive(false);
  };
  useEffect(() => {
    dialog.current.showModal();
    run(read);
    // The page can take focus again only once this window is gone.
    return () => { setTimeout(() => editor.focus()); };
  }, []);
  const sources = model ? active(model.sources) : [];
  const projects = model ? active(model.projects).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const entries = useMemo(() => {
    const byId = new Map(sources.map(source => [source.id, source]));
    return bibliography(sources, style).map(({id, runs}) => ({source: byId.get(id), id, runs}));
  }, [model, style]);
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = entries.filter(({source, runs}) => (!project || source.projects?.includes(project)) && terms.every(term => (text(runs) + " " + (source.notes || "")).toLowerCase().includes(term)));
  function apply(options) {
    run(async () => {
      localStorage.setItem(STYLE, style);
      // A deleted source that's still cited keeps its details here.
      const {missing} = update(editor.surface, model.sources, style, options);
      if (missing) alertLater(missing);
      close();
    });
  }
  const alertLater = count => setTimeout(() => alert((count === 1 ? "1 cited source isn't" : count + " cited sources aren't") + " in your Citations list, so what's written for " + (count === 1 ? "it" : "them") + " was left as it is."));
  const toggle = id => setPicked(old => old.includes(id) ? old.filter(x => x !== id) : [...old, id]);
  return <dialog className="cmDialog cmCite" ref={dialog} aria-label="Citations" onCancel={e => { e.preventDefault(); if (!busy) close(); }}
    onMouseDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
    <header><h2>Citations</h2><button aria-label="Close" disabled={busy} onClick={close}><X/></button></header>
    {needsDrive && <><p>Your sources are in your Google Drive. Connect it to use them here.</p>
      <button className="primary" disabled={busy} onClick={() => run(async () => { await connection.connect(); await read(); })}>Connect Google Drive</button></>}
    {!model && busy && <p role="status">Loading your sources…</p>}
    {model && <fieldset disabled={busy}>
      <div className="citeFilters">
        <label>Style<select value={style} onChange={e => setStyle(e.target.value)}>{Object.entries(styles).map(([id, {name}]) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label>Project<select value={project} onChange={e => setProject(e.target.value)}><option value="">All sources</option>{projects.map(({id, name}) => <option key={id} value={id}>{name}</option>)}</select></label>
      </div>
      <input type="search" placeholder="Search your sources" aria-label="Search your sources" value={query} onChange={e => setQuery(e.target.value)}/>
      <div className="citeList">{shown.map(({id, runs}) => <label key={id}>
        <input type="checkbox" checked={picked.includes(id)} disabled={!picked.includes(id) && picked.length >= LIMIT} onChange={() => toggle(id)}/>
        <span>{runs.map(({text, italic}, i) => italic ? <i key={i}>{text}</i> : text)}</span></label>)}
        {!shown.length && <p>{sources.length ? "No sources match." : "You haven't added any sources yet."}</p>}
      </div>
      <p className="hint"><a href={APP} target="_blank" rel="noopener">Add or edit sources in Citations ↗</a></p>
      {picked.length === 1 && <label className="citePage">Page, if you need one<input value={page} maxLength={14} onChange={e => setPage(e.target.value)}/></label>}
      <div className="actions">
        <button className="primary" disabled={!picked.length || !place} onClick={() => apply({extra: {...place, ids: picked, page: picked.length === 1 ? cleanPage(page) : ""}})}>Add citation</button>
        <button disabled={!found.citations.length && !hasBibliography} onClick={() => apply({addBibliography: true})}>{hasBibliography ? "Update bibliography" : "Add bibliography"}</button>
      </div>
      {!place && <p className="hint">To add a citation, close this and click in the main text first.</p>}
      {!found.citations.length && !hasBibliography && <p className="hint">The bibliography lists every source you cite, so add a citation first.</p>}
    </fieldset>}
    {error && <p className="cmError" role="alert">{error}</p>}
  </dialog>;
}

export const titleBarButtons = () => <><CitationsButton/><ChecklistButton/></>;
