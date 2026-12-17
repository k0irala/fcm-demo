import { registerRootComponent } from 'expo';
import { getApp } from '@react-native-firebase/app';
import { getMessaging, setBackgroundMessageHandler } from '@react-native-firebase/messaging';

import App from './App';

// Runs when a message arrives while the app is in the background or killed.
// Messages with a `notification` payload (which our .NET backend sends) are shown
// by Android itself, even if the app is closed - this handler is only for extra work.
// It must be registered here, outside any component.
setBackgroundMessageHandler(getMessaging(getApp()), async (msg) => {
  console.log('Background message', msg.messageId);
});

registerRootComponent(App);
