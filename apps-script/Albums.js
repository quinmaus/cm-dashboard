// The albums and photos for albums.charlesmaus.com live in the Worker in albums/, because photos don't
// fit in the storage that every app shares here. This file only tells the Worker who may use Shared album.
const ALBUMS_GRANT = "albums-owner";

// The Worker keeps this for the owner. It opens nothing: it only lets the Worker ask, while the owner
// is signed out, whether guests may still use their albums.
function albumsGrant_(email) {
  return signSession_({ email, app: ALBUMS_GRANT, expires: Date.now() + 10 * 365 * 24 * 60 * 60 * 1000 });
}

function albumsOpen_(token, value) {
  const { email } = verifySession_(token, ALBUMS_GRANT);
  const policy = JSON.parse(PropertiesService.getScriptProperties().getProperty(platformUserKey_(email)) || "{}");
  if (value?.check) return policy.deleted ? { gone: true, email: email.toLowerCase() } : {};
  platformAvailable_("albums");
  // A temporary restriction stops the owner from managing albums, but guests at an event carry on.
  if (!platformCanUse_(email, "albums", undefined, true)) throw new Error("This album isn’t available right now.");
  return {};
}
