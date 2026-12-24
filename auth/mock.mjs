// Stands in for the shared sign-in service and Google's file picker in the
// editor tests. auth/test.mjs covers the real service.
export async function mockSignIn(context, app, {picked = "picked"} = {}) {
  const origin = "https://" + app + ".charlesmaus.com";
  const state = {needed: false, prompts: 0};
  await context.route("https://signin.charlesmaus.com/**", route => {
    const request = route.request(), {pathname} = new URL(request.url());
    if (pathname === "/start") {
      state.needed = false;
      state.prompts++;
      return route.fulfill({contentType: "text/html", body: "<script>close()</script>"});
    }
    const headers = {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "Content-Type"};
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers});
    const body = pathname === "/session" ? {token: "test-only", email: "test@example.com"}
      : pathname === "/google" ? (state.needed ? {needed: true} : {token: "test-only", expires: Date.now() + 3600000}) : {};
    return route.fulfill({headers, json: {signedIn: true, ...body}});
  });
  await context.route("https://login.charlesmaus.com/picker.html**", route => route.fulfill({contentType: "text/html",
    body: `<script>opener.postMessage({type:"cm-drive-pick",nonce:new URLSearchParams(location.hash.slice(1)).get("nonce"),id:"${picked}"},"${origin}");setTimeout(close,300)</script>`}));
  return state;
}
