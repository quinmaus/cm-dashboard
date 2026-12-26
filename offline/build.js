// Vite plugin that writes assets/sw.js with the list of files this build needs offline.
// The file sits in assets because the router Workers only serve that folder.
import {createHash} from "node:crypto";
import {readFileSync, readdirSync} from "node:fs";

export function offlineFiles({skip = () => false} = {}) {
  let publicDir;
  return {
    name: "cm-offline-files",
    enforce: "post",
    configResolved(config) { publicDir = config.publicDir; },
    generateBundle(options, bundle) {
      const built = Object.values(bundle).filter(file => file.fileName !== "index.html" && !skip(file));
      const extra = readdirSync(publicDir, {recursive: true, withFileTypes: true})
        .filter(file => file.isFile() && !file.name.startsWith("_"))
        .map(file => (file.parentPath + "/" + file.name).slice(publicDir.length));
      const files = [...built.map(file => "/" + file.fileName), ...extra].sort();
      const page = String(bundle["index.html"].source), source = readFileSync(new URL("sw.js", import.meta.url), "utf8");
      const entry = "/" + built.find(file => file.isEntry).fileName;
      if (!page.includes(entry)) throw Error("index.html does not load " + entry);
      const hash = createHash("sha256").update(source + page + files.join());
      for (const path of extra) hash.update(readFileSync(publicDir + path));
      this.emitFile({type: "asset", fileName: "assets/sw.js", source: source.replace("__VERSION__", hash.digest("hex").slice(0, 12))
        .replace("__ENTRY__", entry).replace("__FILES__", JSON.stringify(files))});
    }
  };
}
