// Optional integration test. Requires Playwright and Chromium or Chrome.
import assert from "node:assert/strict";
import {chromium} from "playwright";
import fixtures from "./jpeg-fixture.cjs";
const {exif, segment} = fixtures;
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || undefined,
  headless: true,
  args: ["--disable-background-networking", "--disable-gpu"],
});

try {
  const page = await browser.newPage({
    locale: "zh-CN", timezoneId: "America/New_York", offline: true,
    viewport: {width: 320, height: 706},
  });
  page.setDefaultTimeout(5500);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (/^https?:/.test(request.url())) errors.push(request.url());
  });
  await page.addInitScript(() => {
    window.marks = [];
    window.reads = 0;
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(label, ...args) {
      marks.push({label, align: this.textAlign, baseline: this.textBaseline, color: this.fillStyle});
      return fillText.call(this, label, ...args);
    };
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function() {
      reads++;
      const result = await read.call(this);
      if (window.delayHeader) await new Promise(resolve => window.resumeHeader = resolve);
      if (window.failHeader) throw new Error("synthetic read failure");
      return result;
    };
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = async function() {
      await decode.call(this);
      if (this.naturalWidth === 345) await new Promise(resolve => window.resumeImage = resolve);
    };
    const bytes = text => Uint8Array.from(atob(text), char => char.charCodeAt(0));
    window.loadPhoto = ({name, header, width = 1850, type = "image/jpeg", drop = false}) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = 500;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#284775";
      ctx.fillRect(0, 0, width, 500);
      const jpeg = bytes(canvas.toDataURL("image/jpeg").split(",")[1]);
      const file = new File([jpeg.slice(0, 2), bytes(header), jpeg.slice(2)], name, {
        type, lastModified: Date.parse("2020-07-12T02:30:17Z"),
      });
      const dt = new DataTransfer();
      dt.items.add(file);
      if (drop) {
        document.getElementById("photoContainer").dispatchEvent(new DragEvent("drop", {dataTransfer: dt}));
      } else {
        const input = document.getElementById("upload");
        input.files = dt.files;
        input.dispatchEvent(new Event("change"));
      }
    };
    window.matchesPreview = async encoded => {
      const img = await createImageBitmap(new Blob([bytes(encoded)], {type: "image/png"}));
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const pixels = ctx.getImageData(0, 0, img.width, img.height).data;
      const shown = document.getElementById("canvas").getContext("2d")
        .getImageData(0, 0, img.width, img.height).data;
      img.close();
      return pixels.every((value, i) => value === shown[i]);
    };
  });
  await page.goto(new URL("../index.html", import.meta.url).href);
  const input = page.locator("#timestamp");
  const click = id => page.click("#" + id);
  const hint = () => page.textContent("#timeHint");
  const label = () => page.evaluate(() => marks.at(-1).label);
  const load = (name, header = Buffer.alloc(0), options = {}) => page.evaluate(
    data => loadPhoto(data), {name, header: header.toString("base64"), ...options});
  const ready = () => page.locator("#download:enabled").waitFor();
  const original = "2024:03:10 02:30:00";
  const source = exif({original, modified: "2025:07:11 11:12:13", little: false});
  const fileTime = "2020-07-11T22:30:17";
  const manual = "2024-02-29T23:59:14";
  assert(await page.isDisabled("#exifTime"));
  await load("old.jpg", source, {width: 345});
  await page.waitForFunction(() => !!window.resumeImage);
  await load("fresh.jpg", source, {drop: true});
  await ready();
  await page.evaluate(() => resumeImage());
  assert.match(await page.textContent("#status"), /fresh\.jpg/);
  assert.equal(await input.inputValue(), fileTime);
  assert.equal(await page.evaluate(() => reads), 0);
  await input.fill(manual);
  await page.locator("#exifTime").focus();
  await page.keyboard.press("Enter");
  await ready();
  assert.equal(await label(), "2024-03-10 02:30:00");
  assert.match(await hint(), /不换算时区/);
  await click("fileTime");
  assert.equal(await input.inputValue(), fileTime);
  await click("manualTime");
  assert.equal(await input.inputValue(), manual);
  await input.fill("");
  assert(await page.isDisabled("#download"));
  await click("manualTime");
  assert.equal(await input.inputValue(), manual);
  await click("exifTime");
  await ready();
  await page.locator("#colorSelect").evaluate(input => {
    input.value = "#ffee00";
    input.dispatchEvent(new Event("input"));
  });
  for (const align of ["left", "right"]) for (const baseline of ["top", "bottom"]) {
    await page.selectOption("#positionSelect", baseline + "-" + align);
    assert.deepEqual(await page.evaluate(() => marks.at(-1)),
      {label: "2024-03-10 02:30:00", align, baseline, color: "#ffee00"});
  }
  for (const width of [320, 340, 390, 768, 1200]) {
    await page.setViewportSize({width, height: 706});
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll(".time-buttons button")].every(button =>
        button.getBoundingClientRect().right <= innerWidth && button.scrollWidth <= button.clientWidth)),
      "overflow at " + width);
    if (width === 320) {
      assert(await page.evaluate(() => document.querySelector("#exifTime").getBoundingClientRect().bottom <
        document.querySelector("#fontSelect").getBoundingClientRect().top));
    }
  }
  const [download] = await Promise.all([page.waitForEvent("download"), click("download")]);
  assert.equal(download.suggestedFilename(), "fresh-水印.png");
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  const png = Buffer.concat(chunks);
  assert.equal(png.readUInt32BE(16), 1850);
  assert.equal(png.readUInt32BE(20), 500);
  assert(await page.evaluate(encoded => matchesPreview(encoded), png.toString("base64")));
  await download.delete();

  await load("fallback.jpg", exif({digitized: "2021:07:04 23:01:02"}));
  await ready();
  assert(await page.isDisabled("#manualTime"));
  await click("exifTime");
  await ready();
  assert.match(await hint(), /数字化时间/);
  assert.equal(await page.textContent("#exifTime"), "数字化时间");
  assert.equal(await label(), "2021-07-04 23:01:02");
  await load("modified.jpg", exif({modified: "2020:06:07 12:01:02"}));
  await ready();
  assert.equal(await page.textContent("#exifTime"), "拍摄时间");
  await click("exifTime");
  await ready();
  assert.match(await hint(), /编辑时间/);
  assert.equal(await label(), "2020-06-07 12:01:02");
  await click("fileTime");
  assert.equal(await input.inputValue(), fileTime);
  const large = Buffer.concat(Array(9).fill(segment(0xe2, Buffer.alloc(65530))));
  for (const [header, reason] of [
    [Buffer.alloc(0), /没有可用/], [exif({original: "2023:02:29 10:20:30"}), /日期无效/],
    [large, /512 KiB/],
  ]) {
    await load("other.jpg", header);
    await ready();
    await input.fill(manual);
    await click("exifTime");
    await ready();
    assert.match(await hint(), reason);
    assert.equal(await input.inputValue(), manual);
  }
  // The bytes remain synthetic JPEG. A non-JPEG MIME type must disable EXIF.
  await load("other.png", source, {type: "image/png"});
  await ready();
  assert(await page.isDisabled("#exifTime"));
  assert.match(await hint(), /仅 JPEG/);
  await load("recover.jpg", source);
  await ready();
  await page.evaluate(() => window.failHeader = true);
  await click("exifTime");
  await ready();
  assert.match(await hint(), /读取失败/);
  assert.equal(await input.inputValue(), fileTime);
  await page.evaluate(() => window.failHeader = false);

  for (const action of ["edit", "reset", "replace", "clear"]) {
    await page.evaluate(() => {window.resumeHeader = null; window.delayHeader = true;});
    await click("exifTime");
    await page.waitForFunction(() => !!window.resumeHeader);
    assert(await page.isDisabled("#download"));
    if (action === "edit") await input.fill(manual);
    if (action === "reset") await click("fileTime");
    if (action === "replace") { await load("replacement.jpg"); await ready(); }
    if (action === "clear") await click("clear");
    await page.evaluate(async () => {
      window.delayHeader = false;
      resumeHeader();
      await new Promise(requestAnimationFrame);
    });
    assert.equal(await input.inputValue(), {edit: manual, reset: fileTime, replace: fileTime, clear: ""}[action]);
  }
  assert(await page.isHidden("#canvas"));
  assert(await page.isDisabled("#download"));
  await page.setInputFiles("#upload", {name: "corrupt.jpg", mimeType: "image/jpeg",
    buffer: Buffer.from([255, 216, 255, 217])});
  await page.getByText(/无法读取/).waitFor();
  assert(await page.isDisabled("#download"));
  assert.deepEqual(errors, []);
  console.log("Offline JPEG time, fallback, recovery, delayed reads, five widths and full-size PNG pixels OK");
} finally {
  await browser.close();
}
