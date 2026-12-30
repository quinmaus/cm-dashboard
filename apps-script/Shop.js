// The shops and orders for shop.charlesmaus.com live in the Worker in shop/, because orders would
// fill the storage that every app shares here. This file only tells the Worker who may use Shop.
const SHOP_GRANT = "shop-owner";

// The Worker keeps this for the owner. It opens nothing: it only lets the Worker ask, while the owner
// is signed out, whether people may still order from their shops.
function shopGrant_(email) {
  return signSession_({ email, app: SHOP_GRANT, expires: Date.now() + 10 * 365 * 24 * 60 * 60 * 1000 });
}

function shopOpen_(token, value) {
  const { email } = verifySession_(token, SHOP_GRANT);
  const policy = JSON.parse(PropertiesService.getScriptProperties().getProperty(platformUserKey_(email)) || "{}");
  if (value?.check) return policy.deleted ? { gone: true, email: email.toLowerCase() } : {};
  platformAvailable_("shop");
  // A temporary restriction stops the owner from managing shops, but the shops stay open.
  if (!platformCanUse_(email, "shop", undefined, true)) throw new Error("This shop isn’t available right now.");
  return {};
}
