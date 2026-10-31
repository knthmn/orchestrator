import importZod from "eslint-plugin-import-zod";
import lingui from "eslint-plugin-lingui";
import playwright from "eslint-plugin-playwright";
import { defineConfig } from "vite-plus";

const isCI = process.env["CI"] === "true";

export default defineConfig({
  test: {
    projects: ["packages/*"],
    reporters: ["default", "junit"],
    outputFile: {
      junit: "test-results/vitest/junit.xml",
    },
    maxWorkers: isCI ? 4 : "50%",
  },
  fmt: {
    printWidth: 80,
    sortImports: true,
    sortPackageJson: true,
    sortTailwindcss: {},
    ignorePatterns: ["/pnpm-lock.yaml", "packages/*/src/server/vendor/**"],
    overrides: [
      {
        files: ["packages/web/**"],
        options: {
          sortTailwindcss: {
            stylesheet: "./packages/web/src/globals.css",
          },
        },
      },
    ],
  },
  lint: {
    ignorePatterns: ["packages/*/src/server/vendor/**"],
    plugins: ["typescript", "import", "unicorn", "react", "jsx-a11y"],
    jsPlugins: [
      { name: "vite-plus", specifier: "vite-plus/oxlint-plugin" },
      "eslint-plugin-lingui",
      "eslint-plugin-import-zod",
      "eslint-plugin-drizzle",
    ],
    categories: {
      correctness: "error",
    },
    options: {
      typeAware: true,
      typeCheck: true,
      reportUnusedDisableDirectives: "error",
    },
    env: {
      builtin: true,
      es2018: true,
    },
    rules: {
      "no-console": "error",
      "vite-plus/prefer-vite-plus-imports": "error",
      "react/react-in-jsx-scope": "off",
      "jsx-a11y/prefer-tag-over-role": "off",
      "import/no-anonymous-default-export": "error",
      ...lingui.configs["flat/recommended"].rules,
      "lingui/no-expression-in-message": "error",
      ...importZod.configs.recommended[0]?.rules,
      "drizzle/enforce-delete-with-where": [
        "error",
        { drizzleObjectName: ["database"] },
      ],
      "drizzle/enforce-update-with-where": [
        "error",
        { drizzleObjectName: ["database"] },
      ],
      "react/rules-of-hooks": "error",
      "react/exhaustive-deps": "warn",

      // ESLint recommended (rules not already in oxlint's correctness category)
      "no-case-declarations": "error",
      "no-empty": "error",
      "no-fallthrough": "error",
      "no-prototype-builtins": "error",
      "no-redeclare": "error",
      "no-regex-spaces": "error",

      // typescript-eslint strict-type-checked
      "no-array-constructor": "error",
      "no-useless-constructor": "error",
      "no-var": "error",
      "prefer-const": "error",
      "prefer-rest-params": "error",
      "prefer-spread": "error",
      "typescript/ban-ts-comment": ["error", { minimumDescriptionLength: 10 }],
      "typescript/no-confusing-void-expression": "error",
      "typescript/no-deprecated": "error",
      "typescript/no-dynamic-delete": "error",
      "typescript/no-empty-object-type": "error",
      "typescript/no-explicit-any": "error",
      "typescript/no-extraneous-class": "error",
      "typescript/no-invalid-void-type": "error",
      "typescript/no-misused-promises": "error",
      "typescript/no-mixed-enums": "error",
      "typescript/no-namespace": "error",
      "typescript/no-non-null-asserted-nullish-coalescing": "error",
      "typescript/no-non-null-assertion": "error",
      "typescript/no-require-imports": "error",
      "typescript/no-unnecessary-boolean-literal-compare": "error",
      "typescript/no-unnecessary-template-expression": "error",
      "typescript/no-unnecessary-type-arguments": "error",
      "typescript/no-unnecessary-type-assertion": "error",
      "typescript/no-unnecessary-type-constraint": "error",
      "typescript/no-unnecessary-type-conversion": "error",
      "typescript/no-unnecessary-type-parameters": "error",
      "typescript/no-unsafe-argument": "error",
      "typescript/no-unsafe-assignment": "error",
      "typescript/no-unsafe-call": "error",
      "typescript/no-unsafe-enum-comparison": "error",
      "typescript/no-unsafe-function-type": "error",
      "typescript/no-unsafe-member-access": "error",
      "typescript/no-unsafe-return": "error",
      "typescript/only-throw-error": "error",
      "typescript/prefer-literal-enum-member": "error",
      "typescript/prefer-promise-reject-errors": "error",
      "typescript/prefer-reduce-type-parameter": "error",
      "typescript/prefer-return-this-type": "error",
      "typescript/related-getter-setter-pairs": "error",
      "typescript/require-await": "error",
      "typescript/restrict-plus-operands": [
        "error",
        {
          allowAny: false,
          allowBoolean: false,
          allowNullish: false,
          allowNumberAndString: false,
          allowRegExp: false,
        },
      ],
      "typescript/return-await": ["error", "error-handling-correctness-only"],
      "typescript/unified-signatures": "error",
      "typescript/use-unknown-in-catch-callback-variable": "error",

      // eslint-plugin-react (recommended + jsx-runtime)
      "react/display-name": "error",
      "react/jsx-no-comment-textnodes": "error",
      "react/jsx-no-target-blank": "error",
      "react/no-unescaped-entities": "error",
      "react/no-unknown-property": "error",

      // eslint-plugin-import (recommended)
      "import/no-duplicates": "warn",
      "import/no-named-as-default": "warn",
      "import/no-named-as-default-member": "warn",
    },
    overrides: [
      {
        files: ["packages/web/src/**/*.{ts,tsx}"],
        rules: {
          // see https://lingui.dev/ref/macro#global-i18n-instance
          "no-restricted-imports": [
            "error",
            {
              paths: [
                {
                  name: "@lingui/core",
                  importNames: ["i18n"],
                  message:
                    "Use `useLingui()` in React components or `getI18n()`/injected i18n in shared code instead of the global Lingui singleton.",
                },
                {
                  name: "@lingui/core/macro",
                  importNames: ["t"],
                  message:
                    "Avoid `t` from @lingui/core/macro in app code because it targets global i18n by default; use `useLingui()`/injected i18n + `msg` instead.",
                },
              ],
            },
          ],
        },
      },
      {
        files: ["packages/*/src/definitions/*.defn.ts"],
        rules: {
          "no-redeclare": "off",
        },
      },
      {
        files: ["packages/*/e2e/**"],
        jsPlugins: ["eslint-plugin-playwright"],
        env: { "shared-node-browser": true },
        rules: {
          ...playwright.configs["flat/recommended"].rules,
          // playwright fixtures use empty destructuring: async ({}, testInfo) => …
          "no-empty-pattern": "off",
        },
      },
    ],
  },
});
