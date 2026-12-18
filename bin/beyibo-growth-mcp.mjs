#!/usr/bin/env node
import { once } from "node:events";
import { session, parseError } from "../src/protocol.mjs";

const dispatch = session();
const decoder = new TextDecoder("utf-8", { fatal: true });
const maxBytes = 8 * 1024 * 1024;

async function send(value, framed) {
  if (value === undefined) return;
  const json = JSON.stringify(value);
  const wire = framed ? `Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}` : json + "\n";
  if (!process.stdout.write(wire)) await once(process.stdout, "drain");
}

async function handle(bytes, framed) {
  let msg;
  try {
    const text = decoder.decode(bytes);
    if (!framed && !text.trim()) return;
    msg = JSON.parse(text);
  } catch {
    return send(parseError(), framed);
  }
  await send(await dispatch(msg), framed);
}

// Decode after framing so a split multibyte code point cannot corrupt the next message.
async function serve() {
  let parts = [], size = 0, headers = null, remaining = null;
  for await (const chunk of process.stdin) {
    let start = 0;
    while (start < chunk.length) {
      const line = remaining === null;
      const newline = line ? chunk.indexOf(10, start) : -1;
      const end = line ? (newline < 0 ? chunk.length : newline) : Math.min(chunk.length, start + remaining);
      const part = chunk.subarray(start, end);
      size += part.length;
      if (size > maxBytes) throw new Error("Frame exceeds 8 MiB");
      parts.push(part);
      start = end + (newline >= 0 ? 1 : 0);
      if (line && newline < 0) continue;
      if (!line && (remaining -= part.length) > 0) continue;
      const bytes = parts.length === 1 ? parts[0] : Buffer.concat(parts, size);
      parts = [];
      size = 0;
      if (!line) {
        remaining = null;
        await handle(bytes, true);
        continue;
      }
      const prefix = bytes.subarray(0, 32).toString("latin1");
      if (headers || /^Content-(Length|Type)\s*:/i.test(prefix)) {
        headers ??= [];
        if (bytes.length > 8192 || headers.length > 32) throw new Error("Invalid framing headers");
        const header = bytes.toString("latin1").trim();
        if (header) {
          headers.push(header);
          continue;
        }
        const lengths = headers.filter(h => /^Content-Length\s*:/i.test(h));
        headers = null;
        const length = lengths.length === 1 && /^Content-Length\s*:\s*(\d+)$/i.exec(lengths[0]);
        if (!length || !Number(length[1]) || Number(length[1]) > maxBytes) {
          await send(parseError(), true);
          continue;
        }
        remaining = Number(length[1]);
      } else await handle(bytes, false);
    }
  }
  if (remaining !== null || headers) await send(parseError(), true);
  else if (size) await handle(Buffer.concat(parts, size), false);
  await dispatch.flush();
}

process.stdout.on("error", e => {
  if (e.code !== "EPIPE") console.error("Output stream failed:", e.code);
  process.exit(e.code === "EPIPE" ? 0 : 1);
});
serve().catch(e => {
  console.error("MCP transport stopped:", e.message);
  process.exitCode = 1;
});
