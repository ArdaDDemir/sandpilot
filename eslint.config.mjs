import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/.next/**",
      "**/node_modules/**",
      "**/next-env.d.ts"
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: {
        console: "readonly",
        process: "readonly",
        globalThis: "readonly",
        React: "readonly"
      }
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error"
    }
  },
  {
    files: ["**/public/sw.js"],
    languageOptions: {
      globals: {
        MessageChannel: "readonly",
        URL: "readonly",
        self: "readonly",
        setTimeout: "readonly"
      }
    }
  },
  {
    files: ["site/**"],
    languageOptions: {
      globals: {
        document: "readonly",
        navigator: "readonly",
        setTimeout: "readonly"
      }
    }
  }
);
