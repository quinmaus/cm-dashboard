// The kiosks and visitor lists for kiosk.charlesmaus.com live in the Worker in kiosk/, because visitor lists
// would fill the storage that every app shares here. This file only tells the Worker who may use Kiosk.
const KIOSK_GRANT = "kiosk-owner";

// The Worker keeps this for the owner. It opens nothing: it only lets the Worker ask, while the owner
// is signed out, whether their kiosks may still run.
function kioskGrant_(email) {
  return signSession_({ email, app: KIOSK_GRANT, expires: Date.now() + 10 * 365 * 24 * 60 * 60 * 1000 });
}

function kioskOpen_(token, value) {
  const { email } = verifySession_(token, KIOSK_GRANT);
  const policy = JSON.parse(PropertiesService.getScriptProperties().getProperty(platformUserKey_(email)) || "{}");
  if (value?.check) return policy.deleted ? { gone: true, email: email.toLowerCase() } : {};
  platformAvailable_("kiosk");
  // A temporary restriction stops the owner from managing kiosks, but the ones they set up keep running.
  if (!platformCanUse_(email, "kiosk", undefined, true)) throw new Error("This kiosk isn’t available right now.");
  return {};
}
