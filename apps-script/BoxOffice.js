// The events and tickets for boxoffice.charlesmaus.com live in the Worker in boxoffice/, because guest lists
// would fill the storage that every app shares here. This file only tells the Worker who may use Box office.
const BOXOFFICE_GRANT = "boxoffice-owner";

// The Worker keeps this for the owner. It opens nothing: it only lets the Worker ask, while the owner
// is signed out, whether people may still get and use tickets for their events.
function boxofficeGrant_(email) {
  return signSession_({ email, app: BOXOFFICE_GRANT, expires: Date.now() + 10 * 365 * 24 * 60 * 60 * 1000 });
}

function boxofficeOpen_(token, value) {
  const { email } = verifySession_(token, BOXOFFICE_GRANT);
  const policy = JSON.parse(PropertiesService.getScriptProperties().getProperty(platformUserKey_(email)) || "{}");
  if (value?.check) return policy.deleted ? { gone: true, email: email.toLowerCase() } : {};
  platformAvailable_("boxoffice");
  // A temporary restriction stops the owner from managing events, but guests can still use their tickets.
  if (!platformCanUse_(email, "boxoffice", undefined, true)) throw new Error("This event isn’t available right now.");
  return {};
}
