/** Static crops become 128px PNGs; animation originals are copied into managed assets. Source files stay read-only. */
export const iconImportLimit = 15 * 1024 * 1024;
export const iconPixelsLimit = 16_000_000;
export const iconSize = 128;
export type Crop = { x: number; y: number; zoom: number };
export type IconMedia = {
  source: HTMLImageElement | HTMLVideoElement;
  width: number;
  height: number;
  file: File;
  animated: boolean;
  url: string;
  dispose: () => void;
};
export function cropBounds(width: number, height: number, crop: Crop) {
  const zoom = Math.max(1, Math.min(8, Number.isFinite(crop.zoom) ? crop.zoom : 1));
  const size = Math.min(width, height) / zoom;
  const x = Math.max(size / 2, Math.min(width - size / 2, Number.isFinite(crop.x) ? crop.x : width / 2));
  const y = Math.max(size / 2, Math.min(height - size / 2, Number.isFinite(crop.y) ? crop.y : height / 2));
  return { x, y, zoom, size, left: x - size / 2, top: y - size / 2 };
}
function dimensions(width: number, height: number) {
  if (!(width > 0 && height > 0) || width > 8192 || height > 8192 || width * height > iconPixelsLimit)
    throw new Error("图片尺寸超过限制：最长边 8192px，总像素不超过 1600 万。");
}
/** Resolve a standalone SVG viewport before decoding. Percentages have no
 * intrinsic size outside an embedding viewport, so use its viewBox ratio.
 * Font/viewport-relative lengths need external context and are rejected. */
export function svgDimensions(widthValue: string | null, heightValue: string | null, viewBoxValue: string | null) {
  const invalid = () => new Error("SVG 尺寸无效：请使用 px、in、cm、mm、q、pt、pc，或提供有效 viewBox；不支持字体和视口相对单位。");
  const units: Record<string, number> = { "": 1, px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, pt: 96 / 72, pc: 16 };
  const length = (value: string | null) => {
    if (value === null || value.trim() === "auto") return undefined;
    const match = /^\s*([+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(px|in|cm|mm|q|pt|pc|%)?\s*$/i.exec(value);
    if (!match) throw invalid();
    const number = Number(match[1]), unit = (match[2] ?? "").toLowerCase();
    if (!Number.isFinite(number) || number <= 0) throw invalid();
    return unit === "%" ? undefined : number * units[unit];
  };
  const box = viewBoxValue === null ? undefined : viewBoxValue.trim().split(/[\s,]+/).map(Number);
  if (box && (box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0)) throw invalid();
  let width = length(widthValue), height = length(heightValue);
  if (box) {
    if (width === undefined && height === undefined) { width = box[2]; height = box[3]; }
    else if (width === undefined) width = height! * box[2] / box[3];
    else if (height === undefined) height = width * box[3] / box[2];
  }
  width ??= 300; height ??= 150;
  dimensions(width, height);
  return { width, height };
}
/** Inspect raster headers before allocating a decoded image. */
export function rasterDimensions(bytes: Uint8Array, type: "png" | "jpeg") {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (type === "png" && bytes.length >= 24 && [137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v)) {
    const width = data.getUint32(16), height = data.getUint32(20);
    dimensions(width, height); return { width, height };
  }
  if (type === "jpeg" && bytes[0] === 255 && bytes[1] === 216) {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 255) break;
      while (bytes[offset] === 255) offset++;
      if (offset + 3 > bytes.length) break;
      const marker = bytes[offset++];
      if (marker === 217 || marker === 218) break;
      const length = data.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker) && length >= 7) {
        const height = data.getUint16(offset + 3), width = data.getUint16(offset + 5);
        dimensions(width, height); return { width, height };
      }
      offset += length;
    }
  }
  throw new Error("无法读取图片，请选择有效的 PNG、JPG 或 SVG 文件。");
}
function waitFor(target: HTMLElement, event: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timer); target.removeEventListener(event, ready); target.removeEventListener("error", failed); signal.removeEventListener("abort", aborted);
      if (error) reject(error); else resolve();
    };
    const ready = () => finish(), failed = () => finish(new Error("无法解码文件，或当前系统不支持此格式。"));
    const aborted = () => finish(new DOMException("Aborted", "AbortError"));
    const timer = setTimeout(() => finish(new Error("读取图片或视频超时，请重试或选择其他文件。")), 15000);
    target.addEventListener(event, ready, { once: true }); target.addEventListener("error", failed, { once: true }); signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) aborted();
  });
}
export async function loadIconMedia(file: File, signal: AbortSignal): Promise<IconMedia> {
  if (!file.size || file.size > iconImportLimit) throw new Error("请选择非空文件，单个文件不能超过 15MB。");
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (!["png", "jpg", "jpeg", "svg", "gif", "webm"].includes(ext ?? "")) throw new Error("支持 PNG、JPG、SVG、GIF 和 WebM。");
  let blob: Blob = file;
  if (ext === "png" || ext === "jpg" || ext === "jpeg") {
    rasterDimensions(new Uint8Array(await file.arrayBuffer()), ext === "png" ? "png" : "jpeg");
    blob = new Blob([file], { type: ext === "png" ? "image/png" : "image/jpeg" });
  } else if (ext === "gif") {
    const b = new Uint8Array(await file.arrayBuffer());
    if (b.length < 13 || !["GIF87a", "GIF89a"].includes(new TextDecoder().decode(b.slice(0,6)))) throw new Error("请选择有效的 GIF 图片。");
    dimensions(b[6] + 256*b[7], b[8] + 256*b[9]);
    if (b[6] + 256*b[7] > 512 || b[8] + 256*b[9] > 512) throw new Error("动态图最长边不能超过 512px。");
    blob = new Blob([file], { type: "image/gif" });
  } else if (ext === "svg") {
    const doc = new DOMParser().parseFromString(await file.text(), "image/svg+xml"), root = doc.documentElement;
    if (doc.querySelector("parsererror") || root.localName !== "svg" || doc.doctype || doc.querySelector("foreignObject"))
      throw new Error("SVG 无效或包含不支持的文档内容，请使用独立 SVG 图片。");
    const { width, height } = svgDimensions(root.getAttribute("width"), root.getAttribute("height"), root.getAttribute("viewBox"));
    root.setAttribute("xmlns", "http://www.w3.org/2000/svg"); root.setAttribute("width", String(width)); root.setAttribute("height", String(height));
    // Render only as an isolated image, never insert user SVG into the document.
    blob = new Blob([new XMLSerializer().serializeToString(root)], { type: "image/svg+xml" });
  }
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const source = ext === "webm" ? document.createElement("video") : new Image();
  const dispose = () => {
    if (source instanceof HTMLVideoElement) { source.pause(); source.removeAttribute("src"); source.load(); }
    else source.src = "";
    URL.revokeObjectURL(url);
  };
  try {
    if (source instanceof HTMLVideoElement) {
      if (!source.canPlayType("video/webm")) throw new Error("当前系统不支持 WebM，请改用 PNG、JPG 或 SVG。");
      source.muted = true; source.playsInline = true; source.preload = "auto";
      const metadata = waitFor(source, "loadedmetadata", signal); source.src = url; source.load(); await metadata;
      dimensions(source.videoWidth, source.videoHeight);
      if (Math.max(source.videoWidth, source.videoHeight)>512 || !Number.isFinite(source.duration) || source.duration>30) throw new Error("WebM 最长边不能超过 512px，时长不能超过 30 秒。");
      if (source.readyState < 2) await waitFor(source, "loadeddata", signal);
      return { source, file, animated: true, url, width: source.videoWidth, height: source.videoHeight, dispose };
    }
    const ready = waitFor(source, "load", signal); source.src = url; await ready;
    dimensions(source.naturalWidth, source.naturalHeight);
    return { source, file, animated: ext === "gif", url, width: source.naturalWidth, height: source.naturalHeight, dispose };
  } catch (error) { dispose(); throw error; }
}
export function drawIcon(canvas: HTMLCanvasElement, media: IconMedia, crop: Crop) {
  const ctx = canvas.getContext("2d"); if (!ctx) throw new Error("无法创建图片预览。");
  const bounds = cropBounds(media.width, media.height, crop);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.drawImage(media.source, bounds.left, bounds.top, bounds.size, bounds.size, 0, 0, canvas.width, canvas.height);
}
export function exportIcon(media: IconMedia, crop: Crop) {
  const canvas = document.createElement("canvas"); canvas.width = canvas.height = iconSize;
  drawIcon(canvas, media, crop);
  const data = canvas.toDataURL("image/png");
  if (!data.startsWith("data:image/png;base64,") || data.length > 100000) throw new Error("无法生成图标，请尝试其他图片。");
  return data;
}

export function exportPoster(media: IconMedia, fit: "contain" | "cover" | "fill") {
  const c = document.createElement("canvas"); c.width = c.height = iconSize;
  const ctx = c.getContext("2d"); if (!ctx) throw new Error("无法生成图标，请尝试其他图片。");
  const scale = fit === "cover" ? Math.max(iconSize/media.width,iconSize/media.height) : Math.min(iconSize/media.width,iconSize/media.height);
  const w = fit === "fill" ? iconSize : media.width*scale, h = fit === "fill" ? iconSize : media.height*scale;
  ctx.drawImage(media.source,(iconSize-w)/2,(iconSize-h)/2,w,h);
  return c.toDataURL("image/png");
}
