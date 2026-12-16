// Layered on top of app.json. The phone map is MapLibre (plan 1.20, D33), which
// needs no map key, so nothing about maps is handled here.
//
// This file adds the Sentry plugin, which uploads source maps and debug symbols
// during native builds so crash stacks are readable. It needs SENTRY_AUTH_TOKEN
// of the organisation variant.cjs names (staging: taskdrop-eu) in the build
// environment (apps/mobile/.env.local on this machine, an EAS
// secret for EAS builds); without one the upload is skipped and the build
// still succeeds.
//
// APP_VARIANT (variant.cjs, plan task 5.0a) decides which TaskDrop this is: today's app (not set),
// the staging app, or production. checkVariant() stops a build that mixes the two copies, and runs
// everywhere this file is read: builds, updates, web exports and `expo start`.
const { applyVariant, checkVariant, resolveVariant, sentryOrg, sentryProject } = require('./variant.cjs');

// The same address answers for both Sentry organisations; it passes an EU upload on to the EU servers.
const SENTRY_URL = 'https://sentry.io/';

// Android home-screen widgets (react-native-android-widget; src/widgets/nativeWidgets.android.ts draws them).
// Small is 2x2 cells, medium 4x2; there is no large size. updatePeriodMillis is the platform's 30-minute minimum.
const FONT_DIR = '../../node_modules/@expo-google-fonts/plus-jakarta-sans';
const widget = (name, label, description, cells, preview) => ({
  name,
  label,
  description,
  minWidth: cells === 2 ? '110dp' : '250dp',
  minHeight: '110dp',
  targetCellWidth: cells,
  targetCellHeight: 2,
  maxResizeWidth: cells === 2 ? '250dp' : '420dp',
  maxResizeHeight: '200dp',
  resizeMode: 'horizontal|vertical',
  previewImage: `./assets/widgets/${preview}.png`,
  updatePeriodMillis: 1800000,
});
const HOME_WIDGETS = {
  fonts: [
    `${FONT_DIR}/500Medium/PlusJakartaSans_500Medium.ttf`,
    `${FONT_DIR}/600SemiBold/PlusJakartaSans_600SemiBold.ttf`,
    `${FONT_DIR}/700Bold/PlusJakartaSans_700Bold.ttf`,
  ],
  widgets: [
    widget('EarnSmall', 'TaskDrop · Earn near you', 'Money in open tasks near you', 2, 'earn-small'),
    widget('EarnMedium', 'TaskDrop · Earn near you', 'Money near you and the top three tasks', 4, 'earn-medium'),
    widget('HireSmall', 'TaskDrop · Offers', 'Offers on your task and the best price', 2, 'hire-small'),
    widget('HireMedium', 'TaskDrop · Offers', 'Offers on your task, best first', 4, 'hire-medium'),
  ],
};

module.exports = ({ config }) => {
  const androidBuild = process.env.EAS_BUILD_PLATFORM === 'android' || process.argv.some((a) => /android/i.test(a));
  const problems = checkVariant(process.env, { androidBuild });
  if (problems.length) {
    throw new Error(['Build stopped: this build mixes staging and production.', ...problems.map((p) => ` - ${p}`)].join('\n'));
  }
  const plugins = (config.plugins ?? []).filter((p) => {
    const name = Array.isArray(p) ? p[0] : p;
    return name !== '@sentry/react-native/expo';
  });
  plugins.push(['@sentry/react-native/expo', { url: SENTRY_URL, organization: sentryOrg(process.env), project: sentryProject(process.env) }]);
  // Push on Android needs the Firebase app's google-services.json. It is kept out
  // of git: on EAS it is a file environment variable (GOOGLE_SERVICES_JSON, whose
  // value is the path to the file); on this machine point it at a local file.
  // Without it the build still succeeds and push does not work (docs/FCM.md).
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
  const android = googleServicesFile ? { ...config.android, googleServicesFile } : config.android;
  // App Check on Android (Play Integrity) goes through React Native Firebase.
  // Its app plugin needs google-services.json, so it is only added when the file
  // variable is set; without it (web export on Vercel, no secret) the build sends
  // no App Check header (docs/APP_CHECK.md). The plugin's iOS steps need a plist
  // we do not have, so an iOS build leaves it out.
  // Decide this from variables every EAS job shares, never from `androidBuild`:
  // the fingerprint job sets no EAS_BUILD_PLATFORM, so the plugin was missing
  // there, its hash never matched an APK, and every push built a new APK instead
  // of publishing an update.
  // Its app-check plugin only edits the iOS AppDelegate, so it is left out until iOS.
  if (googleServicesFile && process.env.EAS_BUILD_PLATFORM !== 'ios') plugins.push('@react-native-firebase/app');
  // Android home-screen widgets (src/widgets, docs/design/home-widgets). The plugin only edits the Android project.
  plugins.push(['react-native-android-widget', HOME_WIDGETS]);
  // Smaller release APK (review C16), for the production app. The staging and beta builds are left as they are:
  // any change to their native settings changes the update fingerprint, so installed apps would stop getting
  // updates until a new APK. SHRINK_RESOURCES=1 turns it on for a trial build.
  if (resolveVariant(process.env) === 'production' || process.env.SHRINK_RESOURCES === '1') plugins.push('./plugins/withShrinkResources.js');
  return applyVariant({ ...config, android, plugins }, process.env);
};
