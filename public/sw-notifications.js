/* AEGEA Service Worker Push & Lock-Screen Notification Handler */

self.addEventListener('push', (event) => {
  if (!event) return;
  let data = {
    title: 'AEGEA · تقرير الصباح',
    body: 'تقرير الطقس وتذكير الزيارة والتوصية الغذائية جاهز.',
    url: '/',
  };

  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        data = {
          title: parsed.title || data.title,
          body: parsed.body || data.body,
          url: parsed.url || '/',
        };
      }
    }
  } catch {
    try {
      const text = event.data && event.data.text ? event.data.text() : '';
      if (text) data.body = text;
    } catch {
      // keep default payload
    }
  }

  const options = {
    body: data.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: 'aegea-daily-briefing',
    renotify: true,
    requireInteraction: true,
    silent: false,
    vibrate: [250, 120, 250],
    data: { url: data.url || '/' },
  };

  event.waitUntil(self.registration.showNotification(data.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification && event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
