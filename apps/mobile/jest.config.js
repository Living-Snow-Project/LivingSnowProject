/*
 * For a detailed explanation regarding each configuration property, visit:
 * https://jestjs.io/docs/en/configuration.html
 */

module.exports = {
  collectCoverage: true,
  collectCoverageFrom: [
    "**/*.{js,jsx,ts,tsx}",
    "!index.js",
    "!**/.expo/**",
    "!**/coverage/**",
    "!**/expo-images-picker/**",
    "!**/node_modules/**",
    "!**/src/mocks/**",
    "!**/types/**",
    "!**/@types/AppSettings.ts",
    "!**/babel.config.js",
    "!**/jest.config.js",
    "!**/jest.polyfills.js",
    "!**/jesttest.setup.js",
    "!**/metro.config.js",
    "!**/src/lib/Logger.ts",
    "!**/src/navigation/Routes.ts",
  ],
  moduleFileExtensions: ["ts", "tsx", "js"],
  preset: "jest-expo",
  // Tamagui ships ES modules, so it must be transformed like the Expo / React Native packages
  transformIgnorePatterns: [
    "node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@sentry/react-native|native-base|react-native-svg|tamagui|@tamagui/.*|@livingsnow/.*|uuid)",
  ],
  setupFilesAfterEnv: ["./jesttest.setup.js"],
  transform: {
    "\\.[jt]sx?$": "babel-jest",
  },
  verbose: true,
};
