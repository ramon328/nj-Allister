import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "dist/**",
    "next-env.d.ts",
    "marca/**",
    "playwright-report/**",
    "test-results/**",
    "scripts/**",
    "public/vendor/**",
    ".playwright-mcp/**",
  ]),
]);

export default eslintConfig;
