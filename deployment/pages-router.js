// Installed once per existing Pages project. The release script sets the folder.
const folder = "__SITE__-pages";

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!["GET", "HEAD"].includes(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    // PDF tools keeps the PDF programs it borrows in vendor/, with one more level inside.
    if (pathname !== "/" && !/^\/(vendor\/([a-z_]+\/)?)?[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(pathname)) {
      return new Response("Not found", { status: 404 });
    }
    // Fetch only the static path. Keep cookies, query strings and sign-in
    // details on the original host. Preserve the project's last static build
    // as a fallback during upstream outages.
    const path = pathname === "/index.html" ? "/" : pathname;
    try {
      const response = await fetch("https://cm-apps-github.pages.dev/" + folder + path, {
        method: request.method, redirect: "manual"
      });
      if (response.ok) {
        const headers = new Headers(response.headers);
        headers.set("X-CM-Source", "cm-apps-github");
        headers.set("Cache-Control", "no-cache");
        return new Response(response.body, { status: response.status, headers });
      }
      if (response.status === 404) return new Response("Not found", { status: 404 });
    } catch {
      // Network failure. Use the co-deployed static assets below.
    }
    return env.ASSETS.fetch(request);
  }
};
