// Optional browser observation: npm exec --yes --package=playwright -- node web/compound-browser-check.mjs
import { createServer } from "vite";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const bin = process.env.PATH.split(path.delimiter).find((p) =>
  existsSync(path.join(p, "..", "playwright", "index.mjs")),
);
if (!bin)
  throw Error(
    "Run through npm exec --yes --package=playwright -- node web/compound-browser-check.mjs",
  );
const { chromium } = await import(
  pathToFileURL(path.resolve(bin, "..", "playwright", "index.mjs"))
);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ticks = Number(
  process.argv.find((x) => x.startsWith("--ticks="))?.split("=")[1] || 600,
);
if (!Number.isSafeInteger(ticks) || ticks < 1 || ticks > 1800)
  throw Error("ticks must be between 1 and 1800");
const server = await createServer({
  root,
  server: { host: "127.0.0.1", port: 0, strictPort: false },
});
let browser;
try {
  await server.listen();
  const address = server.httpServer.address();
  browser = await chromium.launch({
    channel: "msedge",
    headless: true,
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
  for (const mode of ["sphere", "compound"]) {
    const page = await browser.newPage({
        viewport: { width: 1280, height: 720 },
      }),
      errors = [];
    try {
      page.on("pageerror", (error) => errors.push(error.message));
      const query = new URLSearchParams({
        profile: "1",
        diagnostic: "compound",
        diagnosticHitShape: mode,
        diagnosticTicks: String(ticks),
        seed: "42",
      });
      await page.goto(`http://127.0.0.1:${address.port}/web/?${query}`, {
        waitUntil: "domcontentloaded",
        timeout: 90000,
      });
      await page.waitForFunction(
        () =>
          !document.querySelector("#start").disabled ||
          document.querySelector("#error").textContent,
        null,
        { timeout: 90000 },
      );
      if (await page.locator("#start").isDisabled())
        throw Error("startup: " + (await page.locator("#error").textContent()));
      await page.click("#start");
      await page.waitForFunction(
        (n) => window.__fleetDiagnostic?.state.profile.ticks >= n,
        ticks,
        { timeout: 120000, polling: 500 },
      );
      const result = await page.evaluate(() => {
        const { state: s, observation } = window.__fleetDiagnostic,
          p = s.profile,
          a = [...p.frameIntervals].sort((x, y) => x - y),
          at = (q) =>
            a.length ? a[Math.max(0, Math.ceil(q * a.length) - 1)] : null;
        return {
          ticks: p.ticks,
          shots: p.shots,
          wallMs: p.wallMs,
          cappedMs: p.cappedMs,
          droppedStepMs: p.droppedStepMs,
          frames: a.length,
          p50: at(0.5),
          p95: at(0.95),
          p99: at(0.99),
          ms: p.ms,
          observed: observation,
          alive: s.fleets.flatMap((f) => f.ships).filter((x) => x.alive).length,
        };
      });
      console.log(
        JSON.stringify({
          mode,
          ...result,
          errors,
          environment:
            "Edge headless; SwiftShader; 1280x720; diagnostics enabled",
        }),
      );
      if (errors.length) process.exitCode = 1;
    } finally {
      await page.close();
    }
  }
} finally {
  if (browser) await browser.close();
  await server.close();
}
