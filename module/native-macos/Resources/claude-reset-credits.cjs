const { createHash } = require("node:crypto");
const { readFileSync, statSync } = require("node:fs");
const { homedir } = require("node:os");
const { join } = require("node:path");
const { brotliDecompressSync, gunzipSync, zstdDecompressSync } = require("node:zlib");

const home = homedir();
const maxOutputLength = 1024 * 1024;
const headerMagic = 0xfcfb6d1ba7725c30n;
const footerMagic = 0xf4fa6f45970d41d8n;
const cache = join(home, "Library", "Application Support", "Claude", "Cache", "Cache_Data");

function read(path) {
  try {
    return { data: readFileSync(path), observedAt: statSync(path).mtimeMs / 1000 };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

function usageEntry(key) {
  const hash = createHash("sha1").update(key).digest().subarray(0, 8).reverse().toString("hex");
  const entry = read(join(cache, hash + "_0"));
  if (!entry) return null;
  const { data, observedAt } = entry;
  const footer = data.length - 24;
  if (footer < 24 || data.readBigUInt64LE() !== headerMagic || data.readBigUInt64LE(footer) !== footerMagic) {
    return null;
  }
  const bodyStart = 24 + data.readUInt32LE(12);
  const metadataStart = footer - data.readUInt32LE(footer + 16);
  const bodyEnd = metadataStart - (data.readUInt32LE(footer + 8) & 2 ? 32 : 0) - 24;
  if (
    bodyEnd < bodyStart ||
    data.toString("utf8", 24, bodyStart) !== key ||
    data.readBigUInt64LE(bodyEnd) !== footerMagic
  ) {
    return null;
  }
  const metadata = data.toString("latin1", metadataStart, footer);
  if (!/HTTP\/1\.[01] 200\b/.test(metadata)) return null;
  let body = data.subarray(bodyStart, bodyEnd);
  if (/content-encoding: *br\b/i.test(metadata)) {
    body = brotliDecompressSync(body, { maxOutputLength });
  } else if (body.length >= 4 && body.readUInt32LE() === 0xfd2fb528) {
    body = zstdDecompressSync(body, { maxOutputLength });
  } else if (body.length >= 2 && body.readUInt16LE() === 0x8b1f) {
    body = gunzipSync(body, { maxOutputLength });
  }
  return { observedAt, usage: JSON.parse(body) };
}

const config = read(join(home, ".claude.json"));
const organizationUuid = config && JSON.parse(config.data).oauthAccount?.organizationUuid;
if (!organizationUuid) process.exit(0);
const url = "1/0/https://claude.ai/api/organizations/" + organizationUuid + "/usage?";
const entry = ["cedar_ember=1&skip_spend=1", "cedar_ember=1"]
  .map((query) => usageEntry(url + query))
  .filter(Boolean)
  .sort((a, b) => b.observedAt - a.observedAt)[0];
if (!entry?.usage.cedar_ember?.eligible || !Array.isArray(entry.usage.cedar_ember.grants)) process.exit(0);

const now = Date.now();
let availableCount = 0;
const credits = [];
for (const grant of entry.usage.cedar_ember.grants) {
  const expiresAt = grant.ends_at == null ? null : Date.parse(grant.ends_at);
  if (
    !Number.isInteger(grant.resets_left) ||
    grant.resets_left < 1 ||
    grant.paused ||
    !(Date.parse(grant.starts_at) <= now) ||
    (expiresAt != null && !(expiresAt > now))
  ) {
    continue;
  }
  availableCount += grant.resets_left;
  credits.push({
    status: "available",
    title: grant.label,
    expiresAt: expiresAt == null ? null : expiresAt / 1000,
    count: grant.resets_left,
  });
}
process.stdout.write(JSON.stringify({ observedAt: entry.observedAt, availableCount, credits }));
