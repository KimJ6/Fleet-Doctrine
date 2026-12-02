import { defineConfig } from "vite";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const assetRoot = path.resolve(root, "../ship assets/rigged");

// The game and standalone rig viewer both use this URL; expose only the asset directory.
function localShipAssets() {
  return {
    name: "local-ship-assets",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const raw = (req.url || "").split("?")[0];
        // Rig inspection hashes the original source using fetch; Vite transforms
        // module requests, so supply raw bytes only to those explicit fetches.
        if (
          req.headers["sec-fetch-dest"] === "empty" &&
          [
            "/rigging-test/rig-control.js",
            "/rigging-test/rig-safety.js",
          ].includes(raw)
        ) {
          res.setHeader("Content-Type", "text/javascript; charset=utf-8");
          const stream = createReadStream(path.join(root, raw.slice(1)));
          stream.on("error", () => res.destroy());
          stream.pipe(res);
          return;
        }
        let pathname;
        try {
          pathname = decodeURIComponent(raw);
        } catch {
          res.writeHead(400).end();
          return;
        }
        const prefix = "/ship assets/rigged/";
        if (!pathname.startsWith(prefix)) return next();
        const relative = pathname.slice(prefix.length);
        if (
          !relative ||
          relative.includes("\\") ||
          relative
            .split("/")
            .some((part) => !part || part === "." || part === "..") ||
          !/\.(fbx|png|jpe?g)$/i.test(relative)
        ) {
          res.writeHead(400).end("Invalid asset path");
          return;
        }
        try {
          const base = await realpath(assetRoot);
          const file = await realpath(path.join(base, relative));
          if (
            !file.toLowerCase().startsWith((base + path.sep).toLowerCase()) ||
            !(await stat(file)).isFile()
          ) {
            res.writeHead(403).end();
            return;
          }
          res.setHeader(
            "Content-Type",
            /\.png$/i.test(file)
              ? "image/png"
              : /\.jpe?g$/i.test(file)
                ? "image/jpeg"
                : "application/octet-stream",
          );
          const stream = createReadStream(file);
          stream.on("error", () => res.destroy());
          stream.pipe(res);
        } catch {
          res.writeHead(404).end("Ship asset not found");
        }
      });
    },
  };
}

export default defineConfig({
  root,
  publicDir: false,
  plugins: [localShipAssets()],
  server: { fs: { strict: true, allow: [root] } },
});
