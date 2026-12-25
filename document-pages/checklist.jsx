// Checklists for the Document editor. Each item is a paragraph that starts with
// a real Word checkbox (a w14:checkbox content control) and a tab, so it stays
// clickable in Word. The control's tag remembers whether checking the item
// crosses out its text.
import React, {useEffect, useReducer, useRef, useState} from "react";
import {useDocxEditor} from "@docx-editor.dev/react";
import {contentControlPropertiesOf, findNode, paragraphOffsetIndex, readOoxmlPackage} from "@docx-editor.dev/core/store";
import {strToU8, zipSync} from "fflate";
import {Check, ChevronDown, ListChecks} from "lucide-react";

const TAGS = {strike: "cm-checklist-strike", plain: "cm-checklist"};
const INDENT = 360; // twips between the box and its text
const PREFERENCE = "cm-document-checklist";

// ---- Building a checkbox ----
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"';
const FONT = "Segoe UI Symbol"; // what Word draws the mark with when it is clicked there
function boxParagraph(kind, checked, tab = true) {
  const id = 1 + Math.floor(Math.random() * 2147483646);
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body><w:p><w:sdt><w:sdtPr><w:alias w:val="Checkbox"/><w:tag w:val="${TAGS[kind]}"/><w:id w:val="${id}"/><w14:checkbox><w14:checked w14:val="${checked ? 1 : 0}"/><w14:checkedState w14:val="2611" w14:font="${FONT}"/><w14:uncheckedState w14:val="2610" w14:font="${FONT}"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:t>${checked ? "\u2611" : "\u2610"}</w:t></w:r></w:sdtContent></w:sdt>${tab ? "<w:r><w:tab/></w:r>" : ""}</w:p></w:body></w:document>`;
  const read = readOoxmlPackage(zipSync({
    "[Content_Types].xml": strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    "_rels/.rels": strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    "word/document.xml": strToU8(xml),
  }));
  if (!read.ok) throw Error("The checkbox could not be created.");
  const find = node => node.kind === "paragraph" ? node : (node.children || []).map(find).find(Boolean);
  return find(read.package.parts.get("/word/document.xml").root);
}

// ---- Reading the document ----
const propertiesOf = paragraph => paragraph.children.find(n => n.kind === "paragraphProperties");
const attr = (node, name) => node?.attributes.find(a => a.localName === name)?.value;
function leftIndent(paragraph) {
  const ind = propertiesOf(paragraph)?.children.find(n => n.localName === "ind");
  return Number(attr(ind, "left") ?? attr(ind, "start")) || 0;
}
// The checklist item in a paragraph, or null. Word's own checkboxes at the
// start of a line count too, as items without a cross-out.
function itemOf(paragraph) {
  const box = paragraph.children.find(n => n.kind !== "paragraphProperties" && !n.kind.startsWith("bookmark"));
  if (box?.kind !== "contentControl") return null;
  const props = contentControlPropertiesOf(box);
  if (!props.checkbox) return null;
  const index = paragraphOffsetIndex(paragraph);
  const boxEnd = index.spanOf(box)?.end ?? 1;
  const tab = index.segments.find(s => s.start === boxEnd)?.node.kind === "tab";
  return {id: box.id, checked: props.checkbox.checked, kind: props.tag === TAGS.strike ? "strike" : "plain",
    ours: Object.values(TAGS).includes(props.tag), boxEnd, start: boxEnd + (tab ? 1 : 0), end: index.length};
}
function read(surface, id, scope = surface.storyScope()) {
  const part = surface.session.partFor(scope);
  const node = part && findNode(part, id);
  return node?.kind === "paragraph" ? {id, node, length: paragraphOffsetIndex(node).length, item: itemOf(node)} : null;
}
function selected(surface) {
  const {anchor, head} = surface.state().selection;
  const ids = surface.session.paragraphIdsIn(surface.storyScope());
  const [from, to] = [ids.indexOf(anchor.paragraphId), ids.indexOf(head.paragraphId)].sort((a, b) => a - b);
  if (from < 0) return [];
  const list = ids.slice(from, to + 1).map(id => read(surface, id)).filter(Boolean);
  const filled = list.filter(p => p.length);
  return list.length > 1 && filled.length ? filled : list;
}
const caretIn = surface => {
  const {anchor, head} = surface.state().selection;
  return anchor.paragraphId === head.paragraphId && anchor.offset === head.offset ? head : null;
};

// ---- Changing the document. Every action is one undo step. ----
const strike = (p, from, to, on) => to > from ? [{op: "setRunProperties", paragraphId: p.id, start: from, end: to, properties: [{localName: "strike", attributes: {val: on ? "1" : "0"}}]}] : [];
const indent = (p, left, hanging) => ({op: "setParagraphProperties", paragraphId: p.id, properties: [{localName: "ind", attributes: {left: String(Math.max(0, left)), hanging: String(hanging)}}]});
const apply = (surface, ops, carry) => !ops.length || !surface.applyAutomationOps(() => ops, surface.storyScope(), undefined, false, carry).rejected;

const addOps = (p, kind) => [
  {op: "insertFragment", paragraphId: p.id, offset: 0, blocks: [boxParagraph(kind, false)]},
  indent(p, leftIndent(p.node) + INDENT, INDENT),
];
const removeOps = p => [
  ...(p.item.checked && p.item.kind === "strike" ? strike(p, p.item.start, p.item.end, false) : []),
  {op: "removeContentControl", controlId: p.item.id, keepContent: false},
  ...(p.item.start > p.item.boxEnd ? [{op: "deleteText", paragraphId: p.id, start: 0, end: p.item.start - p.item.boxEnd}] : []),
  ...(p.item.ours ? [indent(p, leftIndent(p.node) - INDENT, 0)] : []),
];
// Swaps the box for a fresh one. The engine's own toggle stores the mark as a
// symbol-font character, which other apps can lose; this keeps it plain text.
const boxOps = (p, kind, checked) => [
  {op: "removeContentControl", controlId: p.item.id, keepContent: false},
  {op: "insertFragment", paragraphId: p.id, offset: 0, blocks: [boxParagraph(kind, checked, false)]},
];
const retagOps = (p, kind) => [
  ...boxOps(p, kind, p.item.checked),
  ...(p.item.checked ? strike(p, p.item.start, p.item.end, kind === "strike") : []),
];
const stay = selection => selection;
const shiftBy = amounts => selection => {
  const move = point => ({...point, offset: Math.max(0, point.offset + (amounts.get(point.paragraphId) || 0))});
  return {...selection, anchor: move(selection.anchor), head: move(selection.head)};
};
function remove(surface, list) {
  return apply(surface, list.flatMap(removeOps), shiftBy(new Map(list.map(p => [p.id, -p.item.start]))));
}
function setChecklist(editor, kind) {
  const surface = editor.surface;
  surface.flushPendingInput();
  let list = selected(surface);
  if (!list.length) return false;
  if (list.every(p => p.item && p.item.kind === kind)) return remove(surface, list);
  // A line is a bullet, a number or a checkbox, not two at once.
  for (const type of ["bullet", "ordered"]) {
    const command = {type: "toggleList", kind: type};
    if (list.some(p => !p.item) && editor.isActive(command)) { editor.exec(command); list = selected(surface); }
  }
  return apply(surface, list.flatMap(p => p.item ? retagOps(p, kind) : addOps(p, kind)),
    shiftBy(new Map(list.filter(p => !p.item).map(p => [p.id, 2]))));
}
function toggle(surface, p) {
  const checked = !p.item.checked;
  return apply(surface, [
    ...boxOps(p, p.item.kind, checked),
    ...(p.item.kind === "strike" ? strike(p, p.item.start, p.item.end, checked) : []),
  ], stay);
}
function newItem(surface, p, offset) {
  const {item} = p, atStart = offset <= item.start;
  const at = Math.max(offset, item.start);
  const struck = item.checked && item.kind === "strike";
  // At the start of an item the text moves down with its check mark, and the
  // line left above it is a fresh one.
  const next = boxParagraph(item.kind, atStart && item.checked);
  const props = propertiesOf(p.node);
  const first = {...next, children: props ? [{...props, children: props.children.filter(n => n.localName !== "sectPr")}] : []};
  const before = new Set(surface.session.paragraphIdsIn(surface.storyScope()));
  const ok = apply(surface, [
    ...(struck && !atStart ? strike(p, at, item.end, false) : []),
    ...(atStart && item.checked ? boxOps(p, item.kind, false) : []),
    {op: "insertFragment", paragraphId: p.id, offset: at, blocks: [first, next]},
  ]);
  const id = surface.session.paragraphIdsIn(surface.storyScope()).find(id => !before.has(id));
  if (ok && id) surface.setSelection({anchor: {paragraphId: id, offset: 2}, head: {paragraphId: id, offset: 2}});
  return ok;
}

// Returns true when the key was handled here.
function onKey(editor, e) {
  const surface = editor.surface;
  if (!["Enter", "Backspace", "Delete", "ArrowLeft"].includes(e.key) || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return false;
  surface.flushPendingInput();
  let caret = caretIn(surface);
  if (!caret) {
    if (e.key !== "Enter" || surface.state().cellSelection || !selected(surface)[0]?.item) return false;
    surface.deleteBackward();
    if (!(caret = caretIn(surface))) return true;
  }
  const p = read(surface, caret.paragraphId);
  if (!p) return false;
  if (e.key === "Delete") {
    // Joining the next item onto this line drops that item's box.
    if (caret.offset < p.length) return false;
    const ids = surface.session.paragraphIdsIn(surface.storyScope());
    const next = read(surface, ids[ids.indexOf(p.id) + 1]);
    if (next?.item?.ours) remove(surface, [next]);
    return false;
  }
  if (!p.item?.ours) return false;
  if (e.key === "Enter") return p.item.end <= p.item.start ? remove(surface, [p]) : newItem(surface, p, caret.offset);
  if (caret.offset > p.item.start) return false;
  if (e.key === "Backspace") return remove(surface, [p]);
  const ids = surface.session.paragraphIdsIn(surface.storyScope());
  const previous = read(surface, ids[ids.indexOf(p.id) - 1]);
  if (previous) {
    const point = {paragraphId: previous.id, offset: previous.length};
    surface.setSelection({anchor: point, head: point});
  }
  return true;
}

export function ChecklistButton() {
  const editor = useDocxEditor();
  const [, refresh] = useReducer(n => n + 1, 0);
  const [open, setOpen] = useState(false);
  const [preferred, setPreferred] = useState(() => localStorage.getItem(PREFERENCE) === "plain" ? "plain" : "strike");
  const wrap = useRef(), latest = useRef(preferred);
  latest.current = preferred;

  useEffect(() => {
    if (!editor) return;
    const boxes = editor.setContentControlWidgetChrome({kinds: ["checkbox"], onRequest(session) {
      const surface = editor.surface, scope = surface.storyScope();
      const p = surface.session.paragraphIdsIn(scope).map(id => read(surface, id, scope)).find(p => p?.item?.id === session.controlId);
      if (!p?.item.ours) {
        const checked = session.value !== "true";
        session.apply(String(checked));
        if (checked) window.cmConfetti?.rain();
        return;
      }
      session.cancel();
      if (toggle(surface, p) && !p.item.checked) window.cmConfetti?.rain();
      editor.focus();
    }});
    const keys = e => {
      if (e.isComposing || !e.target.closest?.(".docx-pages") || !editor.surface || !editor.snapshot().editable) return;
      const shortcut = (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.code === "Digit9";
      if (shortcut ? (setChecklist(editor, latest.current), true) : onKey(editor, e)) { e.preventDefault(); e.stopPropagation(); }
    };
    addEventListener("keydown", keys, true);
    // Keep the caret on the text side of the box, so typing never lands before it.
    const selection = editor.on("selectionChange", () => {
      refresh();
      queueMicrotask(() => {
        const surface = editor.surface, caret = surface && caretIn(surface);
        const p = caret && caret.offset < 2 && read(surface, caret.paragraphId);
        if (!p?.item?.ours || caret.offset >= p.item.start) return;
        const point = {paragraphId: p.id, offset: p.item.start};
        surface.setSelection({anchor: point, head: point}, {preventScroll: true});
      });
    });
    const change = editor.on("change", refresh);
    return () => { boxes(); selection(); change(); removeEventListener("keydown", keys, true); };
  }, [editor]);
  useEffect(() => {
    if (!open) return;
    const away = e => { if (e.type === "keydown" ? e.key === "Escape" : !wrap.current?.contains(e.target)) setOpen(false); };
    addEventListener("pointerdown", away, true);
    addEventListener("keydown", away, true);
    return () => { removeEventListener("pointerdown", away, true); removeEventListener("keydown", away, true); };
  }, [open]);

  let active = null;
  if (editor?.surface) {
    const list = selected(editor.surface);
    if (list.length && list.every(p => p.item)) active = list.every(p => p.item.kind === list[0].item.kind) ? list[0].item.kind : "mixed";
  }
  const disabled = !editor?.surface || !editor.snapshot().editable;
  function choose(kind) {
    setOpen(false);
    localStorage.setItem(PREFERENCE, kind);
    setPreferred(kind);
    setChecklist(editor, kind);
    editor.focus();
  }
  const option = (kind, title, sample) => <button type="button" role="menuitemradio" aria-checked={active === kind} onClick={() => choose(kind)}>
    <span className={"sample " + kind} aria-hidden="true">☑ <span>{sample}</span></span><b>{title}</b>{active === kind && <Check/>}
  </button>;
  // Pressing a button must not take the caret out of the document.
  return <div className="cmChecklist" ref={wrap} onMouseDown={e => e.preventDefault()}>
    <button type="button" aria-pressed={!!active} disabled={disabled} onClick={() => choose(active && active !== "mixed" ? active : preferred)}
      aria-label="Checklist" title="Checklist (Ctrl+Shift+9)"><ListChecks/><span>Checklist</span></button>
    <button type="button" aria-label="Checklist options" aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}><ChevronDown/></button>
    {open && <div role="menu" aria-label="Checklist options">
      {option("strike", "Cross out when checked", "Done")}
      {option("plain", "No cross-out", "Done")}
    </div>}
  </div>;
}
