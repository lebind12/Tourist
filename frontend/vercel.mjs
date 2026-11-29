const apiHost = process.env.TOURIST_API_HOST;
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

if (!apiHost || apiHost.length > 253 || !apiHost.includes(".") || !apiHost.split(".").every((label) => dnsLabel.test(label))) {
  throw new Error("TOURIST_API_HOST must be an Azure API DNS hostname without a scheme, port, or path.");
}

export const config = {
  framework: "vite",
  buildCommand: "npm run build",
  outputDirectory: "dist",
  rewrites: [
    { source: "/api/:path*", destination: `https://${apiHost}/:path*` },
    { source: "/holiday/:path*", destination: "/holiday.html" },
    { source: "/admin/:path*", destination: "/admin.html" },
    { source: "/:path*", destination: "/index.html" },
  ],
  headers: [
    { source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex" }] },
  ],
};
