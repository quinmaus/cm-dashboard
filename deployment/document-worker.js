// Serve the Git-built Pages assets through the CM Document custom domain.
export default {
  async fetch(request) {
    if (!["GET", "HEAD"].includes(request.method)) {
      return new Response(null, {status: 405, headers: {Allow: "GET, HEAD"}});
    }
    const {pathname} = new URL(request.url);
    if (pathname !== "/" && !/^\/(?:assets\/[\w.-]+|mark\.svg|licenses\.txt)$/.test(pathname)) {
      return new Response("Not found", {status: 404});
    }
    return fetch("https://cm-document.pages.dev" + pathname, {method: request.method, redirect: "manual"});
  }
};
