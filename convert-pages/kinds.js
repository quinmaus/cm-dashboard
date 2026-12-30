// What each file is, and what it can become.
export const KINDS = {
  picture: { title: "Pictures", one: "picture", many: "pictures", to: { jpg: "JPG", png: "PNG", webp: "WebP", pdf: "PDF" }, first: "jpg", types: /\.(jpe?g|jfif|png|webp|gif|svg|bmp|avif|ico|hei[cf]|tiff?)$/i, mime: /^image\// },
  sound: { title: "Sound", one: "sound", many: "sounds", to: { mp3: "MP3", wav: "WAV", m4a: "M4A", ogg: "OGG", flac: "FLAC" }, first: "mp3", types: /\.(mp3|wav|m4a|aac|og[ga]|opus|flac|weba|aiff?|mp4|m4v|mov|webm|mkv|ts)$/i, mime: /^(audio|video)\// },
  document: { title: "Documents", one: "document", many: "documents", to: { pdf: "PDF", docx: "Word", txt: "Text", html: "Web page" }, first: "pdf", types: /\.(docx|md|markdown|txt|text|html?)$/i, mime: /^text\/(plain|markdown|html)$/ },
  table: { title: "Spreadsheets", one: "spreadsheet", many: "spreadsheets", to: { xlsx: "Excel", csv: "CSV", pdf: "PDF" }, first: "csv", types: /\.(xlsx|xlsm|xlsb|xls|ods|csv|tsv)$/i, mime: /^text\/csv$/ },
  pdf: { title: "PDFs", one: "PDF", many: "PDFs", to: { jpg: "JPG pictures", png: "PNG pictures", txt: "Text" }, first: "jpg", types: /\.pdf$/i, mime: /^application\/pdf$/ }
};
export const accept = Object.keys(KINDS).map(kind => ({ picture: "image/*,.heic,.heif", sound: "audio/*,video/*,.mp3,.wav,.m4a,.ogg,.opus,.flac,.mkv", document: ".docx,.md,.markdown,.txt,.html,.htm", table: ".xlsx,.xlsm,.xlsb,.xls,.ods,.csv,.tsv", pdf: ".pdf" })[kind]).join(",");
export const ending = name => (name.match(/\.([a-z0-9]{1,8})$/i)?.[1] || "").toLowerCase();
export const bare = name => name.replace(/\.[a-z0-9]{1,8}$/i, "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").trim().slice(0, 120) || "File";
export const kindOf = file => Object.keys(KINDS).find(kind => KINDS[kind].types.test(file.name)) || Object.keys(KINDS).find(kind => KINDS[kind].mime.test(file.type));
// The type a file already is, by the names above.
export const typeOf = file => { const end = ending(file.name); return { jpeg: "jpg", jfif: "jpg", markdown: "md", text: "txt", htm: "html", oga: "ogg", opus: "ogg" }[end] || end; };
const elsewhere = { doc: "Open it in Word and save it as .docx first.", rtf: "Open it in Word and save it as .docx first.", odt: "Save it as .docx first.", pages: "In Pages, choose Export and Word first.", numbers: "In Numbers, choose Export and Excel first.", key: "In Keynote, choose Export and PDF first.",
  ppt: "Save it as a PDF in PowerPoint or Presentation first.", pptx: "Save it as a PDF in PowerPoint or Presentation first.", zip: "Open the zip first, then add the files inside.", gdoc: "Download it from Google Drive as Word first.", gsheet: "Download it from Google Drive as Excel first." };
export const whyNot = file => elsewhere[ending(file.name)] || "File converter doesn’t work with this type.";
