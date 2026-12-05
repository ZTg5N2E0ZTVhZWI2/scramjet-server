import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { lookup } from "node:dns/promises";
import { createHmac, timingSafeEqual } from "node:crypto";

import { server as wisp, logging } from "@mercuryworkshop/wisp-js/server";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";

import { scramjetPath } from "@mercuryworkshop/scramjet/path";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

const libcurlPath = path.dirname(
  require.resolve("@mercuryworkshop/libcurl-transport")
);
import { baremuxPath } from "@mercuryworkshop/bare-mux/node";

const publicPath = fileURLToPath(new URL("../public/", import.meta.url));
const LAUNCH_TTL_SECONDS = 12 * 60 * 60;

logging.set_level(logging.NONE);

Object.assign(wisp.options, {
  allow_tcp_streams: true,
  allow_udp_streams: true,
  allow_direct_ip: false,
  allow_private_ips: false,
  allow_loopback_ips: false,
  stream_limit_per_host: 64,
  stream_limit_total: 256,
  dns_method: "resolve",
  dns_servers: ["1.1.1.3", "1.0.0.3"],
});

function getAccessToken() {
  return process.env.KEY || process.env.OPEN_TOKEN || "";
}

function constantTimeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  if (!left.length || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function signLaunch(target, expiresAt) {
  const secret = getAccessToken();
  if (!secret) throw new Error("RenderのKEY環境変数が設定されていません");
  return createHmac("sha256", secret)
    .update(`${target}\n${expiresAt}`)
    .digest("hex");
}

function verifyLaunch(input) {
  if (!getAccessToken()) return false;

  const target = String(input?.url || "");
  const expiresAt = Number(input?.exp);
  const signature = String(input?.sig || "").replace(/\/$/, "");
  const now = Math.floor(Date.now() / 1000);

  if (!target || !Number.isInteger(expiresAt)) return false;
  if (expiresAt < now || expiresAt > now + LAUNCH_TTL_SECONDS + 30) return false;
  if (!/^[a-f0-9]{64}$/i.test(signature)) return false;

  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    return false;
  }

  if (!["http:", "https:"].includes(parsed.protocol)) return false;
  if (parsed.username || parsed.password) return false;

  return constantTimeEqual(
    signature.toLowerCase(),
    signLaunch(parsed.href, expiresAt)
  );
}

const fastify = Fastify({
  bodyLimit: 32 * 1024,
  serverFactory: (handler) => createServer()
    .on("request", (req, res) => {
      res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
      res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
      res.setHeader("X-Content-Type-Options", "nosniff");
      handler(req, res);
    })
    .on("upgrade", (req, socket, head) => {
      try {
        const parsed = new URL(
          req.url || "/",
          `https://${req.headers.host || "localhost"}`
        );
        const signature = String(parsed.searchParams.get("sig") || "").replace(/\/$/, "");

        if (parsed.pathname !== "/wisp/" || !verifyLaunch({
          url: parsed.searchParams.get("url"),
          exp: parsed.searchParams.get("exp"),
          sig: signature,
        })) {
          socket.destroy();
          return;
        }

        req.url = "/wisp/";
        wisp.routeRequest(req, socket, head);
      } catch {
        socket.destroy();
      }
    }),
});

fastify.register(fastifyStatic, {
  root: publicPath,
  decorateReply: true,
});
fastify.register(fastifyStatic, {
  root: scramjetPath,
  prefix: "/scram/",
  decorateReply: false,
});
fastify.register(fastifyStatic, {
  root: libcurlPath,
  prefix: "/libcurl/",
  decorateReply: false,
});
fastify.register(fastifyStatic, {
  root: baremuxPath,
  prefix: "/baremux/",
  decorateReply: false,
});

function isPrivateHostname(host) {
  const h = String(host || "")
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");

  return !h || h === "localhost" || h.endsWith(".localhost") ||
    h.endsWith(".local") || h.endsWith(".internal");
}

function isPrivateIPv4(ip) {
  const m = String(ip).match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;

  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168);
}

function isPrivateIPv6(ip) {
  const h = String(ip).toLowerCase();
  return h === "::" || h === "::1" || h.startsWith("fc") ||
    h.startsWith("fd") || /^fe[89ab]/.test(h) || h.startsWith("::ffff:");
}

async function assertPublicTarget(value) {
  const url = new URL(value);

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("http / https のURLだけ開けます");
  }
  if (url.username || url.password) {
    throw new Error("ユーザー名・パスワード付きURLは開けません");
  }
  if (isPrivateHostname(url.hostname) || isPrivateIPv4(url.hostname) || isPrivateIPv6(url.hostname)) {
    throw new Error("ローカルネットワークへのアクセスは許可されていません");
  }

  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  if (!addresses.length) throw new Error("接続先のDNSを解決できませんでした");

  for (const entry of addresses) {
    if (isPrivateIPv4(entry.address) || isPrivateIPv6(entry.address)) {
      throw new Error("ローカルネットワークへのアクセスは許可されていません");
    }
  }

  return url;
}

function createLaunchPath(target) {
  const expiresAt = Math.floor(Date.now() / 1000) + LAUNCH_TTL_SECONDS;
  const signature = signLaunch(target, expiresAt);
  const query = new URLSearchParams({
    url: target,
    exp: String(expiresAt),
    sig: signature,
  });
  return `/open?${query.toString()}`;
}

/* Apps Scriptから呼び出す起動API */
fastify.post("/api/launch", async (req, reply) => {
  const expectedKey = getAccessToken();
  const suppliedKey = String(req.headers["x-proxy-key"] || "");

  if (!expectedKey) {
    return reply.code(503).send({ error: "RenderのKEYが設定されていません" });
  }
  if (!constantTimeEqual(suppliedKey, expectedKey)) {
    return reply.code(403).send({ error: "forbidden" });
  }

  const rawTarget = String(req.body?.url || "");
  if (!rawTarget || rawTarget.length > 4096) {
    return reply.code(400).send({ error: "有効なurlが必要です" });
  }

  try {
    const target = await assertPublicTarget(rawTarget);
    return reply.header("Cache-Control", "no-store").send({
      path: createLaunchPath(target.href),
      expiresAt: Math.floor(Date.now() / 1000) + LAUNCH_TTL_SECONDS,
    });
  } catch (error) {
    return reply.code(400).send({ error: String(error?.message || error) });
  }
});

/*
 * 旧形式の /scramjet/<URLエンコードされたURL> に対応。
 * URLは一度だけデコードし、公開HTTP(S)サイトだけを許可して、
 * 署名付きの /open URLへ転送する。
 */
async function legacyScramjetRoute(req, reply) {
  const rawRequestTarget = String(req.raw.url || "");
  const prefix = "/scramjet/";
  if (!rawRequestTarget.startsWith(prefix)) {
    return reply.code(404).send("not found");
  }

  const encodedTarget = rawRequestTarget.slice(prefix.length).split("?", 1)[0];
  if (!encodedTarget || encodedTarget.length > 12288) {
    return reply.code(400).type("text/plain; charset=utf-8").send("URLがありません");
  }

  let decodedTarget;
  try {
    decodedTarget = decodeURIComponent(encodedTarget);
  } catch {
    return reply.code(400).type("text/plain; charset=utf-8").send("URLエンコードが正しくありません");
  }

  try {
    const target = await assertPublicTarget(decodedTarget);
    return reply
      .code(302)
      .header("Cache-Control", "no-store")
      .redirect(createLaunchPath(target.href));
  } catch (error) {
    return reply.code(400).type("text/plain; charset=utf-8").send(
      `URLを開けません: ${String(error?.message || error)}`
    );
  }
}

fastify.get("/scramjet", async (_req, reply) =>
  reply.code(400).type("text/plain; charset=utf-8").send("/scramjet/ の後ろにURLを指定してください")
);
fastify.get("/scramjet/*", legacyScramjetRoute);

function sendScramjetShell(req, reply) {
  if (!verifyLaunch(req.query)) {
    return reply.code(403).type("text/plain; charset=utf-8")
      .send("この起動リンクは無効か、有効期限が切れています。Apps Scriptから開き直してください。");
  }

  return reply.type("text/html; charset=utf-8")
    .header("Cache-Control", "no-store")
    .sendFile("open.html");
}

fastify.get("/open", sendScramjetShell);
fastify.get("/embed", sendScramjetShell);
fastify.get("/health", async (_req, reply) =>
  reply.type("text/plain; charset=utf-8").send("ok")
);
fastify.get("/ping", async (_req, reply) =>
  reply.type("text/plain; charset=utf-8").send("ok")
);
fastify.get("/", async (_req, reply) =>
  reply.type("text/plain; charset=utf-8").send("ok")
);

fastify.setNotFoundHandler((_req, reply) => reply.code(404).send("not found"));

fastify.server.on("listening", () => {
  console.log("Scramjet Render server listening on", fastify.server.address());
});

async function shutdown() {
  console.log("Shutdown requested; closing HTTP server");
  try {
    await fastify.close();
  } finally {
    process.exit(0);
  }
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

const parsedPort = Number.parseInt(process.env.PORT || "8080", 10);
await fastify.listen({
  port: Number.isFinite(parsedPort) ? parsedPort : 8080,
  host: "0.0.0.0",
});
