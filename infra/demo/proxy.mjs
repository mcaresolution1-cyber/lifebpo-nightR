// Demo-only entry point (infra/demo/codespace.sh): one port for the browser, like infra/Caddyfile in production.
// /socket.io goes to the realtime service, everything else to the web app. It tells the app its public address,
// because a forwarder in front (GitHub Codespaces) presents requests as coming to localhost.
import http from "node:http";
import net from "node:net";

const port = Number(process.env.DEMO_PROXY_PORT ?? 3000);
const web = { host: "127.0.0.1", port: Number(process.env.DEMO_WEB_PORT ?? 3100) };
const realtime = { host: "127.0.0.1", port: Number(process.env.REALTIME_PORT ?? 3101) };
const publicUrl = new URL(process.env.APP_URL ?? `http://localhost:${port}`);

// Same rule as the app's TRUSTED_ORIGINS ("*" = one host-name label).
const trusted = [
  publicUrl.origin,
  ...(process.env.TRUSTED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
];
const isTrusted = (origin) =>
  trusted.some((p) =>
    new RegExp(
      `^${p
        .split("*")
        .map((s) => s.replace(/[.+?^${}()|[\]\\/]/g, "\\$&"))
        .join("[a-z0-9-]+")}$`,
      "i",
    ).test(origin),
  );

const target = (url = "/") => (url.startsWith("/socket.io/") ? realtime : web);
// The address the browser used: what the forwarder says, else a trusted Origin, else APP_URL.
const publicAddress = (req) => {
  const fwdHost = String(req.headers["x-forwarded-host"] ?? "")
    .split(",")[0]
    .trim();
  if (fwdHost) {
    const proto = String(req.headers["x-forwarded-proto"] ?? "https")
      .split(",")[0]
      .trim();
    return { host: fwdHost, proto };
  }
  const origin = req.headers.origin;
  if (origin && isTrusted(origin)) {
    const u = new URL(origin);
    return { host: u.host, proto: u.protocol.replace(":", "") };
  }
  return { host: publicUrl.host, proto: publicUrl.protocol.replace(":", "") };
};
const forwardHeaders = (req) => {
  const { host, proto } = publicAddress(req);
  return {
    ...req.headers,
    "x-forwarded-host": host,
    "x-forwarded-proto": proto,
    "x-forwarded-for": req.socket.remoteAddress ?? "",
  };
};

const server = http.createServer((req, res) => {
  const upstream = http.request({ ...target(req.url), method: req.method, path: req.url, headers: forwardHeaders(req) }, (up) => {
    res.writeHead(up.statusCode ?? 502, up.headers);
    up.pipe(res);
  });
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
    res.end("TeamHub is still starting. Reload in a moment.");
  });
  req.pipe(upstream);
});

// WebSockets (Socket.IO): replay the upgrade request upstream, then join the two sockets.
server.on("upgrade", (req, socket, head) => {
  const t = target(req.url);
  const up = net.connect(t.port, t.host, () => {
    const headers = forwardHeaders(req);
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (const [k, v] of Object.entries(headers)) for (const one of [v].flat()) lines.push(`${k}: ${one}`);
    up.write(lines.join("\r\n") + "\r\n\r\n");
    if (head?.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  const close = () => {
    up.destroy();
    socket.destroy();
  };
  up.on("error", close);
  socket.on("error", close);
});

server.listen(port, "0.0.0.0", () => console.log(`[demo-proxy] :${port} → web :${web.port}, realtime :${realtime.port}`));
