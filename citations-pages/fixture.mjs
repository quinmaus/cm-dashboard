// Stands in for sign-in and Google Drive in the Citations tests.
import { mockSignIn } from "../auth/mock.mjs";

const p = (given, family) => ({ given, family });
export const sample = () => ({ version: 1, projects: [{ id: "histpapr", name: "History paper", updated: 1 }], sources: [
  { id: "norman01", type: "book", title: "The design of everyday things", authors: [p("Don", "Norman")], date: "2013", publisher: "Basic Books", projects: ["histpapr"], updated: 1 },
  { id: "norman02", type: "book", title: "Living with complexity", authors: [p("Don", "Norman")], date: "2013", publisher: "MIT Press", projects: [], updated: 1 },
  { id: "kucsko01", type: "journal", title: "Nanometre-scale thermometry in a living cell", authors: [p("Georg", "Kucsko"), p("Peter", "Maurer"), p("Norman", "Yao")],
    date: "2013", container: "Nature", volume: "500", issue: "7460", pages: "54–58", doi: "10.1038/nature12373", projects: ["histpapr"], updated: 1 },
  { id: "snowsafe", type: "website", title: "Snow safety", authors: [], container: "Ski Utah", url: "https://example.com/snow", accessed: "2026-12-24", projects: [], updated: 1 }] });

export async function mockDrive(context, app, file = null) {
  const drive = { file, writes: 0, fail: false };
  const signIn = await mockSignIn(context, app);
  await context.route("https://signin.charlesmaus.com/access", route => {
    const headers = { "Access-Control-Allow-Origin": "https://" + app + ".charlesmaus.com", "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type" };
    return route.request().method() === "OPTIONS" ? route.fulfill({ status: 204, headers })
      : route.fulfill({ headers, json: { signedIn: true, appAccess: { document: true, citations: true }, appVisibility: { document: true, citations: true } } });
  });
  await context.route("https://script.google.com/**", route => route.fulfill({ json: { email: "test@example.com", theme: "light", appAccess: { document: true, citations: true } } }));
  await context.route("https://www.googleapis.com/**", route => {
    const request = route.request(), url = new URL(request.url());
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (drive.fail) return route.fulfill({ status: 400, headers, json: { error: { errors: [{ reason: "badRequest" }] } } });
    if (url.pathname.startsWith("/upload/")) {
      drive.file = JSON.parse(request.postData().split("\r\n\r\n")[2].split("\r\n--")[0]);
      drive.writes++;
      return route.fulfill({ headers, json: { id: "file1" } });
    }
    if (url.searchParams.get("alt") === "media") return route.fulfill({ headers, json: drive.file });
    return route.fulfill({ headers, json: { files: drive.file ? [{ id: "file1" }] : [] } });
  });
  return { drive, signIn };
}
