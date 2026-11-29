import { rm } from "node:fs/promises";
import { extname, resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { loadEnv, searchForWorkspaceRoot, type Plugin } from "vite";
import { defineConfig } from "vitest/config";

const appRoutes: Plugin = {
  name: "tourist-app-routes",
  configureServer(server) {
    server.middlewares.use((request, _response, next) => {
      const accept = request.headers.accept;
      if (
        (request.method === "GET" || request.method === "HEAD") &&
        accept?.includes("text/html")
      ) {
        const url = request.url ?? "";
        const pathname = url.split("?", 1)[0];
        const reserved = /^\/(?:@|(?:api|src|node_modules|assets)(?:\/|$))/.test(pathname);
        if (!reserved && !extname(pathname)) {
          const entry = /^\/(holiday|admin)(?:\/|$)/.exec(pathname)?.[1] ?? "index";
          request.url = `/${entry}.html${url.slice(pathname.length)}`;
        }
      }
      next();
    });
  },
};

const excludeMockWorker: Plugin = {
  name: "tourist-exclude-mock-worker",
  apply: "build",
  async writeBundle({ dir }) {
    if (dir) {
      await rm(resolve(dir, "mockServiceWorker.js"), { force: true });
    }
  },
};

export default defineConfig(({ mode }) => {
  const root = import.meta.dirname;
  const env = loadEnv(mode, root, ["VITE_API_PROXY_TARGET", "VITE_QUEUE_PROXY_TARGET", "VITE_SUPPORT_PROXY_TARGET"]);
  const rewrite = (path: string) => {
    const suffix = path.slice("/api".length);
    return suffix.startsWith("/") ? suffix : `/${suffix}`;
  };

  return {
    appType: "mpa",
    plugins: [appRoutes, react(), excludeMockWorker],
    test: { css: { include: /ui\.css$/ } },
    server: {
      port: 5173,
      strictPort: true,
      fs: { allow: [searchForWorkspaceRoot(root), resolve(root, "../collector/sample/route_shapes.geojson")] },
      proxy: {
        "^/api/(?:support/|admin/(?:support(?:/|$)|support-traces(?:/|\\?|$)|support-lab(?:/|$)|bot-metrics(?:\\?|$)))": {
          target: env.VITE_SUPPORT_PROXY_TARGET || "http://127.0.0.1:8197",
          changeOrigin: true,
          ws: true,
          rewrite,
        },
        "^/api/(?:admin/queue(?:/|\\?|$)|holiday/\\.well-known/jwks\\.json(?:\\?|$)|holiday/events/[^/?]+/queue-tickets(?:/|\\?|$))": {
          target: env.VITE_QUEUE_PROXY_TARGET || "http://localhost:8081",
          changeOrigin: true,
          rewrite,
        },
        "^/api(?:/|\\?|$)": {
          target: env.VITE_API_PROXY_TARGET || "http://localhost:8080",
          changeOrigin: true,
          rewrite,
        },
      },
    },
    build: {
      rollupOptions: {
        input: {
          service: resolve(root, "index.html"),
          holiday: resolve(root, "holiday.html"),
          admin: resolve(root, "admin.html"),
        },
      },
    },
  };
});
