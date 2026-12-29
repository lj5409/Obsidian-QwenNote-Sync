import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
  globalIgnores([
    "*.mjs",
    "vitest.config.ts",
    "main.js",
    "coverage/**",
    "node_modules/**",
  ]),
  ...obsidianmd.configs.recommended,
  {
    files: ["**/*.ts"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "no-console": ["error", { allow: ["warn", "error", "debug"] }],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["src/**/*.ts"],
    rules: {
      // Mobile compatibility guard: Obsidian mobile has no Node.js/Electron
      // runtime. Only type-only imports of Node modules are allowed in src;
      // desktop-only runtime modules must be loaded lazily behind
      // Platform.isDesktopApp.
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(node:.*|electron|fs|path|os|http|https|net|crypto|child_process|url|util|stream|buffer|zlib|events)$",
              allowTypeImports: true,
              message:
                "Node/Electron modules crash Obsidian mobile. Use Web/Obsidian APIs or lazy-load behind Platform.isDesktopApp.",
            },
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        { name: "Buffer", message: "Buffer is unavailable on Obsidian mobile." },
        { name: "process", message: "process is unavailable on Obsidian mobile." },
        { name: "__dirname", message: "__dirname is unavailable on Obsidian mobile." },
        { name: "require", message: "Use a guarded window.require behind Platform.isDesktopApp." },
      ],
    },
  },
  {
    files: ["tests/**/*.ts"],
    rules: {
      "no-restricted-globals": "off",
      "obsidianmd/no-global-this": "off",
      "obsidianmd/prefer-window-timers": "off",
    },
  },
]);
