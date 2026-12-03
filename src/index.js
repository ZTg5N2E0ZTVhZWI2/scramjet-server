import { createServer } from "node:http";
import { fileURLToPath } from "url";
import { hostname } from "node:os";
import { lookup } from "node:dns/promises";
import { server as wisp, logging } from "@mercuryworkshop/wisp-js/server";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";

import { scramjetPath } from "@mercuryworkshop/scramjet/path";
import { libcurlPath } from "@mercuryworkshop/libcurl-transport";
import { baremuxPath } from "@mercuryworkshop/bare-mux/node";

const publicPath = fileURLToPath(new URL("../public/", import.meta.url));

logging.set_level(logging.NONE);

Object.assign(wisp.options, {
	allow_udp_streams: false,
	dns_servers: ["1.1.1.3", "1.0.0.3"],
});

const fastify = Fastify({
	serverFactory: (handler) => {
		return createServer()
			.on("request", (req, res) => {
				res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
				res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
				handler(req, res);
			})
			.on("upgrade", (req, socket, head) => {
				if (req.url.endsWith("/wisp/")) {
					wisp.routeRequest(req, socket, head);
				} else {
					socket.end();
				}
			});
	},
});

/* ===== 静的ファイル ===== */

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

/* ===== 認証 ===== */

// KEYを優先。
// 以前のOPEN_TOKENも互換用として利用可能。
function getAccessToken() {
	return process.env.KEY || process.env.OPEN_TOKEN || "";
}

function checkAccess(req, reply) {
	const token = getAccessToken();

	if (token && String(req.query?.key || "") !== token) {
		reply
			.code(403)
			.type("text/plain")
			.send("forbidden");

		return false;
	}

	return true;
}

/* ===== ローカル・プライベートアドレス対策 ===== */

function isPrivateHostname(host) {
	const h = String(host || "")
		.toLowerCase()
		.replace(/^\[|\]$/g, "")
		.replace(/\.$/, "");

	if (!h) return true;

	if (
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
		verbatim: true,
	});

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

/* ===== ページ内リンクをApps Script側へ通知 ===== */

function navigationBridge(baseUrl) {
	const escaped = JSON.stringify(baseUrl)
		.replace(/<\//g, "<\\/");

	return `<script>
(() => {
	const BASE = ${escaped};

	const send = (u) => {
		try {
			parent.postMessage(
				{
					type: "sj-nav",
					url: new URL(u, BASE).href
				},
				"*"
			);
		} catch (_) {}
	};

	document.addEventListener("click", (e) => {
		const a =
			e.target &&
			e.target.closest
				? e.target.closest("a[href]")
				: null;

		if (!a) return;

		const href = a.getAttribute("href");

		if (
			!href ||
			href.startsWith("#") ||
			/^(javascript:|data:|mailto:|tel:|blob:)/i.test(href)
		) {
			return;
		}

		e.preventDefault();
		send(href);
	}, true);

	document.addEventListener("submit", (e) => {
		const f = e.target;

		if (
			!f ||
			String(f.method || "get").toLowerCase() !== "get"
		) {
			return;
		}

		e.preventDefault();

		const action =
			f.getAttribute("action") || BASE;

		const u = new URL(action, BASE);
		const data = new FormData(f);

		for (const [k, v] of data.entries()) {
			if (typeof v === "string") {
				u.searchParams.append(k, v);
			}
		}

		send(u.href);
	}, true);

	window.open = function(u) {
		if (u) send(u);
		return null;
	};
})();
</script>`;
}

/* ===== HTMLを書き換える ===== */

function rewriteHtml(html, targetUrl) {
	let out = String(html || "");

	const baseTag =
		`<base href="${targetUrl
			.replace(/&/g, "&amp;")
			.replace(/"/g, "&quot;")}">`;

	if (/<base\b/i.test(out)) {
		out = out.replace(
			/<base\b[^>]*>/i,
			baseTag
		);
	} else if (/<head\b[^>]*>/i.test(out)) {
		out = out.replace(
			/<head\b[^>]*>/i,
			(m) => m + baseTag + navigationBridge(targetUrl)
		);
	} else {
		out =
			`<!doctype html>
<html>
<head>
${baseTag}
${navigationBridge(targetUrl)}
</head>
<body>
${out}
</body>
</html>`;
	}

	return out;
}

/* ===== Renderが対象サイトからHTMLを取得 ===== */

async function fetchPage(targetUrl) {
	let current = targetUrl;

	for (let i = 0; i < 6; i++) {
		const url = await assertPublicTarget(current);

		const response = await fetch(url, {
			redirect: "manual",

			headers: {
				"user-agent":
					"Mozilla/5.0 (compatible; ScramjetRender/1.0)",

				"accept":
					"text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",

				"accept-language":
					"ja,en;q=0.8",
			},
		});

		/* リダイレクト */
		if (
			[301, 302, 303, 307, 308].includes(
				response.status
			)
		) {
			const location =
				response.headers.get("location");

			if (!location) {
				throw new Error(
					"リダイレクト先がありません"
				);
			}

			current =
				new URL(location, url).href;

			continue;
		}

		const text = await response.text();

		if (!response.ok) {
			throw new Error(
				`対象サイトが ${response.status} (${response.statusText}) を返しました`
			);
		}

		return {
			status: response.status,

			contentType:
				response.headers.get("content-type") ||
				"text/html; charset=utf-8",

			html: rewriteHtml(
				text,
				url.href
			),
		};
	}

	throw new Error(
		"リダイレクトが多すぎます"
	);
}

/* ===== Scramjet /open ===== */

fastify.get("/open", (req, reply) => {
	if (!checkAccess(req, reply)) return;

	return reply
		.type("text/html")
		.sendFile("open.html");
});

/* ===== Apps Script用 /page ===== */

fastify.get("/page", async (req, reply) => {
	if (!checkAccess(req, reply)) return;

	const target =
		String(req.query?.url || "");

	if (!target) {
		return reply
			.code(400)
			.type("text/plain")
			.send("url が必要です");
	}

	try {
		const result =
			await fetchPage(target);

		return reply
			.code(200)
			.type(
				result.contentType.includes("text/html")
					? "text/html; charset=utf-8"
					: result.contentType
			)
			.header(
				"Cache-Control",
				"no-store"
			)
			.send(result.html);

	} catch (error) {
		return reply
			.code(502)
			.type("text/plain")
			.send(
				String(
					error?.message || error
				)
			);
	}
});

/* ===== ヘルスチェック ===== */

fastify.get("/", (req, reply) =>
	reply
		.type("text/plain")
		.send("ok")
);

fastify.setNotFoundHandler(
	(req, reply) =>
		reply
			.code(404)
			.send("not found")
);

/* ===== 起動ログ ===== */

fastify.server.on("listening", () => {
	const address =
		fastify.server.address();

	console.log("Listening on:");

	console.log(
		`\thttp://localhost:${address.port}`
	);

	console.log(
		`\thttp://${hostname()}:${address.port}`
	);

	console.log(
		`\thttp://${address.family === "IPv6"
			? `[${address.address}]`
			: address.address
		}:${address.port}`
	);
});

/* ===== 終了処理 ===== */

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

function shutdown() {
	console.log(
		"SIGTERM signal received: closing HTTP server"
	);

	fastify.close();
	process.exit(0);
}

/* ===== ポート ===== */

let port =
	parseInt(process.env.PORT || "");

if (isNaN(port)) {
	port = 8080;
}

fastify.listen({
	port,
	host: "0.0.0.0",
});
