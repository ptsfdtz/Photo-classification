const el = (id) => document.getElementById(id);
const upload = el("upload");
const canvas = el("canvas");
const ctx = canvas.getContext("2d");
const container = el("photoContainer");
const timestamp = el("timestamp");
const download = el("download");
const clear = el("clear");
const statusLine = el("status");
const fileTime = el("fileTime");
const exifTime = el("exifTime");
const manualTime = el("manualTime");
const timeHint = el("timeHint");
const defaultHint = timeHint.textContent;
const fontFallbacks = {
  "Nerko One": '"Comic Sans MS", cursive',
  Handjet: 'Consolas, monospace',
  "Permanent Marker": '"Segoe Print", cursive',
};
let photo = null;
let version = 0;
let loading = false;
let exporting = false;
let pendingTime = null;

function status(message, error = false) {
  statusLine.textContent = message;
  statusLine.classList.toggle("error", error);
}

function updateActions() {
  clear.disabled = !photo && !loading;
  timestamp.disabled = !photo || loading;
  download.disabled = !photo || loading || !!pendingTime || exporting || !timestamp.validity.valid || !timestamp.value;
  canvas.hidden = !photo;
  container.classList.toggle("has-photo", !!photo);
  el("placeholder").hidden = !!photo;
  const jpeg = photo && jpegTime.supports(photo.file);
  fileTime.disabled = loading || !photo?.modified;
  exifTime.disabled = loading || !jpeg || !!pendingTime;
  const label = photo?.source === "exifTime" ? photo.exifLabel : "拍摄时间";
  if (exifTime.textContent !== label) exifTime.textContent = label;
  manualTime.disabled = loading || !photo?.manual;
  for (const button of [fileTime, exifTime, manualTime]) {
    button.setAttribute("aria-pressed", String(photo?.source === button.id));
  }
  let hint = photo?.hint || defaultHint;
  if (photo && !jpeg) hint = (photo.hint || "文件时间按本机时区显示。") + "仅 JPEG 支持读取拍摄时间。";
  if (photo?.warning) hint = photo.warning;
  if (pendingTime) hint = "正在本地读取 JPEG 拍摄时间…";
  if (timeHint.textContent !== hint) timeHint.textContent = hint;
  timeHint.classList.toggle("error", !!photo?.warning && !pendingTime);
}

function localTime(value) {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return "";
  const two = (n) => String(n).padStart(2, "0");
  return [d.getFullYear(), two(d.getMonth() + 1), two(d.getDate())].join("-") +
    "T" + [two(d.getHours()), two(d.getMinutes()), two(d.getSeconds())].join(":");
}

function setTime(source, value, hint = "") {
  pendingTime = null;
  photo.source = source;
  photo.hint = hint;
  photo.warning = "";
  timestamp.value = value;
  draw();
}

async function useExif() {
  if (exifTime.disabled) return;
  const request = jpegTime.read(photo.file);
  pendingTime = request;
  updateActions();
  const result = await request.catch(() => ({status: "error"}));
  // Replacing or clearing the image, typing, or restoring a time cancels this request.
  if (request !== pendingTime) return;
  pendingTime = null;
  if (result.status !== "ok") {
    const messages = {
      "not-jpeg": "仅 JPEG 支持读取拍摄时间。",
      missing: "这张 JPEG 没有可用的 EXIF 时间。",
      invalid: "EXIF 数据损坏或日期无效。",
      limit: "JPEG 前 512 KiB 中没有完整的 EXIF 时间。",
      error: "读取失败，请重新选择文件。",
    };
    photo.warning = messages[result.status] + " 当前时间未改变，可手动填写。";
    updateActions();
    return;
  }
  const sources = {
    0x9003: ["拍摄时间", "已填入拍摄时间。"],
    0x9004: ["数字化时间", "未找到有效拍摄时间，已填入 EXIF 数字化时间。"],
    0x0132: ["EXIF 修改", "未找到有效拍摄时间，已填入 EXIF 修改时间，可能是编辑时间。"],
  };
  const [label, description] = sources[result.tag];
  photo.exifLabel = label;
  setTime("exifTime", result.value, description + "按相机时钟显示，不换算时区。");
}

// The preview and PNG share a single, full-resolution drawing surface.
// CSS scales only its display size, so placement stays fixed across resizes.
function draw() {
  updateActions();
  if (!photo) return;
  const {width, height} = canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(photo.image, 0, 0);
  if (!timestamp.value || !timestamp.validity.valid) {
    status("请补全水印时间后再下载。", true);
    return;
  }
  const label = timestamp.value.replace("T", " ") + (timestamp.value.length === 16 ? ":00" : "");
  const font = el("fontSelect").value;
  const face = '"' + font + '", ' + (fontFallbacks[font] || "sans-serif");
  const short = Math.min(width, height);
  const margin = short * 0.035;
  const size = short * 0.05;
  ctx.font = size + "px " + face;
  const available = width - 2 * margin;
  const scale = Math.min(1, available / Math.max(1, ctx.measureText(label).width));
  ctx.font = size * scale + "px " + face;
  ctx.fillStyle = el("colorSelect").value;
  const [vertical, horizontal] = el("positionSelect").value.split("-");
  ctx.textBaseline = vertical;
  ctx.textAlign = horizontal;
  ctx.fillText(label, horizontal === "left" ? margin : width - margin,
    vertical === "top" ? margin : height - margin, available);
  if (!loading) status(photo.file.name + " · " + width + " × " + height + " px");
}

async function processImage(file) {
  if (!file) return;
  const request = ++version;
  pendingTime = null;
  loading = true;
  exporting = false;
  updateActions();
  status("正在读取图片…");
  let url;
  try {
    if (file.type && !file.type.startsWith("image/")) throw new Error();
    const image = new Image();
    url = URL.createObjectURL(file);
    image.src = url;
    await image.decode();
    if (request !== version) return;
    const {naturalWidth: width, naturalHeight: height} = image;
    if (!width || !height) throw new Error();
    if (Math.max(width, height) > 16384 || width * height > 48000000) {
      status("图片过大，请选择不超过 4800 万像素、单边不超过 16384 像素的图片。", true);
      return;
    }
    canvas.width = width;
    canvas.height = height;
    photo = {file, image, modified: localTime(file.lastModified), manual: ""};
    loading = false;
    setTime("fileTime", photo.modified);
  } catch {
    if (request === version) status("无法读取这张图片，请尝试其他图片。", true);
  } finally {
    if (url) URL.revokeObjectURL(url);
    if (request === version) {
      loading = false;
      updateActions();
    }
  }
}

function save() {
  if (download.disabled) return;
  const request = version;
  exporting = true;
  updateActions();
  const complete = (blob) => {
    if (request !== version) return;
    exporting = false;
    updateActions();
    if (!blob) return status("导出失败，请尝试较小的图片。", true);
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = (photo.file.name.replace(/\.[^.]+$/, "") || "photo") + "-水印.png";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  try {
    canvas.toBlob(complete, "image/png");
  } catch {
    complete(null);
  }
}

container.onclick = () => upload.click();
upload.onchange = () => {
  const file = upload.files[0];
  upload.value = "";
  processImage(file);
};
container.ondragover = (event) => {
  event.preventDefault();
  container.classList.add("drag");
};
container.ondragleave = () => container.classList.remove("drag");
container.ondrop = (event) => {
  event.preventDefault();
  container.classList.remove("drag");
  processImage(event.dataTransfer.files[0]);
};
clear.onclick = () => {
  ++version;
  pendingTime = null;
  photo = null;
  loading = exporting = false;
  canvas.width = canvas.height = 1;
  timestamp.value = "";
  upload.value = "";
  status("尚未选择图片");
  updateActions();
};
fileTime.onclick = () => setTime("fileTime", photo.modified);
manualTime.onclick = () => setTime("manualTime", photo.manual, "已恢复这张照片上次手动填写的时间。");
exifTime.onclick = useExif;
timestamp.oninput = () => {
  if (!photo || loading) return;
  pendingTime = null;
  photo.warning = "";
  const valid = timestamp.value && timestamp.validity.valid;
  photo.source = valid ? "manualTime" : null;
  photo.hint = valid ? "正在使用手动填写的时间。" : "请补全时间，或选择其他时间来源。";
  if (valid) photo.manual = timestamp.value;
  draw();
};
el("colorSelect").oninput = draw;
el("fontSelect").onchange = el("positionSelect").onchange = draw;
document.fonts?.addEventListener("loadingdone", draw);
download.onclick = save;
updateActions();
