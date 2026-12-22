import { createServer, type Server } from "node:net";

/** A minimal SMTP server that accepts every message and keeps it, so the test sees exactly what the app sent. */
interface Received {
  to: string[];
  raw: string;
}
export function smtpSink(port: number): Promise<{ server: Server; inbox: Received[] }> {
  const inbox: Received[] = [];
  const server = createServer((socket) => {
    let buf = "";
    let data = false;
    let to: string[] = [];
    socket.write("220 sink ESMTP\r\n");
    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      while (true) {
        if (data) {
          const end = buf.indexOf("\r\n.\r\n");
          if (end < 0) return;
          inbox.push({ to, raw: buf.slice(0, end) });
          buf = buf.slice(end + 5);
          data = false;
          to = [];
          socket.write("250 queued\r\n");
          continue;
        }
        const nl = buf.indexOf("\r\n");
        if (nl < 0) return;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === "EHLO" || cmd === "HELO") socket.write("250-sink\r\n250 8BITMIME\r\n");
        else if (cmd === "RCPT") {
          to.push(/<([^>]+)>/.exec(line)?.[1] ?? "");
          socket.write("250 ok\r\n");
        } else if (cmd === "DATA") {
          data = true;
          socket.write("354 go ahead\r\n");
        } else if (cmd === "QUIT") {
          socket.end("221 bye\r\n");
        } else socket.write("250 ok\r\n");
      }
    });
    socket.on("error", () => {});
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, inbox })));
}

/** The message as readable text (quoted-printable undone). */
export const decode = (raw: string) =>
  raw.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
export const subjectOf = (raw: string) => /^Subject: (.*?)\r?$/m.exec(raw)?.[1] ?? "";
