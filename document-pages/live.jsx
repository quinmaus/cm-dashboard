import * as Y from "yjs";
import {connect} from "../live/client.js";
import React, {useEffect, useState} from "react";
import {createRoot} from "react-dom/client";
import {DocxEditor} from "@docx-editor.dev/react";
import "@docx-editor.dev/core/styles/editor.css";
import {createStore, set} from "idb-keyval";
import {createLiveSession, seedSnapshot} from "./collab.js";
import {menu} from "./export";
import {insertRows} from "./diagram.jsx";
import {titleBarButtons} from "./citations.jsx";
import {PhoneView, usePhone} from "./phone.jsx";
import "./style.css";

let stop, root, live, editor = React.createRef();

const fromBase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

// Rooms shared before this editor held Quill text. Turn that text into a
// Word document once, so existing links keep working.
async function convertQuillRoom(doc) {
  const {Document, Paragraph, TextRun, Packer} = await import("docx");
  const children = [];
  let runs = [];
  for (const op of doc.getText("body").toDelta()) {
    const a = op.attributes || {};
    String(op.insert).split("\n").forEach((line, i) => {
      if (i) {
        children.push(new Paragraph({children: runs, alignment: a.align, heading: a.header ? "Heading" + a.header : undefined, bullet: a.list ? {level: 0} : undefined}));
        runs = [];
      }
      if (line) runs.push(new TextRun({text: line, bold: a.bold, italics: a.italic, underline: a.underline ? {} : undefined, strike: a.strike}));
    });
  }
  if (runs.length) children.push(new Paragraph({children: runs}));
  return new Uint8Array(await (await Packer.toBlob(new Document({sections: [{children}]}))).arrayBuffer());
}

function LiveEditor({doc, email, bytes}) {
  const meta = doc.getMap("meta"), phone = usePhone();
  const [title, setTitle] = useState(meta.get("title") || "Untitled document");
  const [theme, setTheme] = useState(document.documentElement.dataset.theme || "light");
  const [error, setError] = useState("");
  useEffect(() => {
    const update = () => setTitle(meta.get("title") || "Untitled document");
    meta.observe(update);
    const observer = new MutationObserver(() => setTheme(document.documentElement.dataset.theme || "light"));
    observer.observe(document.documentElement, {attributes: true, attributeFilter: ["data-theme"]});
    return () => { meta.unobserve(update); observer.disconnect(); };
  }, []);
  return <>
    {error && <div className="cmError" role="alert">{error}<button onClick={() => setError("")}>Dismiss</button></div>}
    <main>
      <DocxEditor ref={editor} document={bytes} fonts={[]} mode="edit" colorMode={theme}
        modules={[live.module]} menu={{...menu, children: insertRows}} renderTitleBarRight={titleBarButtons}
        title={title} onTitleChange={value => meta.set("title", value)} rulers={!phone}><PhoneView/></DocxEditor>
    </main>
  </>;
}

export function mount(email) {
  stop = connect(Y, email, async (doc, container, seed) => {
    const docx = doc.getMap("docx");
    if (!docx.get("bytes")) {
      if (seed?.docx) seedSnapshot(doc, fromBase64(seed.docx));
      else if (doc.getText("body").length || !seed) seedSnapshot(doc, await convertQuillRoom(doc));
    }
    live = createLiveSession(doc, {documentId: "cm-live", email, flushInput: () => editor.current?.getDocumentHandle(),
      caret: {
        get: () => editor.current?.getEditor()?.getSelectionRange(),
        set: range => editor.current?.getEditor()?.exec({type: "setSelection", range}),
      }});
    const node = document.createElement("div");
    node.className = "liveDocument";
    container.append(node);
    root = createRoot(node);
    root.render(<LiveEditor doc={doc} email={email} bytes={docx.get("bytes")} />);
  }, async title => {
    const saved = await editor.current?.save();
    if (!saved) throw Error("Wait for the document to finish opening.");
    const key = crypto.randomUUID();
    await set(key, {key, title, bytes: new Uint8Array(saved), stamp: Date.now()}, createStore("cm-document-" + email, "drafts"));
    alert("Saved to Open → Documents on this device. Open the copy there to export or save to Google Drive.");
  });
}

// Shared files are kept in the live room, not on this device.
export async function keep() {}

export function lock() {
  root?.unmount();
  live?.session.destroy();
  stop?.();
  document.getElementById("root").replaceChildren();
}
