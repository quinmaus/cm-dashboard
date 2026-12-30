"use strict";

window.openSpaces = () => {
  const byId = id => document.getElementById(id);
  const status = byId("spaces-status");
  const detail = byId("space-details");
  const search = byId("search-form");
  const prefs = byId("notification-preferences");
  const params = new URLSearchParams(location.search);
  let selected = params.get("space");
  let wantedTask = params.get("task");
  let wantedMessage = params.get("message");
  let wantedNote = params.get("note");
  let overview;
  let busy = false;
  let searchActive = false;
  let spaceDraft = crypto.randomUUID();
  const schedule = "https://schedule.charlesmaus.com/";
  const projects = "https://projects.charlesmaus.com/";

  function element(tag, content) {
    const node = document.createElement(tag);
    if (content !== undefined) node.append(content);
    return node;
  }

  // Invitations to a game or a walkie-talkie channel are posted here as messages, so their links open.
  function messageText(body) {
    const text = element("p");
    for (const part of body.split(/(https:\/\/(?:games\.charlesmaus\.com\/\?live|walkie\.charlesmaus\.com\/\?(?:live|space))=[a-f0-9-]{36})/)) {
      if (!/^https:\/\/(games|walkie)\./.test(part)) {
        text.append(part);
        continue;
      }
      const open = element("a", part.startsWith("https://games.") ? "Open the game" : "Open the channel");
      open.href = part;
      text.append(open);
    }
    return text;
  }

  function listItem(list, ...contents) {
    const row = element("li");
    row.append(...contents);
    list.append(row);
    return row;
  }

  function link(url, values, title) {
    const anchor = element("a", title);
    anchor.href = url + "?" + new URLSearchParams(values);
    return anchor;
  }

  function spaceLink(space, task) {
    const values = task ? { space: space.id, task } : { space: space.id };
    const anchor = link("/", values, space.title);
    anchor.hash = "spaces";
    return anchor;
  }

  function button(title, handler) {
    const control = element("button", title);
    control.type = "button";
    control.onclick = () => run(control, handler);
    return control;
  }

  async function run(control, handler, feedback = status) {
    if (busy) return;
    busy = true;
    control.disabled = true;
    feedback.textContent = "Working…";
    try {
      await handler();
      feedback.textContent = "";
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      busy = false;
      control.disabled = false;
    }
  }

  function renderWaiting() {
    const waiting = byId("waiting");
    waiting.replaceChildren();
    if (overview.preferences.invitations) {
      for (const invite of overview.invitations) {
        const anchor = element("a", invite.title);
        anchor.href = "#space-invites-heading";
        listItem(waiting, "Invitation · ", anchor);
      }
    }
    if (overview.preferences.assignments) {
      for (const task of overview.assignments) {
        const anchor = spaceLink(task.space, task.id);
        anchor.textContent = task.title + " · " + task.space.title;
        listItem(waiting, "Assigned task · ", anchor);
      }
    }
    if (overview.preferences.assignments) {
      for (const card of overview.cards || []) {
        listItem(waiting, "Assigned card · ", link(projects, { project: card.project.id, card: card.id }, card.title), cmHomeItem.note(card.project.title));
      }
    }
    if (overview.preferences.polls) {
      for (const poll of overview.polls) {
        listItem(waiting, "Poll · ", link(schedule, { poll: poll.id }, poll.title), cmHomeItem.note(poll.space.title));
      }
    }
    if (!waiting.children.length) listItem(waiting, "Nothing needs your response.");
  }

  function renderOverview(data) {
    overview = data;
    const list = byId("space-list");
    const invitations = byId("space-invites");
    list.replaceChildren();
    invitations.replaceChildren();
    for (const space of data.spaces) {
      const anchor = spaceLink(space);
      if (space.id === selected) anchor.setAttribute("aria-current", "page");
      listItem(list, anchor);
    }
    if (!data.spaces.length) listItem(list, "You haven’t joined any spaces.");
    for (const invite of data.invitations) {
      const respond = accept => async () => {
        renderOverview(await cmSession.request("spaces-respond", { id: invite.id, accept }));
        if (accept) location.assign(spaceLink(invite).href);
      };
      listItem(invitations, invite.title, button("Join", respond(true)), button("Decline", respond(false)));
    }
    if (!data.invitations.length) listItem(invitations, "No pending invitations.");
    const scope = search.elements.scope;
    const current = scope.value;
    while (scope.options.length > 2) scope.remove(2);
    for (const space of data.spaces) scope.add(new Option(space.title, space.id));
    scope.value = Array.from(scope.options).some(option => option.value === current) ? current : "all";
    for (const key of ["invitations", "assignments", "polls"]) {
      if (!prefs.matches(":focus-within")) prefs.elements[key].checked = data.preferences[key];
    }
    renderWaiting();
  }

  function smallForm(fields, action, submit, initial = {}) {
    const form = element("form");
    form.className = "workspace-form";
    for (const [name, type, title, required, maxLength] of fields) {
      const label = element("label", title);
      const input = element("input");
      Object.assign(input, { name, type, required });
      input.value = initial[name] || "";
      if (maxLength) input.maxLength = maxLength;
      label.append(input);
      form.append(label);
    }
    form.append(element("button", action));
    form.onsubmit = event => {
      event.preventDefault();
      run(event.submitter, () => submit(Object.fromEntries(new FormData(form))));
    };
    return form;
  }

  function renderSpace(space) {
    const section = element("section");
    section.className = "shared-space";
    const owner = space.role === "owner";
    const email = byId("account").textContent.toLowerCase();
    const change = async (action, values) => {
      const updated = await cmSession.request(action, { id: space.id, ...values });
      renderSpace(updated);
      await loadOverview();
    };
    section.append(element("h3", space.title), element("p", "Shared with space members · " + space.role));
    const taskDraft = crypto.randomUUID();
    section.append(element("h4", "Shared checklist"), smallForm([
      ["title", "text", "Task title", true, 160], ["due", "date", "Due date", false]
    ], "Add shared task", values => change("spaces-task-add", { ...values, taskId: taskDraft })));
    const tasks = element("ul");
    for (const task of space.tasks) {
      const label = element("label");
      const check = element("input");
      check.type = "checkbox";
      check.checked = task.done;
      check.onchange = () => {
        const done = check.checked;
        check.checked = task.done;
        run(check, () => change("spaces-task-status", { taskId: task.id, done }));
      };
      label.append(check, task.title);
      const row = listItem(tasks, label);
      row.dataset.task = task.id;
      if (task.due) row.append(element("small", "Due " + task.due));
      const due = element("input");
      due.type = "date";
      due.value = task.due || "";
      due.setAttribute("aria-label", "Due date for " + task.title);
      due.onchange = () => run(due, () => change("spaces-task-due", { taskId: task.id, due: due.value }));
      row.append(due);
      if (owner) {
        const assign = element("select");
        assign.setAttribute("aria-label", "Assignee for " + task.title);
        assign.add(new Option("Unassigned", ""));
        for (const member of [space.owner, ...space.members]) assign.add(new Option(member, member));
        assign.value = task.assignee || "";
        assign.onchange = () => run(assign, () => change("spaces-task-assign", { taskId: task.id, email: assign.value }));
        row.append(assign);
      } else if (task.assignee) row.append(element("small", "Assigned to " + task.assignee));
      else row.append(button("Claim task", () => change("spaces-task-assign", { taskId: task.id, email })));
    }
    if (!space.tasks.length) listItem(tasks, "No shared tasks yet.");
    section.append(tasks, element("h4", "Shared calendar and polls"),
      link(schedule, { space: space.id }, "Create shared poll"));
    const plans = element("ul");
    for (const poll of space.polls) {
      const row = listItem(plans, link(schedule, { poll: poll.id }, poll.title));
      if (poll.event) row.append(element("small", window.cmCalendar.summary(poll.event) + " · Mountain time"));
      if (!owner) continue;
      if (poll.guestKey) {
        const invite = link(schedule, { poll: poll.id, guest: poll.guestKey }, "Guest invitation");
        row.append(invite, button("Copy invitation", () => navigator.clipboard.writeText(invite.href)),
          button("Revoke invitation", () => change("spaces-guest-revoke", { pollId: poll.id })));
      } else row.append(button("Create guest invitation", () => change("spaces-guest-create", { pollId: poll.id })));
    }
    if (!space.polls.length) listItem(plans, "No shared polls or confirmed events yet.");
    section.append(plans);
    // The backend leaves this out for people who can't use Projects.
    if (space.projects) {
      const boards = element("ul");
      for (const project of space.projects) listItem(boards, link(projects, { project: project.id }, project.title));
      if (!space.projects.length) listItem(boards, "No shared projects yet.");
      section.append(element("h4", "Shared projects"), link(projects, { space: space.id }, "Create shared project"), boards);
    }
    section.append(element("h4", "Space conversation"));
    const messageDraft = crypto.randomUUID();
    section.append(smallForm([["body", "text", "Message for space members", true, 400]], "Post to space",
      values => change("spaces-message", { ...values, messageId: messageDraft })));
    const messages = element("ul");
    for (const message of space.messages) {
      const row = listItem(messages, element("strong", message.from), messageText(message.body));
      row.dataset.message = message.id;
    }
    if (!space.messages.length) listItem(messages, "No messages yet.");
    section.append(messages, element("h4", "Shared notes"), element("p", "Visible to space members."));
    const notes = element("ul");
    const noteFields = [["title", "text", "Note title", true, 160], ["body", "text", "Note", false, 650]];
    const draftNote = crypto.randomUUID();
    section.append(smallForm(noteFields, "Add shared note",
      values => change("spaces-note", { ...values, noteId: draftNote })));
    for (const note of space.notes || []) {
      const row = listItem(notes, element("strong", note.title), element("p", note.body));
      row.dataset.note = note.id;
      if (owner || note.author === email) {
        const edit = element("details");
        edit.append(element("summary", "Edit note"), smallForm(noteFields, "Save shared note",
          values => change("spaces-note", { ...values, noteId: note.id, revision: note.revision }), note));
        row.append(edit);
      }
    }
    section.append(notes, element("h4", "Shared groceries"));
    const draftGrocery = crypto.randomUUID();
    section.append(smallForm([
      ["title", "text", "Grocery item", true, 100], ["category", "text", "Category", false, 40],
      ["quantity", "text", "Quantity", false, 40]
    ], "Add grocery item", values => change("spaces-grocery-add", { ...values, groceryId: draftGrocery })));
    const categories = new Map();
    for (const item of space.groceries || []) {
      if (!categories.has(item.category)) {
        const list = element("ul");
        categories.set(item.category, list);
        section.append(element("h5", item.category), list);
      }
      const check = element("input");
      check.type = "checkbox";
      check.checked = item.done;
      check.onchange = () => {
        const done = check.checked;
        check.checked = item.done;
        run(check, () => change("spaces-grocery-update", { groceryId: item.id, done }));
      };
      const label = element("label");
      label.append(check, item.title);
      const row = listItem(categories.get(item.category), label);
      row.append(smallForm([["quantity", "text", "Quantity for " + item.title, false, 40]], "Update quantity",
        values => change("spaces-grocery-update", { ...values, groceryId: item.id }), item));
      row.append(button("Remove item", () => change("spaces-grocery-remove", { groceryId: item.id })));
    }
    section.append(element("h4", "Members"));
    const members = element("ul");
    listItem(members, space.owner + " · Owner");
    for (const member of space.members) {
      const row = listItem(members, member);
      if (owner) row.append(button("Remove member", async () => {
        if (window.confirm("Remove " + member + " from this space?")) {
          await change("spaces-remove-member", { email: member });
        }
      }));
    }
    if (owner) {
      for (const invited of space.invites) {
        listItem(members, invited + " · Pending", button("Revoke invitation",
          () => change("spaces-revoke", { email: invited })));
      }
      section.append(smallForm([["email", "email", "Google account email", true, 254]],
        "Invite member", values => change("spaces-invite", values)));
    }
    section.append(members);
    detail.replaceChildren(section);
    if (wantedTask || wantedMessage || wantedNote) {
      const row = wantedTask
        ? Array.from(tasks.children).find(item => item.dataset.task === wantedTask)
        : wantedMessage ? Array.from(messages.children).find(item => item.dataset.message === wantedMessage)
          : Array.from(notes.children).find(item => item.dataset.note === wantedNote);
      if (row) {
        row.tabIndex = -1;
        row.focus();
        row.scrollIntoView({ block: "center" });
      }
      wantedTask = null;
      wantedMessage = null;
      wantedNote = null;
    }
  }

  async function loadOverview() {
    renderOverview(await cmSession.request("spaces-list"));
  }

  async function refresh() {
    try {
      const previous = new Set(overview?.spaces.map(space => space.id));
      await loadOverview();
      if (searchActive && (overview.spaces.length !== previous.size ||
          overview.spaces.some(space => !previous.has(space.id)))) {
        byId("search-results").replaceChildren();
        searchActive = false;
      }
      if (selected && !overview.spaces.some(space => space.id === selected)) {
        detail.replaceChildren();
        status.textContent = "This space is unavailable.";
      } else if (selected && !detail.matches(":focus-within") && !busy) {
        renderSpace(await cmSession.request("spaces-get", { id: selected }));
      }
    } catch (error) {
      status.textContent = error.message;
      byId("waiting").textContent = "Could not load invitations and assignments.";
    }
  }

  byId("new-space").onsubmit = event => {
    event.preventDefault();
    const form = event.currentTarget;
    run(event.submitter, async () => {
      const space = await cmSession.request("spaces-create", { id: spaceDraft, title: form.elements.title.value });
      spaceDraft = crypto.randomUUID();
      location.assign(spaceLink(space).href);
    });
  };
  prefs.onsubmit = event => {
    event.preventDefault();
    run(event.submitter, async () => {
      const { preferences } = await cmSession.request("spaces-preferences", {
        invitations: prefs.elements.invitations.checked, assignments: prefs.elements.assignments.checked,
        polls: prefs.elements.polls.checked
      });
      overview.preferences = preferences;
      renderWaiting();
      byId("preferences-status").textContent = "Preferences saved.";
    });
  };

  async function searchItems() {
    const results = byId("search-results");
    results.replaceChildren();
    const { items } = await cmSession.request("spaces-search", Object.fromEntries(new FormData(search)));
    searchActive = true;
    for (const item of items) {
      let result;
      if (item.type === "Poll" || (item.type === "Event" && item.spaceId)) {
        result = link(schedule, { poll: item.id }, item.title);
      } else if (item.type === "Project") {
        result = link(projects, { project: item.id }, item.title);
      } else if (item.type === "Meeting") {
        result = link("https://meetings.charlesmaus.com/", { meeting: item.id }, item.title);
      } else if (item.type === "Card") {
        result = link(projects, { project: item.projectId, card: item.id }, item.title);
      } else if (item.type === "Note") {
        result = item.spaceId ? link("/", { space: item.spaceId, note: item.id }, item.title)
          : link("https://notes.charlesmaus.com/", { item: item.id }, item.title);
        if (item.spaceId) result.hash = "spaces";
      } else if (item.type === "School") {
        result = link("https://school.charlesmaus.com/", { class: item.classId, work: item.id }, item.title);
      } else if (item.type === "Message" && item.spaceId) {
        result = link("/", { space: item.spaceId, message: item.id }, item.title);
        result.hash = "spaces";
      } else if (item.type === "Space" || item.spaceId) {
        result = spaceLink({ id: item.spaceId || item.id, title: item.title }, item.spaceId ? item.id : undefined);
      } else {
        const apps = { Task: ["checklist", "task"], Event: ["cal", "event"], Message: ["messaging", "message"] };
        const [host, record] = apps[item.type];
        result = link("https://" + host + ".charlesmaus.com/", { [record]: item.id }, item.title);
      }
      listItem(results, result, " · " + item.type + " · " + item.scope);
    }
    if (!items.length) listItem(results, "No matching items.");
  }
  search.onsubmit = event => {
    event.preventDefault();
    run(event.submitter, searchItems, byId("search-status"));
  };

  for (const id of ["spaces", "search"]) byId(id).hidden = false;
  if (selected && location.hash === "#spaces") byId("spaces").scrollIntoView();
  function updateAccess() {
    if (document.hidden || busy) return;
    refresh();
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) updateAccess();
  });
  window.addEventListener("pageshow", event => { if (event.persisted) updateAccess(); });
  window.setInterval(updateAccess, 30000);
  window.refreshSpaces = refresh;
  refresh();
};
