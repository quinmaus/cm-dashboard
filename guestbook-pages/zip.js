// Puts files into one ZIP without compressing them, because recordings and pictures are compressed already.
const table = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});
function checksum(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = table[(value ^ byte) & 255] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

// `files` is a list of { name, blob, at }, where `at` is when the file was made.
export async function zip(files) {
  const parts = [], list = [];
  let offset = 0;
  for (const { name, blob, at } of files) {
    const bytes = new Uint8Array(await blob.arrayBuffer()), title = new TextEncoder().encode(name), date = new Date(at);
    // The fields that both the file's own header and the list at the end hold. 0x800 marks the name as UTF-8.
    const shared = new DataView(new ArrayBuffer(26));
    [20, 0x800, 0, date.getHours() << 11 | date.getMinutes() << 5 | date.getSeconds() >> 1,
      Math.max(0, date.getFullYear() - 1980) << 9 | date.getMonth() + 1 << 5 | date.getDate()].forEach((value, index) => shared.setUint16(index * 2, value, true));
    [checksum(bytes), bytes.length, bytes.length].forEach((value, index) => shared.setUint32(10 + index * 4, value, true));
    shared.setUint16(22, title.length, true);
    parts.push(Uint8Array.of(0x50, 0x4b, 3, 4), shared.buffer, title, bytes);
    const tail = new DataView(new ArrayBuffer(14));
    tail.setUint32(10, offset, true);
    list.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), shared.buffer, tail.buffer, title);
    offset += 30 + title.length + bytes.length;
  }
  const size = list.reduce((sum, part) => sum + part.byteLength, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...list, end.buffer], { type: "application/zip" });
}
