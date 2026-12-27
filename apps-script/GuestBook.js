// The books and pages for guestbook.charlesmaus.com live in the Worker in guestbook/, because voice messages
// and drawings would fill the storage that every app shares here. This file only tells the Worker who may use Guest book.
const GUESTBOOK_GRANT = "guestbook-owner";

// The Worker keeps this for the owner. It opens nothing: it only lets the Worker ask, while the owner
// is signed out, whether guests may still open and sign their books.
function guestbookGrant_(email) {
  return signSession_({ email, app: GUESTBOOK_GRANT, expires: Date.now() + 10 * 365 * 24 * 60 * 60 * 1000 });
}

function guestbookOpen_(token, value) {
  const { email } = verifySession_(token, GUESTBOOK_GRANT);
  const policy = JSON.parse(PropertiesService.getScriptProperties().getProperty(platformUserKey_(email)) || "{}");
  if (value?.check) return policy.deleted ? { gone: true, email: email.toLowerCase() } : {};
  platformAvailable_("guestbook");
  // A temporary restriction stops the owner from managing books, but guests can still sign them.
  if (!platformCanUse_(email, "guestbook", undefined, true)) throw new Error("This guest book isn’t available right now.");
  return {};
}
