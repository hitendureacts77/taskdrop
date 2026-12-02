// Metro config for the TaskDrop monorepo: watch the workspace root so Metro can
// resolve the shared @taskdrop/* packages, and read node_modules from both the
// app and the root.
// getSentryExpoConfig is Expo's default config plus a serializer that gives each
// bundle a Debug ID, so Sentry can match crashes to uploaded source maps.
const { getSentryExpoConfig } = require('@sentry/react-native/metro');
const path = require('path');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getSentryExpoConfig(projectRoot);

config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

// Hierarchical lookup stays ON, deliberately.
//
// Turning it off restricts resolution to the two folders above, which breaks
// any dependency npm nests rather than hoists. react-native is exactly that
// case: it depends on @react-native/virtualized-lists, npm installs it at
// react-native/node_modules/@react-native/virtualized-lists, and with
// hierarchical lookup disabled Metro never looks there — so FlatList and Modal
// fail to resolve and the Android bundle dies.
//
// It did not show up on web, because react-native-web imports neither.
config.resolver.disableHierarchicalLookup = false;

// Phone apps: a module is read and run when something first uses it, not all at start-up, so a screen
// nobody opens costs nothing on the way in (speed review C1). The website keeps Expo's default. A module
// that must run at start needs a bare `import './x'` or a call; navigation/registry.tsx uses getters.
const getTransformOptions = config.transformer.getTransformOptions;
config.transformer.getTransformOptions = async (...args) => {
  const base = (await getTransformOptions?.(...args)) ?? {};
  if (args[1]?.platform === 'web') return base;
  return { ...base, transform: { ...base.transform, inlineRequires: true } };
};

// Website: Sentry's React Native SDK asks for expo-router inside a try/catch (route names for traces).
// The website never runs expo-router (App.tsx has its own navigation), but that one `require` put all of
// it, about 450 KB, into the first script (speed review J1). There it resolves to an empty module, so
// Sentry finds no router and skips that part, as it would in an app without expo-router.
const resolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (
    platform === 'web' &&
    (moduleName === 'expo-router' || moduleName.startsWith('expo-router/')) &&
    /[\\/]@sentry[\\/]react-native[\\/]/.test(context.originModulePath)
  ) {
    return { type: 'empty' };
  }
  return (resolveRequest ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
