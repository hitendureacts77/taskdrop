import { registerRootComponent } from 'expo';

import App from './App';
import { installGlobalErrorHandlers } from './src/lib/globalErrors';
import { captureGoogleReturn } from './src/lib/googleRedirect';
import { finishPaymentReturn } from './src/lib/links';
import { installMonitoring, withMonitoring } from './src/lib/monitoring';
import { pinWebTextSize } from './src/lib/webTextSize';

// Before monitoring starts: Google's sign-in token leaves the address bar before anything can record the address.
if (process.env.EXPO_OS === 'web') captureGoogleReturn();

// First, so even a failure while the app is starting up is caught and reported.
installMonitoring();
installGlobalErrorHandlers();

if (process.env.EXPO_OS === 'web') {
  // Back from paying: close the tab Razorpay was opened in, before the app loads.
  finishPaymentReturn();
  // Text at the same size as the Android app, not enlarged by the phone browser.
  pinWebTextSize();
  // The web build keeps its own navigation (tab bar, side menu) in App.tsx.
  // registerRootComponent calls AppRegistry.registerComponent('main', () => App);
  // It also ensures that whether you load the app in Expo Go or in a native build,
  // the environment is set up appropriately
  registerRootComponent(withMonitoring(App));
} else {
  // iOS and Android start in Expo Router (src/app/_layout.tsx), which gives the
  // five main tabs the system's native tab bar. It registers the root itself.
  require('expo-router/entry');
  // Android home-screen widgets: the task the launcher wakes to draw or refresh them (src/widgets). The
  // platform file makes this a no-op on iOS, and the web branch above never reaches it.
  if (process.env.EXPO_OS === 'android') {
    (require('./src/widgets/nativeWidgets') as typeof import('./src/widgets/nativeWidgets')).registerWidgets();
  }
}
