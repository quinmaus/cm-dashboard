// Loads the libraries that aren't modules, once each.
const loaded = new Map();
export const vendor = new URL("./vendor/", import.meta.url).href;
export function script(name, global) {
  if (!loaded.has(name)) {
    loaded.set(name, new Promise((resolve, reject) => {
      const node = document.createElement("script");
      node.src = vendor + name;
      node.onload = () => resolve(window[global]);
      node.onerror = () => { loaded.delete(name); node.remove(); reject(new Error("Part of the converter couldn’t load. Check your internet connection, then try again.")); };
      document.head.append(node);
    }));
  }
  return loaded.get(name);
}
// The same, for `import()`, so a lost connection reads the same everywhere.
export const module = name => import(vendor + name).catch(error => { console.warn(error); throw new Error("Part of the converter couldn’t load. Check your internet connection, then try again."); });
