// Classic script so the page works under file:// without a module loader.
const jpegTime = (() => {
  const limit = 512 * 1024;
  const tags = [0x9003, 0x9004, 0x0132]; // Original, digitized, modified.

  function supports(file) {
    return !file.type || /^image\/(?:p?jpe?g|jfif)$/i.test(file.type);
  }

  // Keep the wall-clock components. Parsing this as a local Date could change
  // a camera time that falls in a DST gap on the viewer's computer.
  function cameraTime(text) {
    const parts = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(text);
    if (!parts) return null;
    const [, year, month, day, hour, minute, second] = parts.map(Number);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (!year || !month || month > 12 || !day || day > days[month - 1] ||
        hour > 23 || minute > 59 || second > 59) return null;
    return parts.slice(1, 4).join("-") + "T" + parts.slice(4).join(":");
  }

  // Offsets are relative to this TIFF header and must stay in this APP1
  // segment. Follow only the Exif IFD pointer, never GPS or thumbnail IFDs.
  function readTiff(view, times) {
    if (view.byteLength < 8) return false;
    const order = view.getUint16(0);
    if (order !== 0x4949 && order !== 0x4d4d) return false;
    const little = order === 0x4949;
    const u16 = offset => view.getUint16(offset, little);
    const u32 = offset => view.getUint32(offset, little);
    if (u16(2) !== 42) return false;
    const root = u32(4);
    let exif;
    let valid = true;
    function directory(offset, isRoot) {
      if (offset < 8 || offset + 2 > view.byteLength) return false;
      const count = u16(offset);
      if (offset + 2 + count * 12 > view.byteLength) return false;
      for (let i = 0; i < count; i++) {
        const entry = offset + 2 + i * 12;
        const tag = u16(entry);
        if (isRoot && tag === 0x8769) {
          if (u16(entry + 2) === 4 && u32(entry + 4) === 1) exif = u32(entry + 8);
          else valid = false;
          continue;
        }
        if (!tags.includes(tag) || times.has(tag)) continue;
        const length = u32(entry + 4);
        const start = u32(entry + 8);
        if (u16(entry + 2) !== 2 || (length !== 19 && length !== 20) ||
            start < 8 || start + length > view.byteLength ||
            (length === 20 && view.getUint8(start + 19) !== 0)) {
          valid = false;
          continue;
        }
        const bytes = new Uint8Array(view.buffer, view.byteOffset + start, 19);
        const value = cameraTime(String.fromCharCode(...bytes));
        if (value) times.set(tag, value);
        else valid = false;
      }
      return true;
    }
    if (!directory(root, true)) return false;
    if (exif !== undefined && (exif === root || !directory(exif, false))) return false;
    return valid;
  }

  async function read(file) {
    if (!supports(file)) return {status: "not-jpeg"};
    const buffer = await file.slice(0, limit).arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return {status: "not-jpeg"};
    const times = new Map();
    let malformed = false;
    let ended = false;
    let pos = 2;
    while (pos < bytes.length) {
      if (bytes[pos] !== 0xff) {
        malformed = true;
        break;
      }
      while (bytes[pos] === 0xff) pos++;
      const marker = bytes[pos++];
      if (marker === 0xda || marker === 0xd9) { // Stop before compressed pixels.
        ended = true;
        break;
      }
      if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (pos + 2 > bytes.length) break;
      const length = bytes[pos] * 256 + bytes[pos + 1];
      if (length < 2 || marker === 0 || marker === 0xd8) {
        malformed = true;
        break;
      }
      const end = pos + length;
      if (end > bytes.length) break;
      const start = pos + 2;
      if (marker === 0xe1 && length >= 8 &&
          String.fromCharCode(...bytes.subarray(start, start + 6)) === "Exif\0\0") {
        if (!readTiff(new DataView(buffer, start + 6, length - 8), times)) malformed = true;
        if (times.has(tags[0])) break;
      }
      pos = end;
    }
    const tag = tags.find(id => times.has(id));
    if (tag !== undefined) return {status: "ok", tag, value: times.get(tag)};
    if (!ended && !malformed && file.size > limit) return {status: "limit"};
    return {status: malformed || !ended ? "invalid" : "missing"};
  }

  return {supports, read};
})();

if (typeof module !== "undefined") module.exports = jpegTime;
