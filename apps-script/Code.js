function doGet(event) {
  const params = event && event.parameter || {};
  const page = HtmlService.createTemplateFromFile("Account");
  const app = ["checklist", "messaging", "walkie", "schedule", "kiosk", "forms", "drop", "cal", "email", "motivation", "sites", "signs", "inventory", "checkout", "letters", "cars", "focus", "countdowns", "guestbook", "memories", "money", "home", "recipes", "planning", "meetings", "school", "flashcards", "projects", "albums", "resume", "games", "songs", "scoreboard", "serving", "booth"].includes(params.app) ? params.app : "login";
  // Some apps keep their platform app id on a differently named subdomain.
  const hosts = { planning: "notes", home: "errands" };
  page.destination = "https://" + (hosts[app] || app) + ".charlesmaus.com/";
  page.email = Session.getActiveUser().getEmail();
  page.returnUrl = "";
  page.state = "";
  if (page.email && page.email === Session.getEffectiveUser().getEmail() &&
      /^[a-f0-9]{64}$/.test(params.state || "")) {
    page.state = params.state;
    page.returnUrl = page.destination + "#ticket=" +
      issueTicket_(page.email, app, params.state);
  }
  return page.evaluate()
    .setTitle("CM Apps")
    .addMetaTag("viewport", "width=device-width, initial-scale=1");
}
