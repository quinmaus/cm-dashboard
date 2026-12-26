"use strict";

window.cmCalendar = (() => {
  const zone = "America/Denver";
  const dayFormat = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit"
  });
  const date = day => new Date(day + "T00:00:00Z");
  const iso = value => value.toISOString().slice(0, 10);
  function today() {
    const parts = Object.fromEntries(dayFormat.formatToParts().map(part => [part.type, part.value]));
    return [parts.year, parts.month, parts.day].join("-");
  }
  function shift(day, count) {
    const value = date(day);
    value.setUTCDate(value.getUTCDate() + count);
    return iso(value);
  }
  const week = day => shift(day, -((date(day).getUTCDay() + 6) % 7));
  const format = (day, options) => date(day).toLocaleDateString("en-US", { ...options, timeZone: "UTC" });
  const short = day => format(day, { month: "short", day: "numeric" });
  function lastDay(event) {
    const end = event.end.slice(0, 10);
    return !event.allDay && event.end.endsWith("T00:00") ? shift(end, -1) : end;
  }
  const overlaps = (event, day) => event.start.slice(0, 10) <= day && lastDay(event) >= day;
  function time(value) {
    const [hours, minutes] = value.slice(11).split(":").map(Number);
    return (hours % 12 || 12) + ":" + String(minutes).padStart(2, "0") + (hours < 12 ? " AM" : " PM");
  }
  function summary(event) {
    const start = event.start.slice(0, 10);
    const end = event.end.slice(0, 10);
    if (event.allDay) return short(start) + (start === end ? "" : " – " + short(end)) + " · All day";
    return short(start) + ", " + time(event.start) + " – " + (start === end ? "" : short(end) + ", ") + time(event.end);
  }
  return { date, iso, today, shift, week, format, short, overlaps, summary };
})();
