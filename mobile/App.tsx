import { useEffect, useState } from 'react';
import { Alert, Button, Platform, ScrollView, StyleSheet, Text, View, PermissionsAndroid } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { getApp } from '@react-native-firebase/app';
import {
  AuthorizationStatus,
  getInitialNotification,
  getMessaging,
  getToken,
  onMessage,
  onNotificationOpenedApp,
  onTokenRefresh,
  requestPermission,
} from '@react-native-firebase/messaging';

// Your deployed .NET backend (set "extra.apiUrl" in app.json).
const API_URL: string = (Constants.expoConfig?.extra?.apiUrl ?? '').replace(/\/$/, '');
const messaging = getMessaging(getApp());

async function askPermission(): Promise<boolean> {
  if (Platform.OS === 'android') {
    // Android 13+ needs a runtime permission before notifications can be shown.
    if (Platform.Version >= 33) {
      const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      return r === PermissionsAndroid.RESULTS.GRANTED;
    }
    return true;
  }
  const status = await requestPermission(messaging);
  return status === AuthorizationStatus.AUTHORIZED || status === AuthorizationStatus.PROVISIONAL;
}

let lastRegisteredToken: string | null = null;

async function registerWithBackend(token: string) {
  const res = await fetch(`${API_URL}/api/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // Shape expected by the .NET backend's POST /api/devices (RegisterRequest in Api.cs).
    body: JSON.stringify({
      id: token,
      kind: 'token', // native getToken() returns a legacy FCM registration token, not an installation ID
      deviceName: Device.modelName ?? 'Phone',
      platform: Platform.OS, // "android" or "ios"
      previousId: lastRegisteredToken, // lets the backend drop the old token after a refresh
    }),
  });
  if (!res.ok) {
    const detail = await res.json().then((b) => b?.error).catch(() => null);
    throw new Error(`Backend returned ${res.status}${detail ? `: ${detail}` : ''}`);
  }
  lastRegisteredToken = token;
}

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState('Tap "Enable notifications" to start.');
  const [log, setLog] = useState<string[]>([]);
  const add = (line: string) => setLog((l) => [`${new Date().toLocaleTimeString()}  ${line}`, ...l].slice(0, 20));

  useEffect(() => {
    // App is open: Android does NOT show a system notification, so show it ourselves.
    const unsubMsg = onMessage(messaging, async (m) => {
      add(`Foreground: ${m.notification?.title ?? '(no title)'}`);
      Alert.alert(m.notification?.title ?? 'Notification', m.notification?.body ?? '');
    });
    // User tapped a notification while the app was in the background.
    const unsubOpen = onNotificationOpenedApp(messaging, (m) => add(`Opened from background: ${m.notification?.title}`));
    // User tapped a notification that launched the app from a killed state.
    getInitialNotification(messaging).then((m) => m && add(`Launched by: ${m.notification?.title}`));
    // FCM can rotate the token; keep the backend up to date.
    const unsubToken = onTokenRefresh(messaging, async (t) => {
      setToken(t);
      await registerWithBackend(t).catch((e) => add(`Re-register failed: ${e.message}`));
    });
    return () => { unsubMsg(); unsubOpen(); unsubToken(); };
  }, []);

  async function enable() {
    try {
      if (!API_URL || API_URL.includes('YOUR-RENDER-APP')) {
        setStatus('Set extra.apiUrl in app.json to your backend URL, then rebuild.');
        return;
      }
      setStatus('Asking for permission…');
      if (!(await askPermission())) { setStatus('Permission denied. Enable it in system settings.'); return; }
      setStatus('Getting FCM token…');
      const t = await getToken(messaging);
      setToken(t);
      setStatus('Registering with backend…');
      await registerWithBackend(t);
      setStatus('Ready. Close the app or turn on airplane mode, then send a test from the backend.');
      add('Registered with backend');
    } catch (e: any) {
      setStatus(`Error: ${e.message}`);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>FCM Demo</Text>
      <Text style={styles.small}>Backend: {API_URL || '(not set)'}</Text>
      <View style={{ height: 16 }} />
      <Button title="Enable notifications" onPress={enable} />
      <Text style={styles.status}>{status}</Text>
      {token && (
        <>
          <Text style={styles.label}>FCM token (selectable):</Text>
          <Text selectable style={styles.token}>{token}</Text>
        </>
      )}
      <Text style={styles.label}>Events</Text>
      {log.length === 0 ? <Text style={styles.small}>None yet</Text> : log.map((l, i) => <Text key={i} style={styles.small}>{l}</Text>)}
      <StatusBar style="auto" />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, paddingTop: 64 },
  title: { fontSize: 26, fontWeight: '700' },
  status: { marginTop: 16, fontSize: 15 },
  label: { marginTop: 20, fontWeight: '600' },
  token: { fontFamily: Platform.OS === 'android' ? 'monospace' : 'Menlo', fontSize: 11, marginTop: 4 },
  small: { fontSize: 12, color: '#555', marginTop: 2 },
});
