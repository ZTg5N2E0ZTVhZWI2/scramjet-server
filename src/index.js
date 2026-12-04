
import { createServer } from "node:http";
import { fileURLToPath } from "url";
import { lookup } from "node:dns/promises";
import { createHmac, timingSafeEqual } from "node:crypto";
import { server as wisp, logging } from "@mercuryworkshop/wisp-js/server";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";

import { scramjetPath } from "@mercuryworkshop/scramjet/path";
import { libcurlPath } from "@mercuryworkshop/libcurl-transport";
import { baremuxPath } from "@mercuryworkshop/bare-mux/node";

const publicPath = fileURLToPath(new URL("../public/", import.meta.url));
const LAUNCH_TTL_SECONDS = 12 * 60 * 60;

logging.set_level(logging.NONE);

// ===== Wisp設定 =====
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

// ===== 認証 =====
function getAccessToken() {
  return process.env.KEY || process.env.OPEN_TOKEN || "";
}

function constantTimeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));

  if (left.length !== right.length || left.length === 0) {
    return false;
  }

  return timingSafeEqual(left, right);
}

function signLaunch(target, expiresAt) {
  const key = getAccessToken();

  return createHmac("sha256", key)
    .update(`${target}\n${expiresAt}`)
    .digest("hex");
}

function verifyLaunch(input) {
  const key = getAccessToken();
  if (!key) return false;

  const target = String(input?.url || "");
  const expiresAt = Number(input?.exp);
  const signature = String(input?.sig || "");

  const now = Math.floor(Date.now() / 1000);

  if (!target || !Number.isInteger(expiresAt)) return false;

  if (
    expiresAt < now ||
    expiresAt > now + LAUNCH_TTL_SECONDS + 30
  ) {
    return false;
  }

  if (!/^[a-f0-9]{64}$/i.test(signature)) {
    return false;
  }

  let parsed;

  try {
    parsed = new URL(target);
  } catch {
    return false;
  }

  if (
    parsed.protocol !== "http:" &&
    parsed.protocol !== "https:"
  ) {
    return false;
  }

  if (parsed.username || parsed.password) {
    return false;
  }

  const expected = signLaunch(parsed.href, expiresAt);

  return constantTimeEqual(
    signature.toLowerCase(),
    expected
  );
}

// ===== Fastifyサーバー =====
const fastify = Fastify({
  bodyLimit: 32 * 1024,

  serverFactory: (handler) => {
    return createServer()

      .on("request", (req, res) => {
        res.setHeader(
          "Cross-Origin-Opener-Policy",
          "same-origin"
        );

        res.setHeader(
          "Cross-Origin-Embedder-Policy",
          "require-corp"
        );

        res.setHeader(
          "X-Content-Type-Options",
          "nosniff"
        );

        handler(req, res);
      })

      // ===== WebSocket / Wisp =====
      .on("upgrade", (req, socket, head) => {
        try {
          const parsed = new URL(
            req.url || "/",
            `https://${req.headers.host || "localhost"}`
          );

          // クエリ末尾のスラッシュを考慮する。
          const signature = (
            parsed.searchParams.get("sig") || ""
          ).replace(/\/$/, "");

          if (
            parsed.pathname !== "/wisp/" ||
            !verifyLaunch({
              url: parsed.searchParams.get("url"),
              exp: parsed.searchParams.get("exp"),
              sig: signature,
            })
          ) {
            socket.destroy();
            return;
          }

          // Wispには固定パスを渡す。
          req.url = "/wisp/";

          wisp.routeRequest(req, socket, head);

        } catch (error) {
          console.error("Wisp upgrade error:", error);
          socket.destroy();
        }
      });
  },
});

// ===== 静的ファイル =====
fastify.register(fastifyStatic, {
  root: publicPath,
  decorateReply: true
});

fastify.register(fastifyStatic, {
  root: scramjetPath,
  prefix: "/scram/",
  decorateReply: false
});

fastify.register(fastifyStatic, {
  root: libcurlPath,
  prefix: "/libcurl/",
  decorateReply: false
});

fastify.register(fastifyStatic, {
  root: baremuxPath,
  prefix: "/baremux/",
  decorateReply: false
});

// ===== URL検証 =====
function isPrivateHostname(host) {
  const h = String(host || "")
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");

  if (
    !h ||
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal")
  ) {
    return true;
  }

  return false;
}

function isPrivateIPv4(ip) {
  const m = String(ip).match(
    /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/
  );

  if (!m) return false;

  const a = Number(m[1]);
  const b = Number(m[2]);

  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function isPrivateIPv6(ip) {
  const h = String(ip).toLowerCase();

  return (
    h === "::" ||
    h === "::1" ||
    h.startsWith("fc") ||
    h.startsWith("fd") ||
    /^fe[89ab]/.test(h)
  );
}

async function assertPublicTarget(urlString) {
  const url = new URL(urlString);

  if (
    url.protocol !== "http:" &&
    url.protocol !== "https:"
  ) {
    throw new Error(
      "http / https のURLだけ開けます"
    );
  }

  if (url.username || url.password) {
    throw new Error(
      "ユーザー名・パスワード付きURLは開けません"
    );
  }

  if (
    isPrivateHostname(url.hostname) ||
    isPrivateIPv4(url.hostname) ||
    isPrivateIPv6(url.hostname)
  ) {
    throw new Error(
      "ローカルネットワークへのアクセスは許可されていません"
    );
  }

  const addresses = await lookup(url.hostname, {
    all: true,
    verbatim: true
  });

  if (!addresses.length) {
    throw new Error(
      "接続先のDNSを解決できませんでした"
    );
  }

  for (const entry of addresses) {
    if (
      isPrivateIPv4(entry.address) ||
      isPrivateIPv6(entry.address)
    ) {
      throw new Error(
        "ローカルネットワークへのアクセスは許可されていません"
      );
    }
  }

  return url;
}

// ===== Apps Script専用 API =====
fastify.post("/api/launch", async (req, reply) => {
  const expectedKey = getAccessToken();

  const suppliedKey = String(
    req.headers["x-proxy-key"] || ""
  );

  if (!expectedKey) {
    return reply.code(503).send({
      error: "RenderのKEYが設定されていません"
    });
  }

  if (!constantTimeEqual(suppliedKey, expectedKey)) {
    return reply.code(403).send({
      error: "forbidden"
    });
  }

  const rawTarget = String(
    req.body?.url || ""
  );

  if (!rawTarget || rawTarget.length > 4096) {
    return reply.code(400).send({
      error: "有効なurlが必要です"
    });
  }

  try {
    const target = await assertPublicTarget(rawTarget);

    const normalized = target.href;

    const expiresAt =
      Math.floor(Date.now() / 1000) +
      LAUNCH_TTL_SECONDS;

    const signature = signLaunch(
      normalized,
      expiresAt
    );

    const path = "/open?" +
      new URLSearchParams({
        url: normalized,
        exp: String(expiresAt),
        sig: signature,
      }).toString();

    return reply
      .header("Cache-Control", "no-store")
      .send({
        path,
        expiresAt
      });

  } catch (error) {
    return reply.code(400).send({
      error: String(error?.message || error)
    });
  }
});

// ===== Scramjet表示シェル =====
function sendScramjetShell(req, reply) {
  if (!verifyLaunch(req.query)) {
    return reply
      .code(403)
      .type("text/plain; charset=utf-8")
      .send(
        "この起動リンクは無効か、有効期限が切れています。Apps Scriptから開き直してください。"
      );
  }

  return reply
    .type("text/html; charset=utf-8")
    .header("Cache-Control", "no-store")
    .sendFile("open.html");
}

fastify.get("/open", sendScramjetShell);
fastify.get("/embed", sendScramjetShell);

// ===== ヘルスチェック =====
fastify.get("/health", async (_req, reply) => {
  return reply
    .type("text/plain; charset=utf-8")
    .send("ok");
});

fastify.get("/ping", async (_req, reply) => {
  return reply
    .type("text/plain; charset=utf-8")
    .send("ok");
});

fastify.get("/", async (_req, reply) => {
  return reply
    .type("text/plain; charset=utf-8")
    .send("ok");
});

// ===== 404 =====
fastify.setNotFoundHandler((_req, reply) => {
  reply.code(404).send("not found");
});

// ===== 起動 =====
fastify.server.on("listening", () => {
  const address = fastify.server.address();

  console.log(
    "Scramjet Render server listening on",
    address
  );
});

// ===== 終了処理 =====
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

function shutdown() {
  console.log(
    "Shutdown requested; closing HTTP server"
  );

  fastify.close().finally(() => {
    process.exit(0);
  });
}

// ===== ポート =====
const port = Number.parseInt(
  process.env.PORT || "8080",
  10
);

fastify.listen({
  port: Number.isFinite(port) ? port : 8080,
  host: "0.0.0.0"
});
