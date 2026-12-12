import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";
import stylistic from "@stylistic/eslint-plugin";
import unusedImports from "eslint-plugin-unused-imports";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  {
    plugins: {
      "@stylistic": stylistic,
      "unused-imports": unusedImports,
    },
    rules: {
      // unused-imports reports the same variables and can auto-remove imports.
      "@typescript-eslint/no-unused-vars": "off",
      "unused-imports/no-unused-imports": "error",
      "unused-imports/no-unused-vars": ["warn", { ignoreRestSiblings: true }],
      // Blank line around block statements and before return.
      "@stylistic/padding-line-between-statements": [
        "error",
        { blankLine: "always", prev: "*", next: ["block-like", "return"] },
        { blankLine: "always", prev: "block-like", next: "*" },
      ],
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".harness/**",
    ".superpowers/**",
    ".agents/**",
    "agents/upstream/**",
    "skills/superpowers/**",
    "skills/mattpocock-skills/**",
    "test-results/**",
    "playwright-report/**",
    ".github/modernize/**",
  ]),
]);
