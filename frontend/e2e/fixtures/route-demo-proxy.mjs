import { createServer } from "node:http";
const local = "http://127.0.0.1:19127";
const transport = "https://tourist-ochre.vercel.app";
createServer(async (request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405).end();
    return;
  }
  const path = new URL(request.url, local);
  const url = path.pathname.startsWith("/transport/") ? transport + "/api" + path.pathname + path.search : local + path.pathname + path.search;
  try {
    const upstream = await fetch(url, { method: request.method, signal: AbortSignal.timeout(15000) });
    response.writeHead(upstream.status, { "content-type": upstream.headers.get("content-type") ?? "application/json" });
    response.end(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    response.writeHead(502).end();
  }
}).listen(19128, "127.0.0.1");
