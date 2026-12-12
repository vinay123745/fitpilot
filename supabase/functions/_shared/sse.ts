// Streaming helpers for the "chat" function: reading an AI provider's stream, hiding a model's private
// "<think>…</think>" notes, and writing Server-Sent Events back to the app.

const enc = new TextEncoder();

// one event for the app: "event: delta\ndata: {"t":"Hello"}\n\n"
export const sse = (event: string, data: unknown) => enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
// a comment line that keeps the connection open while the AI is thinking (the app ignores it)
export const ping = () => enc.encode(`: ping\n\n`);

export class TimeoutError extends Error {}

// Reads an OpenAI-style stream ("data: {...}" lines, ending with "data: [DONE]") and yields each JSON chunk.
// Gives up when nothing arrives for idleMs.
export async function* providerChunks(body: ReadableStream<Uint8Array>, idleMs: number): AsyncGenerator<Record<string, unknown>> {
  const reader = body.getReader(), dec = new TextDecoder();
  let buf = "";
  const line = (raw: string) => {
    const l = raw.replace(/\r$/, "");
    if (!l.startsWith("data:")) return null;
    const d = l.slice(5).trim();
    if (!d || d === "[DONE]") return d === "[DONE]" ? "DONE" : null;
    try { return JSON.parse(d) as Record<string, unknown>; } catch { return null; }
  };
  try {
    while (true) {
      let timer = 0;
      const next = await Promise.race([
        reader.read(),
        new Promise<never>((_, bad) => { timer = setTimeout(() => bad(new TimeoutError("stream went quiet")), idleMs) as unknown as number; }),
      ]).finally(() => clearTimeout(timer));
      if (next.done) break;
      buf += dec.decode(next.value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const c = line(buf.slice(0, i)); buf = buf.slice(i + 1);
        if (c === "DONE") return;
        if (c) yield c;
      }
    }
    const c = line(buf); if (c && c !== "DONE") yield c;
  } finally {
    reader.cancel().catch(() => {});
  }
}

// Some reasoning models write their working inside <think>…</think> before the answer. This removes it as the text
// streams in, even when a tag is split across two chunks.
export class ThinkFilter {
  private buf = "";
  private inside = false;
  push(s: string): string {
    this.buf += s;
    let out = "";
    while (true) {
      if (this.inside) {
        const i = this.buf.indexOf("</think>");
        if (i < 0) { this.buf = this.buf.slice(-7); return out; }
        this.buf = this.buf.slice(i + 8); this.inside = false;
      } else {
        const i = this.buf.indexOf("<think>");
        if (i < 0) {
          const keep = partialTag(this.buf, "<think>");
          out += this.buf.slice(0, this.buf.length - keep); this.buf = this.buf.slice(this.buf.length - keep);
          return out;
        }
        out += this.buf.slice(0, i); this.buf = this.buf.slice(i + 7); this.inside = true;
      }
    }
  }
  flush(): string { const o = this.inside ? "" : this.buf; this.buf = ""; return o; }
}
// how many characters at the end of s could be the start of tag ("<thi" → 4)
function partialTag(s: string, tag: string) {
  for (let k = Math.min(tag.length - 1, s.length); k > 0; k--) if (tag.startsWith(s.slice(-k))) return k;
  return 0;
}
