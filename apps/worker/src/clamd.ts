import net from "node:net";
import type { Readable } from "node:stream";

export type ScanResult = { clean: true } | { clean: false; signature: string };

export interface VirusScanner {
  scan(stream: Readable): Promise<ScanResult>;
}

/**
 * ClamAV daemon client using the INSTREAM command: the file is streamed in length-prefixed chunks and
 * clamd answers "stream: OK" or "stream: <signature> FOUND". Any other answer is an error, never "clean".
 */
export class ClamdScanner implements VirusScanner {
  constructor(
    private readonly host: string,
    private readonly port = 3310,
    private readonly timeoutMs = 120_000,
  ) {}

  scan(stream: Readable): Promise<ScanResult> {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host: this.host, port: this.port });
      let reply = "";
      let settled = false;
      const finish = (err: Error | null, result?: ScanResult) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        stream.destroy();
        if (err) reject(err);
        else resolve(result!);
      };
      socket.setTimeout(this.timeoutMs, () => finish(new Error("clamd timed out")));
      socket.on("error", (e) => finish(e));
      socket.on("data", (d) => {
        reply += d.toString("utf8");
        if (reply.includes("\0")) {
          const line = reply.slice(0, reply.indexOf("\0")).trim();
          if (line.endsWith(": OK")) finish(null, { clean: true });
          else if (line.endsWith(" FOUND"))
            finish(null, { clean: false, signature: line.replace(/^.*?: /, "").replace(/ FOUND$/, "") });
          else finish(new Error(`clamd: ${line}`));
        }
      });
      socket.on("end", () => finish(new Error(`clamd closed the connection${reply ? `: ${reply.trim()}` : ""}`)));
      socket.on("connect", async () => {
        try {
          socket.write("zINSTREAM\0");
          for await (const chunk of stream) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
            const len = Buffer.alloc(4);
            len.writeUInt32BE(buf.length);
            if (!socket.write(Buffer.concat([len, buf]))) await new Promise((r) => socket.once("drain", r));
            if (settled) return; // clamd answered early (e.g. size limit)
          }
          socket.write(Buffer.alloc(4)); // zero-length chunk ends the stream
        } catch (e) {
          finish(e as Error);
        }
      });
    });
  }
}
