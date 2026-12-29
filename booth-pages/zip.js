// Puts files in one .zip. Photos are already compressed, so they go in as they are.
const table = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1;
  return value;
});
function crc(bytes) {
  let sum = -1;
  for (const byte of bytes) sum = table[(sum ^ byte) & 255] ^ sum >>> 8;
  return ~sum >>> 0;
}

export async function zip(files) {
  const parts = [], index = [];
  let at = 0;
  for (const { name, blob, date } of files) {
    const bytes = new Uint8Array(await blob.arrayBuffer()), title = new TextEncoder().encode(name), sum = crc(bytes);
    const time = date.getHours() << 11 | date.getMinutes() << 5 | date.getSeconds() >> 1;
    const day = date.getFullYear() - 1980 << 9 | date.getMonth() + 1 << 5 | date.getDate();
    // The same details go before each file and again in the list at the end.
    const head = (size, start, write) => {
      const view = new DataView(new ArrayBuffer(size));
      // 0x800 says that names are in UTF-8.
      [[20, 2], [0x800, 2], [0, 2], [time, 2], [day, 2], [sum, 4], [bytes.length, 4], [bytes.length, 4], [title.length, 2]]
        .reduce((place, [value, length]) => { length === 2 ? view.setUint16(place, value, true) : view.setUint32(place, value, true); return place + length; }, start);
      write(view);
      return view;
    };
    parts.push(head(30, 4, view => view.setUint32(0, 0x04034b50, true)), title, bytes);
    const start = at;
    index.push(head(46, 6, view => { view.setUint32(0, 0x02014b50, true); view.setUint16(4, 20, true); view.setUint32(42, start, true); }), title);
    at += 30 + title.length + bytes.length;
  }
  const size = index.reduce((sum, part) => sum + part.byteLength, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, at, true);
  return new Blob([...parts, ...index, end], { type: "application/zip" });
}
