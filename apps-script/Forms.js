// The forms and answers for forms.charlesmaus.com live in the Worker in forms/, because answers would
// fill the storage that every app shares here. This file only tells the Worker who may use Forms.
const FORMS_GRANT = "forms-owner";

// The Worker keeps this for the owner. It opens nothing: it only lets the Worker ask, while the owner
// is signed out, whether people may still answer their forms.
function formsGrant_(email) {
  return signSession_({ email, app: FORMS_GRANT, expires: Date.now() + 10 * 365 * 24 * 60 * 60 * 1000 });
}

function formsOpen_(token, value) {
  const { email } = verifySession_(token, FORMS_GRANT);
  const policy = JSON.parse(PropertiesService.getScriptProperties().getProperty(platformUserKey_(email)) || "{}");
  if (value?.check) return policy.deleted ? { gone: true, email: email.toLowerCase() } : {};
  platformAvailable_("forms");
  // A temporary restriction stops the owner from managing forms, but the forms stay open.
  if (!platformCanUse_(email, "forms", undefined, true)) throw new Error("This form isn’t available right now.");
  return {};
}
