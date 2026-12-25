"use strict";

// Works out the days left and the holiday dates. Countdowns and the card on Today both use this file,
// so copy it unchanged to countdowns-pages. Days are YYYY-MM-DD, as everywhere in CM Apps.
window.cmCountdowns = (() => {
  const DAY = 86400000;
  const time = day => Date.parse(day + "T00:00:00Z");
  const iso = value => new Date(value).toISOString().slice(0, 10);
  const shift = (day, count) => iso(time(day) + count * DAY);
  const make = (year, month, date) => iso(Date.UTC(year, month - 1, date));
  const between = (from, to) => Math.round((time(to) - time(from)) / DAY);
  const format = (day, options) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(time(day));

  // February 29 moves to February 28 in other years.
  function inYear(day, year) {
    const [, month, date] = day.split("-").map(Number);
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return make(year, month, Math.min(date, last));
  }

  // The nth weekday of a month, where Sunday is 0. A negative count goes back from the end of the month.
  function weekday(year, month, day, count) {
    if (count > 0) {
      const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
      return make(year, month, 1 + (day - first + 7) % 7 + (count - 1) * 7);
    }
    const last = new Date(Date.UTC(year, month, 0));
    return make(year, month, last.getUTCDate() - (last.getUTCDay() - day + 7) % 7);
  }

  // Western Easter, by the anonymous Gregorian method.
  function easter(year) {
    const a = year % 19, b = Math.floor(year / 100), c = year % 100;
    const d = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    const e = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - d - c % 4) % 7;
    const f = d + e - 7 * Math.floor((a + 11 * d + 22 * e) / 451) + 114;
    return make(year, Math.floor(f / 31), f % 31 + 1);
  }

  const fixed = (month, date) => year => make(year, month, date);
  const nth = (month, day, count) => year => weekday(year, month, day, count);
  const listed = days => year => days[year] && year + "-" + days[year];
  const evening = "Starts the evening before";
  const moon = "May move a day with the moon";
  // Holidays with a calendar follow the browser's own Hebrew or Islamic calendar. Its Chinese one gets
  // some years wrong, such as 2027, so Lunar New Year is listed, and so is Diwali. Add years before they run out.
  const holidays = {
    newyear: { title: "New Year’s Day", icon: "🎆", on: fixed(1, 1) },
    mlk: { title: "Martin Luther King Jr. Day", icon: "🕊️", on: nth(1, 1, 3) },
    lunar: { title: "Lunar New Year", icon: "🧧", on: listed({ 2026: "02-17", 2027: "02-06", 2028: "01-26",
      2029: "02-13", 2030: "02-03", 2031: "01-23", 2032: "02-11", 2033: "01-31", 2034: "02-19", 2035: "02-08", 2036: "01-28",
      2037: "02-15", 2038: "02-04", 2039: "01-24", 2040: "02-12" }) },
    valentine: { title: "Valentine’s Day", icon: "💘", on: fixed(2, 14) },
    presidents: { title: "Presidents’ Day", icon: "🏛️", on: nth(2, 1, 3) },
    ramadan: { title: "Ramadan begins", icon: "🌙", calendar: "islamic-umalqura", match: "9/1", note: moon },
    patrick: { title: "St. Patrick’s Day", icon: "☘️", on: fixed(3, 17) },
    eidfitr: { title: "Eid al-Fitr", icon: "🌙", calendar: "islamic-umalqura", match: "10/1", note: moon },
    passover: { title: "Passover", icon: "🍷", calendar: "hebrew", match: "15 Nisan", note: evening },
    easter: { title: "Easter", icon: "🐣", on: easter },
    mother: { title: "Mother’s Day", icon: "💐", on: nth(5, 0, 2) },
    memorial: { title: "Memorial Day", icon: "🎖️", on: nth(5, 1, -1) },
    eidadha: { title: "Eid al-Adha", icon: "🌙", calendar: "islamic-umalqura", match: "12/10", note: moon },
    juneteenth: { title: "Juneteenth", icon: "✊", on: fixed(6, 19) },
    father: { title: "Father’s Day", icon: "👔", on: nth(6, 0, 3) },
    independence: { title: "Independence Day", icon: "🎇", on: fixed(7, 4) },
    pioneer: { title: "Pioneer Day (Utah)", icon: "🐝", on: fixed(7, 24) },
    labor: { title: "Labor Day", icon: "🛠️", on: nth(9, 1, 1) },
    rosh: { title: "Rosh Hashanah", icon: "🍎", calendar: "hebrew", match: "1 Tishri", note: evening },
    yom: { title: "Yom Kippur", icon: "🕍", calendar: "hebrew", match: "10 Tishri", note: evening },
    columbus: { title: "Columbus and Indigenous Peoples’ Day", icon: "🌎", on: nth(10, 1, 2) },
    diwali: { title: "Diwali", icon: "🪔", note: "May differ by region", on: listed({ 2026: "11-08", 2027: "10-29", 2028: "10-17",
      2029: "11-05", 2030: "10-26", 2031: "11-14", 2032: "11-02", 2033: "10-22", 2034: "11-10", 2035: "10-30" }) },
    halloween: { title: "Halloween", icon: "🎃", on: fixed(10, 31) },
    veterans: { title: "Veterans Day", icon: "🎖️", on: fixed(11, 11) },
    thanksgiving: { title: "Thanksgiving", icon: "🦃", on: nth(11, 4, 4) },
    hanukkah: { title: "Hanukkah", icon: "🕎", calendar: "hebrew", match: "25 Kislev", note: evening },
    eve: { title: "Christmas Eve", icon: "🌟", on: fixed(12, 24) },
    christmas: { title: "Christmas", icon: "🎄", on: fixed(12, 25) },
    kwanzaa: { title: "Kwanzaa begins", icon: "🕯️", on: fixed(12, 26) },
    nye: { title: "New Year’s Eve", icon: "🥂", on: fixed(12, 31) }
  };

  const formats = {};
  const found = {};
  // The next time a holiday falls on or after a day, or "" if its date isn't known.
  function holidayDay(id, from) {
    const { on, calendar, match } = holidays[id];
    if (on) {
      const year = Number(from.slice(0, 4));
      return on(year) >= from ? on(year) : on(year + 1) || "";
    }
    return found[id + from] ??= (() => {
      const formatter = formats[calendar] ||= new Intl.DateTimeFormat("en-u-ca-" + calendar, { timeZone: "UTC", month: "numeric", day: "numeric" });
      if (formatter.resolvedOptions().calendar !== calendar) return "";
      for (let count = 0, day = time(from); count < 400; count++, day += DAY) {
        if (formatter.format(day) === match) return iso(day);
      }
      return "";
    })();
  }

  const icons = { birthday: "🎂", anniversary: "💍", trip: "🧳", due: "📌", other: "⭐" };

  function ownEntry(item, today) {
    let day = item.day;
    let note = "";
    if (item.yearly) {
      const year = Number(today.slice(0, 4));
      const first = Number(item.day.slice(0, 4));
      // One that starts in the future doesn't happen before then.
      if (item.noYear || item.day < today) day = inYear(item.day, year) >= today ? inYear(item.day, year) : inYear(item.day, year + 1);
      const count = Number(day.slice(0, 4)) - first;
      if (!item.noYear && count > 0 && item.kind === "birthday") note = "Turning " + count;
      if (!item.noYear && count > 0 && item.kind === "anniversary") note = count + (count === 1 ? " year" : " years");
    }
    return { type: "own", id: item.id, title: item.title, icon: icons[item.kind], day, note, lead: item.lead, item };
  }

  // Everything someone counts down to, soonest first. Days in the past have a negative `left`.
  function entries({ items, holidays: chosen, due, today }) {
    return [
      ...items.map(item => ownEntry(item, today)),
      ...Object.entries(chosen).filter(([id]) => holidays[id]).map(([id, lead]) => ({ type: "holiday", id, title: holidays[id].title,
        icon: holidays[id].icon, day: holidayDay(id, today), note: holidays[id].note || "", lead })).filter(({ day }) => day),
      ...due.filter(({ lead }) => lead !== undefined).map(({ source, id, title, day, note, lead }) =>
        ({ type: source, id, title, icon: icons.due, day, note: note || "", lead }))
    ].map(entry => ({ ...entry, left: between(today, entry.day) }))
      .sort((a, b) => a.left - b.left || a.title.localeCompare(b.title));
  }

  // The number and the word after it, such as 12 and "days".
  function count(left) {
    if (!left) return ["Today", ""];
    const days = Math.abs(left);
    return [String(days), (days === 1 ? "day" : "days") + (left < 0 ? " ago" : "")];
  }

  return { holidays, icons, shift, between, format, holidayDay, entries, count,
    onToday: entry => entry.left >= 0 && entry.left <= entry.lead };
})();
