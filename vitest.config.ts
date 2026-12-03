import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  // Mesmo alias "@/..." do tsconfig, pra libs que importam outras libs.
  esbuild: { jsx: "automatic" }, // telas (.tsx) renderizadas no teste de fumaça
  resolve: { alias: { "@": path.resolve(__dirname) } },
  test: {
    environment: "node",
    setupFiles: ["./tests/setup.ts"],
    testTimeout: 20000,
    hookTimeout: 20000,
    // Todos os arquivos de teste compartilham o mesmo banco de teste, então
    // rodá-los em paralelo causaria corrida entre eles.
    fileParallelism: false,
  },
});
