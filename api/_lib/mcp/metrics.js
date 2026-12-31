import { Transform } from "node:stream";

// Only store a coarse family. A generic SDK or proxy does not identify the client.
export function clientFamily(agent = "") {
  return ["Codex", "ChatGPT", "Claude", "Cursor", "Cherry Studio", "Cline", "Windsurf", "Kimi"]
    .find(name => String(agent).toLowerCase().replace(/[ _-]/g, "").includes(name.toLowerCase().replace(" ", ""))) || null;
}

export function classify(text, id) {
  const frames = text.trimStart().startsWith("{") ? [text] :
    text.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5));
  for (const frame of frames) {
    let message;
    try { message = JSON.parse(frame); } catch { continue; }
    if (!message || message.id !== id) continue;
    if (message.error) return message.error.code === -32602 ? "input" : "rpc";
    if (!message.result) continue;
    if (!message.result.isError) return "ok";
    switch (message.result.structuredContent?.code) {
      case "insufficient_points": return "points";
      case "data_unavailable": case "no_snapshot": return "data";
      default: return "tool";
    }
  }
  return null;
}

// Forward every byte immediately. Unrecognized or oversized replies stay unknown.
export function toolMonitor(id) {
  let size = 0;
  const chunks = [];
  const stream = new Transform({
    transform(chunk, encoding, done) {
      size += chunk.length;
      if (size <= 1024 * 1024) chunks.push(chunk);
      done(null, chunk);
    }
  });
  return { stream, result: () => size > 1024 * 1024 ? null : classify(Buffer.concat(chunks).toString(), id) };
}
