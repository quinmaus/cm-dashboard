function doGet(event) {
  const params = event && event.parameter || {};
  const page = HtmlService.createTemplateFromFile("Account");
  const app = ["checklist", "messaging", "schedule", "cal", "email", "motivation", "inventory", "money"].includes(params.app) ? params.app : "login";
  page.destination = "https://" + app + ".charlesmaus.com/";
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
