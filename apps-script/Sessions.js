function issueTicket_(email, app, state) {
  const store = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (!store.getProperty("session.secret")) {
      store.setProperty("session.secret", Utilities.getUuid() + Utilities.getUuid());
    }
    if (["checklist", "login", "cal", "messaging"].includes(app)) {
      const key = checklistKey_(email);
      if (!store.getProperty(key)) {
        const previous = PropertiesService.getUserProperties().getProperty(CHECKLIST_KEY);
        if (previous) store.setProperty(key, previous);
      }
    }
    return signSession_({ email, app, state, expires: Date.now() + 5 * 60 * 1000 });
  } finally {
    lock.releaseLock();
  }
}

function signSession_(claims) {
  const secret = PropertiesService.getScriptProperties().getProperty("session.secret");
  if (!secret) throw new Error("Sign in again.");
  const payload = Utilities.base64EncodeWebSafe(JSON.stringify(claims)).replace(/=+$/, "");
  const signature = Utilities.computeHmacSha256Signature(payload, secret);
  return payload + "." + Utilities.base64EncodeWebSafe(signature).replace(/=+$/, "");
}

function verifySession_(token, app) {
  if (typeof token !== "string" || !/^[\w-]{1,2048}\.[\w-]{43}$/.test(token)) {
    throw new Error("Sign in again.");
  }
  const payload = token.split(".")[0];
  const claims = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(payload)).getDataAsString());
  const expected = signSession_(claims);
  let mismatch = expected.length ^ token.length;
  for (let i = 0; i < token.length; i++) mismatch |= expected.charCodeAt(i) ^ token.charCodeAt(i);
  if (mismatch || claims.app !== app || claims.expires <= Date.now() || !claims.email) {
    throw new Error("Sign in again.");
  }
  return claims;
}

function checklistKey_(email) {
  return "checklist.account." + Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, email)
  );
}

function newAppSession_(email, app, expires, parent) {
  const session = { email, app, expires };
  if (parent) session.parent = parent;
  // Services that only have the token, such as live sharing, still follow the phone settings.
  if (platformPhone_) session.phone = true;
  const policy = platformAccess_(email, app);
  if (policy.generation) session.generation = policy.generation;
  if (app !== "schedule" && app !== "cal" && typeof isChecklistApi_ === "function" && isChecklistApi_()) {
    session.sid = Utilities.getUuid();
    checklistSession_(session, "exchange");
  }
  const response = { email, token: signSession_(session) };
  if (app === "checklist") response.admin = checklistIsAdmin_(email);
  if (app === "login") response.platformAdmin = platformIsAdmin_(email);
  return response;
}

// Requests from the shared sign-in service (auth/worker.js), which has already
// verified the account with Google. The service confirms each short-lived
// assertion itself, so no key is shared between the two.
function sharedSignIn_(action, value) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Sign in again.");
  const store = PropertiesService.getScriptProperties();
  const assertion = value?.assertion;
  if (typeof assertion !== "string" || !/^[\w-]{1,2048}\.[\w-]{43}$/.test(assertion)) throw new Error("Sign in again.");
  const code = UrlFetchApp.fetch("https://signin.charlesmaus.com/verify",
    { method: "post", contentType: "text/plain", payload: assertion, muteHttpExceptions: true, followRedirects: false }).getResponseCode();
  if (code === 403) throw new Error("Sign in again.");
  if (code !== 204) throw new Error("Could not check this sign-in. Try again.");
  const payload = assertion.split(".")[0];
  const claims = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(payload)).getDataAsString());
  platformPhone_ = claims.phone === true;
  if (claims.action !== action || !(claims.expires > Date.now()) || !claims.email) throw new Error("Sign in again.");
  // Some records are keyed by the address exactly as it was first registered.
  const email = JSON.parse(store.getProperty(platformUserKey_(claims.email)) || "{}").email || claims.email;
  if (action === "auth-signout") {
    checklistEndSessions_(email, claims.parent);
    return {};
  }
  if (action === "auth-needs") {
    platformAccess_(email, "login");
    platformRegister_(email);
    if (claims.invite) calendarLinkSignIn_(email, claims.invite);
    calendarSignInInvite_(email);
    const uses = app => platformCanUse_(email, app);
    return { needs: [
      ["document", "spreadsheet", "presentation", "pdf", "scanner", "compare", "photo", "video", "audio", "beats", "diagrams", "citations", "letters"].some(uses) || platformAdminLevel_(email) >= 4 ? "drive" : null,
      uses("cal") ? "calendar" : null,
      uses("email") ? "mail" : null,
      uses("messaging") ? "send" : null
    ].filter(Boolean) };
  }
  if (action === "auth-visitor") return platformVisitor_(store, email);
  if (action === "auth-access") return { ...platformAppAccess_(email), sidebar: sidebarRead_(store, email) };
  if (action === "auth-session") {
    if (!["login", "checklist", "messaging", "walkie", "schedule", "kiosk", "forms", "drop", "boxoffice", "cal", "email", "motivation", "sites", "signs", "inventory", "checkout", "letters", "shop", "cars", "focus", "countdowns", "guestbook", "memories", "money", "home", "recipes", "planning", "meetings", "school", "flashcards", "projects", "albums", "resume", "games", "songs", "scoreboard", "serving", "booth", "document", "spreadsheet", "presentation", "pdf", "convert", "scanner", "compare", "photo", "palettes", "video", "audio", "podcast", "beats", "diagrams", "citations"].includes(claims.app) || !claims.parent) throw new Error("Invalid application.");
    if (claims.app === "cal" && claims.invite) calendarLinkSignIn_(email, claims.invite);
    return newAppSession_(email, claims.app, Math.min(claims.until, Date.now() + 8 * 60 * 60 * 1000), claims.parent);
  }
  throw new Error("Invalid request.");
}

function doPost(event) {
  let response;
  try {
    const raw = event && event.postData && event.postData.contents;
    // Flashcard decks, resume details, filed emails, notes, meeting notes and recipe steps of up to 4,000 characters, reading schedules, audits of a full inventory slot (also from a kiosk) and the Layout manager's two designs are longer; everything else stays under 4 KB.
    // An announcement can carry a picture.
    // So can a moment in the Memory jar.
    if (!raw || raw.length > (raw.includes('"platform-admin-announcement-') ? 5500000 : raw.includes('"memories-save"') ? MEMORY_REQUEST_LIMIT : 61440)) throw new Error("Invalid request.");
    const { app, token, verifier, action, value, phone } = JSON.parse(raw);
    platformPhone_ = phone === true;
    const limit = ["platform-admin-layout-save", "platform-admin-app-settings-save"].includes(action) ? 40960
      : ["platform-admin-announcement-send", "platform-admin-announcement-edit"].includes(action) ? 5500000
      // A filed email brings its words along.
      : app === "email" && action === "letters-save" ? 61440
      : { flashcards: 61440, resume: 61440, memories: MEMORY_REQUEST_LIMIT, letters: 12288, planning: 12288, projects: 12288, recipes: 12288, school: 20480, meetings: 20480, inventory: 20480, kiosk: 20480 }[app] || 4096;
    if (raw.length > limit) throw new Error("Invalid request.");
    if (!["login", "checklist", "messaging", "walkie", "schedule", "kiosk", "forms", "drop", "boxoffice", "cal", "email", "motivation", "sites", "signs", "inventory", "checkout", "letters", "shop", "cars", "focus", "countdowns", "guestbook", "memories", "money", "home", "recipes", "planning", "meetings", "school", "flashcards", "projects", "albums", "resume", "games", "songs", "scoreboard", "serving", "booth", "document", "spreadsheet", "presentation", "pdf", "convert", "scanner", "compare", "photo", "palettes", "video", "audio", "podcast", "beats", "diagrams", "citations"].includes(app)) throw new Error("Invalid application.");
    if (typeof action !== "string") throw new Error("Invalid request.");
    if (app === "schedule" && ["poll-read", "poll-submit"].includes(action)) {
      const pollClaims = token ? verifySession_(token, app) : undefined;
      if (pollClaims?.state) throw new Error("Finish signing in first.");
      // Anyone with a poll link can answer it, so only a signed-in account is checked for access.
      if (pollClaims) platformAccess_(pollClaims.email, app, pollClaims);
      else platformAvailable_(app);
      return sessionResponse_(scheduleRequest_(action, value, pollClaims));
    }
    if (app === "forms" && action === "form-open") return sessionResponse_(formsOpen_(token, value));
    if (app === "drop" && action === "drop-open") return sessionResponse_(dropOpen_(token, value));
    if (app === "albums" && action === "albums-open") return sessionResponse_(albumsOpen_(token, value));
    if (app === "kiosk" && action === "kiosk-open") return sessionResponse_(kioskOpen_(token, value));
    if (app === "kiosk" && action === "kiosk-station") return sessionResponse_(stationRequest_(token, value));
    if (app === "songs" && action === "songs-open") return sessionResponse_(songsOpen_(token, value));
    if (app === "guestbook" && action === "guestbook-open") return sessionResponse_(guestbookOpen_(token, value));
    if (app === "scoreboard" && action === "scoreboard-open") return sessionResponse_(scoreboardOpen_(token, value));
    if (app === "booth" && action === "booth-open") return sessionResponse_(boothOpen_(token, value));
    if (app === "boxoffice" && action === "boxoffice-open") return sessionResponse_(boxofficeOpen_(token, value));
    if (app === "shop" && action === "shop-open") return sessionResponse_(shopOpen_(token, value));
    // The design and banners have nothing private in them, and signed-out pages use them too.
    if (action === "layout-get") return sessionResponse_({ layout: layoutRead_(), banners: announcementBanners_() });
    if (app === "login" && action === "storage-confirm") return sessionResponse_(storageConfirm_(value));
    if (app === "login" && action.startsWith("auth-")) return sessionResponse_(sharedSignIn_(action, value));
    const claims = verifySession_(token, app);
    if (phone === undefined) platformPhone_ = claims.phone === true;
    if (action === "exchange") {
      if (!claims.state || typeof verifier !== "string" || !/^[a-f0-9]{64}$/.test(verifier)) {
        throw new Error("Start sign-in from the app again.");
      }
      const hash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, verifier)
        .map(byte => (byte & 255).toString(16).padStart(2, "0")).join("");
      if (hash !== claims.state) throw new Error("Start sign-in from the app again.");
      if (claims.handoff) {
        // A handoff must still have a valid parent login, including after revocation.
        platformAccess_(claims.email, app, claims);
        checklistSession_({app:"login", email:claims.email, sid:claims.handoff}, "account");
      }
      platformRegister_(claims.email);
      if (app === "cal" && value?.invite) calendarLinkSignIn_(claims.email, value.invite);
      calendarSignInInvite_(claims.email);
      const expires = claims.handoff ? claims.parentExpires : Date.now() + 8 * 60 * 60 * 1000;
      response = newAppSession_(claims.email, app, expires);
      if (!claims.handoff && value?.share === true && app !== "login" && typeof isChecklistApi_ === "function" && isChecklistApi_()) {
        response.hubToken = newAppSession_(claims.email, "login", expires).token;
      }
    } else {
      if (claims.state) throw new Error("Finish signing in first.");
      platformAccess_(claims.email, app, claims, action);
      const linkedApp = action.startsWith("calendar-") ? "cal" :
        action.startsWith("messages-") ? "messaging" : action === "files-grant" ? "files" : null;
      if (app === "login" && linkedApp) platformAccess_(claims.email, linkedApp, claims);
      if (app === "login" && ["list", "add", "remove", "complete", "reopen", "due", "acknowledge"].includes(action)) {
        platformAccess_(claims.email, "checklist", claims);
      }
      if (action === "theme-get" || action === "theme-save") {
        if (claims.sid && typeof isChecklistApi_ === "function" && isChecklistApi_()) checklistSession_(claims, action);
        const store = PropertiesService.getScriptProperties();
        const key = "theme." + emailDigest_(claims.email.toLowerCase());
        const confettiKey = "confetti." + emailDigest_(claims.email.toLowerCase());
        if (action === "theme-save" && value?.confetti !== undefined) {
          if (typeof value.confetti !== "boolean") throw new Error("Choose whether to show confetti.");
          deviceSave_(store, confettiKey, value.confetti ? "on" : "off", "on");
        } else if (action === "theme-save" && value?.sidebar !== undefined) {
          sidebarSave_(store, claims.email, value.sidebar);
        } else if (action === "theme-save") {
          if (!["light", "dark"].includes(value?.theme)) throw new Error("Choose light or dark mode.");
          deviceSave_(store, key, value.theme, "light");
        }
        const { appAccess, appVisibility } = platformAppAccess_(claims.email, claims);
        const emailAvailable = appAccess.email;
        const motivationAvailable = appAccess.motivation;
        response = { theme: deviceRead_(store, key) || "light", confetti: deviceRead_(store, confettiKey) !== "off", emailAvailable, motivationAvailable, appAccess, appVisibility,
          sidebar: sidebarRead_(store, claims.email),
          layout: layoutRead_(), banners: announcementBanners_(store), popups: announcementPopups_(store, claims.email) };
      } else if (action === "announcement-seen") {
        if (claims.sid && typeof isChecklistApi_ === "function" && isChecklistApi_()) checklistSession_(claims, action);
        response = announcementSeen_(claims.email, value);
      } else if (action === "suggestion-send") {
        if (claims.sid && typeof isChecklistApi_ === "function" && isChecklistApi_()) checklistSession_(claims, action);
        response = suggestionSend_(claims.email, value);
      } else if (app === "login" && action.startsWith("platform-admin-")) {
        response = platformAdmin_(claims.email, action, value);
      } else if (app === "login" && action.startsWith("invite-request-")) {
        if (!claims.sid || typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Sign in again.");
        checklistSession_(claims, action);
        response = platformInvitationRequest_(claims.email, action, value);
      } else if (app === "login" && action === "share-link") {
        checklistSession_(claims, action);
        response = platformLinkInvite_(claims, value);
      } else if (action === "app-session") {
        const target = value?.target;
        if (app !== "login" || !claims.sid || typeof isChecklistApi_ !== "function" || !isChecklistApi_() ||
            !["checklist", "messaging", "walkie", "schedule", "kiosk", "forms", "drop", "boxoffice", "cal", "email", "motivation", "sites", "signs", "inventory", "checkout", "letters", "shop", "cars", "focus", "countdowns", "guestbook", "memories", "money", "home", "recipes", "planning", "meetings", "school", "flashcards", "projects", "albums", "resume", "games", "songs", "scoreboard", "serving", "booth", "document", "spreadsheet", "presentation", "pdf", "convert", "scanner", "compare", "photo", "palettes", "video", "audio", "podcast", "beats", "diagrams", "citations"].includes(target)) throw new Error("Invalid app session request.");
        checklistSession_(claims, action);
        if (target === "presentation" && value.challenge !== undefined) {
          if (!/^[a-f0-9]{64}$/.test(value.challenge)) throw new Error("Start sign-in from Presentation again.");
          platformAccess_(claims.email, target, claims);
          response = {ticket: signSession_({
            email: claims.email, app: target, state: value.challenge, handoff: claims.sid,
            generation: claims.generation, parentExpires: claims.expires,
            expires: Math.min(claims.expires, Date.now() + 120000)
          })};
        } else {
          response = newAppSession_(claims.email, target, claims.expires);
        }
      } else if (app === "login" && action.startsWith("spaces-")) {
        platformAccess_(claims.email, action === "spaces-search" ? "search" : "spaces", claims);
        response = spaceRequest_(claims, action, value);
      } else if (app === "login" && action.startsWith("planning-")) {
        platformAccess_(claims.email, "planning", claims);
        response = planningRequest_(claims, action, value);
      } else if (app === "login" && action.startsWith("everyday-")) {
        response = everydayRequest_(claims, action, value);
      } else if (app === "login" && action === "files-grant") {
        response = filesGrant_(claims);
      } else if (app === "motivation" || (app === "login" && action === "motivation-list")) {
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email } :
          action === "signout" ? {} : motivationRequest_(claims, action, value);
      } else if (app === "palettes" || (["sites", "presentation"].includes(app) && action === "palettes-list")) {
        if (action === "account" || action === "signout") {
          checklistSession_(claims, action);
          response = action === "account" ? { email: claims.email } : {};
        } else response = palettesRequest_(claims, action, value);
      } else if (app === "sites") {
        // Pages are stored by the Worker in sites/, which asks here who is signed in.
        if (!["account", "signout"].includes(action)) throw new Error("Invalid Sites action.");
        checklistSession_(claims, action);
        const pagesOwner = checklistIsAdmin_(claims.email);
        response = action === "account" ? { email: claims.email, owner: pagesOwner, ...(pagesOwner && { levels: platformLevelList_() }) } : {};
      } else if (app === "podcast") {
        // Podcasts are stored by the Worker in podcast/, which asks here who is signed in.
        if (!["account", "signout"].includes(action)) throw new Error("Invalid Podcast action.");
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email, owner: checklistIsAdmin_(claims.email) } : {};
      } else if (app === "inventory") {
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email } :
          action === "signout" ? {} : inventoryRequest_(claims, action, value);
      } else if (app === "focus") {
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email } :
          action === "signout" ? {} : focusRequest_(claims, action, value);
      } else if (app === "countdowns" || (app === "login" && action === "countdowns-list")) {
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email } :
          action === "signout" ? {} : countdownsRequest_(claims, action, value);
      } else if (app === "memories" || (app === "login" && ["memories-today", "memories-save"].includes(action))) {
        if (action === "account" || action === "signout") {
          checklistSession_(claims, action);
          response = action === "account" ? { email: claims.email } : {};
        } else response = memoriesRequest_(claims, action, value);
      } else if (app === "cars" || (app === "login" && action === "cars-due")) {
        if (action === "account" || action === "signout") {
          checklistSession_(claims, action);
          response = action === "account" ? { email: claims.email } : {};
        } else response = carRequest_(claims, action, value);
      } else if (app === "checkout" || (app === "login" && action === "checkout-due")) {
        if (action === "account" || action === "signout") {
          checklistSession_(claims, action);
          response = action === "account" ? { email: claims.email } : {};
        } else response = checkoutRequest_(claims, action, value);
      } else if (app === "meetings" || (app === "login" && action === "meetings-due")) {
        if (action === "account" || action === "signout") {
          checklistSession_(claims, action);
          response = action === "account" ? { email: claims.email } : {};
        } else response = meetingRequest_(claims, action, value);
      } else if (app === "letters" || (app === "login" && action === "letters-due") ||
          (app === "email" && ["letters-topics", "letters-save"].includes(action))) {
        if (action === "account" || action === "signout") {
          checklistSession_(claims, action);
          response = action === "account" ? { email: claims.email } : {};
        } else response = letterRequest_(claims, action, value);
      } else if (app === "money") {
        if (action === "account" || action === "signout") {
          checklistSession_(claims, action);
          response = action === "account" ? { email: claims.email } : {};
        } else if (action.startsWith("everyday-") && action !== "everyday-groceries" && action !== "everyday-complete") {
          response = everydayRequest_(claims, action, value, "money");
        } else throw new Error("Invalid Money action.");
      } else if (app === "home") {
        if (action === "account" || action === "signout") {
          checklistSession_(claims, action);
          response = action === "account" ? { email: claims.email } : {};
        } else if (["everyday-list", "everyday-save", "everyday-complete", "everyday-groceries"].includes(action)) {
          response = everydayRequest_(claims, action, value, "home");
        } else if (action.startsWith("shopping-")) {
          response = shoppingRequest_(claims, action, value);
        } else if (action === "spaces-list") {
          // Home & Errands lists the Group Spaces whose shared grocery lists meals can go to.
          platformAccess_(claims.email, "spaces", claims);
          response = spaceRequest_(claims, action, value);
        } else throw new Error("Invalid Home & Errands action.");
      } else if (app === "recipes") {
        if (action === "account" || action === "signout") {
          checklistSession_(claims, action);
          response = action === "account" ? { email: claims.email } : {};
        } else if (action.startsWith("recipes-")) {
          response = recipeRequest_(claims, action, value);
        } else if (action.startsWith("shopping-")) {
          response = shoppingRequest_(claims, action, value);
        } else if (["everyday-save", "everyday-delete", "everyday-groceries"].includes(action)) {
          response = everydayRequest_(claims, action, value, "recipes");
        } else if (action === "spaces-list") {
          platformAccess_(claims.email, "spaces", claims);
          response = spaceRequest_(claims, action, value);
        } else throw new Error("Invalid Recipes & Meals action.");
      } else if (app === "planning") {
        // The Notes & Routines app at notes.charlesmaus.com.
        if (action === "account" || action === "signout") {
          checklistSession_(claims, action);
          response = action === "account" ? { email: claims.email } : {};
        } else if (action.startsWith("planning-")) {
          response = planningRequest_(claims, action, value);
        } else throw new Error("Invalid Notes & Routines action.");
      } else if (app === "games") {
        // Games at games.charlesmaus.com. Its own server in play/ keeps the games and scores.
        if (action === "account" || action === "signout") {
          checklistSession_(claims, action);
          response = action === "account" ? { email: claims.email } : {};
        } else if (action === "spaces-list" || action === "spaces-message") {
          // An invitation to a game can be posted to a Group Space.
          platformAccess_(claims.email, "spaces", claims);
          response = spaceRequest_(claims, action, value);
        } else throw new Error("Invalid Games action.");
      } else if (app === "walkie") {
        // Walkie-talkie at walkie.charlesmaus.com. Its own server in walkie/ keeps the channels and passes the voices.
        if (action === "account" || action === "signout") {
          checklistSession_(claims, action);
          response = action === "account" ? { email: claims.email } : {};
        } else if (["spaces-list", "spaces-message", "walkie-space"].includes(action)) {
          platformAccess_(claims.email, "spaces", claims);
          response = action === "walkie-space" ? walkieSpace_(claims, value) : spaceRequest_(claims, action, value);
        } else throw new Error("Invalid Walkie-talkie action.");
      } else if (app === "flashcards") {
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email } :
          action === "signout" ? {} : flashcardsRequest_(claims, action, value);
      } else if (app === "resume") {
        if (action === "account" || action === "signout") {
          checklistSession_(claims, action);
          response = action === "account" ? { email: claims.email } : {};
        } else response = resumeRequest_(claims, action, value);
      } else if (app === "projects") {
        if (action === "account" || action === "signout") {
          checklistSession_(claims, action);
          response = action === "account" ? { email: claims.email } : {};
        } else if (action.startsWith("projects-")) {
          response = projectRequest_(claims, action, value);
        } else throw new Error("Invalid Projects action.");
      } else if (app === "kiosk") {
        if (!["account", "signout"].includes(action)) throw new Error("Invalid Kiosk action.");
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email, grant: kioskGrant_(claims.email) } : {};
      } else if (app === "albums") {
        if (!["account", "signout"].includes(action)) throw new Error("Invalid Shared album action.");
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email, grant: albumsGrant_(claims.email) } : {};
      } else if (app === "drop") {
        if (!["account", "signout"].includes(action)) throw new Error("Invalid File drop action.");
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email, grant: dropGrant_(claims.email) } : {};
      } else if (app === "forms") {
        if (!["account", "signout"].includes(action)) throw new Error("Invalid Forms action.");
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email, grant: formsGrant_(claims.email) } : {};
      } else if (app === "songs") {
        if (!["account", "signout"].includes(action)) throw new Error("Invalid Song requests action.");
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email, grant: songsGrant_(claims.email) } : {};
      } else if (app === "booth") {
        if (!["account", "signout"].includes(action)) throw new Error("Invalid Photo booth action.");
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email, grant: boothGrant_(claims.email) } : {};
      } else if (app === "shop") {
        if (!["account", "signout"].includes(action)) throw new Error("Invalid Shop action.");
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email, grant: shopGrant_(claims.email) } : {};
      } else if (app === "boxoffice") {
        if (!["account", "signout"].includes(action)) throw new Error("Invalid Box office action.");
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email, grant: boxofficeGrant_(claims.email) } : {};
      } else if (app === "scoreboard") {
        if (!["account", "signout"].includes(action)) throw new Error("Invalid Scoreboard action.");
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email, grant: scoreboardGrant_(claims.email) } : {};
      } else if (app === "guestbook") {
        if (!["account", "signout"].includes(action)) throw new Error("Invalid Guest book action.");
        checklistSession_(claims, action);
        response = action === "account" ? { email: claims.email, grant: guestbookGrant_(claims.email) } : {};
      } else if (app === "school" || (app === "login" && ["school-due", "school-work-done"].includes(action))) {
        if (app === "login") platformAccess_(claims.email, "school", claims);
        if (action === "account" || action === "signout") {
          checklistSession_(claims, action);
          response = action === "account" ? { email: claims.email } : {};
        } else if (action.startsWith("school-")) {
          response = schoolRequest_(claims, action, value);
        } else throw new Error("Invalid School action.");
      } else if (app === "email" || app === "document" || app === "spreadsheet" || app === "presentation" || app === "pdf" || app === "convert" || app === "scanner" || app === "compare" || app === "photo" || app === "video" || app === "audio" || app === "beats" || app === "diagrams" || app === "citations" || app === "signs" || app === "serving") {
        const sharing = action === "share-invite" && !["signs", "serving", "email", "pdf", "convert", "scanner", "compare", "photo", "video", "audio", "beats", "diagrams", "citations"].includes(app);
        if (!sharing && !["account", "signout"].includes(action)) throw new Error("Invalid " + app[0].toUpperCase() + app.slice(1) + " action.");
        checklistSession_(claims, action);
        response = sharing ? platformShareInvite_(claims, value) : { email: claims.email };
      } else if (app === "schedule") {
        response = action === "account" ? { email: claims.email } : scheduleRequest_(action, value, claims);
      } else if (app === "cal" || (app === "login" && ["calendar-list", "calendar-save"].includes(action))) {
        if (app === "login" && claims.sid && action === "calendar-save") checklistSession_(claims, action);
        response = calendarRequest_(claims, action, value);
      } else if (app === "messaging" || (app === "login" && action.startsWith("messages-"))) {
        response = messagingRequest_(claims, action, value);
      } else if (app === "login" && !claims.sid && action === "account") {
        response = { email: claims.email, platformAdmin: platformIsAdmin_(claims.email) };
      } else {
        response = checklistRequest_(claims, action, value);
        if (app === "login" && action === "account") response.platformAdmin = platformIsAdmin_(claims.email);
      }
    }
  } catch (error) {
    response = { error: error.message || "Something went wrong.", ...(error.turnedOff && { turnedOff: true }) };
  }
  return sessionResponse_(response);
}

function sessionResponse_(response) {
  return ContentService.createTextOutput(JSON.stringify(response)).setMimeType(ContentService.MimeType.JSON);
}
