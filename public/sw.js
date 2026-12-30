// Logos 已停用 Service Worker（PWA / 在线壳直载线上站点）。
// 此文件仅用于让早期注册过 sw.js 的浏览器在下一次更新检查时取到自毁脚本，
// 清空旧缓存并注销自身，避免旧缓存长期驻留。页面不再注册新 SW。
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll({ type: "window" }))
      .then((clients) => {
        for (const client of clients) client.navigate(client.url);
      })
  );
});

// 不再拦截任何 fetch：所有请求直接走网络，不写入缓存。
