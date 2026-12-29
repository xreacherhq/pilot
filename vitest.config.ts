import { defineConfig } from "vitest/config";

// Tests never reach the real web: anyfetch stays off unless a test mocks it.
export default defineConfig({ test: { env: { ANYFETCH_BIN: "off" } } });
