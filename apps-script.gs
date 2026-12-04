/**
 * Apps Script -> Render Scramjet launcher
 * Script Properties:
 *   RENDER_BASE_URL = https://scramjet-server.onrender.com
 *   RENDER_KEY      = Render の KEY と同じ値
 */

function getRenderConfig_() {
  const props = PropertiesService.getScriptProperties();
  const baseUrl = String(props.getProperty("RENDER_BASE_URL") || "").replace(/\/$/, "");
  const key = String(props.getProperty("RENDER_KEY") || "");

  if (!/^https:\/\//i.test(baseUrl)) {
    throw new Error("スクリプトプロパティ RENDER_BASE_URL を設定してください。");
  }
  if (!key) {
    throw new Error("スクリプトプロパティ RENDER_KEY を設定してください。");
  }

  return { baseUrl, key };
}

function getPage(targetUrl) {
  const config = getRenderConfig_();
  const target = normalizeTargetUrl_(targetUrl);

  const response = UrlFetchApp.fetch(config.baseUrl + "/api/launch", {
    method: "post",
    contentType: "application/json",
    headers: { "X-Proxy-Key": config.key },
    payload: JSON.stringify({ url: target }),
    muteHttpExceptions: true,
    followRedirects: false,
  });

  const status = response.getResponseCode();
  const body = response.getContentText();
  let data;
  try {
    data = JSON.parse(body);
  } catch (error) {
    throw new Error("RenderからJSON以外の応答が返りました: " + body.slice(0, 300));
  }

  if (status < 200 || status >= 300) {
    throw new Error(data.error || ("Render API error: " + status));
  }
  if (!data.path || !String(data.path).startsWith("/open?")) {
    throw new Error("Renderから正しい起動パスが返りませんでした。");
  }

  return {
    renderUrl: config.baseUrl + data.path,
    path: data.path,
    expiresAt: data.expiresAt || null,
    title: target,
  };
}

function openLink(targetUrl) {
  return getPage(targetUrl).renderUrl;
}

function warmUp() {
  const config = getRenderConfig_();
  const response = UrlFetchApp.fetch(config.baseUrl + "/health", {
    muteHttpExceptions: true,
  });
  return response.getResponseCode() === 200 && response.getContentText().trim() === "ok";
}

function normalizeTargetUrl_(value) {
  let target = String(value || "").trim();
  if (!target) throw new Error("URLを入力してください。");
  if (!/^https?:\/\//i.test(target)) target = "https://" + target;

  // Apps Scriptの実行環境に依存するURLコンストラクターを使わず検査する。
  if (!/^https?:\/\/[^\s/?#]+(?:[/?#][^\s]*)?$/i.test(target)) {
    throw new Error("URLの形式が正しくありません。");
  }
  return target;
}

function doGet(e) {
  try {
    const target = e && e.parameter ? e.parameter.url : "";
    if (!target) {
      return HtmlService.createHtmlOutput(
        '<!doctype html><meta charset="utf-8"><p>URLを指定してください。?url=https://www.google.com/</p>'
      );
    }

    const result = getPage(target);
    const safeUrl = JSON.stringify(result.renderUrl).replace(/</g, "\\u003c");
    return HtmlService.createHtmlOutput(
      '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
      '<p>Scramjetを開いています...</p><a href="' + result.renderUrl.replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '" target="_top">開かない場合はこちら</a>' +
      '<script>window.top.location.replace(' + safeUrl + ');</script></body></html>'
    );
  } catch (error) {
    return HtmlService.createHtmlOutput(
      '<!doctype html><meta charset="utf-8"><pre>' +
      String(error && error.message ? error.message : error).replace(/[&<>]/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c];
      }) +
      '</pre>'
    );
  }
}
