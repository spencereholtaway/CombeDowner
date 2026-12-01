// A long drive round Bath, to catch what only goes wrong after you've been moving about: the
// graphics giving out, or the same spot getting slower to draw than it was. It serves a built game
// (web/dist), starts a solo game by the Abbey in a muted headless Chrome, measures the view there,
// drives a loop through town and out to Combe Down and back, then measures the same view again.
// Standing in the same place should cost the same before and after; if it doesn't, something the
// trip made is still being drawn, or still being kept.
//
//   cd web && npx vite build && node ../tools/soak.mjs              (two laps, about 20 minutes)
//   node tools/soak.mjs --laps 3 --out soak.json --dist web/dist
//
// It fails (exit 1) if the graphics were lost, if after a lap the view by the Abbey draws more than
// it did at the start, if what's kept (textures, geometries, shaders) is still growing after the
// first lap (the first lap fills the caches; they should stop there), or if canvases were made at
// more than 300 a minute on the move.
// What made each late shader (perfwatch.ts says which setting differed) is in the report.
import { createRequire } from "module";
import fs from "fs";
import http from "http";
import path from "path";
import { MUTED_ARGS, silence, silenceContext } from "./quiet-guard.mjs";

const WEB = new URL("../web/", import.meta.url).pathname;
const { chromium } = (() => {
  if (process.env.PW) return createRequire(import.meta.url)(process.env.PW);
  try { return createRequire(WEB + "package.json")("playwright"); } catch { return createRequire(import.meta.url)("playwright"); }
})();
const argv = process.argv.slice(2), opt = { dist: WEB + "dist", laps: "2", out: "soak.json", speed: "20" };
for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) opt[argv[i].slice(2)] = argv[++i];

// how much more the same view may cost to draw after a lap than at the start
const DRAW_LIMITS = { draws: 1.1, triangles: 1.1 };
// how much what's kept may still grow from one lap to the next, once the first lap has filled it
const KEEP_LIMITS = { textures: 1.1, geometries: 1.1, programs: 1.05 };
const CANVASES_PER_MIN = 300;
// the Abbey churchyard, then out over the river, round the west and north of town, down to Combe Down and back
const START = [-1010, 2105, 90];
const ROUTE = [[-1010, 2105], [-1165, 2470], [-1940, 2750], [-1500, 3000], [-420, 3315], [-472, 2552], [-200, 1392], [0, 0], [154, 400], [-600, 1700], [-1010, 2105]];

const TYPES = { ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm" };
const server = http.createServer((q, res) => {
  let f = path.join(opt.dist, decodeURIComponent(q.url.split("?")[0]));
  if (f.endsWith("/")) f += "index.html";
  fs.readFile(f, (e, b) => {
    if (e) { res.statusCode = 404; return res.end(); }
    res.setHeader("content-type", TYPES[path.extname(f)] || "application/octet-stream");
    res.end(b);
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

const browser = await chromium.launch({ headless: true, channel: process.env.CHROME ? undefined : "chrome", executablePath: process.env.CHROME,
  args: [...MUTED_ARGS, "--disable-gpu-vsync", "--disable-frame-rate-limit", "--enable-gpu", "--enable-precise-memory-info"] });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
await silenceContext(context);
await context.addInitScript(() => {
  try { localStorage.setItem("cd-name", "Tester"); } catch {}
  let s = 0x2f6b9c1d;   // the same traffic and people every run
  Math.random = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
});
const page = await context.newPage();
await silence(page);
const complaints = [];
page.on("pageerror", (e) => complaints.push(e.message.slice(0, 200)));
page.on("console", (m) => { if (m.type() === "error") complaints.push(m.text().slice(0, 200)); });

const port = server.address().port;
await page.goto(`http://127.0.0.1:${port}/?map=combe-down&time=11:00&perfwatch=1&at=${START.join(",")},0`);
await page.waitForFunction(() => !document.getElementById("solo")?.disabled, null, { timeout: 240000 });
// the Solo button is live a little before it's hooked up, so keep pressing till the game's there
for (let ok = false; !ok;) {
  await page.evaluate(() => {
    const fr = document.getElementById("menu-freeroam");
    if (fr && !fr.checked) { fr.checked = true; fr.dispatchEvent(new Event("change")); }
    document.getElementById("solo").click();
  });
  ok = await page.waitForFunction(() => !!(window.__game && window.__game()), null, { polling: 500, timeout: 15000 }).then(() => true, () => false);
}
await page.addStyleTag({ content: "#menu,#pause,.toast,#scoreboard{display:none!important}" });

// the camera is carried along the route at a steady speed, the player with it so the map loads round it
await page.evaluate(([start, speed]) => {
  const g = window.__game(), r = window.__renderer;
  const V = (window.__soak = { at: start, pts: null, speed, t0: 0, frames: 0, lost: 0, done: false });
  r.domElement.addEventListener("webglcontextlost", () => V.lost++);
  const update = g.update.bind(g);
  g.update = function (dt) {
    let e, n, b;
    if (V.pts) {
      const P = V.pts; let L = 0; const segs = [];
      for (let i = 0; i < P.length - 1; i++) { const l = Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]); segs.push({ a: P[i], b: P[i + 1], l, at: L }); L += l; }
      const s = Math.min(L, (performance.now() - V.t0) / 1000 * V.speed); V.done = s >= L;
      const sg = segs.find((x) => s <= x.at + x.l) ?? segs[segs.length - 1], f = Math.min(1, (s - sg.at) / sg.l);
      e = sg.a[0] + (sg.b[0] - sg.a[0]) * f; n = sg.a[1] + (sg.b[1] - sg.a[1]) * f;
      b = Math.atan2(sg.b[0] - sg.a[0], sg.b[1] - sg.a[1]) * 180 / Math.PI;
    } else [e, n, b] = V.at;
    const x = e, z = -n, m = g.map;
    g.player.pos.set(x, m.ground(x, z), z);
    update(dt);
    g.camera.position.set(x, m.ground(x, z) + 1.7, z);
    g.camera.rotation.set(0, -b * Math.PI / 180, 0, "YXZ");
    g.camera.updateMatrixWorld();
  };
  // every draw in a frame, all passes (renderer.info only keeps the last pass's)
  V.draws = 0; V.tris = 0;
  const rbd = r.renderBufferDirect.bind(r);
  r.renderBufferDirect = function (cam, sc, geo, mat, obj, grp) {
    V.draws++;
    const n = geo.index ? geo.index.count : geo.attributes.position?.count ?? 0;
    V.tris += (obj.isMesh ? n / 3 : 0) * (obj.isInstancedMesh ? obj.count : 1);
    return rbd(cam, sc, geo, mat, obj, grp);
  };
  const tick = () => { V.frames++; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}, [START, +opt.speed]);

const snap = () => page.evaluate(() => {
  const i = window.__renderer.info, P = window.__perf;
  return { draws: window.__soak.draws, triangles: window.__soak.tris, textures: i.memory.textures, geometries: i.memory.geometries,
    programs: i.programs?.length ?? 0, canvases: P?.canvases ?? 0, heapMB: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576),
    frames: window.__soak.frames, lost: window.__soak.lost, done: window.__soak.done };
});
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
/** The view held still for secs: the last sample's counts and the frame rate over the time. */
async function hold(secs) {
  const a = await snap(); await wait(secs); const b = await snap();
  const f = b.frames - a.frames;
  return { ...b, draws: Math.round((b.draws - a.draws) / f), triangles: Math.round((b.triangles - a.triangles) / f), fps: Math.round(f / secs) };
}
const log = (...a) => console.log(...a);

await wait(40);   // the start's squares loading
const before = await hold(20);
log("by the Abbey at the start:", JSON.stringify(before));
const laps = [];
for (let lap = 1; lap <= +opt.laps; lap++) {
  const c0 = await snap(), t0 = Date.now();
  await page.evaluate((P) => Object.assign(window.__soak, { pts: P, t0: performance.now(), done: false }), ROUTE);
  let moving = c0;
  while (!(moving = await snap()).done && !moving.lost) await wait(5);
  const mins = (Date.now() - t0) / 60000;
  await page.evaluate(() => { window.__soak.pts = null; });
  await wait(20);   // let the squares behind go
  const after = await hold(20);
  laps.push({ lap, minutes: +mins.toFixed(1), canvasesPerMin: Math.round((moving.canvases - c0.canvases) / mins), programsMade: after.programs - c0.programs, after });
  log(`after lap ${lap}:`, JSON.stringify(laps[laps.length - 1]));
  if (after.lost) break;
}
const late = await page.evaluate(() => window.__perf?.late ?? []);

const fails = [];
const last = laps[laps.length - 1].after;
if (last.lost) fails.push("the graphics were lost");
for (const [k, f] of Object.entries(DRAW_LIMITS)) if (last[k] > before[k] * f) fails.push(`${k} a frame by the Abbey went from ${before[k]} to ${last[k]} (limit ×${f})`);
for (let i = 1; i < laps.length; i++) for (const [k, f] of Object.entries(KEEP_LIMITS)) {
  const a = laps[i - 1].after[k], b = laps[i].after[k];
  if (b > a * f) fails.push(`${k} kept still grew on lap ${i + 1}, from ${a} to ${b} (limit ×${f})`);
}
for (const l of laps) if (l.canvasesPerMin > CANVASES_PER_MIN) fails.push(`lap ${l.lap} made ${l.canvasesPerMin} canvases a minute`);
fs.writeFileSync(opt.out, JSON.stringify({ before, laps, lateShaders: late, fails, complaints }, null, 1));
log(`late shaders: ${late.length}${late.length ? "\n  " + [...new Set(late.map((s) => s.replace(/^[^:]*: /, "")))].slice(0, 12).join("\n  ") : ""}`);
log(fails.length ? "FAIL\n  " + fails.join("\n  ") : "pass", `\n(report in ${opt.out})`);
await browser.close(); server.close();
process.exit(fails.length ? 1 : 0);
