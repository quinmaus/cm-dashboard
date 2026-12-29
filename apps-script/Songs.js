// The events and requests for songs.charlesmaus.com live in the Worker in songs/. This file only tells
// the Worker who may run events.
const SONGS_GRANT = "songs-owner";

// The Worker keeps this for the person running events. It opens nothing: it only lets the Worker ask,
// while they are signed out, whether guests may still request songs.
function songsGrant_(email) {
  return signSession_({ email, app: SONGS_GRANT, expires: Date.now() + 10 * 365 * 24 * 60 * 60 * 1000 });
}

function songsOpen_(token, value) {
  const { email } = verifySession_(token, SONGS_GRANT);
  const policy = JSON.parse(PropertiesService.getScriptProperties().getProperty(platformUserKey_(email)) || "{}");
  if (value?.check) return policy.deleted ? { gone: true, email: email.toLowerCase() } : {};
  platformAvailable_("songs");
  // A temporary restriction stops the owner from running events, but guests can still use the page.
  if (!platformCanUse_(email, "songs", undefined, true)) throw new Error("Song requests aren’t available for this event right now.");
  return {};
}
