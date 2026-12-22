import { defineConfig, type UserConfig } from "vite";

// Where the Host says it runs. It answers only to exactly this name, which not every system can
// look up, so the proxy connects to this computer and speaks as a page of that address.
const host = new URL(process.env.ORCHARD_HOST ?? "http://orchard.localhost:4777");

export default defineConfig(async ({ mode, command }): Promise<UserConfig> => ({
  // The mock is a development server. It is not part of the page, so no build can include it.
  plugins: mode === "mock" && command === "serve" ? [(await import("./mock/vite.ts")).mock()] : [],
  esbuild: { jsx: "automatic" },
  build: { target: "es2022", modulePreload: false, assetsInlineLimit: 0 },
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${host.port || 80}`,
        headers: { host: host.host },
        configure: (proxy) => proxy.on("proxyReq", (request) => {
          if (request.getHeader("origin")) request.setHeader("origin", host.origin);
        }),
      },
    },
  },
}));
