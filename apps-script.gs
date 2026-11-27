// Apps Script側: Renderの /open にURLを渡して開く/リンクを返す
const RENDER_BASE = "https://YOUR-APP.onrender.com"; // ← RenderのURL
const OPEN_TOKEN = "YOUR_TOKEN";                      // ← RenderのOPEN_TOKEN

function buildOpenUrl(target) {
  return RENDER_BASE + "/open?url=" + encodeURIComponent(target) +
         "&key=" + encodeURIComponent(OPEN_TOKEN);
}

// Webアプリとして公開: https://script.google.com/.../exec?url=https://example.com
function doGet(e) {
  const target = e.parameter.url;
  if (!target) return ContentService.createTextOutput("url が必要です");
  const link = buildOpenUrl(target);
  return HtmlService.createHtmlOutput(
    '<body style="background:#fff"><script>window.top.location.href=' +
    JSON.stringify(link) + ';</script><a href="' + link + '" target="_top">開く</a></body>'
  );
}
