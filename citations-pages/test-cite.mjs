// Checks the citation styles. Run node citations-pages/test-cite.mjs.
import assert from "node:assert/strict";
import { bibliography, inText, doiOf } from "./cite.js";

const show = runs => runs.map(({ text, italic }) => italic ? "_" + text + "_" : text).join("");
const p = (given, family) => ({ given, family });
const journal = { id: "j", type: "journal", title: "Nanometre-scale thermometry in a living cell", authors: [p("Georg", "Kucsko"), p("Peter C.", "Maurer"), p("Norman Y.", "Yao")],
  date: "2013-08", container: "Nature", volume: "500", issue: "7460", pages: "54-58", doi: "https://doi.org/10.1038/nature12373" };
const book = { id: "b", type: "book", title: "The design of everyday things: Revised and expanded", authors: [p("Don", "Norman")], date: "2013", publisher: "Basic Books", edition: "2" };
const chapter = { id: "c", type: "chapter", title: "Why do we sleep?", authors: [p("Ana-Maria", "Lopez"), p("Ben", "Hill")], editors: [p("Carla", "Diaz"), p("Evan", "Fox")],
  date: "2019", container: "Handbook of rest", publisher: "Academic Press", edition: "3rd", pages: "10–22" };
const site = { id: "w", type: "website", title: "About handwashing", authors: [{ literal: "Centers for Disease Control and Prevention" }], date: "2024-02-16",
  container: "Centers for Disease Control and Prevention", url: "https://www.cdc.gov/clean-hands/about/", accessed: "2026-12-24" };
const undated = { id: "u", type: "website", title: "Snow safety", authors: [], container: "Ski Utah", url: "https://example.com/snow", accessed: "2026-12-24" };
const news = { id: "n", type: "news", title: "City adds “quiet” parks", authors: [p("Jo", "Reed")], date: "2020-05-04", container: "The Denver Post", url: "https://example.com/parks" };
const video = { id: "v", type: "video", title: "How bridges work", authors: [{ literal: "Practical Engineering" }], date: "2021-09-07", container: "YouTube", url: "https://www.youtube.com/watch?v=abc" };
const thesis = { id: "t", type: "thesis", title: "Rivers in winter", authors: [p("Kim", "Park")], date: "2018", number: "PhD dissertation", publisher: "University of Utah" };
const edited = { id: "e", type: "book", title: "Essays on light", editors: [p("Ruth", "Gray")], date: "2001", publisher: "Penguin", edition: "1" };

const entry = (source, style) => show(bibliography([source], style)[0].runs);
const cases = {
  apa: [
    [journal, "Kucsko, G., Maurer, P. C., & Yao, N. Y. (2013). Nanometre-scale thermometry in a living cell. _Nature_, _500_(7460), 54–58. https://doi.org/10.1038/nature12373"],
    [book, "Norman, D. (2013). _The design of everyday things: Revised and expanded_ (2nd ed.). Basic Books."],
    [chapter, "Lopez, A.-M., & Hill, B. (2019). Why do we sleep? In C. Diaz & E. Fox (Eds.), _Handbook of rest_ (3rd ed., pp. 10–22). Academic Press."],
    [site, "Centers for Disease Control and Prevention. (2024, February 16). _About handwashing_. https://www.cdc.gov/clean-hands/about/"],
    [undated, "_Snow safety_. (n.d.). Ski Utah. Retrieved December 24, 2026, from https://example.com/snow"],
    [news, "Reed, J. (2020, May 4). City adds “quiet” parks. _The Denver Post_. https://example.com/parks"],
    [video, "Practical Engineering. (2021, September 7). _How bridges work_ [Video]. YouTube. https://www.youtube.com/watch?v=abc"],
    [thesis, "Park, K. (2018). _Rivers in winter_ [PhD dissertation, University of Utah]."],
    [edited, "Gray, R. (Ed.). (2001). _Essays on light_. Penguin."]],
  mla: [
    [journal, "Kucsko, Georg, et al. “Nanometre-scale Thermometry in a Living Cell.” _Nature_, vol. 500, no. 7460, Aug. 2013, pp. 54–58, https://doi.org/10.1038/nature12373."],
    [book, "Norman, Don. _The Design of Everyday Things: Revised and Expanded_. 2nd ed., Basic Books, 2013."],
    [chapter, "Lopez, Ana-Maria, and Ben Hill. “Why Do We Sleep?” _Handbook of Rest_, edited by Carla Diaz and Evan Fox, 3rd ed., Academic Press, 2019, pp. 10–22."],
    [site, "Centers for Disease Control and Prevention. “About Handwashing.” _Centers for Disease Control and Prevention_, 16 Feb. 2024, www.cdc.gov/clean-hands/about/. Accessed 24 Dec. 2026."],
    [undated, "“Snow Safety.” _Ski Utah_, example.com/snow. Accessed 24 Dec. 2026."],
    [news, "Reed, Jo. “City Adds ‘Quiet’ Parks.” _The Denver Post_, 4 May 2020, example.com/parks."],
    [video, "Practical Engineering. “How Bridges Work.” _YouTube_, 7 Sept. 2021, www.youtube.com/watch?v=abc."],
    [thesis, "Park, Kim. _Rivers in Winter_. 2018. University of Utah, PhD dissertation."],
    [edited, "Gray, Ruth, editor. _Essays on Light_. Penguin, 2001."]],
  chicago: [
    [journal, "Kucsko, Georg, Peter C. Maurer, and Norman Y. Yao. 2013. “Nanometre-scale Thermometry in a Living Cell.” _Nature_ 500 (7460): 54–58. https://doi.org/10.1038/nature12373."],
    [book, "Norman, Don. 2013. _The Design of Everyday Things: Revised and Expanded_. 2nd ed. Basic Books."],
    [chapter, "Lopez, Ana-Maria, and Ben Hill. 2019. “Why Do We Sleep?” In _Handbook of Rest_, edited by Carla Diaz and Evan Fox. 3rd ed. Academic Press."],
    [site, "Centers for Disease Control and Prevention. 2024. “About Handwashing.” February 16. https://www.cdc.gov/clean-hands/about/."],
    [undated, "“Snow Safety.” n.d. Ski Utah. Accessed December 24, 2026. https://example.com/snow."],
    [news, "Reed, Jo. 2020. “City Adds ‘Quiet’ Parks.” _The Denver Post_, May 4. https://example.com/parks."],
    [video, "Practical Engineering. 2021. “How Bridges Work.” Posted September 7. YouTube. https://www.youtube.com/watch?v=abc."],
    [thesis, "Park, Kim. 2018. _Rivers in Winter_. PhD dissertation, University of Utah."],
    [edited, "Gray, Ruth, ed. 2001. _Essays on Light_. Penguin."]]
};
for (const [style, list] of Object.entries(cases)) for (const [source, expected] of list) assert.equal(entry(source, style), expected);

const all = [journal, book, chapter, site, undated, news, video, thesis, edited];
const cite = (ids, style, page) => show(inText(ids, style, all, page));
assert.equal(cite(["j"], "apa", "55"), "(Kucsko et al., 2013, p. 55)");
assert.equal(cite(["c"], "apa", "10-12"), "(Lopez & Hill, 2019, pp. 10–12)");
assert.equal(cite(["c"], "mla", "10"), "(Lopez and Hill 10)");
assert.equal(cite(["c"], "chicago", "10"), "(Lopez and Hill 2019, 10)");
assert.equal(cite(["u"], "apa"), "(_Snow safety_, n.d.)");
assert.equal(cite(["u"], "mla"), "(“Snow Safety”)");
assert.equal(cite(["b", "j"], "apa"), "(Kucsko et al., 2013; Norman, 2013)");
assert.equal(cite(["b", "j"], "mla", "4"), "(Kucsko et al.; Norman)");

// Two works by one author in one year need letters, or titles in MLA.
const twin = { ...book, id: "b2", title: "Living with complexity" };
const pair = [book, twin];
assert.deepEqual(bibliography(pair, "apa").map(({ runs }) => /\((\d+\w?)\)/.exec(show(runs))[1]), ["2013a", "2013b"]);
assert.equal(show(inText(["b2"], "chicago", pair)), "(Norman 2013b)".replace("b)", bibliography(pair, "chicago")[1].id === "b2" ? "b)" : "a)"));
assert.equal(show(inText(["b2"], "mla", pair, "9")), "(Norman, _Living with Complexity_ 9)");
assert.ok(show(bibliography(pair, "mla")[1].runs).startsWith("---. _"));
// Edited books and books by the same person are not merged under the dashes.
assert.ok(show(bibliography([edited, { ...edited, id: "x", editors: [], authors: edited.editors }], "mla")[1].runs).startsWith("Gray, Ruth"));

const many = count => ({ ...book, authors: Array.from({ length: count }, (_, i) => p("A", "N" + String(i).padStart(2, "0"))) });
assert.ok(entry(many(21), "apa").includes("N18, A., . . . N20, A. (2013)"));
assert.ok(entry(many(20), "apa").includes("N18, A., & N19, A. (2013)"));
assert.ok(entry(many(7), "chicago").startsWith("N00, A, A N01, A N02, et al. 2013."));
assert.ok(entry({ ...book, title: "¿Qué es la vida?", language: "es" }, "mla").includes("_¿Qué es la vida?_ 2nd ed."));
assert.equal(doiOf("doi:10.1000/xyz123."), "10.1000/xyz123");
assert.equal(entry({ id: "z", type: "nonsense" }, "apa"), "_Untitled_. (n.d.).");
console.log("Passed: APA, MLA and Chicago entries, citations in the text, order and look-alike sources.");
