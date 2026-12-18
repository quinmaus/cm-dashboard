import {readFileSync,writeFileSync,existsSync} from "node:fs";
const notices = ["CM Presentation bundles open-source libraries, minified for the browser.","presets.json holds the preset shape geometry from ECMA-376 Office Open XML File Formats, Part 1 (presetShapeDefinitions.xml)."];
const lock = JSON.parse(readFileSync("package-lock.json","utf8"));
for(const dir of Object.keys(lock.packages)) {
  if(!dir) continue;
  for(const file of ["LICENSE","LICENSE.md","LICENSE.txt","THIRD_PARTY_NOTICES.md","THIRD_PARTY_NOTICES","NOTICE"]) {
    const path = dir+"/"+file;
    if(existsSync(path)) notices.push(dir+" — "+file+"\n"+readFileSync(path,"utf8"));
  }
}
writeFileSync("dist/licenses.txt",notices.join("\n\n"));
