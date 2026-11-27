"use strict";
// /open?url=https://example.com でそのURLをScramjet経由で全画面表示する

function showError(message, err) {
	const el = document.createElement("div");
	el.id = "sj-error";
	el.textContent = message + (err ? "\n" + err : "");
	document.body.appendChild(el);
}

(async () => {
	const target = new URLSearchParams(location.search).get("url");
	if (!target) return showError("url パラメータがありません。");

	let url;
	try {
		url = new URL(target);
		if (!/^https?:$/.test(url.protocol)) throw new Error("http/https only");
	} catch (err) {
		return showError("無効なURLです: " + target);
	}

	try {
		await registerSW();

		const { ScramjetController } = $scramjetLoadController();
		const scramjet = new ScramjetController({
			files: {
				wasm: "/scram/scramjet.wasm.wasm",
				all: "/scram/scramjet.all.js",
				sync: "/scram/scramjet.sync.js",
			},
		});
		await scramjet.init();

		const connection = new BareMux.BareMuxConnection("/baremux/worker.js");
		const wispUrl =
			(location.protocol === "https:" ? "wss" : "ws") +
			"://" +
			location.host +
			"/wisp/";
		if ((await connection.getTransport()) !== "/libcurl/index.mjs") {
			await connection.setTransport("/libcurl/index.mjs", [
				{ websocket: wispUrl },
			]);
		}

		const frame = scramjet.createFrame();
		frame.frame.id = "sj-frame";
		document.body.appendChild(frame.frame);
		frame.go(url.toString());
	} catch (err) {
		showError("読み込みに失敗しました。", err.toString());
	}
})();
