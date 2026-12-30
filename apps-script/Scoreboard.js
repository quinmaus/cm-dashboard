// The scoreboards for scoreboard.charlesmaus.com live in the Worker in scoreboard/. This file only tells the
// Worker who may keep them.
const SCOREBOARD_GRANT = "scoreboard-owner";

// The Worker keeps this for the owner of a scoreboard. It opens nothing: it only lets the Worker ask, while they
// are signed out, whether their TVs and helpers may still use it.
function scoreboardGrant_(email) {
  return signSession_({ email, app: SCOREBOARD_GRANT, expires: Date.now() + 10 * 365 * 24 * 60 * 60 * 1000 });
}

function scoreboardOpen_(token, value) {
  const { email } = verifySession_(token, SCOREBOARD_GRANT);
  const policy = JSON.parse(PropertiesService.getScriptProperties().getProperty(platformUserKey_(email)) || "{}");
  if (value?.check) return policy.deleted ? { gone: true, email: email.toLowerCase() } : {};
  platformAvailable_("scoreboard");
  // A temporary restriction stops the owner from opening the app, but TVs and helpers carry on.
  if (!platformCanUse_(email, "scoreboard", undefined, true)) throw new Error("This scoreboard isn’t available right now.");
  return {};
}
