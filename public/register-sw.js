"use strict";
async function registerSW() {
	if (!navigator.serviceWorker) throw new Error("Service worker unavailable (https required).");
	await navigator.serviceWorker.register("./sw.js");
}
