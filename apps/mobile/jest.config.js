/*
 * For a detailed explanation regarding each configuration property, visit:
 * https://jestjs.io/docs/en/configuration.html
 */

const expoPreset = require("jest-expo/jest-preset");

// these packages ship ES modules, which jest can only load transformed
const esmPackages = ["tamagui", "@tamagui/", "uuid"];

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
  // like Metro, resolve an image to a number
  moduleNameMapper: { "\\.png$": "<rootDir>/src/mocks/image.mock.js" },
  preset: "jest-expo",
  setupFilesAfterEnv: ["./jesttest.setup.js"],
  snapshotSerializers: ["<rootDir>/src/mocks/reactElementSerializer.js"],
  transformIgnorePatterns: expoPreset.transformIgnorePatterns.map((pattern) =>
    pattern.replace("(?!", `(?!${esmPackages.join("|")}|`),
  ),
  verbose: true,
};
