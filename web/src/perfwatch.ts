// A watch for the slow leaks that only show after you've been moving about for a while: new shaders
// still being built long after the start (each one stalls a frame, and enough of them overflow the
// graphics driver's own cache so it rebuilds them every frame), and canvases made over and over
// (each holds graphics memory until the browser tidies up; on a Mac enough of them lose the
// graphics altogether). Both happened, and neither showed until the game had got slow or crashed.
//
// On in development (npm run dev) and with ?perfwatch=1. It says in the console which setting made
// each new shader, e.g. "point lights 11 → 12", and tools/soak.mjs reads what it counted.
//
// Nothing here goes over the network.
import * as THREE from "three";

const SETTLE = 30;          // seconds after the start before a new shader counts as late
const CANVASES_PER_MIN = 300;

// three's own order for the settings that make a shader's key (WebGLPrograms.getProgramCacheKeyParameters),
// after the shader's name; checked against its version, so a later three only loses the names
const FIELDS_R180 = ["shader", "precision", "output colours", "env map", "env map size",
  ...["map", "alpha map", "light map", "ao map", "bump map", "normal map", "displacement map", "emissive map",
    "metalness map", "roughness map", "anisotropy map", "clearcoat map", "clearcoat normal map",
    "clearcoat roughness map", "iridescence map", "iridescence thickness map", "sheen colour map",
    "sheen roughness map", "specular map", "specular colour map", "specular intensity map",
    "transmission map", "thickness map"].map((m) => m + " uv"),
  "combine", "fog exp2", "size attenuation", "morph targets", "morph attributes",
  "sun lights", "point lights", "spot lights", "spot light maps", "sky lights", "area lights",
  "sun shadows", "point shadows", "spot shadows", "spot shadow maps", "light probes",
  "shadow type", "tone mapping", "clipping planes", "clip intersection", "depth packing",
  "switches 1", "switches 2", "output colour space"];

type Prog = { name: string; cacheKey: string };

export function perfWatch(renderer: THREE.WebGLRenderer) {
  const seen = new Set<string>();
  const late: string[] = [];
  let canvases = 0;
  const made = document.createElement.bind(document);
  document.createElement = ((tag: string, o?: ElementCreationOptions) => {
    if (tag.toLowerCase() === "canvas") canvases++;
    return made(tag, o);
  }) as typeof document.createElement;
  const out = { late, get canvases() { return canvases; }, get programs() { return seen.size; } };
  (window as any).__perf = out;

  const names = THREE.REVISION === "180" ? FIELDS_R180 : [];
  const why = (k: string[], all: string[][], self: number) => {
    let best: number[] | null = null, from: string[] = [];
    for (let j = 0; j < all.length; j++) {
      const o = all[j];
      if (j === self || o.length !== k.length || o[0] !== k[0]) continue;
      const d: number[] = [];
      for (let i = 0; i < k.length && d.length < 4; i++) if (o[i] !== k[i]) d.push(i);
      if (!best || d.length < best.length) { best = d; from = o; }
    }
    if (!best) return "a new kind";
    return best.map((i) => `${i === k.length - 1 ? "own key" : names[i] ?? `setting ${i}`} ${from[i].slice(0, 30)} → ${k[i].slice(0, 30)}`).join(", ");
  };
  const t0 = performance.now();
  let lastCanvases = 0, lastT = t0;
  setInterval(() => {
    const progs = (renderer.info.programs ?? []) as unknown as Prog[];
    const fresh = progs.filter((p) => !seen.has(p.cacheKey));
    const secs = (performance.now() - t0) / 1000;
    if (fresh.length && secs > SETTLE) {
      const keys = progs.map((p) => p.cacheKey.split(","));
      for (const p of fresh) {
        const self = progs.indexOf(p), k = keys[self], note = `${k[k.length - 1].slice(0, 40) || k[0]}: ${why(k, keys, self)}`;
        late.push(note);
        console.warn(`[perfwatch] new shader after ${Math.round(secs)} s (${progs.length} in all) — ${note}`);
      }
    }
    for (const p of fresh) seen.add(p.cacheKey);
    const now = performance.now(), rate = (canvases - lastCanvases) / ((now - lastT) / 60000);
    if (secs > SETTLE && rate > CANVASES_PER_MIN) console.warn(`[perfwatch] ${Math.round(rate)} canvases made a minute: something is drawing a new one each frame`);
    lastCanvases = canvases; lastT = now;
  }, 5000);
  return out;
}
