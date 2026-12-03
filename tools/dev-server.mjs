// Local preview of the whole site, including the data function, without Netlify.
// Run: TEAM_PASSWORD=test MCP_KEY=test-mcp node tools/dev-server.mjs  → http://localhost:8888 (connector: /.netlify/functions/mcp?key=test-mcp)
import { BlobsServer } from "@netlify/blobs/server";
import { createServer } from "node:http";
import { readFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, extname } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const blobs = new BlobsServer({ directory: await mkdtemp(join(tmpdir(), "blobs-")), token: "dev", port: 8972 });
await blobs.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({
  siteID: "dev", token: "dev", edgeURL: "http://localhost:8972", uncachedEdgeURL: "http://localhost:8972",
})).toString("base64");
process.env.TEAM_PASSWORD ??= "test";
process.env.MCP_KEY ??= "test-mcp";
const fns = { api: (await import("../netlify/functions/api.mjs")).default, mcp: (await import("../netlify/functions/mcp.mjs")).default };
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json" };

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const fn = url.pathname.startsWith("/.netlify/functions/") && fns[url.pathname.split("/")[3]];
  if (fn) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await fn(new Request(url, { method: req.method, headers: req.headers, body: req.method === "POST" ? Buffer.concat(chunks) : undefined }));
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); return;
  }
  let path = url.pathname === "/" || url.pathname.startsWith("/p/") ? "/index.html" : url.pathname;
  try { const data = await readFile(join(root, path)); res.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream" }); res.end(data); }
  catch { const data = await readFile(join(root, "index.html")); res.writeHead(200, { "content-type": "text/html" }); res.end(data); }
}).listen(8888, () => console.log("http://localhost:8888"));
