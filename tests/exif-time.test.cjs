const {test} = require("node:test");
const assert = require("node:assert/strict");
const {read} = require("../src/exif-time.js");
const {exif, jpeg, segment} = require("./jpeg-fixture.cjs");

const original = "2024:02:29 23:01:02";
const digitized = "2023:05:02 19:00:07";
const modified = "2025:07:01 00:01:00";
const parse = bytes => read(new Blob([bytes], {type: "image/jpeg"}));
const expected = {status: "ok", tag: 0x9003, value: "2024-02-29T23:01:02"};

for (const little of [true, false]) {
  test("DateTimeOriginal has priority, " + (little ? "little" : "big") + " endian", async () => {
    const data = jpeg(segment(0xe0, Buffer.alloc(5)), segment(0xe1, Buffer.from("xmp")),
      exif({original, digitized, modified, little}));
    assert.deepEqual(await parse(data), expected);
  });
}

test("searches other EXIF segments before falling back", async () => {
  assert.deepEqual(await parse(jpeg(exif({modified}), exif({original}))), expected);
  assert.deepEqual(await parse(jpeg(exif({modified, digitized}))), {
    status: "ok", tag: 0x9004, value: "2023-05-02T19:00:07",
  });
  assert.deepEqual(await parse(jpeg(exif({modified}))), {
    status: "ok", tag: 0x0132, value: "2025-07-01T00:01:00",
  });
});

test("camera wall time is preserved even during a daylight saving gap", async () => {
  const result = await parse(jpeg(exif({original: "2024:03:10 02:30:00"})));
  assert.equal(result.value, "2024-03-10T02:30:00");
});

test("impossible days, years, hours and non-ASCII dates are rejected", async () => {
  for (const value of ["1900:02:29 05:00:00", "2024:04:31 00:00:00", "2024:00:01 12:01:00",
    "2024:01:01 24:00:00", "0000:01:01 00:00:00", "2024:02:29 10:60:99", "é024:02:29 08:01:00"]) {
    assert.equal((await parse(jpeg(exif({original: value})))).status, "invalid", value);
  }
});

test("missing, non-JPEG and data after start-of-scan are ignored", async () => {
  assert.equal((await parse(jpeg(exif()))).status, "missing");
  assert.equal((await parse(jpeg(Buffer.from([255, 218]), exif({original})))).status, "missing");
  assert.equal((await read({type: "image/png", slice: () => assert.fail("unexpected read")})).status, "not-jpeg");
  assert.equal((await parse(Buffer.from("invalid"))).status, "not-jpeg");
});

test("GPS and camera model entries are ignored even if they point to valid dates", async () => {
  for (const tag of [0x8825, 0x0110]) {
    const data = jpeg(exif({original, edit: ({u16}) => u16(10, tag)}));
    assert.equal((await parse(data)).status, "missing");
  }
});

test("invalid pointers and counts cannot follow data into adjacent segments", async () => {
  for (const edit of [
    ({u16}) => u16(2, 40),
    ({u32}) => u32(4, 0xffffffff),
    ({u32}) => u32(18, 8),
    ({u16}) => u16(64, 65535),
    ({u32}) => u32(70, 0xffffffff),
    ({u32}) => u32(74, 260),
    ({u16}) => u16(68, 7),
  ]) {
    const data = jpeg(exif({original, edit}), segment(0xe2, Buffer.from(original + "\0")));
    assert.equal((await parse(data)).status, "invalid");
  }
});

test("truncated markers and all partial EXIF segments fail safely", async () => {
  const data = jpeg(exif({original}));
  for (let end = 2; end < data.length - 2; end++) {
    assert.equal((await parse(data.subarray(0, end))).status, "invalid");
  }
  assert.equal((await parse(jpeg(Buffer.from([255, 225, 0, 1])))).status, "invalid");
});

test("at most 512 KiB are requested from a large JPEG", async () => {
  const block = segment(0xe2, Buffer.alloc(65530));
  const data = jpeg(...Array(9).fill(block), exif({original}));
  let requested = 0;
  const result = await read({type: "", size: data.length, slice(start, end) {
    requested += end - start;
    return new Blob([data.subarray(start, end)]);
  }});
  assert.equal(result.status, "limit");
  assert.equal(requested, 512 * 1024);
});
