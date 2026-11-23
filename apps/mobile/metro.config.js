// Learn more https://docs.expo.dev/guides/monorepos
// Since Expo SDK 52, monorepo (yarn workspaces) support is configured automatically
// by expo/metro-config, so watchFolders / nodeModulesPaths no longer need to be set here.
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// keep mocks out of client bundle; previous blockList: /(website\\node_modules\\.*|.*\\__tests__\\.*)$/
config.resolver.blockList =
  /(website\\node_modules\\.*|.*\\__tests__\\.*|website\\src\\mocks\\.*)$/;
// Add .geojson to assetExts
config.resolver.assetExts.push("geojson");
module.exports = config;
