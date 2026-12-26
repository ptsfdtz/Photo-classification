// Build JPEG headers from scratch. In browser tests insert the same segments
// after the SOI of a canvas-generated JPEG to exercise the real decoder.
const segment = (marker, payload) => {
  const size = payload.length + 2;
  return Buffer.concat([Buffer.from([255, marker, size >> 8, size & 255]), payload]);
};

function exif({little = true, original, digitized, modified, edit} = {}) {
  const tiff = Buffer.alloc(256);
  const u16 = (at, value) => tiff[little ? "writeUInt16LE" : "writeUInt16BE"](value, at);
  const u32 = (at, value) => tiff[little ? "writeUInt32LE" : "writeUInt32BE"](value, at);
  tiff.write(little ? "II" : "MM", 0);
  u16(2, 42);
  u32(4, 8);
  let data = 128;
  function directory(at, entries) {
    const present = entries.filter(([, value]) => value !== undefined);
    u16(at, present.length);
    present.forEach(([tag, value], index) => {
      const start = at + 2 + index * 12;
      const pointer = typeof value === "number";
      u16(start, tag);
      u16(start + 2, pointer ? 4 : 2);
      u32(start + 4, pointer ? 1 : 20);
      u32(start + 8, pointer ? value : data);
      if (!pointer) {
        tiff.write(value, data, 19, "ascii");
        data += 20;
      }
    });
  }
  directory(8, [[0x8769, 64], [0x0132, modified]]);
  directory(64, [[0x9004, digitized], [0x9003, original]]);
  if (edit) edit({tiff, u16, u32});
  return segment(0xe1, Buffer.concat([Buffer.from("Exif\0\0"), tiff]));
}

function jpeg(...segments) {
  return Buffer.concat([Buffer.from([255, 216]), ...segments, Buffer.from([255, 217])]);
}

module.exports = {exif, jpeg, segment};
