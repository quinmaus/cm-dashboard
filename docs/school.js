"use strict";

// School lives at school.charlesmaus.com. Today lists the work that is overdue or due within a week.
window.openSchool = () => {
  const list = document.getElementById("school-due");
  let working = false;

  async function refresh() {
    const { work, today } = await cmSession.request("school-due", { to: cmCalendar.shift(cmCalendar.today(), 7) });
    const rows = work.map(item => {
      const row = document.createElement("li");
      const anchor = document.createElement("a");
      anchor.href = "https://school.charlesmaus.com/?" + new URLSearchParams({ class: item.classId, work: item.id });
      anchor.textContent = item.title;
      const complete = document.createElement("button");
      complete.type = "button";
      complete.textContent = "Complete";
      cmHomeItem.done(complete);
      complete.setAttribute("aria-label", "Complete " + item.title);
      complete.onclick = async () => {
        if (working) return;
        working = complete.disabled = true;
        try {
          await cmSession.request("school-work-done", { classId: item.classId, id: item.id, done: true });
          await refresh();
        } catch (error) {
          const problem = document.createElement("small");
          problem.textContent = " " + error.message;
          row.append(problem);
        } finally {
          working = complete.disabled = false;
        }
      };
      row.append(anchor, cmHomeItem.note(item.className + " · " + (item.due < today ? "Overdue"
        : item.due === today ? "Due today" : "Due " + cmHomeItem.day(item.due))), complete);
      return row;
    });
    if (!rows.length) {
      const empty = document.createElement("li");
      empty.textContent = "No school work due in the next week.";
      rows.push(empty);
    }
    list.replaceChildren(...rows);
    document.getElementById("school-today").hidden = false;
  }

  // Without access the section stays hidden.
  refresh().catch(error => {
    if (!window.cmAppAccess?.school) return;
    const problem = document.createElement("li");
    problem.textContent = error.message;
    list.replaceChildren(problem);
    document.getElementById("school-today").hidden = false;
  });
};
