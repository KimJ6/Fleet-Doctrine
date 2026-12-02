import globals from "globals";

const rules = {
  "no-undef": "error",
  "no-unreachable": "error",
  "no-dupe-args": "error",
  "no-dupe-keys": "error",
  "no-func-assign": "error",
  "no-class-assign": "error",
  "no-import-assign": "error",
  "no-const-assign": "error",
};

export default [
  {
    ignores: [
      "web/actors.js",
      "web/physics.js",
      "web/minimap.js",
      "web/sound.js",
      "rigging-test/**",
    ],
  },
  {
    files: ["web/**/*.js"],
    languageOptions: { globals: globals.browser },
    rules,
  },
  {
    files: ["web/**/*.mjs"],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules,
  },
  {
    files: ["vite.config.js", "eslint.config.js", "tools/**/*.mjs"],
    languageOptions: { globals: globals.node },
    rules,
  },
];
