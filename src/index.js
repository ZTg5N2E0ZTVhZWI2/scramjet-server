
"use strict";

function showError(message, err) {
  const el = document.createElement("div");
  el.id = "sj-error";
  el.textContent = message + (err ? "\n" + err : "");
  document.body.appendChild(el);

  try {
    window.parent.postMessage({
      type: "sj-error",
      message: el.textContent
    }, "*");
  } catch (_) {}
}

function sendParent(type, data = {}) {
  try {
    window.parent.postMessage({
      type,
      ...data
    }, "*");
  } catch (_) {}
}

(async () => {
  let scramjetFrame = null;
  let lastUrl = "";

  const params = new URLSearchParams(location.search);
  const target = params.get("url");
  const expires = params.get("exp");
  const signature = params.get("sig");

  // ===== 起動情報確認 =====
  if (!target || !expires || !signature) {
    return showError(
      "起動情報が不足しています。Apps Scriptからもう一度開いてください。"
    );
  }

  // ===== 接続先URL確認 =====
  let url;

  try {
    url = new URL(target);

    if (
      url.protocol !== "http:" &&
      url.protocol !== "https:"
    ) {
      throw new Error("http/https only");
    }

    lastUrl = url.href;

  } catch (err) {
    return showError(
      "無効なURLです。",
      String(err?.message || err)
    );
  }

  // ===== 現在のURL取得 =====
  const getCurrentUrl = () => {
    try {
      const value = scramjetFrame?.url;

      if (
        typeof value === "string" &&
        /^https?:\/\//i.test(value)
      ) {
        return value;
      }

      if (
        value &&
        typeof value.href === "string" &&
        /^https?:\/\//i.test(value.href)
      ) {
        return value.href;
      }

    } catch (_) {}

    return lastUrl || url.href;
  };

  // ===== 親画面へURL通知 =====
  const notifyNavigation = (candidate) => {
    let next = candidate;

    if (
      next &&
      typeof next === "object" &&
      typeof next.url === "string"
    ) {
      next = next.url;
    }

    if (!next) {
      next = getCurrentUrl();
    }

    try {
      const parsed = new URL(String(next));

      if (
        parsed.protocol !== "http:" &&
        parsed.protocol !== "https:"
      ) {
        return;
      }

      lastUrl = parsed.href;

      let title = "";

      try {
        title = String(
          scramjetFrame?.frame?.contentDocument?.title || ""
        ).trim();
      } catch (_) {}

      sendParent("sj-nav", {
        url: lastUrl,
        title
      });

    } catch (_) {}
  };

  try {
    // ===== Service Worker =====
    await registerSW();

    // ===== Scramjet初期化 =====
    const { ScramjetController } = $scramjetLoadController();

    const scramjet = new ScramjetController({
      files: {
        wasm: "/scram/scramjet.wasm.wasm",
        all: "/scram/scramjet.all.js",
        sync: "/scram/scramjet.sync.js",
      },
    });

    await scramjet.init();

    // ===== BareMux初期化 =====
    const connection = new BareMux.BareMuxConnection(
      "/baremux/worker.js"
    );

    // ===== Wisp接続URL =====
    const signedQuery = new URLSearchParams({
      url: url.href,
      exp: expires,
      sig: signature
    }).toString();

    // Libcurlが要求する末尾スラッシュを付ける。
    // URL全体を文字列として扱い、.hrefは使用しない。
    const wispUrl =
      (location.protocol === "https:" ? "wss" : "ws") +
      "://" +
      location.host +
      "/wisp/?" +
      signedQuery +
      "/";

    // ===== Transport設定 =====
    const currentTransport = await connection.getTransport();

    if (currentTransport !== "/libcurl/index.mjs") {
      await connection.setTransport(
        "/libcurl/index.mjs",
        [{
          websocket: wispUrl
        }]
      );
    }

    // ===== Scramjet Frame作成 =====
    const frame = scramjet.createFrame();

    scramjetFrame = frame;

    frame.frame.id = "sj-frame";

    frame.frame.setAttribute(
      "allow",
      "autoplay; fullscreen; picture-in-picture; encrypted-media; clipboard-read; clipboard-write"
    );

    frame.frame.setAttribute(
      "allowfullscreen",
      ""
    );

    // ===== ページ読み込み通知 =====
    frame.frame.addEventListener("load", () => {
      const current = getCurrentUrl();

      let title = "";

      try {
        title = String(
          frame.frame.contentDocument?.title || ""
        ).trim();
      } catch (_) {}

      sendParent("sj-loaded", {
        url: current,
        title
      });

      notifyNavigation(current);
    });

    // ===== URL変更通知 =====
    if (typeof frame.addEventListener === "function") {
      frame.addEventListener(
        "urlchange",
        (event) => {
          notifyNavigation(
            event?.url || getCurrentUrl()
          );
        }
      );
    }

    // ===== 画面へ追加 =====
    document.body.appendChild(frame.frame);

    sendParent("sj-nav", {
      url: url.href
    });

    // ===== 最初のページを開く =====
    frame.go(url.href);

    // ===== Apps Scriptからの操作 =====
    window.addEventListener("message", async (event) => {
      if (event.source !== window.parent) {
        return;
      }

      const data = event.data;

      if (!data || typeof data !== "object") {
        return;
      }

      // ===== ブックマークレット =====
      if (data.type === "sj-bookmarklet") {
        try {
          const code = String(data.code || "");

          if (!code || code.length > 100000) {
            throw new Error(
              "コードが空、または長すぎます。"
            );
          }

          const pageWindow =
            scramjetFrame?.frame?.contentWindow;

          if (!pageWindow) {
            throw new Error(
              "表示中のページがまだ準備できていません。"
            );
          }

          const result = pageWindow.eval(code);

          await Promise.resolve(result);

          sendParent("sj-bookmarklet-result", {
            ok: true
          });

        } catch (error) {
          sendParent("sj-bookmarklet-result", {
            ok: false,
            error: String(error?.message || error)
          });
        }
      }
    });

  } catch (err) {
    showError(
      "Scramjetの起動に失敗しました。",
      String(err?.stack || err?.message || err)
    );
  }
})();
