# FCM Demo – React Native (Expo) app

A React Native app that receives Firebase Cloud Messaging (FCM) push notifications
sent by the .NET backend in `../src/FcmDemo.Api`.

| Platform | Status | Cost |
|---|---|---|
| Android | Ready to build and install | Free |
| iOS | Same code. Needs an APNs key (paid Apple Developer account, $99/yr). Until then, use the PWA served by the backend. | Paid |

## How offline delivery works

The backend sends a **notification** message with `android.priority = high` and
`ttl = 28 days`. If the phone is off or offline, FCM stores the message and delivers
it when the phone reconnects (within 28 days). Android shows it even if the app is
closed, because a notification payload is displayed by the system, not by your JS code.

## Free resources used

- **Firebase (Spark plan, free)**: FCM has no message limits. https://console.firebase.google.com
- **Expo EAS Build (free tier)**: builds the APK in the cloud, so you don't need a full Android SDK setup. https://expo.dev/signup
- **React Native Firebase docs**: https://rnfirebase.io/messaging/usage
- **Expo + RN Firebase guide**: https://docs.expo.dev/guides/using-firebase/
- **FCM message options (TTL, priority)**: https://firebase.google.com/docs/cloud-messaging/concept-options

## Setup

### 1. Add an Android app in Firebase

1. Firebase console → your project (the same one the backend uses) → **Add app → Android**.
2. Package name: `com.example.fcmdemo` (or change it in `app.json` and use yours).
3. Download **google-services.json** and put it in this folder (next to `app.json`).

### 2. Point the app at your backend

In `app.json`, set `expo.extra.apiUrl` to the deployed backend, for example
`https://fcm-demo.onrender.com`.

### 3. Build the APK (free, in the cloud)

```powershell
npm install -g eas-cli
eas login
eas build -p android --profile preview
```

When it finishes, EAS gives you a link and a QR code. Open it on the Android phone,
download the APK and install it (allow "install unknown apps" if asked).

*Alternative (local build):* install Android Studio, plug the phone in over USB with USB
debugging on, then run `npx expo run:android`.

### 4. Test

1. Open the app → **Enable notifications** → allow. The app registers its FCM token with the backend.
2. **App open:** send a test from the backend. An alert appears in the app.
3. **App closed:** swipe the app away and send again. The notification shows in the system tray.
4. **Offline:** turn on airplane mode, send a notification from the backend, wait, then
   turn airplane mode off. The notification arrives within seconds of reconnecting.

Send from the backend's web page, or directly:

```powershell
curl.exe -X POST https://YOUR-RENDER-APP.onrender.com/api/send -H "Content-Type: application/json" -H "X-Admin-Key: YOUR_ADMIN_KEY" -d '{\"title\":\"Hello\",\"body\":\"From .NET\"}'
```

Add `"id": "<device id>"` to the body to send to one device. Leaving out `id` sends to every registered device (Android app and iPhone PWA). The app registers itself with `kind: "token"`.

### Troubleshooting

- **Nothing arrives while the app is closed on Xiaomi, Oppo, Vivo, Huawei or OnePlus:** these
  phones kill background apps. Settings → Apps → FCM Demo → Battery → **No restrictions**
  (and allow Autostart if the option exists).
- **Permission prompt never appears:** Android 13+ asks only once. Enable notifications in
  Settings → Apps → FCM Demo → Notifications.
- **`Backend returned 404/502`:** check `apiUrl`. Render's free tier sleeps after 15 minutes,
  so the first request can take about 50 seconds.

## Adding iOS later

1. Join the Apple Developer Program, create an **APNs Auth Key (.p8)**, and upload it in
   Firebase → Project settings → Cloud Messaging → Apple app configuration.
2. Add an iOS app in Firebase with bundle ID `com.example.fcmdemo`, and put
   **GoogleService-Info.plist** in this folder.
3. Run `eas build -p ios --profile preview` (EAS builds in the cloud, so no Mac is needed).

The backend already includes the APNs settings, so it needs no changes.
