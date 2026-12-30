"use strict";

// Applies the design that the owner publishes from the Layout manager in Administration.
// Every app shares this file, so copy it unchanged to each *-pages folder.
window.cmLayout = (() => {
  const cacheKey = "cm-apps.layout";
  const links = { today: "Apps", cal: "Calendar", checklist: "Checklist", messaging: "Messages", walkie: "Walkie-talkie", schedule: "Schedule", kiosk: "Kiosk", forms: "Forms", drop: "File drop", boxoffice: "Box office",
    email: "Email", motivation: "Motivation", sites: "Sites", signs: "Digital signs", inventory: "Home Inventory", checkout: "Checkout", letters: "Letters to file", shop: "Shop", cars: "Car care", focus: "Focus", countdowns: "Countdowns", guestbook: "Guest book", memories: "Memory jar", home: "Home & Errands", recipes: "Recipes", money: "Money",
    planning: "Notes", meetings: "Meeting notes", school: "School", flashcards: "Flashcards", projects: "Projects", albums: "Shared album", resume: "Resume builder", games: "Games", songs: "Song requests", scoreboard: "Scoreboard", serving: "Now serving", booth: "Photo booth", document: "Document", spreadsheet: "Spreadsheet", presentation: "Presentation", pdf: "PDF tools", convert: "File converter", scanner: "Scanner", compare: "Compare", photo: "Photo editor", palettes: "Color palettes", video: "Video", audio: "Audio studio", podcast: "Podcast", beats: "Beat maker", diagrams: "Diagrams", citations: "Citations" };
  const addLink = "Quick Add";
  const moreLink = "More";
  const suiteLink = "Suite";
  // The apps under Suite in the original design.
  const suiteApps = ["document", "spreadsheet", "presentation", "pdf", "convert", "scanner", "compare", "photo", "palettes", "video", "audio", "podcast", "beats"];
  const fonts = {
    system: 'system-ui, -apple-system, "Segoe UI", sans-serif',
    humanist: 'Seravek, "Gill Sans Nova", Ubuntu, Calibri, "DejaVu Sans", sans-serif',
    classic: 'Optima, Candara, "Noto Sans", sans-serif',
    rounded: 'ui-rounded, "Hiragino Maru Gothic ProN", Quicksand, Comfortaa, "Arial Rounded MT Bold", Calibri, sans-serif',
    serif: 'Georgia, "Times New Roman", serif',
    oldstyle: '"Iowan Old Style", "Palatino Linotype", Palatino, "URW Palladio L", serif',
    slab: 'Rockwell, "Rockwell Nova", "Roboto Slab", "DejaVu Serif", serif',
    mono: 'ui-monospace, "Cascadia Code", Menlo, Consolas, "DejaVu Sans Mono", monospace'
  };
  const sizes = { small: "90%", large: "112.5%", larger: "125%" };
  const corners = { square: ["0", "0"], slight: [".5rem", ".3rem"], round: ["1.75rem", "1.2rem"] };
  const shadows = { none: "none", strong: "0 .6rem 1.8rem #0003" };
  const widths = { narrow: "56rem", wide: "110rem", full: "none" };
  // The original colors in theme.css and appearance.css.
  const colors = {
    light: { accent: "#19594a", page: "#f5f5ed", surface: "#fffefa", ink: "#172b26" },
    dark: { accent: "#8bd6bd", page: "#151d1a", surface: "#202b26", ink: "#e5eee8" }
  };
  // The sections of each app that can move or be hidden. Sections in groups with the same zone can
  // trade places. A fixed section can move but can't be hidden, because the app needs it.
  const pages = {
    login: [
      { id: "tools", title: "Tools on the Apps page", within: "#launcher-tools", blocks: [
        { id: "files", title: "Files", find: "#files-nav" },
        { id: "spaces", title: "Group Spaces", find: "#spaces-nav" },
        { id: "search", title: "Search", find: "#search-nav" },
        { id: "admin", title: "Administration", find: "#platform-admin-link", fixed: true }] },
      { id: "cards", title: "Today cards", within: ".today-grid", blocks: [
        { id: "agenda", title: "Up next", find: '[aria-labelledby="today-agenda-title"]' },
        { id: "tasks", title: "Tasks", find: '[aria-labelledby="today-tasks-title"]' },
        { id: "waiting", title: "Waiting on me", find: '[aria-labelledby="today-waiting-title"]' }] },
      { id: "extras", title: "Below the Today cards", within: "#today", blocks: [
        { id: "countdowns", title: "Countdowns", find: "#countdowns-today" },
        { id: "memories", title: "Today’s good moment", find: "#memories-today" },
        { id: "school", title: "School work", find: "#school-today" },
        { id: "reminders", title: "Reminders and routines", find: "#planning-today" },
        { id: "everyday", title: "Bills, maintenance and errands", find: "#everyday-today" },
        { id: "soon", title: "Coming soon", find: "#today > details" }] }],
    cal: [
      { id: "page", title: "Page", within: "main", blocks: [
        { id: "invitations", title: "Event invitations", find: "#calendar-invitations" },
        { id: "updates", title: "Event updates", find: "#calendar-updates" },
        { id: "responses", title: "Guest responses", find: "#calendar-responses" },
        { id: "calendar", title: "Calendar", find: "#calendar", fixed: true }] },
      { id: "calendar", title: "Inside the calendar", within: ".calendar-workspace", blocks: [
        { id: "month", title: "Month or week grid", find: ".board", fixed: true },
        { id: "agenda", title: "Agenda", find: ".agenda" }] }],
    checklist: [{ id: "page", title: "Page", within: "#checklist", blocks: [
      { id: "add", title: "Add a task", find: ".checklist-entry", fixed: true },
      { id: "tasks", title: "Tasks", find: ".checklist-items", fixed: true }] }],
    messaging: [],
    schedule: [{ id: "poll", title: "Poll page", within: "#poll", blocks: [
      { id: "vote", title: "Your availability", find: "#vote", fixed: true },
      { id: "results", title: "Group availability", find: '[aria-labelledby="results-heading"]' },
      { id: "confirm", title: "Choose a time to confirm", find: "#confirm-slot", fixed: true }] }],
    guestbook: [{ id: "page", title: "Page", within: "#library", blocks: [
      { id: "start", title: "Start a book", find: "#start", fixed: true },
      { id: "books", title: "Your books", find: "#books", fixed: true }] }],
    kiosk: [{ id: "page", title: "Page", within: "#library", blocks: [
      { id: "kiosks", title: "Your kiosks", find: "#kiosks", fixed: true }] }],
    walkie: [{ id: "page", title: "Page", within: "#hub", blocks: [
      { id: "start", title: "Start a channel", find: "#start", fixed: true },
      { id: "channels", title: "Your channels", find: "#channels", fixed: true },
      { id: "spaces", title: "Your Group Spaces", find: "#spaces" },
      { id: "name", title: "Your name on channels", find: "#you" }] }],
    drop: [{ id: "page", title: "Page", within: "#library", blocks: [
      { id: "start", title: "Make a link", find: "#start", fixed: true },
      { id: "links", title: "Your links", find: "#links", fixed: true }] }],
    forms: [{ id: "page", title: "Page", within: "#library", blocks: [
      { id: "start", title: "Start a form", find: "#start", fixed: true },
      { id: "forms", title: "Your forms", find: "#forms", fixed: true }] }],
    boxoffice: [{ id: "page", title: "Page", within: "#library", blocks: [
      { id: "coming", title: "Your events", find: "#coming", fixed: true },
      { id: "past", title: "Past events", find: "#past" }] }],
    email: [{ id: "page", title: "Page", within: ".mail-columns", blocks: [
      { id: "list", title: "Message list", find: '[aria-label="Messages"]', fixed: true },
      { id: "reader", title: "Open message", find: "#message", fixed: true }] }],
    motivation: [
      { id: "page", title: "Page", within: "#workspace", blocks: [
        { id: "goals", title: "Point goals", find: "#workspace > .panel" },
        { id: "tasks", title: "Tasks", find: ".task-columns", fixed: true }] },
      { id: "tasks", title: "Tasks", within: ".task-columns", blocks: [
        { id: "store", title: "Task store", find: ".task-columns > :has(#store)", fixed: true },
        { id: "active", title: "In progress", find: ".task-columns > :has(#active)", fixed: true }] }],
    sites: [{ id: "page", title: "Page list", within: "#library", blocks: [
      { id: "mine", title: "Your pages", find: "#mine", fixed: true },
      { id: "all", title: "Everyone’s published pages (owner only)", find: "#all", fixed: true }] }],
    inventory: [],
    shop: [{ id: "page", title: "Page", within: "#library", blocks: [
      { id: "start", title: "Start a shop", find: "#start", fixed: true },
      { id: "shops", title: "Your shops", find: "#shops", fixed: true }] }],
    checkout: [{ id: "page", title: "Page", within: "#blocks", blocks: [
      { id: "out", title: "Out now", find: '[data-block="out"]', fixed: true },
      { id: "things", title: "Your things", find: '[data-block="things"]' },
      { id: "returned", title: "Returned", find: '[data-block="returned"]' }] }],
    letters: [{ id: "page", title: "Page", within: "#blocks", blocks: [
      { id: "reminders", title: "Reminders", find: '[data-block="reminders"]' },
      { id: "letters", title: "Your letters", find: '[data-block="letters"]', fixed: true }] }],
    cars: [{ id: "page", title: "Page", within: "#blocks", blocks: [
      { id: "reminders", title: "Coming up", find: '[data-block="reminders"]' },
      { id: "costs", title: "Costs and mileage", find: '[data-block="costs"]' },
      { id: "log", title: "Gas and service log", find: '[data-block="log"]', fixed: true }] }],
    focus: [
      { id: "page", title: "Page", within: "#workspace", blocks: [
        { id: "timer", title: "Timer", find: ".focus-timer", fixed: true },
        { id: "progress", title: "Goal and time spent", find: ".focus-progress" },
        { id: "log", title: "Sessions", find: ".focus-log" }] },
      { id: "progress", title: "Goal and time spent", within: ".focus-progress", blocks: [
        { id: "week", title: "Today and the last 7 days", find: ".focus-week" },
        { id: "totals", title: "Time by class or task", find: ".focus-totals" }] }],
    countdowns: [{ id: "page", title: "Page", within: "#workspace", blocks: [
      { id: "coming", title: "Coming up", find: ".countdowns-coming", fixed: true },
      { id: "due", title: "Due dates", find: ".countdowns-due" },
      { id: "past", title: "Past", find: ".countdowns-past" }] }],
    memories: [{ id: "page", title: "Page", within: "#workspace", blocks: [
      { id: "write", title: "Today’s good moment", find: ".memories-write", fixed: true },
      { id: "jar", title: "This year’s jar", find: ".memories-now", fixed: true },
      { id: "shelf", title: "Past years", find: ".memories-shelf", fixed: true }] }],
    home: [{ id: "page", title: "Page", within: "#items", blocks: [
      { id: "meal", title: "Meal plan", find: '[data-block="meal"]' },
      { id: "maintenance", title: "Maintenance", find: '[data-block="maintenance"]' },
      { id: "errand", title: "Errands by place", find: '[data-block="errand"]' },
      { id: "shopping", title: "Shopping list", find: '[data-block="shopping"]' }] }],
    recipes: [{ id: "page", title: "Page", within: "#workspace", blocks: [
      { id: "plan", title: "Meal plan", find: "#plan" },
      { id: "recipes", title: "Recipes", find: "#recipes", fixed: true },
      { id: "shopping", title: "Shopping list", find: "#shopping" }] }],
    money: [{ id: "page", title: "Page", within: "#items", blocks: [
      { id: "bills", title: "Upcoming bills and renewals", find: '[data-block="bills"]' },
      { id: "paid", title: "Paid", find: '[data-block="paid"]' },
      { id: "spending", title: "Spending", find: '[data-block="spending"]' },
      { id: "goals", title: "Savings goals", find: '[data-block="goals"]' }] }],
    planning: [{ id: "page", title: "Page", within: "#workspace", blocks: [
      { id: "due", title: "Needs attention", find: ".notes-due" },
      { id: "lists", title: "Notes, reminders, routines and checklists", find: ".notes-tabs, .notes-panel", fixed: true }] }],
    meetings: [{ id: "page", title: "Page", within: "#blocks", blocks: [
      { id: "coming", title: "Coming up", find: '[data-block="coming"]', fixed: true },
      { id: "open", title: "Who does what next", find: '[data-block="open"]' },
      { id: "past", title: "Past meetings", find: '[data-block="past"]', fixed: true }] }],
    school: [{ id: "page", title: "Page", within: "#blocks", blocks: [
      { id: "work", title: "Work", find: '[data-block="work"]', fixed: true },
      { id: "today", title: "Today’s classes", find: '[data-block="today"]' },
      { id: "classes", title: "Classes and grades", find: '[data-block="classes"]', fixed: true }] }],
    games: [{ id: "page", title: "Page", within: "#hub", blocks: [
      { id: "open", title: "Your group games", find: "#open-games", fixed: true },
      { id: "solo", title: "Play solo", find: "#solo-games" },
      { id: "group", title: "Play with others", find: "#group-games" },
      { id: "name", title: "Your name in games", find: "#you" }] }],
    booth: [{ id: "page", title: "Page", within: "#library", blocks: [
      { id: "booths", title: "Your booths", find: "#booths", fixed: true },
      { id: "start", title: "How it works", find: "#how" }] }],
    serving: [{ id: "page", title: "Page", within: "#library", blocks: [
      { id: "start", title: "Start a line", find: "#start", fixed: true },
      { id: "lines", title: "Your lines", find: "#lines", fixed: true }] }],
    scoreboard: [{ id: "page", title: "Page", within: "#library", blocks: [
      { id: "start", title: "New scoreboard", find: "#start", fixed: true },
      { id: "boards", title: "Your scoreboards", find: "#boards", fixed: true }] }],
    signs: [{ id: "page", title: "Page", within: "#library", blocks: [
      { id: "screens", title: "Screens", find: "#screens", fixed: true },
      { id: "signs", title: "Signs", find: "#signs", fixed: true }] }],
    albums: [{ id: "page", title: "Page", within: "#library", blocks: [
      { id: "albums", title: "Your albums", find: "#albums", fixed: true },
      { id: "start", title: "How it works", find: "#how" }] }],
    flashcards: [{ id: "page", title: "Page", within: "#library", blocks: [
      { id: "due", title: "Ready to study", find: ".cards-due" },
      { id: "decks", title: "Your decks", find: ".cards-decks", fixed: true }] }],
    projects: [{ id: "page", title: "Project list", within: "#project-list", blocks: [
      { id: "personal", title: "Your private projects", find: '[data-block="personal"]' },
      { id: "shared", title: "Shared projects", find: '[data-block="shared"]' }] }],
    resume: [],
    document: [], spreadsheet: [], presentation: [],
    pdf: [{ id: "page", title: "Page", within: "#home", blocks: [
      { id: "start", title: "What do you want to do?", find: "#start-pdf", fixed: true },
      { id: "saved", title: "Your PDFs", find: "#saved-pdfs", fixed: true }] }],
    convert: [{ id: "page", title: "Page", within: "#home", blocks: [
      { id: "add", title: "Change a file to another type", find: "#add-files", fixed: true },
      { id: "files", title: "Your files", find: "#files", fixed: true }] }],
    scanner: [{ id: "page", title: "Page", within: "#home", blocks: [
      { id: "start", title: "Scan paper", find: "#start-scan", fixed: true },
      { id: "saved", title: "Your scans", find: "#saved-scans", fixed: true }] }],
    compare: [{ id: "page", title: "Page", within: "#home", blocks: [
      { id: "start", title: "See what changed", find: "#start-compare", fixed: true }] }],
    palettes: [{ id: "page", title: "Page", within: "#home", blocks: [
      { id: "start", title: "Make a palette", find: "#start-palette", fixed: true },
      { id: "saved", title: "Your palettes", find: "#saved-palettes", fixed: true }] }],
    photo: [{ id: "page", title: "Page", within: "#home", blocks: [
      { id: "start", title: "Open a photo", find: "#start-photo", fixed: true },
      { id: "saved", title: "Your photos", find: "#saved-photos", fixed: true }] }],
    video: [{ id: "page", title: "Page", within: "#home", blocks: [
      { id: "start", title: "What do you want to do?", find: "#start-video", fixed: true },
      { id: "saved", title: "Your videos", find: "#saved-videos", fixed: true }] }],
    audio: [{ id: "page", title: "Page", within: "#home", blocks: [
      { id: "start", title: "What do you want to do?", find: "#start-audio", fixed: true },
      { id: "saved", title: "Your sounds", find: "#saved-audio", fixed: true }] }],
    podcast: [{ id: "page", title: "Page", within: "#library", blocks: [
      { id: "mine", title: "Your podcasts", find: "#mine", fixed: true },
      { id: "all", title: "Everyone’s published podcasts (owner only)", find: "#all", fixed: true }] }],
    beats: [{ id: "page", title: "Page", within: "#home", blocks: [
      { id: "saved", title: "Your beats", find: "#saved-beats", fixed: true },
      { id: "start", title: "Start a beat", find: "#start-beat", fixed: true }] }],
    songs: [{ id: "page", title: "Page", within: "#library", blocks: [
      { id: "start", title: "New event", find: "#start", fixed: true },
      { id: "events", title: "Your events", find: "#events", fixed: true }] }],
    diagrams: [{ id: "page", title: "Page", within: "#gallery", blocks: [
      { id: "start", title: "Start a diagram", find: "#new-diagram", fixed: true },
      { id: "saved", title: "Your diagrams", find: "#saved-diagrams", fixed: true }] }],
    citations: [{ id: "page", title: "Page", within: "#workspace", blocks: [
      { id: "add", title: "Add a source", find: ".cite-add", fixed: true },
      { id: "sources", title: "Sources", find: ".cite-sources", fixed: true }] }]
  };
  const editors = ["document", "spreadsheet", "presentation"];
  // The choices each app offers in App manager. The app reads its own with setting() or follow().
  const settings = {
    login: [
      { id: "items", title: "Items shown on each card", normal: "3", choices: { 3: "3", 5: "5", 10: "10", all: "All" } }],
    cal: [
      { id: "view", title: "Opens on", normal: "month", choices: { month: "Month", week: "Week" } },
      { id: "agenda", title: "Agenda shows", normal: "day", choices: { day: "The selected day", period: "The whole month or week" } },
      { id: "length", title: "New events last", normal: "60", choices: { 30: "30 minutes", 60: "1 hour", 90: "1½ hours", 120: "2 hours" } }],
    checklist: [
      { id: "order", title: "Task order", normal: "added", choices: { added: "Order they were added", due: "Due date, soonest first" } },
      { id: "done", title: "Completed tasks", normal: "place", choices: { place: "Stay where they are", bottom: "Move to the bottom" } }],
    messaging: [
      { id: "first", title: "Shown first", normal: "compose", choices: { compose: "New message", inbox: "Inbox" } },
      { id: "gmail", title: "“Also email via Gmail” starts", normal: "off", choices: { off: "Off", on: "On" } }],
    // Half-hour slots of the day, as polls store them.
    schedule: [
      { id: "start", title: "New polls start at", normal: "18", choices: { 14: "7 AM", 16: "8 AM", 18: "9 AM", 20: "10 AM", 24: "Noon" } },
      { id: "end", title: "New polls end at", normal: "34", choices: { 30: "3 PM", 34: "5 PM", 36: "6 PM", 40: "8 PM", 44: "10 PM" } }],
    guestbook: [
      { id: "order", title: "Book order", normal: "changed", choices: { changed: "Last changed first", name: "Name" } },
      { id: "pages", title: "Pages show", normal: "book", choices: { book: "As an open book", grid: "All at once" } },
      { id: "seconds", title: "New books take voice messages up to", normal: "60", choices: { 30: "30 seconds", 60: "1 minute", 120: "2 minutes" } }],
    kiosk: [
      { id: "idle", title: "New kiosks go back to the start after", normal: "60", choices: { 30: "30 seconds", 60: "1 minute", 120: "2 minutes", 300: "5 minutes" } },
      { id: "keep", title: "New kiosks erase visits after", normal: "90", choices: { 7: "7 days", 30: "30 days", 90: "90 days", 365: "1 year" } }],
    walkie: [
      { id: "talk", title: "To talk", normal: "hold", choices: { hold: "Hold the button", tap: "Tap to start and stop" } },
      { id: "beeps", title: "Beeps before and after each message", normal: "on", choices: { on: "On", off: "Off" } }],
    drop: [
      { id: "order", title: "Link order", normal: "changed", choices: { changed: "Last changed first", name: "Name" } },
      { id: "after", title: "After saving to Google Drive", normal: "keep", choices: { keep: "Keep the files here too", remove: "Delete them here" } }],
    forms: [
      { id: "order", title: "Form order", normal: "changed", choices: { changed: "Last changed first", name: "Name" } },
      { id: "answers", title: "Answers show", normal: "summary", choices: { summary: "Summary first", people: "Each person first" } }],
    boxoffice: [
      { id: "limit", title: "New events have", normal: "50", choices: { 25: "25 tickets", 50: "50 tickets", 100: "100 tickets", 200: "200 tickets" } },
      { id: "each", title: "Each person can take", normal: "4", choices: { 1: "1 ticket", 2: "2 tickets", 4: "4 tickets", 10: "10 tickets" } }],
    email: [
      { id: "count", title: "Messages loaded at a time", normal: "15", choices: { 10: "10", 15: "15", 25: "25" } }],
    motivation: [
      { id: "minutes", title: "Suggested time for a task", normal: "none", choices: { 15: "15 minutes", 30: "30 minutes", 60: "1 hour", 120: "2 hours", none: "None" } }],
    sites: [
      { id: "color", title: "New pages start in", normal: "green", choices: { green: "Green", blue: "Blue", purple: "Purple", pink: "Pink", red: "Red", orange: "Orange", gray: "Gray" } }],
    inventory: [
      { id: "order", title: "Item order", normal: "name", choices: { name: "Name", location: "Location", category: "Category" } }],
    shop: [
      { id: "order", title: "Shop order", normal: "changed", choices: { changed: "Last changed first", name: "Name" } },
      { id: "show", title: "Orders show", normal: "todo", choices: { todo: "To pick up first", unpaid: "Not paid first", every: "All orders" } },
      { id: "contact", title: "New shops ask for a phone number or email", normal: "required", choices: { required: "Yes, and it’s needed", optional: "Yes, but it’s optional", none: "No" } }],
    checkout: [
      { id: "days", title: "New loans are due back", normal: "14", choices: { 7: "In 1 week", 14: "In 2 weeks", 30: "In 30 days", none: "Not set" } },
      { id: "order", title: "“Out now” order", normal: "due", choices: { due: "Due date", who: "Person" } }],
    letters: [
      { id: "order", title: "Letter order", normal: "day", choices: { day: "Newest first", name: "Name" } },
      { id: "remind", title: "New letters remind you", normal: "none", choices: { none: "Not set", 7: "In 1 week", 30: "In 30 days" } }],
    cars: [
      { id: "money", title: "“Add to Money” starts", normal: "on", choices: { on: "On", off: "Off" } },
      { id: "period", title: "Costs cover", normal: "year", choices: { year: "This year", twelve: "The past 12 months", all: "All time" } }],
    focus: [
      { id: "minutes", title: "Timer starts at", normal: "25", choices: { 15: "15 minutes", 25: "25 minutes", 45: "45 minutes", 60: "1 hour" } },
      { id: "rest", title: "Breaks last", normal: "5", choices: { 5: "5 minutes", 10: "10 minutes", 15: "15 minutes" } }],
    countdowns: [
      { id: "lead", title: "New countdowns show on Today", normal: "30", choices: { 7: "7 days before", 30: "30 days before", 90: "90 days before", 366: "Always" } }],
    home: [
      { id: "priority", title: "New errands are", normal: "normal", choices: { high: "High priority", normal: "Normal priority", low: "Low priority" } },
      { id: "every", title: "New maintenance repeats every", normal: "90", choices: { 30: "30 days", 90: "90 days", 180: "180 days", 365: "365 days" } }],
    recipes: [
      { id: "slot", title: "New meals are", normal: "dinner", choices: { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack" } },
      { id: "servings", title: "New recipes serve", normal: "4", choices: { 1: "1", 2: "2", 4: "4", 6: "6", 8: "8" } },
      { id: "order", title: "Recipe order", normal: "name", choices: { name: "Name", time: "Quickest first" } }],
    money: [
      { id: "frequency", title: "New bills repeat", normal: "monthly", choices: { once: "Once", weekly: "Weekly", monthly: "Monthly", yearly: "Yearly" } },
      { id: "lead", title: "New bill reminders", normal: "0", choices: { 0: "On the due date", 1: "1 day before", 3: "3 days before", 7: "7 days before" } }],
    planning: [
      { id: "tab", title: "Opens on", normal: "note", choices: { note: "Notes", reminder: "Reminders", routine: "Routines", checklist: "Checklists" } },
      { id: "every", title: "New routines repeat every", normal: "7", choices: { 1: "Day", 7: "7 days", 14: "14 days", 30: "30 days" } }],
    meetings: [
      { id: "minutes", title: "New topics get", normal: "10", choices: { 5: "5 minutes", 10: "10 minutes", 15: "15 minutes", 0: "No time" } },
      { id: "open", title: "“Who does what next” starts with", normal: "mine", choices: { mine: "Yours", all: "Everyone’s" } }],
    school: [
      { id: "kind", title: "New work is", normal: "homework", choices: { homework: "Homework", reading: "Reading", quiz: "A quiz", test: "A test", project: "A project" } },
      { id: "grades", title: "Grades show", normal: "percent", choices: { percent: "Percent", letter: "Percent and letter", hidden: "Nothing" } },
      { id: "done", title: "Finished work starts", normal: "hidden", choices: { hidden: "Hidden", shown: "Shown" } }],
    games: [
      { id: "level", title: "Solo games start at", normal: "easy", choices: { easy: "Easy", medium: "Medium", hard: "Hard" } }],
    booth: [
      { id: "theme", title: "New booths start with", normal: "classic", choices: { classic: "Classic", disco: "Disco", birthday: "Birthday", garden: "Garden", film: "Film", comic: "Comic", space: "Space", winter: "Winter" } }],
    serving: [
      { id: "size", title: "New lines ask for group sizes", normal: "off", choices: { off: "No", on: "Yes" } }],
    scoreboard: [
      { id: "game", title: "New scoreboards start as", normal: "basketball", choices: { basketball: "Basketball", football: "Football", soccer: "Soccer", hockey: "Hockey",
        volleyball: "Volleyball", paddle: "Table tennis or pickleball", baseball: "Baseball or softball", simple: "Two teams, any game", list: "Game night" } }],
    signs: [
      { id: "seconds", title: "New signs show for", normal: "10", choices: { 5: "5 seconds", 10: "10 seconds", 20: "20 seconds", 30: "30 seconds", 60: "1 minute" } }],
    albums: [
      { id: "theme", title: "New albums start with", normal: "paper", choices: { paper: "Paper", night: "Night", confetti: "Confetti", garden: "Garden", ocean: "Ocean", sunset: "Sunset" } }],
    flashcards: [
      { id: "round", title: "Cards in a round", normal: "20", choices: { 10: "10", 20: "20", 50: "50", all: "All" } },
      { id: "side", title: "Studying shows first", normal: "front", choices: { front: "The front", back: "The back" } },
      { id: "quiz", title: "Quizzes start as", normal: "choice", choices: { choice: "Multiple choice", typed: "Typed answers" } }],
    projects: [
      { id: "columns", title: "New projects start with", normal: "three", choices: { three: "To do, In progress, Done", two: "To do, Done" } }],
    resume: [
      { id: "paper", title: "New resumes are for", normal: "letter", choices: { letter: "Letter paper (US)", a4: "A4 paper" } },
      { id: "size", title: "New resumes use", normal: "medium", choices: { small: "Small text", medium: "Medium text", large: "Large text" } }],
    document: [], spreadsheet: [], presentation: [],
    pdf: [
      { id: "ink", title: "Ink to start with", normal: "black", choices: { black: "Black", blue: "Blue" } }],
    convert: [
      { id: "picture", title: "Pictures start as", normal: "jpg", choices: { jpg: "JPG", png: "PNG", pdf: "PDF" } },
      { id: "sound", title: "Sounds start as", normal: "mp3", choices: { mp3: "MP3", wav: "WAV", m4a: "M4A" } },
      { id: "paper", title: "PDF pages are", normal: "letter", choices: { letter: "Letter", a4: "A4" } }],
    scanner: [
      { id: "look", title: "New pages look", normal: "color", choices: { color: "Color", gray: "Gray", bw: "Black & white", photo: "Like the original photo" } },
      { id: "paper", title: "PDF pages are", normal: "match", choices: { match: "The size of the paper", letter: "Letter", a4: "A4" } }],
    compare: [
      { id: "view", title: "Results open", normal: "side", choices: { side: "Side by side", one: "In one column" } },
      { id: "unchanged", title: "Paragraphs that stayed the same are", normal: "show", choices: { show: "Shown", hide: "Hidden" } }],
    palettes: [
      { id: "count", title: "Colors picked from a photo", normal: "5", choices: { 3: "3", 4: "4", 5: "5", 6: "6", 7: "7", 8: "8" } }],
    photo: [
      { id: "size", title: "Finished photos are", normal: "same", choices: { same: "Full size", 1920: "Medium, 1920 pixels at most", 1280: "Small, 1280 pixels at most" } },
      { id: "words", title: "New text looks", normal: "shadow", choices: { shadow: "With a shadow", plain: "Plain", outline: "With an outline", box: "On a box" } }],
    video: [
      { id: "size", title: "Finished videos are", normal: "same", choices: { same: "The original size", 1080: "1080p at most", 720: "720p at most" } },
      { id: "look", title: "New captions look", normal: "box", choices: { box: "White on a dark box", outline: "White with an outline", yellow: "Yellow with an outline" } }],
    audio: [
      { id: "format", title: "Finished sounds are", normal: "mp3", choices: { mp3: "MP3, smaller", wav: "WAV, best quality" } },
      { id: "recording", title: "Recordings start as", normal: "voice", choices: { voice: "Talking", music: "Singing or music" } }],
    podcast: [
      { id: "color", title: "New podcasts start in", normal: "green", choices: { green: "Green", blue: "Blue", purple: "Purple", pink: "Pink", red: "Red", orange: "Orange", gray: "Gray" } }],
    beats: [
      { id: "format", title: "Finished sounds are", normal: "mp3", choices: { mp3: "MP3, smaller", wav: "WAV, best quality" } }],
    songs: [
      { id: "order", title: "Requests show", normal: "votes", choices: { votes: "Most votes first", oldest: "Oldest first" } }],
    diagrams: [
      { id: "line", title: "New arrows are", normal: "elbow", choices: { elbow: "Square corners", curve: "Curved", straight: "Straight" } },
      { id: "snap", title: "Line shapes up while moving them", normal: "on", choices: { on: "On", off: "Off" } }],
    citations: [
      { id: "style", title: "Citation style to start with", normal: "apa", choices: { apa: "APA", mla: "MLA", chicago: "Chicago" } }]
  };
  const known = (table, value) => Object.hasOwn(table, value) ? table[value] : undefined;

  function mix(from, to, amount) {
    const part = (color, start) => parseInt(color.slice(start, start + 2), 16);
    return "#" + [1, 3, 5].map(start => Math.round(part(from, start) * (1 - amount) + part(to, start) * amount)
      .toString(16).padStart(2, "0")).join("");
  }

  function contrast(first, second) {
    const light = color => [1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16) / 255)
      .map(part => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4)
      .reduce((sum, part, index) => sum + part * [.2126, .7152, .0722][index], 0);
    const [high, low] = [light(first), light(second)].sort((a, b) => b - a);
    return (high + .05) / (low + .05);
  }

  // One app's look: the design for every app, with that app's own choices on top.
  function lookFor(layout, app) {
    const every = layout.look || {};
    const own = layout.apps?.[app]?.look || {};
    return { ...every, ...own, light: { ...every.light, ...own.light }, dark: { ...every.dark, ...own.dark } };
  }

  function palette(look, scheme) {
    const chosen = Object.entries(look[scheme]).filter(([name, color]) => known(colors[scheme], name) && /^#[0-9a-f]{6}$/.test(color));
    return { ...colors[scheme], ...Object.fromEntries(chosen), changed: chosen.length > 0 };
  }

  function colorRules(look, scheme, top) {
    const { accent, page, surface, ink, changed } = palette(look, scheme);
    if (!changed) return "";
    const dark = scheme === "dark";
    const root = top + ":root" + (dark ? '[data-theme="dark"]' : ':not([data-theme="dark"])');
    const soft = mix(surface, accent, dark ? .18 : .1);
    const line = mix(surface, ink, dark ? .2 : .16);
    const onAccent = contrast(accent, "#ffffff") >= contrast(accent, "#13271f") ? "#ffffff" : "#13271f";
    return `${root} { --accent: ${accent}; --accent-hover: ${mix(accent, dark ? "#ffffff" : "#000000", .22)}; --focus: ${accent};
        --page: ${page}; --surface: ${surface}; --ink: ${ink}; --muted: ${mix(ink, surface, .25)}; --soft: ${soft}; --line: ${line}; }
      ${root} :is(button.primary, button.button:not(#sign-out), #quick-add, button[type="submit"], form button:not([type]),
        #sign-in, .site-mark, .site-banners p, .count, .slot[aria-pressed="true"], .login :is(#messaging, #checklist) button) { color: ${onAccent}; }
      ${root}[data-app="cal"] .days .outside, ${root}[data-app="schedule"] td { background-color: ${soft}; }
      ${dark ? "" : `${root} .today { background: linear-gradient(115deg, ${soft}, ${mix(soft, page, .6)}); border-color: ${line}; }
      ${root} .today details { border-color: ${line}; }`}`;
  }

  function styles(layout, app) {
    const look = lookFor(layout, app);
    const editor = editors.includes(app);
    // Inside @scope, only :scope can name the page itself.
    const top = editor ? ":scope:root" : "html:root";
    const rules = [colorRules(look, "light", top), colorRules(look, "dark", top)];
    const font = known(fonts, look.font);
    // The font would reach text in the open file, so the editors only change it around the file.
    if (font) rules.push(`${editor ? top + " :is(.site-header, #access, #account-controls)" : top} { font-family: ${font}; }`);
    const headings = known(fonts, look.headings);
    if (headings) rules.push(`${top} { --display: ${headings}; } ${top} :is(h2, h3) { font-family: var(--display); }`);
    const size = known(sizes, look.size);
    if (size && !editor) rules.push(`${top} { font-size: ${size}; }`);
    const corner = known(corners, look.corners);
    if (corner) rules.push(`${top}:root { --radius: ${corner[0]}; }
      ${top} :is(button, select, textarea, input:not([type="checkbox"], [type="radio"]), .site-links :is(a, summary), .site-mark,
        .goal, #account-controls button) { border-radius: ${corner[1]}; }
      ${top} .today-grid section { border-radius: var(--radius); }`);
    const shadow = known(shadows, look.shadow);
    if (shadow) rules.push(`${top}:root:root { --shadow: ${shadow}; }`);
    const width = known(widths, look.width);
    if (width && !editor) rules.push(`${top}:root body > main { width: 100%; max-width: ${width}; }`);
    const position = layout.menu?.position;
    if (position === "right") rules.push(`@media (min-width: 64rem) {
      ${top} body:not(.admin-page) { grid-template-columns: minmax(0, 1fr) 13rem; }
      ${top} .site-header { grid-area: 1 / 2; border-inline: 1px solid var(--line); border-inline-end: 0; }
      ${top} .site-links a[aria-current="page"] { box-shadow: inset -3px 0 var(--accent); }
    }`);
    if (position === "top") rules.push(`@media (min-width: 64rem) {
      ${top} body { display: block; }
      ${top} .site-header { position: static; min-height: 0; max-height: none; overflow: visible; border: 0; border-block-end: 1px solid var(--line); }
      ${top} .site-header-inner { display: flex; gap: .65rem 1.5rem; padding: .75rem clamp(1rem, 4vw, 2.5rem); }
      ${top} .site-links { display: flex; gap: .15rem .35rem; }
      ${top} .site-links :is(a, summary) { width: auto; min-height: 2.4rem; }
      ${top} .site-more-links { position: absolute; width: max-content; min-width: 11rem; margin: .25rem 0 0; padding: .4rem; border: 1px solid var(--line); box-shadow: var(--shadow); }
      ${top} .site-links .site-action { margin-top: 0; }
      ${top} .site-links a[aria-current="page"] { box-shadow: inset 0 -3px var(--accent); }
      ${editor ? `${top} body { display: flex; flex-direction: column; height: 100dvh; min-height: 0; }
      ${top} .site-header { width: 100%; }
      ${top} #${app}-workspace { flex: 1; min-height: 0; width: 100%; }` : ""}
    }`);
    const css = rules.join("\n");
    // Keep the editors' own toolbars and the open file as they are.
    return "[data-layout-hidden] { display: none !important; }\n" + (editor ? `@scope (html) to (#root) { ${css} }` : css);
  }

  // The menu in order. An entry with items is a section, which opens a list of the apps in it.
  function menuFor(layout) {
    const menu = layout.menu || {};
    // Without its own sections, a design has these two. Suite and More could be chosen before others could be added.
    const sections = menu.sections || [
      { id: "suite", name: menu.names?.suite || suiteLink, items: menu.suite || suiteApps },
      { id: "more", name: menu.names?.more || moreLink, items: menu.more || [] }];
    const holder = id => sections.find(section => section.items.includes(id));
    const order = [...new Set(menu.order || [])].filter(id => known(links, id) || sections.some(section => section.id === id));
    // Apps added to CM Apps after the design was published go after the last one in the main menu.
    const last = menu.sections ? order.findLastIndex(id => known(links, id) && !holder(id)) + 1 : order.length;
    order.splice(last, 0, ...Object.keys(links).filter(id => !order.includes(id)));
    for (const section of sections) {
      if (order.includes(section.id)) continue;
      const first = !menu.sections && section.id === "suite" ? order.findIndex(id => holder(id) === section) : -1;
      order.splice(first < 0 ? order.length : first, 0, section.id);
    }
    const app = id => ({ id, title: menu.names?.[id] || links[id], hidden: id !== "today" && Boolean(menu.hidden?.includes(id)) });
    return {
      entries: order.filter(id => !holder(id)).map(id => {
        const section = sections.find(item => item.id === id);
        return section ? { id, title: section.name, items: order.filter(item => holder(item) === section).map(app) } : app(id);
      }),
      add: { title: menu.names?.add || addLink, hidden: Boolean(menu.hidden?.includes("add")) },
      brand: menu.brand || "CM Apps", mark: menu.mark || "CM"
    };
  }

  // Each group of an app's sections, in the order the layout asks for.
  function sectionsFor(layout, app) {
    const groups = known(pages, app) || [];
    const own = layout.apps?.[app] || {};
    const zone = group => group.zone || group.id;
    const placed = new Set();
    const result = groups.map(group => {
      const candidates = groups.filter(other => zone(other) === zone(group)).flatMap(other => other.blocks);
      const blocks = (own.order?.[group.id] || []).map(id => candidates.find(block => block.id === id))
        .filter(block => block && !placed.has(block) && placed.add(block));
      return { ...group, blocks };
    });
    // Sections added to an app after the design was published go at the end of their usual group.
    groups.forEach((group, index) => result[index].blocks.push(...group.blocks.filter(block => !placed.has(block))));
    return result.map(group => ({ ...group, blocks: group.blocks.map(block =>
      ({ ...block, hidden: !block.fixed && Boolean(own.hidden?.includes(block.id)) })) }));
  }

  // Phones can have their own design. This matches the phone layout in Document, so tablets use the computer design.
  const phone = matchMedia("(max-width: 640px), (pointer: coarse) and (max-height: 500px)");
  let whole = {};
  let current = {};
  let chosen = null;
  let currentApp = document.documentElement.dataset.app || "login";
  // The Administration page keeps the original design, so no design can make it unusable.
  const exempt = () => document.body.classList.contains("admin-page");

  // Puts the nodes in this order before another one. Moving a node drops keyboard focus, so leave those in place alone.
  function place(parent, nodes, before) {
    for (const node of [...nodes].reverse()) {
      if (node.parentElement !== parent || node.nextElementSibling !== before) parent.insertBefore(node, before);
      before = node;
    }
  }

  // The menu's sections by id. They open in place in a menu at the side or on a phone, and as a list
  // over the page in a menu across the top.
  const dropdowns = new Map();
  const floating = dropdown => getComputedStyle(dropdown.lastChild).position === "absolute";
  function setupDropdown() {
    const dropdown = document.createElement("details");
    dropdown.className = "site-more";
    const list = document.createElement("div");
    list.className = "site-more-links";
    dropdown.append(document.createElement("summary"), list);
    dropdown.addEventListener("toggle", () => {
      list.style.translate = "";
      if (!dropdown.open || !floating(dropdown)) return;
      const past = list.getBoundingClientRect().right + 8 - document.documentElement.clientWidth;
      if (past > 0) list.style.translate = -past + "px";
    });
    dropdown.addEventListener("focusout", event => {
      if (event.relatedTarget && !dropdown.contains(event.relatedTarget) && floating(dropdown)) dropdown.open = false;
    });
    return dropdown;
  }
  const openLists = () => [...dropdowns.values()].filter(dropdown => dropdown.open && floating(dropdown));
  document.addEventListener("click", event => {
    for (const dropdown of openLists()) if (!dropdown.contains(event.target)) dropdown.open = false;
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    for (const dropdown of openLists()) {
      dropdown.open = false;
      dropdown.firstChild.focus();
    }
  });
  // Otherwise the browser's Back button returns to a page with the list still over it.
  window.addEventListener("pagehide", () => { for (const dropdown of openLists()) dropdown.open = false; });

  function arrangeMenu() {
    const header = document.querySelector(".site-header");
    if (!header || exempt()) return;
    const { entries, add, brand, mark } = menuFor(current);
    const markNode = header.querySelector(".site-mark");
    if (markNode) {
      markNode.textContent = mark;
      if (markNode.nextSibling) markNode.nextSibling.textContent = " " + brand;
    }
    // On phones, Document moves the links into its own menu.
    const navigation = document.querySelector(".site-links");
    if (!navigation) return;
    const today = navigation.querySelector("a:not([data-app-link], .site-action)");
    if (today) today.dataset.appLink = "today";
    const action = navigation.querySelector(".site-action");
    const show = ({ id, title, hidden }) => {
      const link = navigation.querySelector('[data-app-link="' + id + '"]');
      if (!link) return [];
      link.textContent = title;
      // Someone's own choice wins over the design's.
      link.toggleAttribute("data-layout-hidden", chosen && id !== "today" ? !chosen.includes(id) : hidden);
      return [link];
    };
    const main = entries.flatMap(entry => {
      if (!entry.items) return show(entry);
      if (!dropdowns.has(entry.id)) dropdowns.set(entry.id, setupDropdown());
      const dropdown = dropdowns.get(entry.id);
      const apps = entry.items.flatMap(show);
      dropdown.firstChild.textContent = entry.title;
      place(dropdown.lastChild, apps, null);
      dropdown.hidden = apps.every(link => link.hasAttribute("data-layout-hidden"));
      return [dropdown];
    });
    place(navigation, main, action);
    for (const [id, dropdown] of dropdowns) {
      if (main.includes(dropdown)) continue;
      dropdown.remove();
      dropdowns.delete(id);
    }
    if (action) {
      action.textContent = add.title;
      action.toggleAttribute("data-layout-hidden", add.hidden);
    }
    const shortcut = header.querySelector(".site-quick-add");
    if (shortcut && action) {
      shortcut.textContent = add.title;
      if (action.href) shortcut.href = action.href;
      shortcut.hidden = action.hidden || add.hidden;
    }
    // Someone who is signed out has nowhere to go but the homepage, which the logo already opens.
    if (menuButton) menuButton.hidden = !navigation.querySelector(".site-sign-out") &&
      navigation.querySelectorAll("a:not(.site-action, [data-layout-hidden])").length < 2;
    window.cmLauncher?.render();
  }

  // The apps this person picked for their own side bar, or null while they use the design's menu.
  function sidebar(apps) {
    if (apps === undefined) return chosen;
    chosen = apps;
    arrangeMenu();
  }

  // Phones show a slim bar with Quick Add and a Menu button. The links open below it as a panel.
  let menuButton;
  function openMenu(open) {
    document.documentElement.toggleAttribute("data-menu-open", open);
    menuButton?.setAttribute("aria-expanded", String(open));
    if (!open && phone.matches) openDropdowns(false);
  }

  function openDropdowns(open) {
    const all = [...dropdowns.values()];
    for (const dropdown of all) {
      // Lists over the page would cover each other, so only one of those opens.
      const taken = all.some(other => other !== dropdown && other.open && !other.hidden);
      dropdown.open = open && !dropdown.hidden && !(floating(dropdown) && taken);
    }
  }

  function setupPhoneMenu() {
    const header = document.querySelector(".site-header");
    const navigation = header?.querySelector(".site-links");
    if (!navigation) return;
    navigation.id ||= "site-links";
    const shortcut = document.createElement("a");
    shortcut.className = "site-quick-add";
    shortcut.hidden = true;
    menuButton = document.createElement("button");
    menuButton.type = "button";
    menuButton.className = "site-menu-button";
    menuButton.textContent = "Menu";
    menuButton.setAttribute("aria-controls", navigation.id);
    navigation.before(shortcut, menuButton);
    openMenu(false);
    const isOpen = () => document.documentElement.hasAttribute("data-menu-open");
    menuButton.onclick = () => openMenu(!isOpen());
    document.addEventListener("click", event => {
      if (isOpen() && !event.target.closest(".site-header-inner")) openMenu(false);
    });
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !isOpen()) return;
      openMenu(false);
      menuButton.focus();
    });
    header.addEventListener("focusout", event => {
      if (event.relatedTarget && !header.contains(event.relatedTarget)) openMenu(false);
    });
    // Otherwise the browser's Back button returns to a page with its menu still open.
    window.addEventListener("pagehide", () => openMenu(false));
    phone.addEventListener("change", () => openMenu(false));
  }

  function arrangeSections() {
    if (exempt()) return;
    for (const group of sectionsFor(current, currentApp)) {
      const container = document.querySelector(group.within);
      if (!container) continue;
      const nodes = [];
      for (const block of group.blocks) {
        for (const node of document.querySelectorAll(block.find)) {
          // The popup for people with no apps borrows the invitation form.
          if (node.closest("#no-apps-dialog")) continue;
          node.toggleAttribute("data-layout-hidden", block.hidden);
          nodes.push(node);
        }
        if (block.link) document.querySelector(block.link)?.toggleAttribute("data-layout-hidden", block.hidden);
      }
      const inside = nodes.filter(node => node.parentElement === container)
        .sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
      // Moving a node drops keyboard focus and scrolling, so leave a page that's already in order alone.
      if (nodes.length !== inside.length || nodes.some((node, index) => node !== inside[index])) {
        const place = document.createComment("");
        if (inside[0]) inside[0].before(place);
        else container.append(place);
        for (const node of nodes) place.before(node);
        place.remove();
      }
      const original = pages[currentApp].find(({ id }) => id === group.id).blocks[0];
      container.toggleAttribute("data-layout-swapped", group.blocks.length === 2 && group.blocks[0].id !== original.id);
      container.toggleAttribute("data-layout-empty", group.blocks.every(block => block.hidden));
    }
  }

  // An announcement's text with its links: [words](address), and addresses typed by themselves.
  // It builds elements instead of HTML, and only web addresses become links.
  function announcementText(text) {
    const parts = [];
    let end = 0;
    for (const match of text.matchAll(/\[([^[\]\n]+)\]\((https?:\/\/[^\s()]+)\)|https?:\/\/[^\s<>"]*[^\s<>"'.,;:!?)\]]/gi)) {
      const [whole, words, address = whole] = match;
      if (!URL.canParse(address)) continue;
      const link = document.createElement("a");
      link.href = address;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = words || whole;
      parts.push(text.slice(end, match.index), link);
      end = match.index + whole.length;
    }
    parts.push(text.slice(end));
    return parts;
  }

  function announcementPicture({ id, alt, width, height }) {
    const picture = document.createElement("img");
    picture.className = "site-popup-picture";
    picture.src = "https://storage.charlesmaus.com/picture/" + id;
    Object.assign(picture, { alt, width, height });
    return picture;
  }

  // The owner's announcements to everyone, above everything else in every app.
  function showBanners(banners) {
    // Not the preview in Administration, which looks the same.
    let list = document.querySelector(".site-banners[role=region]");
    if (!banners?.length) return list?.remove();
    const place = editors.includes(currentApp) ? document.getElementById(currentApp + "-workspace") : document.querySelector("main");
    if (!place) return;
    if (!list) {
      list = document.createElement("div");
      list.className = "site-banners";
      list.setAttribute("role", "region");
      list.setAttribute("aria-label", "Announcements");
      place.prepend(list);
    }
    list.replaceChildren(...banners.map(({ text }) => {
      const banner = document.createElement("p");
      banner.append(...announcementText(text));
      return banner;
    }));
  }

  // The page title and the message at the top. The editors have no room for either.
  function arrangeText() {
    const main = document.querySelector("main");
    if (exempt() || !main || editors.includes(currentApp)) return;
    const own = current.apps?.[currentApp] || {};
    const heading = main.querySelector("h1");
    if (heading && (own.heading || heading.dataset.original)) {
      heading.dataset.original ||= heading.textContent;
      heading.textContent = own.heading || heading.dataset.original;
    }
    let notice = main.querySelector(".app-notice");
    if (!own.notice) return notice?.remove();
    if (!notice) {
      notice = document.createElement("p");
      notice.className = "app-notice";
      const banners = main.querySelector(":scope > .site-banners");
      if (banners) banners.after(notice);
      else main.prepend(notice);
    }
    notice.textContent = own.notice;
  }

  function setting(id, app = currentApp) {
    const entry = settings[app].find(item => item.id === id);
    const chosen = current.apps?.[app]?.options?.[id];
    return known(entry.choices, chosen) ? chosen : entry.normal;
  }

  // Runs now and again when a new choice is published. With opening set, it only affects how the
  // app opens, so it stops once the person starts using the page.
  const followers = [];
  let used = false;
  for (const type of ["pointerdown", "keydown"]) document.addEventListener(type, () => { used = true; }, { capture: true, once: true });
  function follow(id, run, { app = currentApp, opening = false } = {}) {
    const follower = { value: setting(id, app), check() {
      const value = setting(id, app);
      if (value === follower.value || (opening && used)) return;
      follower.value = value;
      run(value);
    } };
    followers.push(follower);
    run(follower.value);
  }

  function arrange() {
    arrangeMenu();
    arrangeSections();
    arrangeText();
  }

  function apply(layout, app = currentApp) {
    whole = layout && typeof layout === "object" ? layout : {};
    current = phone.matches && whole.phone || whole;
    currentApp = app;
    if (exempt()) return;
    let sheet = document.getElementById("cm-layout");
    if (!sheet) {
      sheet = document.createElement("style");
      sheet.id = "cm-layout";
      document.head.append(sheet);
    }
    const css = styles(current, app);
    if (sheet.textContent !== css) sheet.textContent = css;
    arrange();
    for (const follower of followers) follower.check();
  }

  // Remembers the published design, so the next page opens with it instead of changing after it loads.
  function update(layout) {
    if (!layout) return;
    try { localStorage.setItem(cacheKey, JSON.stringify(layout)); } catch { /* It still applies to this page. */ }
    if (JSON.stringify(layout) !== JSON.stringify(whole)) apply(layout);
  }

  setupPhoneMenu();
  phone.addEventListener("change", () => apply(whole));
  try { apply(JSON.parse(localStorage.getItem(cacheKey) || "{}")); } catch { apply({}); }
  return { apply, arrange, arrangeMenu, sidebar, menu: () => menuFor(current), position: () => current.menu?.position, showBanners, announcementText, announcementPicture, openMenu, openDropdowns, phone, update, menuFor, sectionsFor, lookFor, palette, contrast, links, pages, fonts, colors, editors, settings, setting, follow };
})();

// Confetti for good moments. Apps call cmConfetti.rain(), and the requests in “moments” below do it by themselves.
window.cmConfetti = (() => {
  // Each app remembers the choice, so it's right before the account loads.
  const key = "cm-apps.confetti";
  const colors = ["#e8505b", "#f9a826", "#ffd23f", "#2fb380", "#3a86ff", "#9b5de5", "#ff70a6"];
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let on, waiting = false, canvas, pieces = [];
  try { on = { on: true, off: false }[localStorage.getItem(key)]; } catch { /* The account has it. */ }

  function rain() {
    // The first time someone opens an app, wait for their account's choice. Guests in Games don't have one.
    if (on === undefined && sessionStorage.getItem("cm-apps.session")) {
      waiting = true;
      return;
    }
    // One shower at a time, so checking off a whole list doesn't bury the page.
    if (on === false || still.matches || document.hidden || canvas) return;
    canvas = document.createElement("canvas");
    canvas.className = "site-confetti";
    canvas.setAttribute("aria-hidden", "true");
    // The editors keep the shared styles away from their open file, so these are set here.
    Object.assign(canvas.style, { position: "fixed", inset: "0", width: "100%", height: "100%", maxWidth: "none", maxHeight: "none",
      margin: "0", padding: "0", border: "0", background: "none", pointerEvents: "none", zIndex: "2147483647" });
    document.body.append(canvas);
    // Above any open dialog, where the browser allows it.
    if (canvas.showPopover) {
      canvas.popover = "manual";
      canvas.showPopover();
    }
    const width = innerWidth, height = innerHeight, scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = width * scale;
    canvas.height = height * scale;
    const paper = canvas.getContext("2d");
    const between = (low, high) => low + Math.random() * (high - low);
    pieces = Array.from({ length: Math.round(Math.min(170, 60 + width / 11)) }, (_, index) => ({
      x: between(0, width), y: between(-.7 * height, -20), speed: between(.42, .68) * height + 60,
      size: between(7, 12), long: between(.45, 1.5), round: index % 5 === 0, color: colors[index % colors.length],
      sway: between(12, 38), swing: between(1.5, 3.5), turn: between(0, 6.3), spin: between(-4, 4), flip: between(4, 9), age: between(0, 6)
    }));
    let last;
    requestAnimationFrame(function draw(now) {
      // A slow frame, or a tab that was away, carries on from where it was.
      const step = Math.min((now - (last ?? now)) / 1000, .05);
      last = now;
      paper.setTransform(scale, 0, 0, scale, 0, 0);
      paper.clearRect(0, 0, width, height);
      for (const piece of pieces) {
        piece.age += step;
        piece.y += piece.speed * step;
        piece.turn += piece.spin * step;
        paper.save();
        paper.translate(piece.x + Math.sin(piece.age * piece.swing) * piece.sway, piece.y);
        paper.rotate(piece.turn);
        paper.scale(1, Math.cos(piece.age * piece.flip));
        paper.fillStyle = piece.color;
        paper.beginPath();
        if (piece.round) paper.arc(0, 0, piece.size / 2, 0, 7);
        else paper.rect(-piece.size / 2, -piece.size * piece.long / 2, piece.size, piece.size * piece.long);
        paper.fill();
        paper.restore();
      }
      pieces = pieces.filter(piece => piece.y < height + 20);
      if (pieces.length) return requestAnimationFrame(draw);
      stop();
    });
  }

  function stop() {
    pieces = [];
    canvas?.remove();
    canvas = null;
  }

  return { rain, still, get on() { return on !== false; }, set on(value) {
    on = value;
    if (!on) stop();
    else if (waiting) rain();
    waiting = false;
    try { localStorage.setItem(key, on ? "on" : "off"); } catch { /* The account still has it. */ }
  } };
})();

(() => {
  if (!window.cmSession) return;
  // Requests that are a good moment once they succeed. Each gets what was sent and what came back.
  const ticked = sent => sent.done;
  const moments = {
    complete: () => true, "planning-complete": () => true, "everyday-complete": () => true, "motivation-complete": () => true,
    "everyday-pay": () => true, "poll-confirm": () => true, "spaces-task-status": ticked, "planning-template-status": ticked,
    "school-work-done": ticked
  };
  const request = cmSession.request;
  cmSession.request = async (action, value) => {
    const result = await request(action, value);
    if (Object.hasOwn(moments, action) && moments[action](value, result)) cmConfetti.rain();
    return result;
  };
  const appLinks = Object.entries(cmLayout.links).filter(([app]) => app !== "today");
  // Some apps keep their platform app id on a differently named subdomain.
  const hosts = { planning: "notes", home: "errands" };
  // Remembers the banners, so the next page opens with them instead of moving down after it loads.
  const bannersKey = "cm-apps.banners";
  function updateBanners(banners) {
    if (!banners) return;
    try { localStorage.setItem(bannersKey, JSON.stringify(banners)); } catch { /* They still show on this page. */ }
    cmLayout.showBanners(banners);
  }
  try { cmLayout.showBanners(JSON.parse(localStorage.getItem(bannersKey))); } catch { /* They show once they load. */ }

  // The owner's popup announcements that this person hasn't acknowledged. They open when a page
  // opens, not when someone comes back to a tab in the middle of something.
  let popup;
  let popupChecked = false;
  function updatePopups(popups, access) {
    // Someone with no apps is held at the invitation popup, so these wait until they have one.
    if (!popups || !Object.values(access || {}).some(Boolean)) return;
    // Acknowledged in another tab, or turned off.
    if (popup?.open && !popup.ids.some(id => popups.some(item => item.id === id))) popup.close();
    if (popupChecked) return;
    popupChecked = true;
    if (popups.length) showPopup(popups);
  }

  function showPopup(popups) {
    popup = document.createElement("dialog");
    popup.className = "site-popup";
    popup.ids = popups.map(({ id }) => id);
    popup.setAttribute("aria-labelledby", "site-popup-title");
    const heading = document.createElement("h2");
    heading.id = "site-popup-title";
    heading.textContent = popups.length > 1 ? "Announcements" : "Announcement";
    // Focus starts here, so pressing Enter in the middle of typing doesn't acknowledge it unread.
    heading.tabIndex = -1;
    heading.autofocus = true;
    const messages = popups.map(({ text, picture }) => {
      const message = document.createElement("div");
      message.className = "site-popup-message";
      const words = document.createElement("p");
      words.append(...cmLayout.announcementText(text));
      message.append(words, ...(picture ? [cmLayout.announcementPicture(picture)] : []));
      return message;
    });
    const feedback = document.createElement("p");
    feedback.setAttribute("role", "status");
    const done = document.createElement("button");
    done.type = "button";
    done.className = "primary";
    done.textContent = "Got it";
    done.onclick = async () => {
      done.disabled = true;
      done.textContent = "Saving…";
      feedback.textContent = "";
      try {
        // Wait for this, or the next app they open could show it again.
        await cmSession.request("announcement-seen", { ids: popup.ids });
        popup.close();
      } catch {
        feedback.textContent = "This couldn’t be saved, so you may see it again.";
        done.textContent = "Close";
        done.disabled = false;
        done.onclick = () => popup.close();
      }
    };
    popup.addEventListener("cancel", event => event.preventDefault());
    popup.addEventListener("close", () => popup.remove());
    popup.append(heading, ...messages, feedback, done);
    document.body.append(popup);
    popup.showModal();
  }

  // Ideas and problems for the people who run CM Apps, who sort them in Administration. The form stays
  // on the page once it's opened, so closing it keeps what was typed.
  let suggestion;
  function openSuggestion() {
    if (!suggestion) {
      suggestion = document.createElement("dialog");
      suggestion.className = "site-popup site-suggestion";
      suggestion.setAttribute("aria-labelledby", "site-suggestion-title");
      suggestion.innerHTML = `<form>
        <h2 id="site-suggestion-title">Send a suggestion</h2>
        <fieldset><legend>What is it?</legend>
          <label><input type="radio" name="kind" value="idea" required checked> An idea</label>
          <label><input type="radio" name="kind" value="problem"> Something isn’t working</label></fieldset>
        <label>Which app? <select name="app" required></select></label>
        <label>Tell us about it <textarea name="text" rows="5" maxlength="500" required></textarea></label>
        <small>Your email address is sent with it.</small>
        <p role="status"></p>
        <div class="site-popup-actions"><button class="primary">Send</button> <button type="button">Close</button></div>
      </form>`;
      const form = suggestion.firstElementChild;
      const feedback = form.querySelector("[role=status]");
      const [send, close] = form.querySelectorAll("button");
      close.onclick = () => suggestion.close();
      form.oninput = () => { feedback.textContent = ""; };
      form.onsubmit = async event => {
        event.preventDefault();
        const { kind, app, text } = form.elements;
        send.disabled = true;
        feedback.textContent = "Sending…";
        try {
          await cmSession.request("suggestion-send", { kind: kind.value, app: app.value, text: text.value });
          text.value = "";
          feedback.textContent = "Thank you! Your suggestion was sent.";
        } catch (error) {
          feedback.textContent = error.message;
        } finally {
          send.disabled = false;
        }
      };
      document.body.append(suggestion);
    }
    const { app } = suggestion.firstElementChild.elements;
    const here = document.documentElement.dataset.app || "login";
    const chosen = app.value || here;
    // The apps this person can open, by the names the menu shows, then the parts of the homepage.
    const names = new Map([...document.querySelectorAll("[data-app-link]")]
      .map(link => [link.dataset.appLink === "today" ? "login" : link.dataset.appLink, link.textContent]));
    if (!names.has(here)) names.set(here, cmLayout.links[here === "login" ? "today" : here]);
    for (const [part, title] of Object.entries({ files: "Files", spaces: "Group Spaces", search: "Search" })) {
      if (window.cmAppAccess?.[part]) names.set(part, title);
    }
    names.set("other", "Something else");
    app.replaceChildren(...[...names].map(([value, title]) => new Option(title, value)));
    app.value = names.has(chosen) ? chosen : here;
    suggestion.querySelector("[role=status]").textContent = "";
    cmLayout.openMenu(false);
    suggestion.showModal();
  }

  function renderNavigation(result) {
    if (result?.layout) cmLayout.update(result.layout);
    updateBanners(result?.banners);
    const navigation = document.querySelector(".site-links");
    if (!navigation || !result?.appAccess) return;
    if (result.sidebar !== undefined) cmLayout.sidebar(result.sidebar);
    const visibility = result.appVisibility || result.appAccess;
    const quickAdd = navigation.querySelector(".site-action");
    for (const [app, title] of appLinks) {
      const existing = navigation.querySelector('[data-app-link="' + app + '"]');
      if (!visibility[app]) {
        existing?.remove();
        continue;
      }
      const link = existing || document.createElement("a");
      link.href = "https://" + (hosts[app] || app) + ".charlesmaus.com/";
      link.textContent = title;
      link.dataset.appLink = app;
      link.title = result.appAccess[app] ? "" : "Temporarily restricted";
      if (location.hostname === new URL(link.href).hostname) link.setAttribute("aria-current", "page");
      if (!existing) navigation.insertBefore(link, quickAdd);
    }
    if (quickAdd) quickAdd.hidden = !["cal", "checklist", "planning"].some(app => result.appAccess[app]);
    if (quickAdd && !navigation.querySelector(".site-sign-out")) {
      const signOut = document.createElement("button");
      signOut.type = "button";
      signOut.className = "site-sign-out";
      signOut.textContent = "Sign out";
      signOut.onclick = async () => {
        signOut.disabled = true;
        // Clearing the session also ends the shared sign-in, so carry on if this fails.
        await cmSession.request("signout").catch(() => {});
        cmSession.clear();
        location.reload();
      };
      const account = document.createElement("span");
      account.className = "site-account";
      account.textContent = accountEmail;
      // On phones the Appearance choice is in the menu too, above these.
      (navigation.querySelector(".cm-appearance") || quickAdd).after(account, signOut);
    }
    // Sending one needs this app's session, which someone who is only signed in elsewhere doesn't have.
    const signOut = navigation.querySelector(".site-sign-out");
    if (signOut && accountEmail && !navigation.querySelector(".site-suggest")) {
      const suggest = document.createElement("button");
      suggest.type = "button";
      suggest.className = "site-suggest";
      suggest.textContent = "Send a suggestion";
      suggest.onclick = openSuggestion;
      signOut.before(suggest);
    }
    cmLayout.arrangeMenu();
  }

  const load = cmSession.load;
  let accountEmail = "";
  let initialized = false;
  function loadNavigation() {
    cmSession.navigationAccess?.().then(renderNavigation).catch(() => {});
    cmSession.request("layout-get").then(({ layout, banners }) => {
      cmLayout.update(layout);
      updateBanners(banners);
    }).catch(() => {});
  }
  cmSession.load = async (...args) => {
    try {
      const session = await load(...args);
      if (session && !initialized) {
        initialized = true;
        accountEmail = session.email || "";
        setupAppearance();
      } else if (!session) loadNavigation();
      return session;
    } catch (error) {
      loadNavigation();
      throw error;
    }
  };

  async function setupAppearance() {
    const bar = document.createElement("div");
    bar.className = "cm-appearance";
    const label = document.createElement("label");
    label.textContent = "Appearance ";
    const select = document.createElement("select");
    select.append(new Option("Light", "light"), new Option("Dark", "dark"));
    select.title = "Phones and computers each keep their own choice.";
    const feedback = document.createElement("span");
    feedback.setAttribute("role", "status");
    label.append(select);
    const confettiLabel = document.createElement("label");
    confettiLabel.className = "cm-confetti";
    const confetti = document.createElement("input");
    confetti.type = "checkbox";
    confetti.checked = cmConfetti.on;
    confettiLabel.append(confetti, " Confetti");
    confettiLabel.title = "Rains when something good happens, such as finishing a task or winning a game. " + select.title;
    bar.append(label, confettiLabel, feedback);
    const main = document.querySelector("main");
    if (!main) return;
    const heading = main.querySelector("h1");
    if (heading) heading.after(bar);
    else main.prepend(bar);
    // Phones keep the Appearance choice in the menu, so each app starts closer to the top.
    const place = document.createComment("");
    function placeAppearance() {
      const quickAdd = document.querySelector(".site-links .site-action");
      if (cmLayout.phone.matches && quickAdd) {
        if (bar.closest(".site-links")) return;
        bar.replaceWith(place);
        quickAdd.after(bar);
      } else if (place.isConnected) {
        // The editors keep it with the account controls.
        const controls = document.getElementById("account-controls");
        if (controls) {
          place.remove();
          controls.prepend(bar);
        } else place.replaceWith(bar);
      }
    }
    placeAppearance();
    cmLayout.phone.addEventListener("change", placeAppearance);
    let theme = "light";
    const requestCard = document.getElementById("invite-request-card");
    const requestForm = document.getElementById("invite-request-form");
    const requestFeedback = document.getElementById("invite-request-feedback");
    const requestNotice = document.getElementById("invite-request-notice");
    const requestNames = { cal: "Calendar", checklist: "Checklist", messaging: "Messages", walkie: "Walkie-talkie", schedule: "Schedule", kiosk: "Kiosk", forms: "Forms", drop: "File drop", boxoffice: "Box office",
      files: "Files", email: "Email", motivation: "Motivation", sites: "Sites", signs: "Digital signs", planning: "Notes & Routines", meetings: "Meeting notes", school: "School", flashcards: "Flashcards", projects: "Projects", albums: "Shared album", resume: "Resume builder",
      money: "Money Tracker", spaces: "Group Spaces", home: "Home & Errands", recipes: "Recipes & Meals", inventory: "Home Inventory", checkout: "Checkout", letters: "Letters to file", shop: "Shop", cars: "Car care", focus: "Focus", countdowns: "Countdowns", guestbook: "Guest book", memories: "Memory jar", games: "Games", songs: "Song requests", scoreboard: "Scoreboard", serving: "Now serving", booth: "Photo booth", document: "Document", spreadsheet: "Spreadsheet", presentation: "Presentation", pdf: "PDF tools", convert: "File converter", scanner: "Scanner", compare: "Compare", photo: "Photo editor", palettes: "Color palettes", video: "Video", audio: "Audio studio", podcast: "Podcast", beats: "Beat maker", diagrams: "Diagrams", citations: "Citations" };
    let appRequests = [];
    let openedFromLink = false;
    function showRejectionNotice() {
      const request = appRequests.find(request => request.app === requestForm.elements.app.value);
      requestNotice.textContent = request?.previouslyRejected
        ? "Your request for " + (requestNames[request.app] || request.app) + " was previously rejected. You can still ask again." : "";
    }
    if (requestForm) {
      const appSelect = requestForm.elements.app;
      const submit = requestForm.querySelector("button");
      let submitting = false;
      appSelect.onchange = () => {
        requestFeedback.textContent = "";
        showRejectionNotice();
      };
      requestForm.onsubmit = async event => {
        event.preventDefault();
        if (submitting) return;
        const app = appSelect.value;
        submitting = true;
        submit.disabled = true;
        requestFeedback.textContent = "Sending…";
        try {
          const { status } = await cmSession.request("invite-request-create", { app, note: requestForm.elements.note.value });
          const appName = requestNames[app] || app;
          requestForm.reset();
          requestFeedback.textContent = status === "granted" ? "You already have access to " + appName + ". Reload the page to open it."
            : "Request for " + appName + " sent. An administrator will review it.";
          await loadAppRequests();
        } catch (error) {
          requestFeedback.textContent = error.message;
        } finally {
          submitting = false;
          submit.disabled = false;
        }
      };
    }
    async function loadAppRequests() {
      if (!requestCard || !requestForm) return;
      try {
        const { requests } = await cmSession.request("invite-request-list");
        appRequests = requests.filter(request => request.status !== "granted");
        const appSelect = requestForm.elements.app;
        const chosen = appSelect.value;
        appSelect.replaceChildren(new Option("Choose an app", ""), ...appRequests.map(request => {
          const pending = request.status === "pending";
          const option = new Option((requestNames[request.app] || request.app) + (pending ? " (request pending)" : ""), request.app);
          option.disabled = pending;
          return option;
        }));
        // Keep the choice someone was making when the list refreshes.
        if (appRequests.some(request => request.app === chosen && request.status !== "pending")) appSelect.value = chosen;
        showRejectionNotice();
        requestCard.hidden = !appRequests.length;
        const noApps = !requests.some(request => request.status === "granted");
        // Administrators with no apps still need the page for Administration, so they get no popup.
        if (noApps && isPlatformAdmin === undefined) {
          isPlatformAdmin = await cmSession.request("account").then(account => account.platformAdmin === true, () => false);
        }
        showNoAppsGate(noApps && !isPlatformAdmin);
        // Other apps link here before the form is visible, so the browser can't scroll to it by itself.
        if (!openedFromLink && location.hash === "#invite-request-card" && !requestCard.hidden) requestCard.scrollIntoView();
        openedFromLink = true;
      } catch (error) {
        requestFeedback.textContent = error.message;
      }
    }
    // Someone with no apps at all sees the request form as a popup they can't dismiss,
    // with a way to sign out.
    let gate;
    let isPlatformAdmin;
    function showNoAppsGate(noApps) {
      const heading = document.getElementById("invite-request-heading");
      if (!noApps) {
        if (!gate) return;
        heading.textContent = "Request an invitation";
        gate.querySelector(".no-apps-intro").remove();
        gate.close();
        gate.replaceWith(requestCard);
        gate = null;
        return;
      }
      if (!gate) {
        gate = document.createElement("dialog");
        gate.id = "no-apps-dialog";
        gate.setAttribute("aria-labelledby", "invite-request-heading");
        gate.addEventListener("cancel", event => event.preventDefault());
        const intro = document.createElement("p");
        intro.className = "no-apps-intro";
        intro.textContent = "Request an invitation below or sign out.";
        const signOut = document.createElement("button");
        signOut.type = "button";
        signOut.className = "no-apps-sign-out";
        signOut.textContent = "Sign out";
        signOut.onclick = () => document.getElementById("sign-out")?.click();
        requestCard.replaceWith(gate);
        heading.textContent = "You must be invited to use CM Apps";
        heading.after(intro);
        gate.append(requestCard, signOut);
      }
      requestCard.hidden = false;
      if (!gate.open) gate.showModal();
    }
    const apply = result => {
      theme = result.theme;
      document.documentElement.dataset.theme = theme;
      select.value = theme;
      cmConfetti.on = confetti.checked = result.confetti !== false;
      const visibility = result.appVisibility || result.appAccess;
      if (result.appAccess) {
        const access = result.appAccess;
        window.cmAppAccess = access;
        for (const section of document.querySelectorAll("[data-requires-app]")) {
          const app = section.dataset.requiresApp;
          const restricted = visibility[app] && !access[app];
          section.style.display = visibility[app] ? "" : "none";
          if (section.matches("a")) {
            section.title = restricted ? "Temporarily restricted" : "";
            if (restricted) section.hidden = false;
          } else {
            section.toggleAttribute("data-temporary-restriction", restricted);
            let notice = section.querySelector(":scope > .restriction-notice");
            if (restricted) {
              section.hidden = false;
              if (!notice) {
                notice = document.createElement("p");
                notice.className = "restriction-notice";
                notice.textContent = "Temporarily restricted.";
                section.append(notice);
              }
            } else notice?.remove();
          }
        }
        if (location.hostname === "login.charlesmaus.com") {
          const capture = document.getElementById("capture-form");
          if (capture) {
            const kinds = capture.elements.kind;
            for (const option of kinds.options) {
              option.disabled = (option.value === "task" && !access.checklist) ||
                (option.value === "event" && !access.cal) ||
                (["note", "reminder"].includes(option.value) && !access.planning);
            }
            const available = [...kinds.options].find(option => !option.disabled);
            document.getElementById("quick-add").hidden = !available;
            const shortcut = document.querySelector(".site-links .site-action");
            if (shortcut) shortcut.hidden = !available;
            if (!available) document.getElementById("capture").close();
            else if (kinds.selectedOptions[0]?.disabled) {
              kinds.value = available.value;
              kinds.dispatchEvent(new Event("change"));
            }
          }
        }
        if (JSON.stringify(access) !== lastAccess) {
          lastAccess = JSON.stringify(access);
          window.refreshToday?.();
        }
      }
      renderNavigation(result);
      updatePopups(result.popups, result.appAccess);
    };
    let lastAccess;
    async function sync() {
      if (select.disabled) return;
      select.disabled = confetti.disabled = true;
      try {
        apply(await cmSession.request("theme-get"));
        feedback.textContent = "";
      } catch (error) {
        feedback.textContent = error.message;
      } finally {
        select.disabled = confetti.disabled = false;
      }
    }
    async function save(value) {
      select.disabled = confetti.disabled = true;
      try {
        apply(await cmSession.request("theme-save", value));
        feedback.textContent = "";
        return true;
      } catch (error) {
        select.value = theme;
        confetti.checked = cmConfetti.on;
        feedback.textContent = error.message;
      } finally {
        select.disabled = confetti.disabled = false;
      }
    }
    select.addEventListener("change", () => save({ theme: select.value }));
    confetti.addEventListener("change", async () => {
      if (!await save({ confetti: confetti.checked }) || !cmConfetti.on) return;
      if (cmConfetti.still.matches) feedback.textContent = "This device is set to reduce motion, so confetti won’t show here.";
      else cmConfetti.rain();
    });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) loadAppRequests(); });
    cmLayout.phone.addEventListener("change", sync);
    loadAppRequests();
    await sync();
  }
})();
