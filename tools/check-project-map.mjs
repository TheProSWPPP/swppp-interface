// Run after a Vite build with Playwright available on NODE_PATH.
// node tools/check-project-map.mjs [build-directory]
// Intercept every request. Never open a live project, fetch map tiles or save an order.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");
const root = resolve(process.argv[2] || "dist");
const order = {
  id: "9998887776665",
  projectName: "Drawing smoke test",
  status: "Generated",
  latitude: "38.02",
  longitude: "-84.5",
  county: "Fayette",
  state: "Kentucky",
  projectAddress: "10 Test Road",
  dateReceived: "2026-10-19",
  dueDate: "2026-10-23",
  landDisturbanceArea: 1,
  folderLink: "",
  email: "",
  waterway: "",
  endangeredSpecies: "",
  trelloLink: "",
  invoiceLink: "",
  jobOrderLink: "",
  specialRequirements: "",
  soilData: "",
  planAnalysisRaw: { sheetIndex: [{ kind: "swppp", title: "Earlier revision", page: 7 }] },
};
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined });
try {
  for (const width of [375, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 840 }, serviceWorkers: "block" });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    let state = 200,
      version = "a".repeat(64),
      tiles = 0,
      parcels = 0;
    const image = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 900;
      canvas.height = 600;
      return canvas.toDataURL("image/jpeg");
    });
    const refs = [0.5, 0.54, 0.88].map((x, i) => ({
      topic: "Label " + i,
      label: "Detail",
      pin: [x, 0.5],
      image,
    }));
    await page.route("**/*", (route) => {
      const req = route.request(),
        { host, pathname, search } = new URL(req.url());
      if (req.method() !== "GET") {
        errors.push(req.method());
        return route.abort();
      }
      if (host === "basemap.nationalmap.gov") {
        tiles++;
        return route.fulfill({ contentType: "image/jpeg", body: Buffer.from(image.split(",")[1], "base64") });
      }
      if (host === "services1.arcgis.com") {
        parcels++;
        return route.fulfill({
          headers: { "Access-Control-Allow-Origin": "*" },
          status: parcels === 1 ? 503 : 200,
          json: { type: "FeatureCollection", features: [] },
        });
      }
      if (host !== "test.invalid") return route.abort();
      if (pathname === "/api/projects") return route.fulfill({ json: [order] });
      if (pathname === "/api/projects/" + order.id) return route.fulfill({ json: order });
      if (pathname.endsWith("/documents")) return route.fulfill({ json: [] });
      if (pathname.endsWith("/civil-review")) {
        if (state !== 200) return route.fulfill({ status: state });
        if (!search) return route.fulfill({ json: { state: "ready", version } });
        if (search !== "?version=" + version) return route.fulfill({ status: 404 });
        const data = {
          pages: 2,
          maps: version.startsWith("a") ? [{ page: 1, image, refs }] : [],
          warnings: ["OCR limited"],
        };
        return route.fulfill({
          contentType: "text/html",
          body: '<script type="application/json" id="data">' + JSON.stringify(data) + "</script>",
        });
      }
      if (pathname === "/" || /^\/assets\/[\w.-]+$/.test(pathname))
        return route.fulfill({ path: root + (pathname === "/" ? "/index.html" : pathname) });
      return route.fulfill({ status: 404 });
    });
    await page.goto("https://test.invalid/#project-" + order.id);
    const panel = page.locator(".project-map");
    const click = (name) => panel.getByRole("button", { name, exact: true }).click();
    await panel.locator(".site-pin").waitFor();
    await panel.locator(".site-status").waitFor({ state: "hidden" });
    await click("Parcels");
    await panel.getByText("Parcel lines unavailable.", { exact: false }).first().waitFor();
    const before = tiles;
    await click("Retry");
    await panel.getByText("No parcel data here.").waitFor();
    assert.equal(tiles, before);
    assert.equal(parcels, 2);
    await click("Plans");
    await panel.locator('.sheet-marker[data-count="2"]').click();
    const labels = panel.locator(".plan-ref-list button");
    assert.equal(await labels.count(), 2);
    await click("Expand map");
    await panel.locator("dialog .sheet-marker").first().waitFor();
    assert.equal(await labels.count(), 2);
    for (let i = 0; i < 3; i++) await click("Zoom in drawing");
    await panel.locator('.sheet-marker[data-count="1"][aria-pressed=true]').waitFor();
    assert.equal(await labels.count(), 3);
    state = 503;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await panel.getByText("Retry status").waitFor();
    assert.equal(await panel.locator("dialog[open] .site-paper").count(), 1);
    state = 200;
    await click("Retry status");
    await panel.getByText("Retry status").waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");
    await click("Aerial");
    version = "b".repeat(64);
    await click("Plans");
    await panel.getByText("No labels available", { exact: false }).waitFor();
    assert.equal(await panel.locator(".site-paper").count(), 0);
    assert(!(await panel.innerText()).includes("Earlier revision"));
    await panel.getByText("OCR limited").waitFor();
    await panel.getByText("Recorded sheet index", { exact: false }).click();
    await panel.getByText("Earlier revision", { exact: false }).waitFor();
    assert.deepEqual(errors, []);
    console.log("Map checks passed at", width);
    await page.close();
  }
} finally {
  await browser.close();
}
