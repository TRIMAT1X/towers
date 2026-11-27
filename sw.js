// Towers: service worker mínimo para mostrar las notificaciones del teléfono
// y abrir la app al tocarlas.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(ws => {
    const w = ws.find(x => x.url.includes('app.html'));
    return w ? w.focus() : self.clients.openWindow('app.html');
  }));
});
