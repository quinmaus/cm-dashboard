// The starting points offered for a new page. Text in here is an example for the person to replace.
export const TEMPLATES = [
  { id: "event", title: "Event", about: "Date, place, schedule and questions", page: { title: "My event", color: "purple", background: "tint", sections: [
    { kind: "hero", heading: "Our event", body: "Saturday, June 6 at 4 PM\nWrite one line about what’s happening." },
    { kind: "text", heading: "About", body: "Say who it’s for, what to expect and what to bring.\n\n- Something to bring\n- Something to wear" },
    { kind: "schedule", heading: "Schedule", items: [{ when: "4:00 PM", title: "Doors open" }, { when: "4:30 PM", title: "Welcome" }, { when: "6:00 PM", title: "Dinner" }] },
    { kind: "questions", heading: "Questions", items: [{ title: "Where do I park?", body: "Add the answer here." }, { title: "Can I bring a guest?", body: "Add the answer here." }] },
    { kind: "contact", heading: "Contact" }] } },
  { id: "about", title: "About me", about: "Introduction, links and contact details", page: { title: "About me", color: "blue", sections: [
    { kind: "hero", heading: "Hi, I’m …", body: "One line about who you are and what you do." },
    { kind: "text", heading: "About me", body: "A few sentences about you." },
    { kind: "schedule", heading: "Experience", items: [{ when: "2024 to now", title: "What you do", body: "A sentence about it." }] },
    { kind: "gallery", heading: "My work", items: [] },
    { kind: "contact", heading: "Get in touch" }] } },
  { id: "group", title: "Club or group", about: "What you do, when you meet and how to join", page: { title: "Our group", color: "green", background: "tint", sections: [
    { kind: "hero", heading: "Our group", body: "One line about what the group does.", label: "How to join" },
    { kind: "text", heading: "What we do", body: "Describe the group." },
    { kind: "schedule", heading: "When we meet", items: [{ when: "Tuesdays", title: "Weekly meeting", body: "7 PM, add the place" }] },
    { kind: "questions", heading: "Good to know", items: [{ title: "Do I need experience?", body: "Add the answer here." }] },
    { kind: "contact", heading: "Join us" }] } },
  { id: "business", title: "Small business", about: "What you offer, prices, hours and location", page: { title: "My business", color: "orange", sections: [
    { kind: "hero", heading: "My business", body: "One line about what you offer." },
    { kind: "schedule", heading: "Prices", items: [{ when: "$20", title: "First service", body: "What’s included." }, { when: "$40", title: "Second service", body: "What’s included." }] },
    { kind: "schedule", heading: "Hours", items: [{ when: "Mon to Fri", title: "9 AM to 5 PM" }, { when: "Sat", title: "10 AM to 2 PM" }] },
    { kind: "quote" },
    { kind: "contact", heading: "Visit us" }] } },
  { id: "blank", title: "Blank page", about: "Start with a heading and add your own sections", page: { title: "My page", sections: [{ kind: "hero", heading: "My page" }] } }
];
