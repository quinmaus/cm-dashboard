function doGet() {
  const page = HtmlService.createTemplateFromFile("Account");
  page.email = Session.getActiveUser().getEmail();
  return page.evaluate()
    .setTitle("CM Apps")
    .addMetaTag("viewport", "width=device-width, initial-scale=1");
}
