// Download the finalwisp Rust Wisp server for Linux x86_64 into bin/finalwisp.
// finalwisp is a single static binary: https://github.com/theogbob/finalwisp
// Polestar uses it automatically for /wisp/ when it is present. Other
// platforms skip the download and keep using the bundled wisp-js server.
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const VERSION = "v2.1.0";
const TARBALL = `finalwisp-${VERSION}-x86_64-linux.tar.gz`;
const TARBALL_SHA256 = "cb89317c731ca0f816fe35b25c67c140e31127f6289c78d7330e07c0e02a7e12";
const ENTRY = `finalwisp-${VERSION}-x86_64-linux/finalwisp`;
const DEST = join(ROOT, "bin", "finalwisp");

if (process.platform !== "linux" || process.arch !== "x64") {
  console.log(`finalwisp: skipping download on ${process.platform}/${process.arch}; it is a Linux x86_64 binary. Wisp will use wisp-js.`);
  process.exit(0);
}

try {
  if (readFileSync(DEST).length > 0) {
    console.log(`finalwisp: already present at ${DEST}`);
    process.exit(0);
  }
} catch {}

function field(header, offset, length) {
  const end = header.indexOf(0, offset);
  return header.toString("utf8", offset, end === -1 || end > offset + length ? offset + length : end).replace(/\0+$/, "");
}

// Minimal ustar reader: find the entry and return its bytes.
function extractEntry(tar, name) {
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const entryName = field(header, 0, 100);
    const prefix = field(header, 345, 155);
    const fullName = prefix ? `${prefix}/${entryName}` : entryName;
    const size = parseInt(field(header, 124, 12).trim() || "0", 8) || 0;
    const dataStart = offset + 512;
    if (fullName === name) return tar.subarray(dataStart, dataStart + size);
    offset = dataStart + Math.ceil(size / 512) * 512;
  }
  return null;
}

const url = `https://github.com/theogbob/finalwisp/releases/download/${VERSION}/${TARBALL}`;
const response = await fetch(url, { redirect: "follow", headers: { "User-Agent": "Polestar" } });
if (!response.ok) throw new Error(`finalwisp download failed: HTTP ${response.status}`);
const archive = Buffer.from(await response.arrayBuffer());
const digest = createHash("sha256").update(archive).digest("hex");
if (digest !== TARBALL_SHA256) throw new Error(`finalwisp checksum mismatch: ${digest}`);
const binary = extractEntry(gunzipSync(archive), ENTRY);
if (!binary || binary.length === 0) throw new Error(`finalwisp binary was not found in ${TARBALL}`);
mkdirSync(dirname(DEST), { recursive: true });
writeFileSync(`${DEST}.part`, binary);
chmodSync(`${DEST}.part`, 0o755);
renameSync(`${DEST}.part`, DEST);
console.log(`finalwisp: installed ${DEST} (${binary.length} bytes)`);
