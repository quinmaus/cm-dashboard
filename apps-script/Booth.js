// The booths and photo strips for booth.charlesmaus.com live in the Worker in booth/, because pictures
// don't fit in the storage that every app shares here. This file only tells the Worker who may use Photo booth.
const BOOTH_GRANT = "booth-owner";

// The Worker keeps this for the owner. It opens nothing: it only lets the Worker ask, while the owner
// is signed out, whether guests may still use their booths.
function boothGrant_(email) {
  return signSession_({ email, app: BOOTH_GRANT, expires: Date.now() + 10 * 365 * 24 * 60 * 60 * 1000 });
}

function boothOpen_(token, value) {
  const { email } = verifySession_(token, BOOTH_GRANT);
  const policy = JSON.parse(PropertiesService.getScriptProperties().getProperty(platformUserKey_(email)) || "{}");
  if (value?.check) return policy.deleted ? { gone: true, email: email.toLowerCase() } : {};
  platformAvailable_("booth");
  // A temporary restriction stops the owner from managing booths, but a party in progress carries on.
  if (!platformCanUse_(email, "booth", undefined, true)) throw new Error("This booth isn’t available right now.");
  return {};
}
