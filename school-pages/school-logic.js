"use strict";

// Grades and reading schedules, without anything from the page, so they can be tested on their own.
globalThis.cmSchool = (() => {
  const months = ["jan(?:uary)?", "feb(?:ruary)?", "mar(?:ch)?", "apr(?:il)?", "may", "june?", "july?", "aug(?:ust)?",
    "sept?(?:ember)?", "oct(?:ober)?", "nov(?:ember)?", "dec(?:ember)?"];
  const month = "(" + months.join("|") + ")\\.?";
  const before = "(?:\\b(?:due|by|on|for)\\b:?\\s*)?(?:\\b(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\\b\\.?,?\\s*)?";
  const number = "(\\d{1,2})(?:st|nd|rd|th)?";
  const formats = [
    [new RegExp(before + "\\b(\\d{4})-(\\d{1,2})-(\\d{1,2})\\b", "i"), match => [match[1], match[2], match[3]]],
    [new RegExp(before + "\\b" + month + "\\s+" + number + "(?:,?\\s+(\\d{4}))?(?!\\d)", "i"), match => [match[3], monthNumber(match[1]), match[2]]],
    [new RegExp(before + "\\b" + number + "\\s+" + month + "(?:,?\\s+(\\d{4}))?\\b", "i"), match => [match[3], monthNumber(match[2]), match[1]]],
    [new RegExp(before + "(?<![\\d/])(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?(?![\\d/])", "i"),
      match => [match[3] && (match[3].length === 2 ? "20" + match[3] : match[3]), match[1], match[2]]]
  ];
  const monthNumber = name => months.findIndex(item => new RegExp("^" + item + "$", "i").test(name)) + 1;
  const shift = (day, count) => new Date(Date.parse(day) + count * 86400000).toISOString().slice(0, 10);

  // A date without a year is the next one, unless it was within the last two months.
  function toDay([year, monthValue, dayValue], today) {
    const build = value => value + "-" + String(monthValue).padStart(2, "0") + "-" + String(dayValue).padStart(2, "0");
    const valid = day => !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
    if (year) return valid(build(year)) ? build(year) : "";
    const current = Number(today.slice(0, 4));
    // The candidates cross New Year in both directions, and February 29 is only in some years.
    return [current - 1, current, current + 1].map(build).find(day => valid(day) && day >= shift(today, -60)) || "";
  }

  // One item per line, with the date anywhere in the line. A line with only a date covers the lines below it.
  function parse(text, today) {
    const items = [];
    let heading = "";
    for (const line of text.split("\n")) {
      let title = line.replace(/\s+/g, " ").trim().replace(/^[•*–—-]\s*/, "");
      let due = "";
      for (const [pattern, parts] of formats) {
        const match = title.match(pattern);
        due = match ? toDay(parts(match), today) : "";
        if (!due) continue;
        title = title.slice(0, match.index) + " " + title.slice(match.index + match[0].length);
        break;
      }
      title = title.replace(/\(\s*\)/g, "").replace(/\s+/g, " ").replace(/^[\s:;,.|–—-]+|[\s:;,|–—-]+$/g, "");
      if (!title) {
        if (due) heading = due;
        continue;
      }
      items.push({ title: title.slice(0, 160), due: due || heading });
    }
    return items;
  }

  // Counts through chapters or pages: `size` of them on each of the chosen days of the week.
  function spread({ label, from, to, size, start, days }) {
    const items = [];
    if (!days.length || size < 1) return items;
    let day = start;
    for (let first = from; first <= to && items.length < 60; first += size) {
      while (!days.includes(new Date(day).getUTCDay())) day = shift(day, 1);
      const last = Math.min(first + size - 1, to);
      items.push({ title: label + (last > first ? (/s$/i.test(label) ? "" : "s") + " " + first + "–" + last : " " + first), due: day });
      day = shift(day, 1);
    }
    return items;
  }

  // With weights, each graded type counts for its share. Types without a grade yet are left out.
  function grade({ work, weights }) {
    const totals = {};
    for (const item of work) {
      if (item.score === null || !item.points) continue;
      const total = totals[item.kind] ||= { score: 0, points: 0 };
      total.score += item.score;
      total.points += item.points;
    }
    const kinds = Object.entries(totals).map(([kind, { score, points }]) =>
      ({ kind, score, points, percent: score / points * 100, weight: weights[kind] || 0 }));
    const weighted = Object.keys(weights).length > 0;
    const counted = kinds.filter(item => !weighted || item.weight);
    const sum = pick => counted.reduce((total, item) => total + pick(item), 0);
    if (!counted.length) return { percent: null, kinds, weighted };
    return { kinds, weighted, percent: weighted ? sum(item => item.percent * item.weight) / sum(item => item.weight)
      : sum(item => item.score) / sum(item => item.points) * 100 };
  }

  function letter(percent) {
    const steps = [[93, "A"], [90, "A−"], [87, "B+"], [83, "B"], [80, "B−"], [77, "C+"], [73, "C"], [70, "C−"], [67, "D+"], [63, "D"], [60, "D−"]];
    return steps.find(([least]) => Math.round(percent * 10) / 10 >= least)?.[1] || "F";
  }

  return { parse, spread, grade, letter };
})();
