// The links and files for drop.charlesmaus.com live in the Worker in drop/, because files don't fit in
// the storage that every app shares here. This file only tells the Worker who may use File drop.
const DROP_GRANT = "drop-owner";

// The Worker keeps this for the owner. It opens nothing: it only lets the Worker ask, while the owner
// is signed out, whether people may still send files to their links.
function dropGrant_(email) {
  return signSession_({ email, app: DROP_GRANT, expires: Date.now() + 10 * 365 * 24 * 60 * 60 * 1000 });
}

function dropOpen_(token, value) {
  const { email } = verifySession_(token, DROP_GRANT);
  const policy = JSON.parse(PropertiesService.getScriptProperties().getProperty(platformUserKey_(email)) || "{}");
  if (value?.check) return policy.deleted ? { gone: true, email: email.toLowerCase() } : {};
  platformAvailable_("drop");
  // A temporary restriction stops the owner from opening File drop, but their links keep working.
  if (!platformCanUse_(email, "drop", undefined, true)) throw new Error("This link isn’t available right now.");
  return {};
}
