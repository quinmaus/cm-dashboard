(() => {
  "use strict";

  const form = document.getElementById("add-task");
  const title = document.getElementById("task-title");
  const add = document.getElementById("add-button");
  const reload = document.getElementById("reload");
  const status = document.getElementById("checklist-status");
  const list = document.getElementById("tasks");
  const panel = document.getElementById("checklist");
  function setBusy(busy) {
    for (const control of [title, add, reload, ...list.querySelectorAll("input, button")]) {
      control.disabled = busy;
    }
  }

  function render(tasks) {
    list.replaceChildren();
    for (const task of tasks) {
      const row = document.createElement("li");
      row.dataset.id = task.id;
      const label = document.createElement("label");
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = task.done;
      check.addEventListener("change", () => {
        check.checked = task.done;
        save(task.done ? "reopen" : "complete", task.id, check, task.id);
      });
      const name = document.createElement("span");
      name.textContent = task.title;
      label.append(check, name);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", "Remove " + task.title);
      remove.addEventListener("click", () => save("remove", task.id, remove));
      row.append(label, remove);
      list.append(row);
    }
    const done = tasks.filter(task => task.done).length;
    status.textContent = tasks.length ? done + " of " + tasks.length + " complete" : "Add a task to start your checklist.";
  }

  async function loadTasks() {
    setBusy(true);
    status.textContent = "Loading your checklist…";
    try {
      const { tasks } = await cmSession.request("list");
      render(tasks);
      reload.hidden = true;
      setBusy(false);
    } catch (error) {
      status.textContent = error.message;
      reload.hidden = false;
      reload.disabled = false;
    }
  }

  async function save(action, value, focus, taskId) {
    setBusy(true);
    status.textContent = "Saving…";
    try {
      const { tasks } = await cmSession.request(action, value);
      if (action === "add") title.value = "";
      render(tasks);
      reload.hidden = true;
      const row = Array.from(list.children).find(item => item.dataset.id === taskId);
      setBusy(false);
      (row ? row.querySelector("input") : title).focus();
    } catch (error) {
      status.textContent = error.message;
      reload.hidden = false;
      setBusy(false);
      focus.focus();
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (title.value.trim()) save("add", title.value, title);
  });
  reload.addEventListener("click", loadTasks);
  window.openChecklist = () => {
    panel.hidden = false;
    loadTasks();
  };
  })();

