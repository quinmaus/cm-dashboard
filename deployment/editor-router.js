// Forward only public build paths. Sessions, invite URLs and drafts stay on the app origin.
export default {
  async fetch(request, env) {
    if (!["GET", "HEAD"].includes(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    const { pathname } = new URL(request.url);
    const path = pathname === "/index.html" ? "/" : pathname;
    if (path !== "/" && !/^\/(?:assets\/[\w.-]+|mark\.svg|licenses\.txt)$/.test(path)) {
      return new Response("Not found", { status: 404 });
    }
    const project = "cm-" + env.EDITOR;
    const upstream = await fetch("https://" + project + ".pages.dev" + path, {
      method: request.method, redirect: "manual"
    });
    const headers = new Headers(upstream.headers);
    headers.set("X-CM-Source", project);
    if (path === "/") headers.set("Cache-Control", "no-cache");
    return new Response(upstream.body, { status: upstream.status, headers });
  }
};
