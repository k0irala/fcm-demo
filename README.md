# FCM Push Demo: .NET backend + iPhone web app

A minimal Firebase Cloud Messaging (FCM) setup that pushes notifications to an **iPhone**,
including when the phone is **offline** when you send. It uses only free services.

```
 ┌──────────────┐  1. gets push ID (FID)  ┌─────────────────┐
 │ iPhone PWA   │ ──────────────────────▶ │ Firebase (FCM)  │
 │ (HTML + JS)  │                         │  free           │
 └──────┬───────┘                         └───────▲─────────┘
        │ 2. POST /api/devices                    │ 4. FCM → Apple push service → iPhone
        ▼                                         │    (stored up to 28 days if offline)
 ┌──────────────────────────┐  3. send (Admin SDK)│
 │ .NET 10 API (Render free)│ ────────────────────┘
 └──────────────────────────┘
```

## Why a web app (PWA) and not a native iOS app?

| | Native iOS app (Swift/Flutter/React Native) | **Web app installed to Home Screen (this repo)** |
|---|---|---|
| Cost | **$99/year** Apple Developer Program. A free Apple ID can't enable the Push Notifications capability or create an APNs key | **Free** |
| Needs a Mac + Xcode | Yes | No |
| iOS version | Any | iOS **16.4+** |
| Offline delivery | Yes (APNs stores it) | Yes (FCM + Apple's web push service store it) |

The backend already builds a message with **APNs** and **Android** settings too, so if you later
build a native app, the same `/api/send` endpoint works unchanged (see "Going native" below).

## How offline delivery works

You don't have to write any "offline queue" code. FCM and Apple's push service store
the message for you, as long as the message says how long to keep it. See `PushService.BuildMessage`:

| Platform | Setting | Value used |
|---|---|---|
| Web push (this PWA) | `TTL` header | 2,419,200 s (28 days, the FCM maximum) |
| Web push | `Urgency` header | `high` |
| APNs (native iOS) | `apns-expiration` | now + 28 days |
| APNs | `apns-priority` | `10` (deliver immediately) |
| Android | `ttl` / `priority` | 28 days / `high` |

When the phone comes back online inside that window, the notification is shown even if the app is closed.
Limits to know about:
- FCM keeps at most **100 pending messages** per device. Past that, it drops them all and sends a "deleted messages" signal.
- If the phone stays offline longer than the TTL, the message is thrown away.
- With `TTL=0` ("now or never"), an offline phone never gets the message.

---

## Step 1: Firebase project (free Spark plan)

1. Go to https://console.firebase.google.com → **Add project** (Google Analytics is optional; you can turn it off).
2. **Project settings (gear icon) → General → Your apps → Web (`</>`)**. Register an app (no Hosting needed).
   Copy the `firebaseConfig` values: `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`.
3. **Project settings → Cloud Messaging → Web configuration → Web Push certificates → Generate key pair**.
   Copy the **key pair** string. This is your **VAPID key**.
4. **Project settings → Service accounts → Generate new private key**. A JSON file downloads.
   **This is a secret.** Never commit it (it's already in `.gitignore`).
5. Check that **Firebase Cloud Messaging API (V1)** shows *Enabled* on the Cloud Messaging tab.
   (The old "legacy API" isn't needed.)

## Step 2: Run locally (optional)

```powershell
cd src/FcmDemo.Api
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\path\to\service-account.json"
$env:ADMIN_KEY = "pick-a-password"
# Put the web config in src/FcmDemo.Api/appsettings.Local.json (git-ignored):
#   { "FirebaseWeb": { "ApiKey": "...", "AuthDomain": "...", "ProjectId": "...",
#     "StorageBucket": "...", "MessagingSenderId": "...", "AppId": "...", "VapidKey": "..." } }
dotnet run
```

Open the URL it prints in Chrome or Edge on your PC to try push on desktop.
**An iPhone needs HTTPS**, so test the phone against the deployed site (Step 3).

## Step 3: Deploy for free on Render

Render's free web service runs the Dockerfile, gives you an `https://….onrender.com` URL, and needs no credit card.

1. Push this folder to a GitHub repo of your own:
   ```powershell
   git init; git add .; git commit -m "FCM demo"
   gh repo create fcm-demo --private --source . --push
   ```
2. Go to https://dashboard.render.com → **New → Blueprint** → pick the repo. Render reads `render.yaml`.
3. Fill in the environment variables it asks for:

   | Variable | Value |
   |---|---|
   | `FIREBASE_SERVICE_ACCOUNT_JSON` | The **entire contents** of the service-account JSON file |
   | `FirebaseWeb__ApiKey` … `FirebaseWeb__AppId` | Values from Step 1.2 |
   | `FirebaseWeb__VapidKey` | Key pair from Step 1.3 |
   | `ADMIN_KEY` | Render generates one. See it under *Environment* |

4. Wait for the deploy, then open `https://<your-app>.onrender.com/api/health`. It should show
   `"firebaseConfigured": true`.

Free tier notes: the service **sleeps after 15 min idle**, and the first request then takes about 1 minute.
The disk is wiped on restart, so the device list is lost. The app **re-registers itself every
time you open it**, so after a restart, open the app on the phone once.
(The notification itself doesn't depend on the server being awake. FCM holds it.)

Other free hosts that run the same Dockerfile: Azure App Service **F1** (free tier, `az webapp up`),
Google Cloud Run (free monthly quota, needs a billing account), Fly.io, Koyeb.

## Step 4: Install on your iPhone and test

1. On the iPhone (iOS 16.4+), open `https://<your-app>.onrender.com` in **Safari**.
2. Tap **Share → Add to Home Screen → Add**.
3. Open **FCM Demo from the Home Screen** (not from Safari) → **Enable notifications** → **Allow**.
4. **Test while the app is closed:** tap **Send now**, swipe the app away, and the notification should appear.
5. **Test offline delivery (phone only):**
   1. Tap **In 60 s**.
   2. Close the app and turn on **Airplane Mode** right away.
   3. Wait at least 60 s. The server sends while the phone is offline.
   4. Turn Airplane Mode off. The notification arrives within a few seconds.
6. **Test from your laptop:** open the same URL on your PC → section 3 → enter the `ADMIN_KEY` →
   pick your iPhone → **Send**. Put the phone in Airplane Mode first, send, then reconnect.

If nothing arrives, check: Settings → Notifications → FCM Demo is allowed, Focus / Do Not Disturb
is off, and look at the Log box in the app and the Render logs.

---

## API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/health` | – | Status, and whether Firebase is configured |
| GET | `/api/config` | – | Public Firebase web config for the frontend |
| POST | `/api/devices` | – | `{ id, kind: "fid"\|"token", deviceName, platform, previousId? }` |
| POST | `/api/devices/test` | – | `{ id, delaySeconds }`: a device sends a test to itself |
| GET | `/api/devices` | `X-Admin-Key` | List registered devices |
| DELETE | `/api/devices?id=` | `X-Admin-Key` | Remove a device |
| POST | `/api/send` | `X-Admin-Key` | `{ id?, title, body, link?, delaySeconds? }`. Leave out `id` to send to all devices |

Example (PowerShell):
```powershell
Invoke-RestMethod -Method Post https://<your-app>.onrender.com/api/send `
  -Headers @{ "X-Admin-Key" = "<ADMIN_KEY>" } -ContentType "application/json" `
  -Body '{"title":"Hi","body":"From PowerShell"}'
```

## Code tour

| File | What it does |
|---|---|
| `src/FcmDemo.Api/Program.cs` | Starts Firebase Admin from `FIREBASE_SERVICE_ACCOUNT_JSON`, serves the PWA |
| `src/FcmDemo.Api/PushService.cs` | Builds the cross-platform message with offline TTLs and sends it |
| `src/FcmDemo.Api/Api.cs` | Minimal API endpoints |
| `src/FcmDemo.Api/TokenStore.cs` | Device registry (in memory + JSON file; use a database in production) |
| `wwwroot/app.js` | Asks permission, gets the push ID, registers it, handles foreground messages |
| `wwwroot/firebase-messaging-sw.js` | Service worker that shows notifications when the app is closed |
| `wwwroot/manifest.webmanifest` | Makes the site installable as a Home Screen app |

**Installation IDs (FID) vs tokens.** Firebase JS SDK 12+/13 deprecates `getToken()` in favour of
`register()` + `onRegistered()`, which identify the device by its Firebase Installation ID. On the
server, `Message.Token` is deprecated in favour of `Message.Fid`. The app uses the FID by default and
falls back to the legacy token automatically. You can also force the token under *Show device ID*.

## Going native later (needs the $99 Apple Developer Program)

1. Apple Developer → Certificates, IDs & Profiles → **Keys** → create a key with **APNs** → download the `.p8`.
2. Firebase → Project settings → Cloud Messaging → **Apple app configuration** → upload the `.p8` with its Key ID and Team ID.
3. In the app, add the Firebase iOS SDK (or `@react-native-firebase/messaging` / Flutter `firebase_messaging`),
   enable the *Push Notifications* and *Background Modes → Remote notifications* capabilities, and POST the FCM ID
   to `/api/devices` with `platform: "ios"`.
4. No backend changes are needed. The `Apns` block in `PushService` already sets `apns-expiration` and `apns-priority`.

## Resources

**Firebase / FCM**
- FCM overview: https://firebase.google.com/docs/cloud-messaging
- Set up a JavaScript (web) client: https://firebase.google.com/docs/cloud-messaging/js/client
- Receive messages on web: https://firebase.google.com/docs/cloud-messaging/js/receive
- Build send requests (platform overrides): https://firebase.google.com/docs/cloud-messaging/send-message
- Message lifetime / TTL / offline storage: https://firebase.google.com/docs/cloud-messaging/concept-options#lifetime
- Manage tokens and stale devices: https://firebase.google.com/docs/cloud-messaging/manage-tokens
- Pricing (FCM is free on the Spark plan): https://firebase.google.com/pricing

**.NET**
- Firebase Admin .NET SDK setup: https://firebase.google.com/docs/admin/setup
- Source and samples: https://github.com/firebase/firebase-admin-dotnet
- NuGet `FirebaseAdmin`: https://www.nuget.org/packages/FirebaseAdmin

**iOS web push**
- WebKit: Web Push for Web Apps on iOS and iPadOS: https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
- Apple: Sending web push notifications: https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers
- APNs headers (`apns-expiration`, `apns-priority`): https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns

**Hosting**
- Render free tier: https://render.com/docs/free
- Render Blueprints (`render.yaml`): https://render.com/docs/blueprint-spec
- Azure App Service free tier: https://azure.microsoft.com/pricing/details/app-service/
