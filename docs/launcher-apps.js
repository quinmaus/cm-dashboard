"use strict";

// What the homepage's launcher shows for each app: a short description, more words that find it, and an
// icon drawn with lines on a 24 by 24 grid. An app that isn't here still shows, with its first letter as the icon.
window.cmLauncherApps = {
  cal: { about: "Events and invitations", words: "calendar schedule dates meetings agenda", icon: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 14h2M14 14h2" },
  checklist: { about: "Your tasks", words: "to do todo list tasks", icon: "M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17M12 6.5h8M12 12.5h8M12 18.5h8" },
  messaging: { about: "Private messages", words: "messaging chat inbox", icon: "M4 5h16v11H11l-4 4v-4H4zM8 9h8M8 12h5" },
  schedule: { about: "Find a time together", words: "polls availability group meeting", icon: "M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16M12 8v4l3 2" },
  forms: { about: "Surveys, sign-ups and quizzes", words: "questions answers survey poll", icon: "M6 3h12v18H6zM9 8h.01M12 8h3M9 12h.01M12 12h3M9 16h.01M12 16h3" },
  email: { about: "Your Gmail", words: "mail gmail inbox", icon: "M3 6h18v13H3zM3 7l9 7l9-7" },
  motivation: { about: "Points for tasks", words: "rewards goals points store", icon: "M12 3.5l2.6 5.4l5.9.8l-4.3 4.1l1 5.9l-5.2-2.9l-5.2 2.9l1-5.9L3.5 9.7l5.9-.8z" },
  sites: { about: "Make public web pages", words: "website webpage publish", icon: "M3 5h18v14H3zM3 9h18M6 7h.01M9 7h.01M7 13h5M7 16h8" },
  inventory: { about: "What you own and where", words: "things belongings items storage", icon: "M4 8l8-4l8 4v8l-8 4l-8-4zM4 8l8 4l8-4M12 12v8" },
  cars: { about: "Service, gas and reminders", words: "vehicle mileage maintenance oil gas", icon: "M3 12l2-5h14l2 5v6H3zM3 12h18M6 18v2M18 18v2M7 15h.01M17 15h.01" },
  focus: { about: "Study timer", words: "pomodoro time study concentrate", icon: "M12 6a7.5 7.5 0 1 0 0 15a7.5 7.5 0 0 0 0-15M12 13V9.5M9.5 3h5M12 3v3" },
  countdowns: { about: "Days until what’s next", words: "birthdays holidays days dates", icon: "M7 3h10M7 21h10M8 3c0 5 8 6 8 9s-8 4-8 9M16 3c0 5-8 6-8 9s8 4 8 9" },
  home: { about: "Errands and home maintenance", words: "house chores shopping maintenance", icon: "M4 11l8-7l8 7v9H4zM10 20v-6h4v6" },
  recipes: { about: "Recipes, meals and shopping", words: "food cooking dinner groceries meal plan", icon: "M6 3v7M4 3v4a2 2 0 0 0 4 0V3M6 10v11M17 3c-2.5 1-3 4-3 6.5V13h3zM17 13v8" },
  money: { about: "Bills, spending and savings", words: "budget payments subscriptions finance", icon: "M3 7h18v11H3zM12 10a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5M6 10h.01M18 15h.01" },
  planning: { about: "Notes, reminders and routines", words: "write reminders habits", icon: "M5 3h14v12l-6 6H5zM19 15h-6v6M8 8h8M8 12h5" },
  school: { about: "Classes, work and grades", words: "homework assignments grades reading", icon: "M2 9l10-5l10 5l-10 5zM6 11.5V17c3 2.5 9 2.5 12 0v-5.5M22 9v6" },
  flashcards: { about: "Study cards and quizzes", words: "memorize decks quiz study", icon: "M3 8h13v11H3zM7 8V5h14v11h-5M7 13h5" },
  projects: { about: "Boards and cards", words: "kanban tasks team", icon: "M4 4h4.5v15H4zM10 4h4.5v9H10zM16 4h4.5v12H16z" },
  games: { about: "Play solo or together", words: "play fun puzzles", icon: "M7 8h10a5 5 0 0 1 4.5 6.5c-.6 3-3.5 3.5-5 1.5l-1-1.5h-7L7.5 16c-1.5 2-4.4 1.5-5-1.5A5 5 0 0 1 7 8M8 10.5v3M6.5 12h3M16 12h.01M18 11h.01" },
  document: { about: "Write and share documents", words: "docs word writing essay paper", icon: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" },
  spreadsheet: { about: "Tables, formulas and charts", words: "sheets excel numbers", icon: "M4 4h16v16H4zM4 9h16M4 14.5h16M10 4v16" },
  presentation: { about: "Slides", words: "powerpoint slideshow deck", icon: "M3 4h18M4 4v11h16V4M12 15v3M8 21l4-3l4 3M8 11l3-3l2 2l3-3" },
  pdf: { about: "Fill in, sign, merge and split", words: "sign signature form", icon: "M6 3h8l4 4v14H6zM14 3v4h4M8.5 17c2-1 3-6 2-6s-.5 4 5 4.5" },
  video: { about: "Edit videos and record", words: "movie captions screen recording trim", icon: "M3 6h12v12H3zM15 11l6-4v10l-6-4z" },
  diagrams: { about: "Flowcharts and mind maps", words: "flowchart mindmap drawing chart", icon: "M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4" },
  citations: { about: "Sources and bibliographies", words: "references bibliography apa mla chicago", icon: "M5 17V8l5-1v5H5M14 17V8l5-1v5h-5M5 17l3-1M14 17l3-1" },
  files: { about: "Your Charles Cloud files", words: "cloud folder upload seafile", icon: "M3 6h6l2 2.5h10V19H3z" },
  spaces: { about: "Shared lists, polls and notes", words: "groups family team shared", icon: "M9 5a3 3 0 1 0 0 6a3 3 0 0 0 0-6M3 19c0-3.5 2.5-5 6-5s6 1.5 6 5M16 5.5a3 3 0 0 1 0 5M17.5 14.5c2.3.6 3.5 2 3.5 4.5" },
  search: { about: "Find something inside your apps", words: "find look", icon: "M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13M15.5 15.5L21 21" },
  admin: { about: "People, access and design", words: "admin settings layout manager", icon: "M12 3l8 3v5.5c0 5-3.5 8-8 9.5c-4.5-1.5-8-4.5-8-9.5V6zM9 12l2 2l4-4" }
};
