// Resource shrinking for Android release builds (review C16). R8 code shrinking is already on in the Expo
// template (android.enableMinifyInReleaseBuilds=true), and resource shrinking needs it, so both are set here.
// Read by app.config.js, which says which builds get it.
const { withGradleProperties } = require('expo/config-plugins');

const PROPERTIES = ['android.enableMinifyInReleaseBuilds', 'android.enableShrinkResourcesInReleaseBuilds'];

module.exports = (config) =>
  withGradleProperties(config, (c) => {
    c.modResults = [
      ...c.modResults.filter((item) => !(item.type === 'property' && PROPERTIES.includes(item.key))),
      ...PROPERTIES.map((key) => ({ type: 'property', key, value: 'true' })),
    ];
    return c;
  });
