// Link-R World × Paper Roadbook 3D — 记忆照片脱敏与压缩
//
// 隐私铁律：上传进 3D 路书相册的照片必须先剥掉 EXIF / GPS / 设备信息。
// 做法：解码 → 画进 canvas → 重新编码（webp 优先，jpeg 兜底）。
// 重编码天然丢弃全部元数据（含 GPS），同时把长边压到 maxEdge、控制体积。
// 纯浏览器能力，不引三方库；测试注入 deps（scaleDims / pickMime 可纯函数验证）。

export interface SanitizedImage {
  /** 压缩后的 dataURL（webp 或 jpeg） */
  dataUrl: string;
  width: number;
  height: number;
  /** 估算字节数（dataURL 长度换算） */
  bytes: number;
  mime: string;
}

export interface SanitizeDeps {
  /** 默认走 createImageBitmap + canvas；测试可注入 */
  decode?: (blob: Blob) => Promise<{ width: number; height: number; drawTo: (ctx: CanvasRenderingContext2D, w: number, h: number) => void }>;
  now?: () => number;
}

const DEFAULT_MAX_EDGE = 1600;
const DEFAULT_QUALITY = 0.82;

/** 等比缩放（长边收敛到 maxEdge），纯函数可测 */
export function scaleDims(
  w: number,
  h: number,
  maxEdge = DEFAULT_MAX_EDGE,
): { width: number; height: number } {
  if (w <= 0 || h <= 0) return { width: 0, height: 0 };
  const long = Math.max(w, h);
  if (long <= maxEdge) return { width: Math.round(w), height: Math.round(h) };
  const k = maxEdge / long;
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/** 输出格式选择：优先 webp（体积小），canvas 不支持时回落 jpeg */
export function pickMime(canvas: { toDataURL(type?: string, quality?: number): string }): string {
  try {
    const probe = canvas.toDataURL('image/webp', 0.5);
    if (probe.startsWith('data:image/webp')) return 'image/webp';
  } catch {
    /* 继续回落 */
  }
  return 'image/jpeg';
}

function bytesOfDataUrl(dataUrl: string): number {
  const i = dataUrl.indexOf(',');
  const b64 = i >= 0 ? dataUrl.slice(i + 1) : dataUrl;
  return Math.floor((b64.length * 3) / 4);
}

/**
 * 脱敏 + 压缩一张照片。
 * 产物中绝不含 EXIF（canvas 重编码），可直接挂进 trip.json 的 media。
 */
export async function sanitizeImageFile(
  input: Blob | File,
  opts: { maxEdge?: number; quality?: number } & SanitizeDeps = {},
): Promise<SanitizedImage> {
  const maxEdge = opts.maxEdge ?? DEFAULT_MAX_EDGE;
  const quality = opts.quality ?? DEFAULT_QUALITY;

  let bitmap: ImageBitmap | HTMLImageElement;
  let w: number;
  let h: number;
  if (opts.decode) {
    const custom = await opts.decode(input);
    w = custom.width;
    h = custom.height;
    const dims = scaleDims(w, h, maxEdge);
    const canvas = document.createElement('canvas');
    canvas.width = dims.width;
    canvas.height = dims.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d 不可用');
    custom.drawTo(ctx, dims.width, dims.height);
    const mime = pickMime(canvas);
    const dataUrl = canvas.toDataURL(mime, quality);
    return { dataUrl, width: dims.width, height: dims.height, bytes: bytesOfDataUrl(dataUrl), mime };
  }

  bitmap = await createImageBitmap(input);
  w = bitmap.width;
  h = bitmap.height;
  const dims = scaleDims(w, h, maxEdge);
  const canvas = document.createElement('canvas');
  canvas.width = dims.width;
  canvas.height = dims.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d 不可用');
  ctx.drawImage(bitmap as CanvasImageSource, 0, 0, dims.width, dims.height);
  if ('close' in bitmap) bitmap.close();
  const mime = pickMime(canvas);
  const dataUrl = canvas.toDataURL(mime, quality);
  return { dataUrl, width: dims.width, height: dims.height, bytes: bytesOfDataUrl(dataUrl), mime };
}
