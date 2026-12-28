"use strict";

// Home & Errands lives at errands.charlesmaus.com and Money at money.charlesmaus.com.
// Today still lists upcoming bills, meals, maintenance and errands that open there, car maintenance from Car care,
// things that are due back from Checkout, reminders from Letters to file,
// and to-dos from Meeting notes.
const errandsApp = "https://errands.charlesmaus.com/";

// Forward old Home & Errands links, such as #home-errands-ID or ?maintenance=ID#home-errands.
if (location.hash.startsWith("#home-errands")) {
  const item = location.hash.slice("#home-errands-".length) || new URLSearchParams(location.search).get("maintenance");
  location.replace(errandsApp + (/^[a-f0-9-]{36}$/.test(item || "") ? "?" + new URLSearchParams({ item }) : ""));
}

window.openEveryday = () => {
  const labels = { bill: "Bill or subscription", meal: "Meal", maintenance: "Maintenance", errand: "Errand" };
  const list = document.getElementById("everyday-today");

  function link(href, text) {
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.textContent = text;
    return anchor;
  }

  const itemLink = (item, recipes) => item.type === "bill"
    ? "https://money.charlesmaus.com/?" + new URLSearchParams({ item: item.id, month: item.day.slice(0, 7) })
    : item.type === "meal" && recipes ? "https://recipes.charlesmaus.com/?" + new URLSearchParams({ meal: item.id })
    : errandsApp + "?" + new URLSearchParams({ item: item.id, ...(item.type === "meal" ? { week: cmCalendar.week(item.day) } : {}) });

  const carNote = item => item.car + " · " + (item.overdue ? "Overdue" : item.left !== null && item.left <= 300
    ? "In " + item.left.toLocaleString("en-US") + (item.left === 1 ? " mile" : " miles") : cmHomeItem.day(item.day));

  function render({ items, today, preferences, recipes }, cars, loans, letters, todos) {
    list.replaceChildren();
    const soon = cmCalendar.shift(today, 4);
    const dated = items.filter(item => ["bill", "maintenance", "errand", "meal"].includes(item.type) && !item.done &&
      (item.type !== "meal" || item.day >= today) &&
      (item.type === "bill" ? cmCalendar.shift(item.day, -item.lead) <= soon : item.day <= soon));
    dated.push(...cars.map(item => ({ ...item, type: "car" })), ...loans.map(item => ({ ...item, type: "loan" })),
      ...letters.map(item => ({ ...item, type: "letter" })),
      ...todos.map(item => ({ ...item, type: "todo" })));
    for (const item of dated.sort((a, b) => a.day.localeCompare(b.day))) {
      const row = document.createElement("li");
      if (item.type === "car") {
        row.append(link("https://cars.charlesmaus.com/?" + new URLSearchParams({ car: item.carId, reminder: item.id }), item.title),
          cmHomeItem.note(carNote(item)));
        list.append(row);
        continue;
      }
      if (item.type === "loan") {
        row.append(link("https://checkout.charlesmaus.com/?" + new URLSearchParams({ loan: item.id }), item.title),
          cmHomeItem.note(item.who + " · " + (item.overdue ? "Late, was due back " : "Due back ") + cmHomeItem.day(item.day)));
        list.append(row);
        continue;
      }
      if (item.type === "todo") {
        row.append(link("https://meetings.charlesmaus.com/?" + new URLSearchParams({ meeting: item.meetingId, todo: item.id }), item.title),
          cmHomeItem.note("From " + item.meeting + " · " + (item.overdue ? "Overdue, was due " : "Due ") + cmHomeItem.day(item.day)));
        list.append(row);
        continue;
      }
      if (item.type === "letter") {
        row.append(link("https://letters.charlesmaus.com/?" + new URLSearchParams({ letter: item.id }), item.title),
          cmHomeItem.note((item.note || "Letter") + " · " + cmHomeItem.day(item.day)));
        list.append(row);
        continue;
      }
      const title = item.type === "bill" && !preferences.showBillTitles ? "Bill reminder" : item.title;
      row.append(link(itemLink(item, recipes), title), cmHomeItem.note(labels[item.type] + " · " + cmHomeItem.day(item.day)));
      if (item.link) row.append(" · ", link("https://checklist.charlesmaus.com/?" +
        new URLSearchParams({ task: item.link.id }), "Open linked task"));
      list.append(row);
    }
  }

  // Without access to one of these, the others still show.
  const due = action => cmSession.request(action).catch(() => ({ items: [] }));
  Promise.all([cmSession.request("everyday-list").catch(() => ({ items: [], today: cmCalendar.today(), preferences: {} })),
    due("cars-due"), due("checkout-due"), due("letters-due"), due("meetings-due")])
    .then(([everyday, cars, loans, letters, todos]) => render(everyday, cars.items, loans.items, letters.items, todos.items));
};
