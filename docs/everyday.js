"use strict";

// Home & Errands lives at errands.charlesmaus.com and Money at money.charlesmaus.com.
// Today still lists upcoming bills, meals, maintenance and errands that open there.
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

  function render({ items, today, preferences, recipes }) {
    list.replaceChildren();
    const soon = cmCalendar.shift(today, 4);
    const dated = items.filter(item => ["bill", "maintenance", "errand", "meal"].includes(item.type) && !item.done &&
      (item.type !== "meal" || item.day >= today) &&
      (item.type === "bill" ? cmCalendar.shift(item.day, -item.lead) <= soon : item.day <= soon));
    for (const item of dated.sort((a, b) => a.day.localeCompare(b.day))) {
      const row = document.createElement("li");
      const title = item.type === "bill" && !preferences.showBillTitles ? "Bill reminder" : item.title;
      row.append(link(itemLink(item, recipes), title), cmHomeItem.note(labels[item.type] + " · " + cmHomeItem.day(item.day)));
      if (item.link) row.append(" · ", link("https://checklist.charlesmaus.com/?" +
        new URLSearchParams({ task: item.link.id }), "Open linked task"));
      list.append(row);
    }
  }

  cmSession.request("everyday-list").then(render).catch(() => {});
};
