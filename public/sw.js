self.addEventListener("push", (event) => {
  const { title, project, task } = event.data.json();
  event.waitUntil(
    self.registration.showNotification(title, {
      body: project,
      tag: task,
      data: task,
      icon: "/logo.png",
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const task = event.notification.data;
  event.waitUntil(
    (async () => {
      const [page] = await clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      if (page) {
        await page.focus();
        page.postMessage({ task });
      } else await clients.openWindow("/#task=" + encodeURIComponent(task));
    })(),
  );
});
