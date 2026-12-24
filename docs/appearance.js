"use strict";

(() => {
  if (!window.cmSession) return;
  const appLinks = [
    ["cal", "Calendar"], ["checklist", "Checklist"], ["messaging", "Messages"], ["schedule", "Schedule"],
    ["email", "Email"], ["motivation", "Motivation"], ["inventory", "Home Inventory"], ["home", "Home & Errands"], ["money", "Money"], ["planning", "Notes"], ["document", "Document"], ["spreadsheet", "Spreadsheet"], ["presentation", "Presentation"]
  ];
  // Some apps keep their platform app id on a differently named subdomain.
  const hosts = { planning: "notes", home: "errands" };
  function renderNavigation(result) {
    const navigation = document.querySelector(".site-links");
    if (!navigation || !result?.appAccess) return;
    const visibility = result.appVisibility || result.appAccess;
    const quickAdd = navigation.querySelector(".site-action");
    for (const [app, title, anchor] of appLinks) {
      const existing = navigation.querySelector('[data-app-link="' + app + '"]');
      if (!visibility[app]) {
        existing?.remove();
        continue;
      }
      const link = existing || document.createElement("a");
      link.href = anchor ? "https://login.charlesmaus.com/#" + anchor : "https://" + (hosts[app] || app) + ".charlesmaus.com/";
      link.textContent = title;
      link.dataset.appLink = app;
      link.title = result.appAccess[app] ? "" : "Temporarily restricted";
      if (!anchor && location.hostname === new URL(link.href).hostname) link.setAttribute("aria-current", "page");
      navigation.insertBefore(link, quickAdd);
    }
    if (quickAdd) quickAdd.hidden = !["cal", "checklist", "planning"].some(app => result.appAccess[app]);
  }

  const load = cmSession.load;
  let initialized = false;
  function loadNavigation() {
    cmSession.navigationAccess?.().then(renderNavigation).catch(() => {});
  }
  cmSession.load = async (...args) => {
    try {
      const session = await load(...args);
      if (session && !initialized) {
        initialized = true;
        setupAppearance();
      } else if (!session) loadNavigation();
      return session;
    } catch (error) {
      loadNavigation();
      throw error;
    }
  };

  async function setupAppearance() {
    const bar = document.createElement("div");
    bar.className = "cm-appearance";
    const label = document.createElement("label");
    label.textContent = "Appearance ";
    const select = document.createElement("select");
    select.append(new Option("Light", "light"), new Option("Dark", "dark"));
    const feedback = document.createElement("span");
    feedback.setAttribute("role", "status");
    label.append(select);
    bar.append(label, feedback);
    const main = document.querySelector("main");
    if (!main) return;
    const heading = main.querySelector("h1");
    if (heading) heading.after(bar);
    else main.prepend(bar);
    let theme = "light";
    const requestCard = document.getElementById("invite-request-card");
    const requestForm = document.getElementById("invite-request-form");
    const requestFeedback = document.getElementById("invite-request-feedback");
    const requestNotice = document.getElementById("invite-request-notice");
    const requestNames = { cal: "Calendar", checklist: "Checklist", messaging: "Messages", schedule: "Schedule",
      files: "Files", email: "Email", motivation: "Motivation", planning: "Notes & Routines",
      money: "Money Tracker", spaces: "Group Spaces", home: "Home & Errands", inventory: "Home Inventory", document: "Document", spreadsheet: "Spreadsheet", presentation: "Presentation" };
    let appRequests = [];
    let openedFromLink = false;
    function showRejectionNotice() {
      const request = appRequests.find(request => request.app === requestForm.elements.app.value);
      requestNotice.textContent = request?.previouslyRejected
        ? "Your request for " + (requestNames[request.app] || request.app) + " was previously rejected. You can still ask again." : "";
    }
    if (requestForm) {
      const appSelect = requestForm.elements.app;
      const submit = requestForm.querySelector("button");
      let submitting = false;
      appSelect.onchange = () => {
        requestFeedback.textContent = "";
        showRejectionNotice();
      };
      requestForm.onsubmit = async event => {
        event.preventDefault();
        if (submitting) return;
        const app = appSelect.value;
        submitting = true;
        submit.disabled = true;
        requestFeedback.textContent = "Sending…";
        try {
          const { status } = await cmSession.request("invite-request-create", { app, note: requestForm.elements.note.value });
          const appName = requestNames[app] || app;
          requestForm.reset();
          requestFeedback.textContent = status === "granted" ? "You already have access to " + appName + ". Reload the page to open it."
            : "Request for " + appName + " sent. An administrator will review it.";
          await loadAppRequests();
        } catch (error) {
          requestFeedback.textContent = error.message;
        } finally {
          submitting = false;
          submit.disabled = false;
        }
      };
    }
    async function loadAppRequests() {
      if (!requestCard || !requestForm) return;
      try {
        const { requests } = await cmSession.request("invite-request-list");
        appRequests = requests.filter(request => request.status !== "granted");
        const appSelect = requestForm.elements.app;
        const chosen = appSelect.value;
        appSelect.replaceChildren(new Option("Choose an app", ""), ...appRequests.map(request => {
          const pending = request.status === "pending";
          const option = new Option((requestNames[request.app] || request.app) + (pending ? " (request pending)" : ""), request.app);
          option.disabled = pending;
          return option;
        }));
        // Keep the choice someone was making when the list refreshes.
        if (appRequests.some(request => request.app === chosen && request.status !== "pending")) appSelect.value = chosen;
        showRejectionNotice();
        requestCard.hidden = !appRequests.length;
        const noApps = !requests.some(request => request.status === "granted");
        // Administrators with no apps still need the page for Administration, so they get no popup.
        if (noApps && isPlatformAdmin === undefined) {
          isPlatformAdmin = await cmSession.request("account").then(account => account.platformAdmin === true, () => false);
        }
        showNoAppsGate(noApps && !isPlatformAdmin);
        // Other apps link here before the form is visible, so the browser can't scroll to it by itself.
        if (!openedFromLink && location.hash === "#invite-request-card" && !requestCard.hidden) requestCard.scrollIntoView();
        openedFromLink = true;
      } catch (error) {
        requestFeedback.textContent = error.message;
      }
    }
    // Someone with no apps at all sees the request form as a popup they can't dismiss,
    // with a way to sign out.
    let gate;
    let isPlatformAdmin;
    function showNoAppsGate(noApps) {
      const heading = document.getElementById("invite-request-heading");
      if (!noApps) {
        if (!gate) return;
        heading.textContent = "Request an invitation";
        gate.querySelector(".no-apps-intro").remove();
        gate.close();
        gate.replaceWith(requestCard);
        gate = null;
        return;
      }
      if (!gate) {
        gate = document.createElement("dialog");
        gate.id = "no-apps-dialog";
        gate.setAttribute("aria-labelledby", "invite-request-heading");
        gate.addEventListener("cancel", event => event.preventDefault());
        const intro = document.createElement("p");
        intro.className = "no-apps-intro";
        intro.textContent = "Request an invitation below or sign out.";
        const signOut = document.createElement("button");
        signOut.type = "button";
        signOut.className = "no-apps-sign-out";
        signOut.textContent = "Sign out";
        signOut.onclick = () => document.getElementById("sign-out")?.click();
        requestCard.replaceWith(gate);
        heading.textContent = "You must be invited to use CM Apps";
        heading.after(intro);
        gate.append(requestCard, signOut);
      }
      requestCard.hidden = false;
      if (!gate.open) gate.showModal();
    }
    let previewTimer;
    let previewRequest = 0;
    async function refreshClaims(available, visible = available) {
      const card = document.getElementById("motivation-card");
      if (!card) return;
      const request = ++previewRequest;
      clearTimeout(previewTimer);
      const list = document.getElementById("motivation-claimed");
      const status = document.getElementById("motivation-preview-status");
      card.hidden = !visible;
      if (!available) {
        list.replaceChildren();
        status.textContent = visible ? "Temporarily restricted." : "";
        return;
      }
      try {
        const { tasks, now } = await cmSession.request("motivation-list");
        if (request !== previewRequest) return;
        const claimed = tasks.filter(task => task.claim).sort((a, b) => a.claim.until - b.claim.until);
        list.replaceChildren(...claimed.map(task => {
          const row = document.createElement("li");
          row.textContent = task.title + " · " + task.points + " points · Due " +
            new Date(task.claim.until).toLocaleString(undefined, {
              timeZone: "America/Denver", dateStyle: "medium", timeStyle: "short"
            }) + " MT";
          return row;
        }));
        status.textContent = claimed.length ? "" : "No tasks currently claimed.";
        if (claimed.length) previewTimer = setTimeout(() => refreshClaims(true), Math.max(500, claimed[0].claim.until - now));
      } catch {
        if (request !== previewRequest) return;
        list.replaceChildren();
        status.textContent = "Could not load claimed tasks.";
      }
    }
    const apply = result => {
      theme = result.theme;
      document.documentElement.dataset.theme = theme;
      select.value = theme;
      const visibility = result.appVisibility || result.appAccess;
      if (result.appAccess) {
        const access = result.appAccess;
        window.cmAppAccess = access;
        for (const section of document.querySelectorAll("[data-requires-app]")) {
          const app = section.dataset.requiresApp;
          const restricted = visibility[app] && !access[app];
          section.style.display = visibility[app] ? "" : "none";
          if (section.matches("a")) {
            section.title = restricted ? "Temporarily restricted" : "";
            if (restricted) section.hidden = false;
          } else {
            section.toggleAttribute("data-temporary-restriction", restricted);
            let notice = section.querySelector(":scope > .restriction-notice");
            if (restricted) {
              section.hidden = false;
              if (!notice) {
                notice = document.createElement("p");
                notice.className = "restriction-notice";
                notice.textContent = "Temporarily restricted.";
                section.append(notice);
              }
            } else notice?.remove();
          }
        }
        if (location.hostname === "login.charlesmaus.com") {
          const capture = document.getElementById("capture-form");
          if (capture) {
            const kinds = capture.elements.kind;
            for (const option of kinds.options) {
              option.disabled = (option.value === "task" && !access.checklist) ||
                (option.value === "event" && !access.cal) ||
                (["note", "reminder"].includes(option.value) && !access.planning);
            }
            const available = [...kinds.options].find(option => !option.disabled);
            document.getElementById("quick-add").hidden = !available;
            const shortcut = document.querySelector(".site-links .site-action");
            if (shortcut) shortcut.hidden = !available;
            if (!available) document.getElementById("capture").close();
            else if (kinds.selectedOptions[0]?.disabled) {
              kinds.value = available.value;
              kinds.dispatchEvent(new Event("change"));
            }
          }
        }
        if (JSON.stringify(access) !== lastAccess) {
          lastAccess = JSON.stringify(access);
          window.refreshToday?.();
        }
      }
      refreshClaims(result.motivationAvailable, visibility?.motivation ?? result.motivationAvailable);
      renderNavigation(result);
    };
    let lastAccess;
    async function sync() {
      if (select.disabled) return;
      select.disabled = true;
      try {
        apply(await cmSession.request("theme-get"));
        feedback.textContent = "";
      } catch (error) {
        feedback.textContent = error.message;
      } finally {
        select.disabled = false;
      }
    }
    select.addEventListener("change", async () => {
      select.disabled = true;
      try {
        apply(await cmSession.request("theme-save", { theme: select.value }));
        feedback.textContent = "";
      } catch (error) {
        select.value = theme;
        feedback.textContent = error.message;
      } finally {
        select.disabled = false;
      }
    });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) loadAppRequests(); });
    loadAppRequests();
    await sync();
  }
})();
