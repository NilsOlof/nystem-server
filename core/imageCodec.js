import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import decodeHeic from "heic-decode";
import decodeJpeg, { init as initJpeg } from "@jsquash/jpeg/decode.js";
import decodePng, { init as initPngDecode } from "@jsquash/png/decode.js";
import encodePng, { init as initPngEncode } from "@jsquash/png/encode.js";
import decodeWebp, { init as initWebpDecode } from "@jsquash/webp/decode.js";
import encodeWebp, { init as initWebpEncode } from "@jsquash/webp/encode.js";
import decodeAvif, { init as initAvif } from "@jsquash/avif/decode.js";
import resize, { initResize } from "@jsquash/resize";
import { parseGIF, decompressFrames } from "gifuct-js";
import UTIF from "utif";
import { initWasm, Resvg } from "@resvg/resvg-wasm";

if (!globalThis.ImageData)
  globalThis.ImageData = class ImageData {
    constructor(data, width, height) {
      this.data = data;
      this.width = width;
      this.height = height;
    }
  };

const modules = new Map();
const wasm = (name) => readFile(fileURLToPath(import.meta.resolve(name)));
const initialize = (name, callback) => {
  if (!modules.has(name)) modules.set(name, callback());
  return modules.get(name);
};

export const decodeImage = async (buffer, extension) => {
  extension = extension.toLowerCase();
  if (["heic", "heif"].includes(extension)) return decodeHeic({ buffer });
  if (["jpg", "jpeg"].includes(extension)) {
    await initialize("jpeg", async () =>
      initJpeg(new WebAssembly.Module(await wasm("@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm"))),
    );
    return decodeJpeg(buffer);
  }
  if (extension === "png") {
    await initialize("png-decode", async () => initPngDecode(await wasm("@jsquash/png/codec/pkg/squoosh_png_bg.wasm")));
    return decodePng(buffer);
  }
  if (extension === "webp") {
    await initialize("webp-decode", async () =>
      initWebpDecode(new WebAssembly.Module(await wasm("@jsquash/webp/codec/dec/webp_dec.wasm"))),
    );
    return decodeWebp(buffer);
  }
  if (extension === "avif") {
    await initialize("avif", async () =>
      initAvif(new WebAssembly.Module(await wasm("@jsquash/avif/codec/dec/avif_dec.wasm"))),
    );
    return decodeAvif(buffer);
  }
  if (extension === "gif") {
    const gif = parseGIF(buffer);
    const frame = decompressFrames(gif, true)[0];
    if (!frame) throw new Error("GIF has no image frame.");
    const data = new Uint8ClampedArray(gif.lsd.width * gif.lsd.height * 4);
    for (let y = 0; y < frame.dims.height; y++) {
      const source = y * frame.dims.width * 4;
      const target = ((y + frame.dims.top) * gif.lsd.width + frame.dims.left) * 4;
      data.set(frame.patch.subarray(source, source + frame.dims.width * 4), target);
    }
    return new ImageData(data, gif.lsd.width, gif.lsd.height);
  }
  if (["tif", "tiff"].includes(extension)) {
    const ifd = UTIF.decode(buffer)[0];
    if (!ifd) throw new Error("TIFF has no image frame.");
    UTIF.decodeImage(buffer, ifd);
    return new ImageData(new Uint8ClampedArray(UTIF.toRGBA8(ifd)), ifd.width, ifd.height);
  }
  if (extension === "svg") {
    await initialize("svg", async () => initWasm(await wasm("@resvg/resvg-wasm/index_bg.wasm")));
    const png = new Resvg(buffer).render().asPng();
    return decodeImage(png, "png");
  }
  throw new Error(`Unsupported image format: ${extension}`);
};

export const resizeImage = async (image, width, height, background) => {
  await initialize("resize", async () =>
    initResize(await wasm("@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm")),
  );
  const scale = Math.min(width / image.width, height / image.height);
  const resized = await resize(image, {
    width: Math.max(1, Math.round(image.width * scale)),
    height: Math.max(1, Math.round(image.height * scale)),
  });
  if (!background) return resized;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let offset = 0; offset < data.length; offset += 4) {
    data[offset] = background.r;
    data[offset + 1] = background.g;
    data[offset + 2] = background.b;
    data[offset + 3] = background.alpha;
  }
  const left = Math.floor((width - resized.width) / 2);
  const top = Math.floor((height - resized.height) / 2);
  for (let y = 0; y < resized.height; y++) {
    for (let x = 0; x < resized.width; x++) {
      const source = (y * resized.width + x) * 4;
      const target = ((y + top) * width + left + x) * 4;
      const alpha = resized.data[source + 3] / 255;
      const backgroundAlpha = (background.alpha / 255) * (1 - alpha);
      const outAlpha = alpha + backgroundAlpha;
      for (let channel = 0; channel < 3; channel++)
        data[target + channel] =
          outAlpha && (resized.data[source + channel] * alpha + data[target + channel] * backgroundAlpha) / outAlpha;
      data[target + 3] = outAlpha * 255;
    }
  }
  return new ImageData(data, width, height);
};

export const encodeImage = async (image, format, options = {}) => {
  if (format === "png") {
    await initialize("png-encode", async () => initPngEncode(await wasm("@jsquash/png/codec/pkg/squoosh_png_bg.wasm")));
    return Buffer.from(await encodePng(image));
  }
  if (format === "webp") {
    await initialize("webp-encode", async () => {
      const simd = await wasm("@jsquash/webp/codec/enc/webp_enc_simd.wasm");
      const binary = WebAssembly.validate(simd) ? simd : await wasm("@jsquash/webp/codec/enc/webp_enc.wasm");
      await initWebpEncode(new WebAssembly.Module(binary));
    });
    return Buffer.from(await encodeWebp(image, options));
  }
  throw new Error(`Unsupported output format: ${format}`);
};
