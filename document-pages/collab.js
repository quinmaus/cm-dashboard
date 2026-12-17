// Live sync for the full Document editor over the CM Apps live room (a Yjs doc).
// Each paragraph's text is a Y.Text, so people typing at the same time merge
// character by character. Formatting, new paragraphs, tables and images travel
// as a whole .docx snapshot; when two snapshots race, the last one wins, and
// the paragraph texts are then laid back on top so typing is not lost.
import * as Y from "yjs";
import {readOoxmlPackage} from "@docx-editor.dev/core/store";
import {createCollaborationStatusTracker} from "@docx-editor.dev/core/collaboration";
import {mapOffsetAcrossText} from "@docx-editor.dev/core/collaboration/replication";

export const MAX_SNAPSHOT = 1400000;
const LOCAL = "cm-local";

// One local change to a paragraph, as start, removed count and inserted text.
function diff(old, next) {
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start++;
  let end = 0;
  while (end < old.length - start && end < next.length - start && old[old.length - 1 - end] === next[next.length - 1 - end]) end++;
  return {start, remove: old.length - start - end, insert: next.slice(start, next.length - end)};
}
// Move an offset across a remote Yjs delta that this editor has not shown yet.
function shift(index, delta) {
  let at = 0, moved = index;
  for (const op of delta) {
    if (op.retain) at += op.retain;
    else if (op.insert !== undefined) {
      if (at < index) moved += typeof op.insert === "string" ? op.insert.length : 1;
    } else if (op.delete) {
      if (at < index) moved -= Math.min(op.delete, index - at);
      at += op.delete;
    }
    if (at >= index) break;
  }
  return moved;
}

export function createLiveSession(ydoc, {documentId, email, onError, flushInput, caret}) {
  const docx = ydoc.getMap("docx"), texts = ydoc.getMap("paragraphs");
  const tracker = createCollaborationStatusTracker("ready");
  const undo = new Y.UndoManager([docx, texts], {trackedOrigins: new Set([LOCAL]), captureTimeout: 700});
  const identity = {actorId: email, name: email};
  // base: each paragraph's text when this editor and the room last agreed.
  // pending: remote changes to a paragraph since then, not yet shown here.
  let port, appliedRev = docx.get("rev"), base = new Map(), pending = new Map();
    let applying = false, localDirty = false, structural = false, remoteDirty = false, timer = null, detach = [];
  const mutation = () => ({origin: "remote", actorId: identity.actorId, operationId: crypto.randomUUID()});

  function schedule(delay) {
    if (timer !== null && delay > 0) return;
    clearTimeout(timer);
    timer = setTimeout(sync, delay);
  }
  function publishLocal() {
    localDirty = false;
    const paragraphs = port.paragraphs();
    let bytes;
    if (structural) {
      structural = false;
      bytes = port.save();
      if (bytes.length > MAX_SNAPSHOT) {
        onError?.("This document is too large to share live. Remove large images, or save a local copy.");
        bytes = null;
      }
    }
    ydoc.transact(() => {
      for (const {paragraphId, text} of paragraphs) {
        const shared = texts.get(paragraphId);
        if (!shared) {
          const created = new Y.Text();
          texts.set(paragraphId, created);
          created.insert(0, text);
          continue;
        }
        const old = base.has(paragraphId) ? base.get(paragraphId) : shared.toString();
        if (old === text) continue;
        const change = diff(old, text);
        let start = change.start, end = change.start + change.remove;
        for (const delta of pending.get(paragraphId) || []) {
          start = shift(start, delta);
          end = Math.max(start, shift(end, delta));
        }
        if (end > start) shared.delete(start, end - start);
        if (change.insert) shared.insert(start, change.insert);
      }
      if (bytes) {
        const ids = new Set(paragraphs.map(p => p.paragraphId));
        for (const id of base.keys()) if (!ids.has(id)) texts.delete(id);
        appliedRev = crypto.randomUUID();
        docx.set("bytes", bytes);
        docx.set("rev", appliedRev);
      }
    }, LOCAL);
    if (!remoteDirty) agree();
  }
  function applyShared() {
    remoteDirty = false;
    applying = true;
    try {
      const rev = docx.get("rev");
      if (rev && rev !== appliedRev) {
        const read = readOoxmlPackage(docx.get("bytes"));
        if (read.ok) {
          const result = port.applyRemotePackage(read.package, mutation());
          if (!result.ok) console.warn("Live update refused", result.reason);
        }
        appliedRev = rev;
      }
      const updates = [];
      for (const {paragraphId, text} of port.paragraphs()) {
        const shared = texts.get(paragraphId);
        if (shared && shared.toString() !== text) updates.push({paragraphId, text: shared.toString(), old: text});
      }
      // Keep this person's caret beside the same characters when others type.
      let range = null;
      try { range = updates.length ? caret?.get() : null; } catch {}
      const plain = updates.map(({paragraphId, text}) => ({paragraphId, text}));
      if (plain.length && !port.applyParagraphTexts(plain, mutation()).ok)
        for (const u of plain) port.applyParagraphText(u.paragraphId, u.text, mutation());
      port.flushPendingJournals();
      if (range) {
        const changed = new Map(updates.map(u => [u.paragraphId, u]));
        let moved = false;
        const map = point => {
          const u = changed.get(port.paragraphByNodeId(point.blockId)?.paragraphId);
          if (!u) return point;
          const offset = mapOffsetAcrossText(point.offset, u.old, u.text);
          if (offset !== point.offset) moved = true;
          return {...point, offset};
        };
        const next = {...range, anchor: map(range.anchor), head: map(range.head)};
        if (moved) try { caret.set(next); } catch {}
      }
    } finally { applying = false; }
    agree();
  }
  function agree() {
    pending.clear();
    base = new Map(port.paragraphs().map(p => [p.paragraphId, p.text]));
  }
  // Local edits are published first, so remote text is merged with them, not over them.
  function sync() {
    clearTimeout(timer); timer = null;
    if (!port) return;
    // Land typing the editor still buffers, so it is published before remote text arrives.
    try { flushInput?.(); } catch {}
    port.flushPendingJournals();
    if (localDirty) publishLocal();
    if (remoteDirty) applyShared();
  }

  const onText = (events, tr) => {
    if (tr.origin === LOCAL || !port) return;
    for (const event of events) {
      if (!(event.target instanceof Y.Text)) continue;
      const id = event.path[0];
      if (!pending.has(id)) pending.set(id, []);
      pending.get(id).push(event.delta);
    }
  };
  const onTransaction = tr => {
    if (tr.origin === LOCAL || !port) return;
    if (!tr.changed.has(docx) && !tr.changed.has(texts) && !tr.changedParentTypes.has(texts)) return;
    remoteDirty = true;
    if (tr.origin === undo) sync(); else schedule(0);
  };
  texts.observeDeep(onText);
  ydoc.on("afterTransaction", onTransaction);

  const session = {
    documentId,
    sessionId: crypto.randomUUID(),
    identity,
    attached: false,
    status: () => tracker.status(),
    statusSnapshot: () => tracker.snapshot(),
    subscribeStatus: () => () => {},
    attach(next) {
      port = next; session.attached = true;
      detach.push(port.observePrimitiveJournal(journal => {
        if (applying) return;
        localDirty = true;
        if (journal.effects.some(e => e.kind !== "spliceText")) structural = true;
        schedule(structural ? 350 : 40);
      }));
      // Bring the opened snapshot up to date with typing since it was taken.
      remoteDirty = true;
      sync();
      if (!texts.size) { localDirty = true; base = new Map(); sync(); }
      undo.clear();
      return () => { detach.forEach(f => f()); detach = []; port = null; session.attached = false; };
    },
    gateOperations: () => null,
    canUndo: () => undo.undoStack.length > 0 || localDirty,
    canRedo: () => undo.redoStack.length > 0,
    undo() { sync(); undo.stopCapturing(); return !!undo.undo(); },
    redo() { sync(); return !!undo.redo(); },
    setLocalSelection() {},
    participants: () => [],
    subscribeParticipants: () => () => {},
    remoteSelections: () => [],
    subscribeRemoteSelections: () => () => {},
    flushPendingJournals() { if (port) sync(); },
    destroy() {
      if (port) sync();
      clearTimeout(timer);
      texts.unobserveDeep(onText);
      ydoc.off("afterTransaction", onTransaction);
      undo.destroy();
      tracker.set("destroyed");
    },
  };
  return {session, module: {id: "cm-live", collaboration: {session}}};
}

export function seedSnapshot(ydoc, bytes) {
  ydoc.transact(() => {
    ydoc.getMap("docx").set("bytes", bytes);
    ydoc.getMap("docx").set("rev", crypto.randomUUID());
  });
}
