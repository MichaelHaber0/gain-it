// Shows reminder notifications and opens the right screen when one is tapped.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  const msg = e.data ? e.data.json() : { title: 'GAIN IT', body: '' };
  e.waitUntil(self.registration.showNotification(msg.title, { body: msg.body, icon: '/icons/icon-192.png', data: { url: msg.url || '#/home' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(`/${e.notification.data?.url || ''}`, self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => (list[0] ? list[0].navigate(url).then((c) => c.focus()) : self.clients.openWindow(url))));
});
