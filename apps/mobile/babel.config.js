module.exports = function (api) {
  api.cache(true);
  return {
    presets: ["babel-preset-expo"],
    // Reanimated 4 uses the worklets plugin. babel-preset-expo adds it
    // automatically, but keeping it explicit documents the requirement and
    // guards against a preset change. Worklets must be the last plugin.
    plugins: ["react-native-worklets/plugin"],
  };
};
