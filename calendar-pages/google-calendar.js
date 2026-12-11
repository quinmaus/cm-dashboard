"use strict";

(() => {
  const dialog = byId("google-transfer");
  const list = byId("google-transfer-list");
  const feedback = byId("google-transfer-status");
  const confirm = byId("google-transfer-confirm");
  const more = byId("google-transfer-more");
  const close = byId("google-transfer-close");
  const zone = "America/Denver";
  const endpoint = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
  const scope = "https://www.googleapis.com/auth/calendar.events.owned";
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });
  const offsetFormat = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "longOffset" });
  let busy = false;
  let email;

  async function googleRequest(url, token, options = {}) {
    const response = await fetch(url, { ...options, headers: {
      Authorization: "Bearer " + token, ...(options.body && { "Content-Type": "application/json" })
    } });
    if (!response.ok) {
      if (response.status === 401) throw new Error("Google authorization expired. Close this window and try again.");
      if (response.status === 403) throw new Error("Google Calendar denied access. Check the account and Calendar permission.");
      throw new Error("Google Calendar could not complete the request (" + response.status + ").");
    }
    return response.json();
  }

  function authorize() {
    const oauth = window.google?.accounts?.oauth2;
    if (!oauth || !window.CM_GOOGLE_CALENDAR_CLIENT_ID) {
      throw new Error("Google authorization is unavailable. Refresh and try again.");
    }
    return new Promise((resolve, reject) => {
      const client = oauth.initTokenClient({
        client_id: window.CM_GOOGLE_CALENDAR_CLIENT_ID,
        scope: "openid email " + scope, login_hint: email, include_granted_scopes: false,
        callback: result => {
          if (result.error || !result.access_token || !oauth.hasGrantedAllScopes(result, scope)) {
            reject(new Error("Google Calendar permission was not granted."));
          } else resolve(result.access_token);
        },
        error_callback: () => reject(new Error("The Google authorization window was closed or blocked."))
      });
      client.requestAccessToken({ prompt: "" });
    }).then(async token => {
      const identity = await googleRequest("https://openidconnect.googleapis.com/v1/userinfo", token);
      if (!identity.email_verified || identity.email?.toLowerCase() !== email) {
        throw new Error("Choose the Google account you use to sign in to CM Apps.");
      }
      return token;
    });
  }

  function open(title, description, action) {
    list.replaceChildren();
    feedback.textContent = "";
    byId("google-transfer-heading").textContent = title;
    byId("google-transfer-description").textContent = description;
    confirm.textContent = action;
    confirm.disabled = true;
    confirm.onclick = null;
    more.hidden = true;
    more.onclick = null;
    dialog.showModal();
  }

  async function run(work) {
    if (busy) return;
    busy = close.disabled = more.disabled = confirm.disabled = true;
    feedback.textContent = "Working…";
    try { await work(); }
    catch (error) { feedback.textContent = error.message; }
    finally { busy = close.disabled = more.disabled = false; }
  }

  function localTime(value) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(value)).map(part => [part.type, part.value]));
    return parts.year + "-" + parts.month + "-" + parts.day + "T" + parts.hour + ":" + parts.minute;
  }

  function midnight(day) {
    const offset = offsetFormat.formatToParts(date(day)).find(part => part.type === "timeZoneName").value.slice(3);
    return day + "T00:00:00" + offset;
  }

  function importEvent(source) {
    const allDay = Boolean(source.start.date);
    const guests = [...new Set([...(source.attendees || []).map(guest => guest.email), source.organizer?.email]
      .filter(Boolean).map(address => address.toLowerCase()))].filter(address => address !== email);
    const start = allDay ? source.start.date : localTime(source.start.dateTime);
    let end = allDay ? shift(source.end.date, -1) : localTime(source.end.dateTime);
    if (!allDay && end === start) {
      end = localTime(new Date(Date.parse(source.start.dateTime) + 60000));
    }
    return { googleId: source.id, title: (source.summary || "").trim().slice(0, 120) || "Untitled event",
      start, end, allDay, location: (source.location || "").slice(0, 160),
      notes: (source.description || "").replace(/<[^>]*>/g, " ").slice(0, 500), guests };
  }

  byId("google-import").onclick = () => {
    const { from, to } = range();
    email = byId("account").textContent.trim().toLowerCase();
    open("Import from Google Calendar",
      "Choose events from your primary Google Calendar for " + short(from) + " – " + short(to) +
      ". Their guests will receive CM Calendar invitations.", "Import selected");
    const selectedEvents = new Map();
    let token;
    let pageToken;
    const update = () => { confirm.disabled = busy || !selectedEvents.size; };
    async function nextPage() {
      const query = new URLSearchParams({ timeMin: midnight(from), timeMax: midnight(shift(to, 1)),
        singleEvents: "true", orderBy: "startTime", maxResults: "50" });
      if (pageToken) query.set("pageToken", pageToken);
      const page = await googleRequest(endpoint + "?" + query, token);
      pageToken = page.nextPageToken;
      more.hidden = !pageToken;
      for (const source of page.items || []) {
        if (!source.start || !source.end || source.status === "cancelled") continue;
        const event = importEvent(source);
        const row = document.createElement("li");
        const label = document.createElement("label");
        label.className = "check";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.disabled = source.attendeesOmitted === true || event.guests.length > 25 || event.end < event.start;
        checkbox.onchange = () => {
          if (checkbox.checked) selectedEvents.set(checkbox, event);
          else selectedEvents.delete(checkbox);
          update();
        };
        label.append(checkbox, event.title + " · " + summary(event));
        row.append(label, checkbox.disabled ? "This event cannot be transferred with its full details." :
          event.guests.length ? event.guests.join(", ") : "No guests");
        list.append(row);
      }
      feedback.textContent = list.children.length ? "" : "No events in this date range.";
    }
    more.onclick = () => run(nextPage).finally(update);
    confirm.onclick = () => run(async () => {
      const results = [];
      for (const [checkbox, event] of selectedEvents) {
        try {
          const result = await cmSession.request("calendar-google-import", event);
          selectedEvents.delete(checkbox);
          checkbox.checked = false;
          checkbox.disabled = true;
          results.push(result.imported ? "imported" : "already imported");
        } catch { results.push("failed"); }
      }
      await refresh();
      feedback.textContent = ["imported", "already imported", "failed"].map(label =>
        results.filter(result => result === label).length + " " + label).join(" · ");
    }).finally(update);
    run(async () => { token = await authorize(); await nextPage(); }).finally(update);
  };

  byId("google-export").onclick = () => {
    const id = editing.id;
    email = byId("account").textContent.trim().toLowerCase();
    open("Export to Google Calendar", "Export the saved event to your primary Google Calendar and send Google invitations to the guests below.", "Export and invite");
    run(async () => {
      const [{ event }, { invites }] = await Promise.all([
        cmSession.request("calendar-get", { id }), cmSession.request("calendar-invite-list", { eventId: id })
      ]);
      const attendees = invites.filter(invite => !invite.response).map(invite => ({ email: invite.email }));
      for (const guest of attendees) {
        const row = document.createElement("li");
        row.textContent = guest.email;
        list.append(row);
      }
      feedback.textContent = event.title + " · " + summary(event) + (attendees.length ? "" : " · No guests");
      confirm.onclick = () => run(async () => {
        const token = await authorize();
        const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("cm-calendar:" + email + ":" + id));
        const googleId = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
        const body = { id: googleId, summary: event.title, description: event.notes, location: event.location, attendees,
          start: event.allDay ? { date: event.start } : { dateTime: event.start + ":00", timeZone: zone },
          end: event.allDay ? { date: shift(event.end, 1) } : { dateTime: event.end + ":00", timeZone: zone } };
        try {
          await googleRequest(endpoint + "?sendUpdates=all", token, { method: "POST", body: JSON.stringify(body) });
          feedback.textContent = attendees.length ? "Exported and Google Calendar invitations sent." : "Exported to Google Calendar.";
        } catch (error) {
          if (!error.message.endsWith("(409).")) throw error;
          feedback.textContent = "This event was already exported to Google Calendar.";
        }
      }).finally(() => { confirm.disabled = false; });
    }).finally(() => { confirm.disabled = !confirm.onclick; });
  };

  close.onclick = () => dialog.close();
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
})();
