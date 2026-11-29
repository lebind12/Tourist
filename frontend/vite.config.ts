import { rm } from "node:fs/promises";
import { extname, resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { loadEnv, searchForWorkspaceRoot, type Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { localTraffic } from "./scripts/local-traffic";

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

export default defineConfig(({ mode, command, isPreview }) => {
  const root = import.meta.dirname;
  const env = loadEnv(mode, root, "VITE_");
  const traffic = command === "serve" && !isPreview && mode !== "production" && env.VITE_TRAFFIC_LOCAL_ADMIN === "true";
  const bookingTarget = env.VITE_API_PROXY_TARGET || (traffic ? "http://127.0.0.1:8080" : "http://localhost:8080");
  const supportTarget = env.VITE_SUPPORT_PROXY_TARGET || "http://127.0.0.1:8197";
  const queueTarget = env.VITE_QUEUE_PROXY_TARGET || (traffic ? "http://127.0.0.1:8081" : "http://localhost:8081");
  if (traffic && (env.VITE_USE_MOCK === "true" || env.VITE_QUEUE_LOCAL_ADMIN === "true")) {
    throw new Error("Local traffic uses real admin login and real queue data");
  }
  const rewrite = (path: string) => {
    const suffix = path.slice("/api".length);
    return suffix.startsWith("/") ? suffix : `/${suffix}`;
  };

  return {
    appType: "mpa",
    plugins: [appRoutes, react(), excludeMockWorker, ...(traffic ? [localTraffic(bookingTarget, queueTarget)] : [])],
    test: { css: { include: /ui\.css$/ } },
    server: {
      host: traffic ? "127.0.0.1" : undefined,
      port: 5173,
      strictPort: true,
      fs: { allow: [searchForWorkspaceRoot(root), resolve(root, "../collector/sample/route_shapes.geojson")] },
      proxy: {
        "^/api/project(?:/|\\?|$)": {
          target: env.VITE_PROJECT_RAG_PROXY_TARGET || supportTarget,
          changeOrigin: true,
          rewrite,
        },
        "^/api/(?:support/|admin/(?:support(?:/|$)|support-traces(?:/|\\?|$)|support-lab(?:/|$)|bot-metrics(?:\\?|$)))": {
          target: supportTarget,
          changeOrigin: true,
          ws: true,
          rewrite,
        },
        "^/api/(?:admin/queue(?:/|\\?|$)|holiday/\\.well-known/jwks\\.json(?:\\?|$)|holiday/events/[^/?]+/queue-tickets(?:/|\\?|$))": {
          target: queueTarget,
          changeOrigin: true,
          rewrite,
        },
        "^/api(?:/|\\?|$)": {
          target: bookingTarget,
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
