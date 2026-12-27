// Opens the right page: ?event= for guests, ?screen= for a TV, and the DJ's own pages for everyone else.
const query = new URLSearchParams(location.search);
if (query.has("event")) import("./guest.js?v=1").then(page => page.start(query.get("event")));
else if (query.has("screen")) import("./screen.js?v=1").then(page => page.start(query.get("screen")));
else import("./dj.js?v=1").then(page => page.start());
