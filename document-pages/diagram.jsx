// Insert › Diagram: adds a picture of a diagram from the Diagrams app at the caret.
import React from "react";
import {DocxEditor} from "@docx-editor.dev/react";
import * as connection from "../auth/google-drive.js";
import {chooseDiagram} from "../diagrams-pages/insert.js";
import {view} from "./export";

async function insert() {
  const {editor} = view;
  if (!editor) return;
  const picked = await chooseDiagram(connection);
  if (!picked || view.editor !== editor) return;
  // Fit the text area, and leave room for a line of text on the same page.
  const setup = editor.getPageSetup(), margins = setup?.marginsTwips;
  const room = margins ? (setup.pageWidthTwips - margins.left - margins.right - (setup.gutterTwips || 0)) / 20 : 468;
  const tall = margins ? (setup.pageHeightTwips - margins.top - margins.bottom) / 20 - 40 : 600;
  const scale = Math.min(.75, room / picked.width, tall / picked.height);
  const result = await editor.executeImageCommand({type: "insertImage", data: new Uint8Array(await picked.blob.arrayBuffer()), mime: "image/png",
    widthPoints: picked.width * scale, heightPoints: picked.height * scale, title: picked.title, description: "Diagram: " + picked.title});
  editor.focus?.();
  if (!result.ok) alert("The diagram couldn't be added here. Click in the text where you want it, then try again.");
}

export const insertRows = <DocxEditor.Menu.Insert><DocxEditor.Menu.Row slot="cm.diagram" onSelect={insert}>Diagram</DocxEditor.Menu.Row></DocxEditor.Menu.Insert>;
