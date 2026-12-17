// FCM client for the web app (works as an installed PWA on iPhone, iOS 16.4+).
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {
  getMessaging, isSupported, register, onRegistered, getToken, onMessage,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging.js';

const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => localStorage.getItem(k) || '',
  set: (k, v) => localStorage.setItem(k, v),
};

function log(...args) {
  const line = `[${new Date().toLocaleTimeString()}] ${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`;
  console.log(line);
  $('log').textContent = `${line}\n${$('log').textContent}`;
}
function banner(text, ok = false) {
  const b = $('banner');
  b.textContent = text;
  b.className = ok ? 'banner ok' : 'banner';
  b.hidden = !text;
}
async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(data?.error || `${res.status} ${res.statusText}`);
  return data;
}

// ---------------------------------------------------------------------------------
const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = window.navigator.standalone === true
  || window.matchMedia('(display-mode: standalone)').matches;

let messaging;
let swRegistration;
let vapidKey;

function defaultDeviceName() {
  if (isIos) return /iPad/.test(navigator.userAgent) ? 'My iPad' : 'My iPhone';
  if (/Android/.test(navigator.userAgent)) return 'My Android';
  if (/Mac/.test(navigator.platform)) return 'My Mac';
  if (/Win/.test(navigator.platform)) return 'My Windows PC';
  return 'My browser';
}

function renderStatus() {
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  $('perm-status').textContent = perm;
  $('perm-status').className = perm === 'granted' ? 'ok' : perm === 'denied' ? 'err' : '';
  const id = store.get('deviceId');
  $('reg-status').textContent = id ? `yes (${store.get('deviceIdKind')})` : 'no';
  $('reg-status').className = id ? 'ok' : '';
  $('device-id').value = id;
  document.querySelectorAll('#selftest-card button').forEach((b) => { b.disabled = !id; });
}

async function init() {
  $('device-name').value = store.get('deviceName') || defaultDeviceName();
  $('admin-key').value = store.get('adminKey');
  $('legacy-token').checked = store.get('legacyToken') === '1';
  renderStatus();

  const cfg = await api('/api/config');
  if (!cfg.configured) {
    banner('The server has no Firebase web config yet. Set the FirebaseWeb__* environment variables (see README).');
    $('enable-btn').disabled = true;
    return;
  }
  vapidKey = cfg.vapidKey;

  if (isIos && !isStandalone) {
    $('ios-install').hidden = false;
    $('device-card').hidden = true;
    $('selftest-card').hidden = true;
    return;
  }

  if (!(await isSupported())) {
    banner('Push messaging is not supported in this browser. On iPhone, use iOS 16.4+ and open the app from the Home Screen.');
    $('enable-btn').disabled = true;
    return;
  }

  const app = initializeApp(cfg.firebase);
  messaging = getMessaging(app);

  // The service worker gets the Firebase config through its URL (see firebase-messaging-sw.js).
  const swUrl = `/firebase-messaging-sw.js?config=${encodeURIComponent(JSON.stringify(cfg.firebase))}`;
  swRegistration = await navigator.serviceWorker.register(swUrl, { scope: '/' });
  await navigator.serviceWorker.ready;
  log('Service worker ready');

  // Message received while the app is open in the foreground: show it ourselves.
  onMessage(messaging, (payload) => {
    log('Foreground message', payload.notification);
    const { title = 'Notification', body = '' } = payload.notification || {};
    swRegistration.showNotification(title, { body, icon: '/icons/icon-192.png' });
    banner(`📩 ${title}: ${body}`, true);
  });

  // Already allowed earlier? Re-register silently so the server always has a fresh ID
  // (free hosting forgets devices on restart).
  if (Notification.permission === 'granted') {
    enable(false).catch((e) => log('Auto re-register failed:', e.message));
  }
}

/** Gets this device's push ID (FID by default, legacy token as fallback) and registers it with the backend. */
async function enable(fromButton = true) {
  $('enable-btn').disabled = true;
  try {
    // iOS needs the permission prompt to come straight from a tap.
    if (Notification.permission === 'default') {
      const result = await Notification.requestPermission();
      log('Permission:', result);
    }
    renderStatus();
    if (Notification.permission !== 'granted') {
      throw new Error('Notifications are blocked. On iPhone: Settings → Notifications → FCM Demo → Allow.');
    }

    let id; let kind;
    const options = { vapidKey, serviceWorkerRegistration: swRegistration };

    if (!$('legacy-token').checked) {
      try {
        // New Firebase API: the app instance is identified by its Firebase Installation ID.
        let fid;
        onRegistered(messaging, (value) => { fid = value; });
        await register(messaging, options);  // resolves after onRegistered has been called
        if (!fid) throw new Error('register() finished without an installation ID');
        id = fid; kind = 'fid';
      } catch (e) {
        log('Installation-ID registration failed, falling back to legacy token:', e.message);
      }
    }
    if (!id) {
      id = await getToken(messaging, options);
      kind = 'token';
    }

    const previousId = store.get('deviceId');
    const name = $('device-name').value.trim() || defaultDeviceName();
    await api('/api/devices', {
      method: 'POST',
      body: JSON.stringify({ id, kind, deviceName: name, platform: isIos ? 'ios-pwa' : 'web', previousId }),
    });
    store.set('deviceId', id);
    store.set('deviceIdKind', kind);
    store.set('deviceName', name);
    log(`Registered with server (${kind})`);
    if (fromButton) banner('Notifications enabled. Try a test below!', true);
  } catch (e) {
    log('Enable failed:', e.message);
    banner(e.message);
  } finally {
    $('enable-btn').disabled = false;
    renderStatus();
  }
}

async function selfTest(delaySeconds) {
  try {
    const r = await api('/api/devices/test', {
      method: 'POST',
      body: JSON.stringify({ id: store.get('deviceId'), delaySeconds }),
    });
    log('Self-test', r);
    banner(delaySeconds
      ? `Scheduled in ${delaySeconds}s. Close the app and turn on Airplane Mode now, then turn it off after ${delaySeconds}s.`
      : 'Sent! Look for the notification.', true);
  } catch (e) {
    log('Self-test failed:', e.message);
    banner(e.message);
  }
}

// ---- Admin / dashboard ------------------------------------------------------------
const adminHeaders = () => ({ 'X-Admin-Key': $('admin-key').value });

async function refreshDevices() {
  store.set('adminKey', $('admin-key').value);
  try {
    const devices = await api('/api/devices', { headers: adminHeaders() });
    const sel = $('target');
    sel.innerHTML = '<option value="">All registered devices</option>';
    for (const d of devices) {
      const opt = document.createElement('option');
      opt.value = d.id;
      opt.textContent = `${d.deviceName} · ${d.platform} · ${d.kind} · ${new Date(d.registeredAt).toLocaleString()}`;
      sel.append(opt);
    }
    log(`${devices.length} device(s) registered`);
  } catch (e) {
    log('Could not load devices:', e.message);
    banner(e.message);
  }
}

async function sendFromDashboard() {
  store.set('adminKey', $('admin-key').value);
  $('send-btn').disabled = true;
  try {
    const r = await api('/api/send', {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({
        id: $('target').value || null,
        title: $('title').value,
        body: $('body').value,
        delaySeconds: Number($('delay').value) || 0,
      }),
    });
    log('Send result', r);
    if (r.scheduled) banner(`Scheduled for ${r.devices} device(s) in ${r.delaySeconds}s.`, true);
    else {
      const ok = r.results.filter((x) => x.success).length;
      banner(`Delivered to FCM for ${ok}/${r.results.length} device(s).`, ok === r.results.length);
    }
  } catch (e) {
    log('Send failed:', e.message);
    banner(e.message);
  } finally {
    $('send-btn').disabled = false;
  }
}

// ---- Wire up -------------------------------------------------------------------------
$('enable-btn').addEventListener('click', () => enable(true));
$('copy-btn').addEventListener('click', () => navigator.clipboard.writeText($('device-id').value));
$('legacy-token').addEventListener('change', (e) => store.set('legacyToken', e.target.checked ? '1' : '0'));
document.querySelectorAll('#selftest-card button').forEach((b) =>
  b.addEventListener('click', () => selfTest(Number(b.dataset.delay))));
$('refresh-btn').addEventListener('click', refreshDevices);
$('send-btn').addEventListener('click', sendFromDashboard);
$('admin').addEventListener('toggle', (e) => { if (e.target.open) refreshDevices(); });

init().catch((e) => { log('Init failed:', e.message); banner(e.message); });
