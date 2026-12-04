"use strict";

async function registerSW() {
  if (!("serviceWorker" in navigator)) {
    throw new Error("このブラウザではService Workerを利用できません。");
  }

  const registration = await navigator.serviceWorker.register("/sw.js", {
    scope: "/",
    updateViaCache: "none",
  });

  await navigator.serviceWorker.ready;
  return registration;
}
