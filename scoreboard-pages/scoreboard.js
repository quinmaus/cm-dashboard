// Opens the right page: ?tv to type a TV code, ?screen= to watch, ?help= for someone helping to keep score, and the
// owner's own pages for everyone else.
const query = new URLSearchParams(location.search);
if (query.has("tv")) import("./screen.js?v=1").then(page => page.enterCode());
else if (query.has("screen")) import("./screen.js?v=1").then(page => page.start(query.get("screen")));
else if (query.has("help")) import("./keeper.js?v=1").then(page => page.help(query.get("help"), location.hash.slice(1)));
else import("./home.js?v=1").then(page => page.start());
