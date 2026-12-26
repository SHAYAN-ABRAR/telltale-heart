/** Serves the online version from `out/` as GitHub Pages does: `node --env-file=online.env <this file> <port>`. */

import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";

const base = process.env.NEXT_PUBLIC_PAGES_PATH;
const OUT = join(import.meta.dirname, "../../out");
const TYPES = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".mp4": "video/mp4",
  ".svg": "image/svg+xml",
  ".txt": "text/plain",
  ".wasm": "application/wasm",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

if (!existsSync(OUT)) {
  console.error("There is no online version yet. Make it with `npm run build:online`, and then run `npm run build` again.");
  process.exit(1);
}
const look = (path) => statSync(join(OUT, path), { throwIfNoEntry: false });

createServer((request, response) => {
  const { pathname, search } = new URL(request.url, "http://localhost");
  const path = `${pathname}/`.startsWith(`${base}/`) ? decodeURIComponent(pathname.slice(base.length)) : null;
  if (path !== null && !path.endsWith("/") && look(path)?.isDirectory())
    return response.writeHead(301, { location: `${pathname}/${search}` }).end();
  // On Windows, Next.js puts the preload file `__next.guide.__PAGE__.txt` into a folder `__next.guide`.
  const names = path === null ? [] : [path, `${path}.html`, `${path}index.html`, path.replace(".__PAGE__", "/__PAGE__")];
  const file = names.find((name) => look(name)?.isFile());
  const name = file || "/404.html";
  response.writeHead(file ? 200 : 404, { "content-type": TYPES[extname(name)] ?? "application/octet-stream" });
  createReadStream(join(OUT, name)).pipe(response);
}).listen(Number(process.argv[2]), "localhost");
