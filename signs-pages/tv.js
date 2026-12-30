// The page a TV, tablet or spare computer keeps open. It shows a code until someone connects it in the app, then the
// signs chosen for it. It needs no account. Old TV browsers run this too, so see the note in draw.js.
(function () {
  "use strict";
  var api = window.CM_SIGNS_API, byId = function (id) { return document.getElementById(id); };
  var stage = byId("stage"), setup = byId("setup"), tools = byId("tools"), alarm = byId("notice");
  var KEY = "cm-signs.screen", SHOW = "cm-signs.show", PICTURES = "cm-signs-pictures";
  function read(name) { try { return JSON.parse(localStorage.getItem(name)); } catch (error) { return null; } }
  function write(name, value) {
    try {
      if (value) localStorage.setItem(name, JSON.stringify(value));
      else localStorage.removeItem(name);
    } catch (error) { /* Private browsing. It works until the page closes. */ }
  }

  var key = read(KEY), show = key && read(SHOW);
  var current = null, drawn = "", since = 0, frame = null, box = { width: 1920, height: 1080 };
  var socket, tries = 0, timer, answered = true, online = false, started = Date.now();
  var addresses = {}, loading = {};

  // ---- What it shows ----

  function message(heading, code, help) {
    setup.hidden = false;
    byId("heading").textContent = heading;
    byId("code").textContent = code || "";
    byId("help").textContent = help || "";
  }

  // Turns and scales the sign for a screen that hangs on its side.
  function place(node, turn, scale, width, height) {
    node.style.width = width + "px";
    node.style.height = height + "px";
    node.style.transform = node.style.webkitTransform = "rotate(" + turn + "deg) scale(" + scale + ") translate(-50%, -50%)";
  }
  function fit() {
    var turn = show && show.turn || 0, side = turn === 90 || turn === 270;
    box = cmSigns.size(side ? innerHeight : innerWidth, side ? innerWidth : innerHeight);
    place(stage, turn, box.scale, box.width, box.height);
    place(alarm, turn, box.scale, box.width, box.height);
    drawn = "";
  }

  // Pictures are kept on the device, so signs still show without internet.
  function picture(id) {
    if (!addresses[id]) load(id);
    return addresses[id];
  }
  function load(id) {
    if (loading[id]) return;
    loading[id] = true;
    var address = api + "picture/" + key.studio + "/" + id, store;
    var ready = window.caches ? caches.open(PICTURES).catch(function () { return null; }) : Promise.resolve(null);
    ready.then(function (opened) {
      store = opened;
      return store && store.match(address);
    }).then(function (saved) {
      if (saved) return saved;
      return fetch(address).then(function (response) {
        if (!response.ok) throw Error("No picture");
        return store ? store.put(address, response.clone()).catch(function () {}).then(function () { return response; }) : response;
      });
    }).then(function (response) { return response.blob(); }).then(function (blob) {
      addresses[id] = URL.createObjectURL(blob);
      loading[id] = false;
      drawn = "";
      tick();
    }).catch(function () { setTimeout(function () { loading[id] = false; drawn = ""; tick(); }, 30000); });
  }
  function forgetPictures() {
    var wanted = {};
    Object.keys(show ? show.signs : {}).forEach(function (id) { if (show.signs[id].picture) wanted[show.signs[id].picture] = true; });
    Object.keys(addresses).forEach(function (id) {
      if (!wanted[id]) {
        URL.revokeObjectURL(addresses[id]);
        delete addresses[id];
      }
    });
    if (window.caches) caches.open(PICTURES).then(function (store) {
      return store.keys().then(function (saved) {
        saved.forEach(function (request) { if (!wanted[request.url.split("/").pop()]) store.delete(request); });
      });
    }).catch(function () {});
  }

  function drawNotice() {
    var notice = show && show.notice, on = Boolean(notice && (!notice.until || notice.until > Date.now()));
    if (!on) {
      alarm.hidden = true;
      alarm.removeAttribute("data-text");
      return;
    }
    var text = notice.text, look = text + box.width + box.height;
    if (alarm.getAttribute("data-text") === look) return;
    alarm.hidden = false;
    alarm.setAttribute("data-text", look);
    var words = alarm.firstElementChild;
    words.textContent = text;
    for (var size = 230; size > 40; size -= 10) {
      words.style.fontSize = size + "px";
      if (words.offsetHeight <= box.height - 160 && words.scrollWidth <= box.width - 159) break;
    }
  }

  function tick() {
    if (!show) return;
    drawNotice();
    var now = new Date(), items = show.items.filter(function (item) { return cmSigns.active(item, now); });
    if (!show.items.length) {
      clear();
      current = null;
      return message(show.name + " is connected", "", "Now choose what it shows. Open Digital signs on your phone or computer, and add signs to this screen.");
    }
    setup.hidden = true;
    // Nothing is planned for now, so the screen stays dark.
    if (!items.length) {
      current = null;
      return clear();
    }
    var index = -1;
    // A sign can be in the list twice, so the same place counts first.
    items.forEach(function (item, position) {
      if (current && item.sign === current.sign && (index < 0 || item.at === current.at)) index = position;
    });
    if (index < 0 || (items.length > 1 && Date.now() - since >= items[index].seconds * 1000)) {
      index = (index + 1) % items.length;
      since = Date.now();
    }
    current = items[index];
    var sign = show.signs[current.sign], look = JSON.stringify(sign);
    // Fetches the next picture early, so the change is smooth.
    var next = show.signs[items[(index + 1) % items.length].sign];
    if (next.picture) picture(next.picture);
    if (look !== drawn) {
      drawn = look;
      swap(sign);
    }
    cmSigns.clocks(stage);
  }
  function clear() {
    drawn = "";
    frame = null;
    stage.textContent = "";
  }
  function swap(sign) {
    var old = frame;
    frame = cmSigns.draw(stage, sign, box.width, box.height, picture);
    if (!old) return;
    var fresh = frame;
    fresh.className += " coming";
    void fresh.offsetWidth;
    fresh.className = fresh.className.replace(" coming", "");
    setTimeout(function () { if (old.parentNode) old.parentNode.removeChild(old); }, 1000);
  }

  // ---- The connection ----

  function connect() {
    clearTimeout(timer);
    var mine = socket = new WebSocket(api.replace(/^http/, "ws") + (key ? key.studio : "pair"));
    answered = true;
    mine.onopen = function () { if (key) mine.send(JSON.stringify({ screen: key.screen, secret: key.secret })); };
    mine.onmessage = function (event) {
      if (mine !== socket) return;
      answered = true;
      if (event.data === "pong") return;
      var data = JSON.parse(event.data);
      tries = 0;
      online = true;
      if (data.code) {
        message("Connect this screen", data.code.slice(0, 3) + " " + data.code.slice(3), "On your phone or computer, open " + location.host + ", choose Connect a screen and type this code.");
      } else if (data.key) {
        key = data.key;
        write(KEY, key);
        socket = null;
        mine.close();
        connect();
      } else if (data.show) receive(data.show);
    };
    mine.onclose = function (event) {
      if (mine !== socket) return;
      online = false;
      if (event.code === 4004) return forget();
      // Without internet it keeps showing the signs it has.
      if (!show) message(key ? "Connecting…" : "Can’t connect yet", "", "Check this screen’s internet connection. It keeps trying by itself.");
      timer = setTimeout(connect, Math.min(1000 * Math.pow(2, tries++), 30000) * (.7 + Math.random() * .6));
    };
  }
  function receive(next) {
    if (next.notice) next.notice.until = next.notice.left ? Date.now() + next.notice.left : 0;
    var first = !show || show.turn !== next.turn;
    next.items.forEach(function (item, position) { item.at = position; });
    show = next;
    write(SHOW, show);
    byId("name").textContent = show.name;
    if (first) fit();
    forgetPictures();
    tick();
  }
  function forget() {
    key = show = current = null;
    write(KEY, null);
    write(SHOW, null);
    forgetPictures();
    clear();
    alarm.hidden = true;
    fit();
    message("Starting…");
    if (socket) {
      var old = socket;
      socket = null;
      old.close();
    }
    connect();
  }
  function check() {
    if (!socket || socket.readyState !== 1) return;
    // A connection can die without saying so.
    if (!answered) {
      var old = socket;
      online = false;
      socket = null;
      old.close();
      return connect();
    }
    answered = false;
    socket.send("ping");
  }
  addEventListener("online", function () { if (socket && socket.readyState === 3) { tries = 0; connect(); } });

  // ---- Keeping the screen on, and its buttons ----

  var lock;
  function stayAwake() {
    if (!navigator.wakeLock || document.hidden || lock && !lock.released) return;
    navigator.wakeLock.request("screen").then(function (held) { lock = held; }, function () { /* Not allowed right now. */ });
  }
  document.addEventListener("visibilitychange", stayAwake);

  var hide, sure, full = byId("full"), off = byId("forget"), root = document.documentElement;
  var goFull = root.requestFullscreen || root.webkitRequestFullscreen;
  function calm() {
    tools.hidden = true;
    sure = false;
    off.textContent = "Disconnect";
    document.body.className = "quiet";
  }
  var pointer = "";
  function touched(event) {
    // Browsers also send this when a sign changes under a mouse that is lying still.
    if (event.type === "mousemove") {
      var spot = event.screenX + "," + event.screenY, moved = pointer && pointer !== spot;
      pointer = spot;
      if (!moved) return;
    }
    stayAwake();
    document.body.className = "";
    off.hidden = !key;
    byId("name").hidden = !show;
    full.hidden = !goFull || Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    tools.hidden = false;
    clearTimeout(hide);
    hide = setTimeout(calm, 6000);
  }
  ["mousemove", "click", "touchstart", "keydown"].forEach(function (name) { addEventListener(name, touched); });
  full.onclick = function () { goFull.call(root); };
  off.onclick = function () {
    if (!sure) {
      sure = true;
      off.textContent = "Press again to disconnect";
      return;
    }
    calm();
    forget();
  };

  addEventListener("resize", function () { fit(); tick(); });
  setInterval(tick, 500);
  setInterval(check, 20000);
  setInterval(function () {
    stayAwake();
    // Loads a newer version of this page once a night.
    if (online && new Date().getHours() === 4 && Date.now() - started > 7200000) location.reload();
  }, 60000);
  if (navigator.serviceWorker) navigator.serviceWorker.register("sw.js", { scope: "/tv" }).catch(function () { /* It works without one while online. */ });
  calm();
  fit();
  message("Starting…");
  if (show) {
    byId("name").textContent = show.name;
    tick();
  }
  connect();
})();
