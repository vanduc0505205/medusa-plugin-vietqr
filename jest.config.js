const {
  buildTransformIgnorePatterns,
  ESM_ONLY_DEPENDENCIES,
} = require("@medusajs/test-utils/dist/jest-preset")

module.exports = {
  preset: "@medusajs/test-utils",
  transform: {
    "^.+\\.[jt]s$": [
      "@swc/jest",
      {
        jsc: {
          parser: { syntax: "typescript", decorators: true },
        },
      },
    ],
  },
  transformIgnorePatterns: buildTransformIgnorePatterns([
    ...ESM_ONLY_DEPENDENCIES,
  ]),
  testEnvironment: "node",
  moduleFileExtensions: ["js", "ts", "json"],
  modulePathIgnorePatterns: ["dist/", "<rootDir>/.medusa/"],
  testMatch: ["**/src/**/__tests__/**/*.unit.spec.[jt]s"],
}
