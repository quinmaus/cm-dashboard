// Turns a person's details and one resume's choices into pages of text, lines and shapes, measured in points.
// The preview, the printout and the PDF are all drawn from the same pages, so they always match.

// Keep the ids here the same as in apps-script/Resume.js.
export const sections = {
  experience: "Experience", education: "Education", projects: "Projects", activities: "Activities and volunteering", awards: "Awards",
  certificates: "Certificates", custom: "Another section", skills: "Skills", languages: "Languages", interests: "Interests"
};
export const lists = ["skills", "languages", "interests"];
export const entrySections = Object.keys(sections).filter(id => !lists.includes(id));
export const normalOrder = ["experience", "education", "projects", "activities", "skills", "awards", "certificates", "languages", "interests", "custom"];
export const designs = {
  classic: { title: "Classic", about: "Centered, with book-style letters", font: "serif" },
  modern: { title: "Modern", about: "Clean, with colored headings", font: "sans" },
  sidebar: { title: "Sidebar", about: "Contact and skills in a colored column", font: "sans" },
  banner: { title: "Banner", about: "Your name across the top", font: "sans" },
  timeline: { title: "Timeline", about: "Dates down the side", font: "sans" },
  minimal: { title: "Minimal", about: "Headings in the margin", font: "serif" }
};
export const colors = { green: "#19594a", teal: "#0f6674", blue: "#1d4ed8", navy: "#1e3a5f", purple: "#5b3a8c", burgundy: "#7b1e3a", rust: "#9a3d12", gray: "#374151" };
export const papers = { letter: [612, 792], a4: [595.28, 841.89] };
const sizes = { small: 9.2, medium: 10.2, large: 11.3 };
// The smallest that "Fit on one page" makes the text, compared with the chosen size.
const smallest = .72;
const ink = "#1c2321", soft = "#56615d", rule = "#c9d1cd", white = "#ffffff";
const aside = ["skills", "languages", "interests", "certificates"];

export const linesOf = text => (text || "").split("\n").map(line => line.trim()).filter(Boolean);
export const hasEntry = entry => ["title", "org", "place", "start", "end", "notes"].some(name => entry[name]?.trim());
export const hasSection = (details, id) => lists.includes(id) ? Boolean(details[id]?.trim()) : (details[id] || []).some(hasEntry);
export const sectionTitle = (details, id) => id === "custom" ? details.customTitle?.trim() || "More" : sections[id];
export const orderOf = resume => [...resume.order, ...normalOrder.filter(id => !resume.order.includes(id))];

function webLink(text) {
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return "mailto:" + text;
  if (!/^(https?:\/\/)?[\w-]+(\.[\w-]+)+([/?#]\S*)?$/i.test(text)) return undefined;
  return /^https?:/i.test(text) ? text : "https://" + text;
}

function contactItems(contact) {
  const plain = [contact.place, contact.phone, contact.email].map(text => text?.trim()).filter(Boolean);
  return [...plain, ...linesOf(contact.links)].map(text => ({ link: webLink(text), text: text.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "") }));
}

// What one resume shows, after leaving out what is hidden in it.
function chosen(details, resume) {
  const hidden = new Set(resume.hidden);
  return {
    name: details.contact.name?.trim() || "Your name",
    headline: resume.headline?.trim() || details.contact.headline?.trim() || "",
    contact: contactItems(details.contact),
    summary: hidden.has("summary") ? "" : resume.summary?.trim() || details.summary?.trim() || "",
    sections: orderOf(resume).filter(id => !hidden.has(id)).map(id => ({ id, title: sectionTitle(details, id),
      ...(lists.includes(id) ? { lines: linesOf(details[id]) } : { entries: details[id].filter(entry => hasEntry(entry) && !hidden.has(entry.id)) }) }))
      .filter(section => (section.lines || section.entries).length)
  };
}

const datesOf = entry => [entry.start, entry.end].map(text => text?.trim()).filter(Boolean).join(" – ");

function compose(details, resume, measure, base) {
  const [width, height] = papers[resume.paper];
  const { design } = resume;
  const accent = colors[resume.color];
  const content = chosen(details, resume);
  const pages = [];
  const margin = Math.min(48, 40 * base / 9.2);
  const page = index => {
    while (pages.length <= index) {
      const ops = [];
      if (design === "sidebar") ops.push({ type: "rect", x: 0, y: 0, width: width * .32, height, color: accent });
      pages.push(ops);
    }
    return pages[index];
  };
  const lineHeight = size => size * 1.38;
  const text = (ops, x, y, size, run) => {
    if (run.text.trim()) ops.push({ type: "text", x, y: y + lineHeight(size) / 2 + size * .35, size, font: run.font || "regular", color: run.color || ink, text: run.text, link: run.link });
  };

  // Splits differently styled runs into lines that fit. A word that is too long for a line, such as an address, is cut.
  function wrap(runs, size, room) {
    const lines = [];
    let line = [], used = 0;
    const next = () => { lines.push(line); line = []; used = 0; };
    const add = (word, run, gap) => {
      const last = line.at(-1);
      const space = gap && last ? measure(" ", run.font || "regular", size) : 0;
      const wide = measure(word, run.font || "regular", size);
      if (last?.run === run) last.text += (space ? " " : "") + word;
      else line.push({ run, text: word, x: used + space });
      used += space + wide;
    };
    for (const run of runs) {
      const starts = /^\s/.test(run.text);
      run.text.trim().split(/\s+/).filter(Boolean).forEach((word, index) => {
        const gap = index > 0 || starts;
        const wide = measure(word, run.font || "regular", size);
        const space = gap && line.length ? measure(" ", run.font || "regular", size) : 0;
        if (line.length && used + space + wide > room + .01) next();
        if (wide <= room) return add(word, run, gap);
        for (const letter of word) {
          if (line.length && used + measure(letter, run.font || "regular", size) > room) next();
          add(letter, run, false);
        }
      });
    }
    if (line.length) next();
    return lines.map(parts => ({ width: parts.reduce((end, part) => Math.max(end, part.x + measure(part.text, part.run.font || "regular", size)), 0),
      runs: parts.map(part => ({ ...part.run, text: part.text, x: part.x })) }));
  }

  // A column that continues on the next page when it is full.
  function column(x, room, top, nextTop = margin) {
    const flow = { x, room, y: top, page: 0, first: true, besides: null, once: null };
    // Places something of a known height. `keep` is how much has to fit below it on the same page.
    flow.place = (tall, draw, { before = 0, keep = 0 } = {}) => {
      let gap = flow.first ? 0 : before;
      if (flow.y + gap + tall + keep > height - margin && !flow.first) {
        flow.page++;
        flow.y = nextTop;
        gap = 0;
      }
      const ops = page(flow.page);
      flow.besides?.(ops, flow.y, flow.y + gap + tall);
      flow.y += gap;
      flow.once?.(ops, flow.y);
      flow.once = null;
      draw(ops, flow.y);
      flow.y += tall;
      flow.first = false;
    };
    flow.text = (runs, size, { before = 0, keep = 0, align, indent = 0, room: space = flow.room - indent, first } = {}) => {
      const lines = wrap([].concat(runs).map(run => typeof run === "string" ? { text: run } : run), size, space);
      lines.forEach((line, index) => flow.place(lineHeight(size), (ops, y) => {
        const start = flow.x + indent + (align === "center" ? (space - line.width) / 2 : 0);
        for (const run of line.runs) text(ops, start + run.x, y, size, run);
        if (!index) first?.(ops, y);
      }, { before: index ? 0 : before, keep: index === lines.length - 1 ? keep : index ? 0 : Math.min(lines.length - 1, 1) * lineHeight(size) }));
    };
    return flow;
  }

  const line = (ops, x, y, long, thick, color) => ops.push({ type: "rect", x, y, width: long, height: thick, color });

  function contactLines(flow, { size = base * .94, align, color = soft, before = base * .35 } = {}) {
    const between = "  ·  ";
    const rows = [];
    for (const item of content.contact) {
      const wide = measure(item.text, "regular", size), gap = measure(between, "regular", size);
      const row = rows.at(-1);
      if (row && row.width + gap + wide <= flow.room) {
        row.items.push({ text: between, x: row.width }, { ...item, x: row.width + gap });
        row.width += gap + wide;
      } else rows.push({ items: [{ ...item, x: 0 }], width: wide });
    }
    rows.forEach((row, index) => {
      if (row.width > flow.room) return flow.text({ ...row.items[0], color }, size, { align, before: index ? 0 : before });
      flow.place(lineHeight(size), (ops, y) => {
        const start = flow.x + (align === "center" ? (flow.room - row.width) / 2 : 0);
        for (const item of row.items) text(ops, start + item.x, y, size, { ...item, color });
      }, { before: index ? 0 : before });
    });
  }

  function heading(flow, title) {
    const keep = lineHeight(base) * 2.5, before = base * 1.45;
    if (design === "classic") {
      const size = base * 1.05;
      flow.text({ text: title.toUpperCase(), font: "bold", color: accent }, size, { before, keep: keep + 5 });
      flow.place(5, (ops, y) => line(ops, flow.x, y + 1, flow.room, .8, accent));
    } else if (design === "modern") {
      const size = base * 1.25;
      flow.text({ text: title, font: "bold", color: accent }, size, { before, keep, first: (ops, y) => {
        const start = Math.min(measure(title, "bold", size), flow.room) + base;
        if (start < flow.room) line(ops, flow.x + start, y + lineHeight(size) / 2, flow.room - start, .8, rule);
      } });
      flow.place(base * .2, () => {});
    } else if (design === "banner") {
      flow.text({ text: title, font: "bold" }, base * 1.25, { before, keep });
      flow.place(base * .6, (ops, y) => line(ops, flow.x, y, base * 2.6, 2, accent));
    } else if (design === "minimal") {
      // The heading sits in the margin, level with the first line of the section.
      const size = base, side = flow.x - margin - base * 1.2;
      const words = wrap([{ text: title, font: "bold", color: accent }], size, side);
      flow.place(base * .9, (ops, y) => line(ops, margin, y, width - margin * 2, .6, rule), { before: base * .9, keep: Math.max(keep, words.length * lineHeight(size)) });
      flow.once = (ops, y) => words.forEach((row, index) => row.runs.forEach(run => text(ops, margin + run.x, y + index * lineHeight(size), size, run)));
    } else {
      flow.text({ text: title.toUpperCase(), font: "bold", color: accent }, base * 1.02, { before, keep });
      flow.place(base * .5, (ops, y) => line(ops, flow.x, y, flow.room, .8, design === "sidebar" ? accent : rule));
    }
  }

  function notes(flow, entry, options = {}) {
    const inset = base * 1.05;
    linesOf(entry.notes).forEach((note, index) => {
      const words = note.replace(/^[-•*–]\s*/, "");
      flow.text({ text: words, color: options.color }, base, { indent: inset, before: base * (index ? .12 : .18),
        first: (ops, y) => text(ops, flow.x + inset * .2, y, base, { text: "•", color: options.color || accent }) });
    });
  }

  function entry(flow, item, index, id) {
    const dates = datesOf(item);
    const [first, second] = item.title?.trim() ? [item.title.trim(), item.org?.trim()] : [item.org?.trim() || "", ""];
    const small = base * .94;
    const before = index ? base * .8 : 0;
    const short = ["awards", "certificates"].includes(id);
    const under = [!short && second, item.place?.trim()].filter(Boolean);
    const runs = [{ text: first, font: "bold" }, ...(short && second ? [{ text: ", " + second }] : [])].filter(run => run.text);
    const more = linesOf(item.notes).length ? lineHeight(base) * 1.2 : 0;
    const keep = (under.length ? lineHeight(base) : 0) + more;
    const long = design === "timeline" ? 0 : measure(dates, "regular", small);
    // Beside a timeline, long dates split after the dash.
    const beside = flow.x - margin - base * 2.2;
    const split = measure(dates, "regular", small) > beside && item.start?.trim() && item.end?.trim();
    const dateRows = design === "timeline" ? (split ? [item.start + " –", item.end] : [dates]).flatMap(part => wrap([{ text: part, color: soft }], small, beside)) : [];
    const drawDates = (ops, y) => {
      if (!dates) return;
      if (design !== "timeline") return text(ops, flow.x + flow.room - long, y + (lineHeight(base) - lineHeight(small)) / 2, small, { text: dates, color: soft });
      dateRows.forEach((row, at) =>
        row.runs.forEach(run => text(ops, margin + run.x, y + at * lineHeight(small), small, run)));
    };
    const marked = (ops, y) => {
      drawDates(ops, y);
      if (design === "timeline") ops.push({ type: "dot", x: flow.x - base * 1.1, y: y + lineHeight(base) / 2, radius: base * .27, color: accent });
    };
    if (runs.length) flow.text(runs, base * 1.04, { before, keep, room: flow.room - (long ? long + base : 0), first: marked });
    else flow.place(dates ? lineHeight(base) : 0, marked, { before, keep });
    if (under.length) flow.text({ text: under.join(" · "), font: "italic", color: design === "modern" ? accent : soft }, base, { keep: more });
    notes(flow, item);
    // Two-line dates need room when nothing else is beside them.
    if (!keep && dateRows.length > 1) flow.place(lineHeight(small), () => {});
  }

  function listLines(flow, rows, color) {
    rows.forEach((row, index) => {
      const cut = row.match(/^([^:]{1,40}):\s+(.+)$/);
      flow.text(cut ? [{ text: cut[1] + ":", font: "bold", color }, { text: " " + cut[2], color }] : { text: row, color }, base, { before: index ? base * .15 : 0 });
    });
  }

  function section(flow, { id, title, lines: rows, entries }) {
    heading(flow, title);
    if (rows) return listLines(flow, rows);
    if (design === "timeline") flow.besides = (ops, from, to) => line(ops, flow.x - base * 1.1 - .4, from, .8, to - from, rule);
    entries.forEach((item, index) => entry(flow, item, index, id));
    flow.besides = null;
  }

  function summary(flow) {
    if (!content.summary) return;
    const titled = ["sidebar", "minimal"].includes(design);
    if (titled) heading(flow, "Summary");
    linesOf(content.summary).forEach((paragraph, index) => flow.text(paragraph, base, { before: base * (index ? .3 : titled ? 0 : .9) }));
  }

  page(0);
  const full = width - margin * 2;
  if (design === "sidebar") {
    const wide = width * .32, pad = base * 1.9;
    const side = column(pad, wide - pad * 1.6, margin);
    side.text({ text: content.name, font: "bold", color: white }, base * 2.1);
    if (content.headline) side.text({ text: content.headline, color: white }, base * 1.08, { before: base * .3 });
    const title = words => {
      side.text({ text: words.toUpperCase(), font: "bold", color: white }, base, { before: base * 1.7, keep: lineHeight(base) * 2 });
      side.place(base * .6, (ops, y) => line(ops, side.x, y, side.room, .8, white));
    };
    if (content.contact.length) {
      title("Contact");
      content.contact.forEach((item, index) => side.text({ ...item, color: white }, base * .94, { before: index ? base * .25 : 0 }));
    }
    for (const part of content.sections.filter(({ id }) => aside.includes(id))) {
      title(part.title);
      if (part.lines) listLines(side, part.lines, white);
      else part.entries.forEach((item, index) => {
        const main = item.title?.trim() || item.org?.trim();
        if (main) side.text({ text: main, font: "bold", color: white }, base, { before: index ? base * .5 : 0 });
        const under = [item.title?.trim() && item.org?.trim(), item.place?.trim(), datesOf(item)].filter(Boolean).join(" · ");
        if (under) side.text({ text: under, color: white }, base * .94);
        notes(side, item, { color: white });
      });
    }
    const main = column(wide + pad, width - wide - pad - margin, margin);
    summary(main);
    for (const part of content.sections.filter(({ id }) => !aside.includes(id))) section(main, part);
    return { width, height, pages, name: content.name };
  }

  if (design === "banner") {
    const pad = base * 2.2, top = column(margin, full, pad);
    const ops = page(0), start = ops.length;
    top.text({ text: content.name, font: "bold", color: white }, base * 2.7);
    if (content.headline) top.text({ text: content.headline, color: white }, base * 1.2, { before: base * .1 });
    contactLines(top, { color: white, before: base * .5 });
    ops.splice(start, 0, { type: "rect", x: 0, y: 0, width, height: top.y + pad * .85, color: accent });
    const flow = column(margin, full, top.y + pad * .85 + base * 1.5);
    summary(flow);
    for (const part of content.sections) section(flow, part);
    return { width, height, pages, name: content.name };
  }

  const align = design === "classic" ? "center" : undefined;
  const flow = column(margin, full, margin);
  flow.text({ text: content.name, font: "bold", color: design === "minimal" ? ink : accent }, base * (design === "classic" ? 2.4 : 2.7), { align });
  if (content.headline) flow.text({ text: content.headline, color: design === "minimal" ? accent : ink }, base * 1.2, { align, before: base * .1 });
  contactLines(flow, { align });
  const side = { timeline: base * 9.6, minimal: base * 11 }[design] || 0;
  if (design === "timeline") {
    // The summary and lists line up with the entries.
    flow.place(base * .6, () => {});
  }
  if (design === "minimal") flow.place(base * .4, () => {});
  flow.x += side;
  flow.room -= side;
  summary(flow);
  for (const part of content.sections) section(flow, part);
  return { width, height, pages, name: content.name };
}

// Lays out one resume. `short` says that it didn't fit on one page even with the smallest text.
export function layout(details, resume, measure) {
  const base = sizes[resume.size];
  const whole = compose(details, resume, measure, base);
  if (!resume.fit || whole.pages.length < 2) return whole;
  let low = base * smallest, high = base;
  let best = compose(details, resume, measure, low);
  if (best.pages.length > 1) return { ...whole, tooLong: true };
  for (let step = 0; step < 6; step++) {
    const middle = (low + high) / 2;
    const attempt = compose(details, resume, measure, middle);
    if (attempt.pages.length > 1) high = middle;
    else { low = middle; best = attempt; }
  }
  return { ...best, shrunk: true };
}

export const families = { sans: "Resume Sans", serif: "Resume Serif" };
const space = "http://www.w3.org/2000/svg";

// Draws one page. Letters are placed without kerning, as they are in the PDF.
export function drawPage(ops, { width, height }, design) {
  const node = (name, attributes) => {
    const made = document.createElementNS(space, name);
    for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, value);
    return made;
  };
  const svg = node("svg", { viewBox: "0 0 " + width + " " + height, width: width + "pt", height: height + "pt", class: "resume-page" });
  svg.append(node("rect", { width, height, fill: white }));
  for (const op of ops) {
    if (op.type === "rect") svg.append(node("rect", { x: op.x, y: op.y, width: op.width, height: op.height, fill: op.color }));
    else if (op.type === "dot") svg.append(node("circle", { cx: op.x, cy: op.y, r: op.radius, fill: op.color }));
    else {
      const words = node("text", { x: op.x, y: op.y, "font-size": op.size, fill: op.color, "font-family": "'" + families[designs[design].font] + "', sans-serif",
        ...(op.font === "bold" && { "font-weight": "700" }), ...(op.font === "italic" && { "font-style": "italic" }) });
      words.textContent = op.text;
      svg.append(words);
    }
  }
  return svg;
}

export const sample = {
  contact: { name: "Jordan Rivera", headline: "Student and community volunteer", email: "jordan@example.com", phone: "(555) 010-0142", place: "Denver, CO", links: "jordanrivera.example.com" },
  summary: "Dependable student who likes solving problems with people. Looking for a part-time job with room to learn.",
  customTitle: "", custom: [], projects: [], certificates: [],
  experience: [
    { id: "s1", title: "Shift lead", org: "Corner Café", place: "Denver, CO", start: "Jun 2025", end: "Present", notes: "Train new team members and plan the weekend shifts\nCut closing time by 20 minutes with a shared checklist" },
    { id: "s2", title: "Camp counselor", org: "Pine Lake Summer Camp", place: "Estes Park, CO", start: "Jun 2024", end: "Aug 2024", notes: "Led daily activities for a group of 12 children" }],
  education: [{ id: "s3", title: "High school diploma", org: "Westview High School", place: "Denver, CO", start: "2022", end: "2026", notes: "" }],
  activities: [{ id: "s4", title: "Food drive organizer", org: "Student council", place: "", start: "2024", end: "2025", notes: "Collected 1,800 meals with six local shops" }],
  awards: [{ id: "s5", title: "Community service award", org: "City of Denver", place: "", start: "2025", end: "", notes: "" }],
  skills: "Computers: spreadsheets, slides, photo editing\nPeople: customer service, teaching, scheduling",
  languages: "English, Spanish", interests: "Hiking, photography"
};
