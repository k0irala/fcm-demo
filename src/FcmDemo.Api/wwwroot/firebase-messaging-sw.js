// Firebase Cloud Messaging service worker.
//
// This file runs in the background even when the app is closed. When FCM delivers a push
// (including one that was queued while the phone was offline), the Firebase SDK here
// displays the notification automatically, using the `notification` part of the message.
//
// The Firebase config is passed in the query string by app.js, because a service worker
// must set up its push handling synchronously on start-up (no awaiting a fetch first).

importScripts('https://www.gstatic.com/firebasejs/13.5.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging-compat.js');

const config = JSON.parse(new URL(self.location).searchParams.get('config') || '{}');
firebase.initializeApp(config);
const messaging = firebase.messaging();

// Called for background messages. Because our backend always sends a `notification`
// payload, the SDK already shows it - we only log here. (Safari on iOS requires that
// every push shows a notification, otherwise it may revoke push permission.)
messaging.onBackgroundMessage((payload) => {
  console.log('[sw] background message', payload);
});

// Open (or focus) the app when the notification is tapped.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification?.data?.FCM_MSG?.data?.url || '/';
  event.waitUntil((async () => {
    const all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = all.find((c) => new URL(c.url).origin === self.location.origin);
    if (open) return open.focus();
    return clients.openWindow(url);
  })());
});

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(clients.claim()));
