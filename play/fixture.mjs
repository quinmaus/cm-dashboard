// Makes a local copy of the server for test.mjs, where a sign-in token is just the person's name.
import fs from "node:fs";
const out = "play/.wrangler/local/";
fs.mkdirSync(out + "play", { recursive: true });
fs.mkdirSync(out + "games-pages", { recursive: true });
for (const file of ["rules.js", "draw-words.js"]) fs.copyFileSync("play/" + file, out + "play/" + file);
fs.copyFileSync("games-pages/words.js", out + "games-pages/words.js");
const source = fs.readFileSync("play/worker.js", "utf8");
const local = source.replace(/  const response = await fetch\(api[\s\S]*?const account = await response\.json\(\);/, '  const account = { email: token + "@example.com" };');
if (local === source) throw Error("The sign-in check in worker.js has changed. Update this fixture.");
fs.writeFileSync(out + "play/worker.js", local);
const config = JSON.parse(fs.readFileSync("play/wrangler.jsonc", "utf8"));
delete config.routes;
fs.writeFileSync(out + "play/wrangler.json", JSON.stringify({ ...config, name: "local-play-test" }));
