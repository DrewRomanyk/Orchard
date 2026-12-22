import { defineConfig, type UserConfig } from "vite";

const host = process.env.ORCHARD_HOST ?? "http://127.0.0.1:4317";

export default defineConfig(async ({ mode, command }): Promise<UserConfig> => ({
  // The mock is a development server. It is not part of the page, so no build can include it.
  plugins: mode === "mock" && command === "serve" ? [(await import("./mock/vite.ts")).mock()] : [],
  esbuild: { jsx: "automatic" },
  build: { target: "es2022", modulePreload: false, assetsInlineLimit: 0 },
  server: {
    host: "127.0.0.1",
    proxy: {
      // The Host accepts only its own name and origin, so the proxy speaks as that page.
      "/api": {
        target: host,
        changeOrigin: true,
        configure: (proxy) => proxy.on("proxyReq", (request) => {
          if (request.getHeader("origin")) request.setHeader("origin", new URL(host).origin);
        }),
      },
    },
  },
}));
