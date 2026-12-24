// Phone layout and home-screen install. Computers keep the standard layout.
import React, {useEffect, useRef, useState, useSyncExternalStore} from "react";
import {useDocxEditor} from "@docx-editor.dev/react";
import {Download, FilePlus2, Search, Smartphone} from "lucide-react";
import {view} from "./export";

const query = matchMedia("(max-width: 640px), (pointer: coarse) and (max-height: 500px)");
const page = document.documentElement;
const EDGE = 10; // space left beside the text, in screen pixels

export const usePhone = () => useSyncExternalStore(
  notify => { query.addEventListener("change", notify); return () => query.removeEventListener("change", notify); },
  () => query.matches);

function layout() {
  page.toggleAttribute("data-phone", query.matches);
  const screen = window.visualViewport;
  // iOS slides the keyboard over the page, so size the app to what is left. Ignore pinch zoom.
  if (query.matches && screen && Math.abs(screen.scale - 1) < .01) {
    page.style.setProperty("--app-height", screen.height + "px");
    if (screen.offsetTop) scrollTo(0, 0);
  }
}
query.addEventListener("change", layout);
visualViewport?.addEventListener("resize", layout);
visualViewport?.addEventListener("scroll", layout);
layout();

// Match the phone's status bar to the light or dark appearance.
const tint = () => document.querySelector("meta[name=theme-color]")
  ?.setAttribute("content", page.dataset.theme === "dark" ? "#202b26" : "#ffffff");
new MutationObserver(tint).observe(page, {attributes: true, attributeFilter: ["data-theme"]});
tint();

// The editor's submenus open on hover and toggle on click. A tap sends both, which
// closes them again, so ignore the hover part of a tap.
let touching = false;
addEventListener("pointerdown", event => { touching = event.pointerType === "touch"; }, true);
for (const type of ["mouseover", "mouseout"]) addEventListener(type, event => {
  if (touching && event.target.closest?.(".docx-menubar__submenu")) event.stopPropagation();
}, true);

// Rendered inside the editor. On phones it fits the text, not the whole sheet
// with its margins, to the screen. A zoom the person picks is left alone.
export function PhoneView() {
  const editor = useDocxEditor(), phone = usePhone(), mark = useRef();
  useEffect(() => {
    if (!editor) return;
    view.editor = editor;
    return () => { if (view.editor === editor) view.editor = null; };
  }, [editor]);
  useEffect(() => {
    const scroller = mark.current?.closest(".docx-editor__scroll-container");
    if (!editor || !phone || !scroller) return;
    let ours = null, width = 0, height = 0;
    const fit = () => {
      const setup = editor.getPageSetup();
      if (!setup || view.exporting || (ours !== null && Math.abs(editor.getZoom() - ours) > .001)) return;
      const left = setup.marginsTwips.left + (setup.gutterTwips || 0);
      const text = (setup.pageWidthTwips - left - setup.marginsTwips.right) / 15;
      if (!(text > 0) || !scroller.clientWidth) return;
      const zoom = Math.round(Math.min(1, Math.max(.5, (scroller.clientWidth - 2 * EDGE) / text)) * 1000) / 1000;
      if (editor.getZoom() !== zoom) editor.setZoom(zoom);
      ours = editor.getZoom();
      requestAnimationFrame(() => { scroller.scrollLeft = left / 15 * zoom - EDGE; });
    };
    const showCaret = () => {
      if (scroller.contains(document.activeElement)) scroller.querySelector("[data-docx-caret]")?.scrollIntoView({block: "nearest", inline: "nearest"});
    };
    const observer = new ResizeObserver(() => {
      const shorter = scroller.clientHeight < height, resized = scroller.clientWidth !== width;
      width = scroller.clientWidth; height = scroller.clientHeight;
      if (resized) fit();
      else if (shorter) requestAnimationFrame(showCaret);
    });
    observer.observe(scroller);
    const ready = editor.on("change", () => { if (ours === null) fit(); });
    fit();
    return () => {
      observer.disconnect(); ready();
      if (ours !== null && Math.abs(editor.getZoom() - ours) <= .001) editor.setZoomMode("auto");
    };
  }, [editor, phone]);
  return <span ref={mark} hidden/>;
}

let installPrompt = null;
addEventListener("beforeinstallprompt", event => { event.preventDefault(); installPrompt = event; });
addEventListener("appinstalled", () => { installPrompt = null; });
const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

// The phone menu also borrows the CM Apps links and account controls from the page.
export function PhoneMenu({onNew, onDownload, onFind}) {
  const host = useRef(), [help, setHelp] = useState(false);
  useEffect(() => {
    const moved = [".site-links", "#account-controls"].map(name => document.querySelector(name)).filter(Boolean)
      .map(node => { const place = document.createComment(""); node.replaceWith(place); host.current.append(node); return [node, place]; });
    return () => { for (const [node, place] of moved) place.replaceWith(node); };
  }, []);
  async function install() {
    if (!installPrompt) return setHelp(true);
    const prompt = installPrompt;
    installPrompt = null;
    await prompt.prompt();
  }
  return <div className="phoneMenu">
    <button onClick={onNew}><FilePlus2/>New document</button>
    <button onClick={onDownload}><Download/>Download Word file</button>
    <button onClick={onFind}><Search/>Find and headings</button>
    {!installed() && <button onClick={install}><Smartphone/>Add to home screen</button>}
    {help && <p role="status">{/iPhone|iPad|Macintosh/.test(navigator.userAgent)
      ? "In Safari, tap the Share button, then Add to Home Screen."
      : "Open your browser's menu, then tap Install app or Add to Home screen."}</p>}
    <h3>CM Apps</h3>
    <div ref={host}/>
  </div>;
}
