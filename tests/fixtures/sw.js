/* E2E fixture service worker: seeds a cache on install. */
self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open("sw-cache").then(function (c) { return c.add("/sw.js"); })
      .then(function () { return self.skipWaiting(); })
  );
});
self.addEventListener("fetch", function () { /* passthrough */ });
