// Minimap: a round map in the corner that turns with you (your heading is always up), with a
// north marker on its rim. The whole map is drawn once to an offscreen canvas, then each frame
// something on the minimap has moved or changed, a rotated window of it is copied in. The wider map round it (the rest of Bath), if there is one,
// is drawn more coarsely to a second canvas underneath, with the ground at full detail wherever
// there's a square of Bath (groundkinds.ts), so it's as sharp as the village's anywhere. The minigames' doors (Spot) get a
// point-of-interest marker on every map here, and the players' own map markers (markers.ts) a pin
// in their owner's colour. Each kind of thing on the maps is a layer the player can switch off in
// the big map's key (mapkey.ts), which draws its rows with the same icons as here. The bus stops
// round about are on the minimap, and the bus route you're driving (busdriver.ts) on both maps,
// with its stops along it and the next one picked out. A race's route
// and its checkpoints (race.ts) are drawn on every map while it's on. Both maps show the Flag Lads' clusters
// of flags as soft red blobs (invasion.ts), and the big map puts a pint on each pub you've won back (yours.ts), under the street names so they stay clear, and
// a pint on every pub to go to or mark (pubmap.ts), faint till you zoom in so they don't crowd out the rest;
// one with a job or a stop on top of it is moved out beside that, with a line back, so both can be picked.
// The minimap is for right now, the big map for planning: zoomed out the big map keeps to what
// matters most (jobs close together are one badge with a count), and the rest comes in as it's
// zoomed in. Whatever's under the pointer is named, and a marker put down on it says what it's on.
// Off the minimap's edge, a job's marker sits on the rim its way with how far it is, and a search
// circle you're well outside gets an arrow on the rim with how far to its edge (unless a job's marker
// inside it already points there), so the minimap alone says which way to go. The strange
// structures (oddments.ts) are marked on both, green when full and red while they want filling; the
// one taking objects now pulses, and sits on the minimap's rim with how far it is from anywhere.
import { GameMap, PATHS } from "./map";
import type { Marker } from "./markers";
import type { WideChunk } from "./wide";
import { GROUND } from "./groundkinds";
import { drawMinePubs, drawMineUnder, type Mine } from "./yours";
import { sizeOf } from "./show";

const RANGE = 140;          // metres from the centre of the minimap to its edge, standing still
const ZOOM_OUT = 2.3;       // going flat out it shows this many times as far, so you see where you're heading
// The look, kept plain as a satnav's or an old radar's: flat grey land, green parks and woods (groundkinds.ts),
// blue water, bright streets with the main roads brightest, footpaths faint, and the buildings dark blocks.
const WATER = "#2f6d9e", PATH = "#59616a", TUNNEL = "#6b737b", STREET = "#b9bfc5", MAIN = "#e9e5d6", BUILDING = "#4d545c";
const MAIN_ROADS = new Set(["trunk", "primary", "secondary", "tertiary"]);
// offscreen canvas size in pixels: half on a phone or tablet, where four of these at full size are
// memory it can't spare and the screen is too small to show the difference
const BASE = typeof navigator !== "undefined" && navigator.maxTouchPoints > 1 ? 1024 : 2048;
const MAX_ZOOM = 24;        // the full map zooms in as far as this (from the whole map to a few streets)
const SPOT_RANGE = 800;     // metres within which a minigame's marker sits on the minimap's rim, pointing the way
const JOB_RANGE = 400;      // and a job's noticeboard: further off, it's for the big map
// how far in the big map has to be zoomed before these show, so zoomed out it's only what matters most
const LABELS_ZOOM = 4;       // names under the badges only from this close in, where they have room
const CLUSTER_PX = 5;       // job badges right on top of each other on the big map (CSS pixels) are drawn as one, with a count
const REACH_PX = 22;        // how near the pointer (CSS pixels) a thing on the big map has to be to be named, or marked
const PINTS_ZOOM = 4;       // the pubs' pints are faint till the big map is zoomed in this far, so they don't drown the jobs
const PINT_NAMES_ZOOM = 6;  // and named from this close in
// the sharp patch of the wider map round the player: metres and pixels across (wide enough for the minimap zoomed right out)
const LOCAL = 1300, LOCAL_PX = typeof navigator !== "undefined" && navigator.maxTouchPoints > 1 ? 1200 : 1700;

/** A dot on the maps. layer: the key's layer it belongs to (none: always shown). */
export interface Blip { x: number; z: number; colour: string; layer?: string }
/** A pub on the big map (scene x, z): on is the one whose card is open, label its name, tip what
 *  pointing at it says (how far it is, its food hygiene rating). */
export interface Pin { x: number; z: number; on: boolean; label: string; tip: string }

/** Another player: an arrow in their colour, the way they face, with a red ring if they've just fired. */
export interface Mate { x: number; z: number; yaw: number; colour: string; name: string; firing: boolean }

/** A minigame you can walk into (scene x, z), like the mines or the deli. They all get the same
 *  point-of-interest marker on every map, saying something's here but not what, and a beacon in
 *  the street (beacon.ts). */
export interface Spot { x: number; z: number; name?: string }
/** A strange structure (oddments.ts): where it stands, the open ground it's on ("" if unnamed), its
 *  zone, how many of its sockets are full, and next: it's the one taking objects now. */
export interface StructSpot { x: number; z: number; place: string; zone: string; filled: number; sockets: number; next: boolean }
export const STRUCT_FULL = "#3fcf6e", STRUCT_WANTS = "#ee3b4b";
/** The colour of the marker and of the beacon's light. */
export const POI = "#38e6ff";

const sprites = new Map<string, { c: HTMLCanvasElement; n: number }>();
const SPRITES = 400;
let fontLoads = 0;
if (typeof document !== "undefined") document.fonts?.addEventListener("loadingdone", () => { sprites.clear(); fontLoads++; });
/** How many times fonts have finished loading: a canvas kept from before one may have its text in the fallback font. */
export const fontEpoch = () => fontLoads;

/** A glowing icon drawn once onto a little canvas of its own, then copied wherever it goes: the
 *  glow (shadowBlur) is slow to draw, and the minimap and compass draw the same icons every frame.
 *  Copied only where the canvas is moved, not turned or scaled, to the part of a pixel it lands on
 *  rather than kept for each: one kept for every quarter-pixel offset was more than the cache held,
 *  so moving about drew dozens of new canvases a second, each holding graphics memory until it was
 *  collected, and enough of those made the graphics give out. half: how far the icon and its glow
 *  reach from (x, y). ownAlpha: the icon sets its own opacity, whatever the caller's. */
function sprite(g: CanvasRenderingContext2D, x: number, y: number, half: number, key: string, ownAlpha: boolean, draw: (s: CanvasRenderingContext2D, x: number, y: number) => void) {
  const m = g.getTransform();
  if (Math.abs(m.a - 1) > 1e-6 || Math.abs(m.b) > 1e-6 || Math.abs(m.c) > 1e-6 || Math.abs(m.d - 1) > 1e-6) return draw(g, x, y);
  const id = `${key}|${half.toFixed(2)}`;
  let s = sprites.get(id);
  if (s) sprites.delete(id);
  else {
    // the least lately used goes, its canvas emptied there and then so its memory doesn't wait for the collector
    if (sprites.size >= SPRITES) { const [k, old] = sprites.entries().next().value!; old.c.width = old.c.height = 0; sprites.delete(k); }
    const n = Math.ceil(half), c = document.createElement("canvas");
    c.width = c.height = 2 * n;
    draw(c.getContext("2d")!, n, n);
    s = { c, n };
  }
  sprites.set(id, s);
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (ownAlpha) g.globalAlpha = 1;
  g.shadowColor = "transparent";
  g.drawImage(s.c, m.e + x - s.n, m.f + y - s.n);
  g.restore();
}


/** Somewhere a job is on offer today (quests.ts): a round badge in the job's colour with its
 *  letter in it, and what it is (label) written under it on the big map. done: already finished
 *  today, drawn faded. trap: a speed trap (stunts.ts), drawn as a speed camera instead. layer: the
 *  key's layer it belongs to. challenge: a team challenge, drawn as a bigger glowing question mark
 *  that the minimap's rim points to from anywhere. */
export interface JobSpot { x: number; z: number; colour: string; glyph: string; done?: boolean; label?: string; trap?: boolean; layer?: string; challenge?: boolean }
/** The bus route you're driving (busdriver.ts): its line (scene [x, z] points, round the loop),
 *  its colour, and its stops along it (next: the one you're coming up to). */
export interface BusLine { pts: number[][]; colour: string; stops: { x: number; z: number; name: string; next: boolean }[] }
export const ROUTE = "#2fbf4a";   // Badgerline green

/** A bus stop: a white disc ringed dark, with the route's colour in the middle if it's on your route,
 *  and a yellow ring round it if it's the next one. */
export function stopIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number, route = "", next = false) {
  g.save();
  g.translate(x, y);
  if (next) { g.beginPath(); g.arc(0, 0, 6.2 * k, 0, Math.PI * 2); g.fillStyle = "#ffdd00"; g.fill(); }
  g.beginPath(); g.arc(0, 0, 4 * k, 0, Math.PI * 2);
  g.fillStyle = "#f4f2ea"; g.fill();
  g.lineWidth = 1.2 * k; g.strokeStyle = "#14161c"; g.stroke();
  if (route) { g.beginPath(); g.arc(0, 0, 2 * k, 0, Math.PI * 2); g.fillStyle = route; g.fill(); }
  else { g.fillStyle = "#14161c"; g.fillRect(-2.2 * k, -0.6 * k, 4.4 * k, 1.2 * k); }
  g.restore();
}

/** A bus route's line, as a coloured road with a dark edge. P turns scene (x, z) into canvas pixels. */
function routeLine(g: CanvasRenderingContext2D, b: BusLine, P: (x: number, z: number) => number[], w: number) {
  g.save();
  g.lineJoin = g.lineCap = "round";
  for (const [lw, col] of [[w * 1.9, "rgba(10,14,12,0.75)"], [w, b.colour]] as const) {
    g.strokeStyle = col; g.lineWidth = lw;
    g.beginPath();
    b.pts.forEach((q, i) => { const [px, py] = P(q[0], q[1]); if (i) g.lineTo(px, py); else g.moveTo(px, py); });
    g.stroke();
  }
  g.restore();
}

/** An area to search (a Wanted poster's last-seen circle): scene x, z, r metres. */
export interface Circle { x: number; z: number; r: number; colour: string; pulse?: boolean }
/** A race's way along the streets (scene x, z pairs) and its checkpoints, from the next one on
 *  (gates, x, z pairs; the first drawn biggest), ending at the finish. */
export interface RouteLine { pts: number[]; gates: number[]; colour: string }

/** Several jobs too close together to tell apart at this size: a dark badge with how many there
 *  are, ringed in the first one's colour. */
/** A pint glass at (x, y), k times its size, for a pub. */
export function pintIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number, line: number) {
  g.beginPath();
  g.moveTo(x - 4 * k, y - 6 * k); g.lineTo(x + 4 * k, y - 6 * k); g.lineTo(x + 3 * k, y + 6 * k); g.lineTo(x - 3 * k, y + 6 * k); g.closePath();
  g.fillStyle = "#d9932b"; g.fill();
  g.lineWidth = line; g.strokeStyle = "#1c1208"; g.stroke();
  g.fillStyle = "#f6efd8"; g.fillRect(x - 4 * k + 1, y - 6 * k + 1, 8 * k - 2, 3 * k);
}

export function clusterIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number, n: number, colour: string, done = false) {
  g.save();
  g.translate(x, y);
  g.globalAlpha = done ? 0.5 : 1;
  g.beginPath(); g.arc(0, 0, 7.5 * k, 0, Math.PI * 2);
  g.fillStyle = "#14161c"; g.fill();
  g.lineWidth = 1.8 * k; g.strokeStyle = colour; g.stroke();
  g.fillStyle = "#f4f1ea";
  g.font = `800 ${9 * k}px "Barlow Condensed", system-ui, sans-serif`;
  g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(String(n), 0, 0.6 * k);
  g.restore();
}

/** Something on the big map the pointer can be over, from the last time it was drawn: where its
 *  icon is on the canvas (x, y, r pixels) and where the thing itself stands (wx, wz), its name, and
 *  what kind of thing it is (markers.ts ITEM_SIZE), so a marker put down on it goes exactly on it
 *  ("": nothing a marker can be put on). cluster: the index of a cluster of jobs, or -1. */
export interface MapHit { x: number; y: number; r: number; wx: number; wz: number; name: string; kind: string; cluster: number; mine: boolean }
interface Cluster { x0: number; y0: number; sx: number; sy: number; m: JobSpot[]; done: boolean }

/** A job's badge, centred on (x, y), k pixels to the unit (about 13 units across). */
export function jobIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number, colour: string, glyph: string, done = false) {
  sprite(g, x, y, 14 * k + 2, `job|${k}|${colour}|${glyph}|${done}`, true, (s, x, y) => drawJobIcon(s, x, y, k, colour, glyph, done));
}
function drawJobIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number, colour: string, glyph: string, done = false) {
  g.save();
  g.translate(x, y);
  g.globalAlpha = done ? 0.45 : 1;
  g.shadowColor = colour; g.shadowBlur = 3 * k;
  g.beginPath();
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + Math.PI / 8; g.lineTo(Math.cos(a) * 6.4 * k, Math.sin(a) * 6.4 * k); }
  g.closePath();
  g.fillStyle = colour; g.fill();
  g.shadowBlur = 0;
  g.lineWidth = 1.1 * k; g.strokeStyle = "#14161c"; g.stroke();
  g.fillStyle = "#14161c";
  g.font = `800 ${8 * k}px "Barlow Condensed", system-ui, sans-serif`;
  g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(glyph, 0, 0.6 * k);
  g.restore();
}

/** Where the Flag Lads have a cluster of flags up (invasion.ts): a soft blob r metres round, a from 0
 *  to 1 by how many are still up; free, a pub won back. */
export interface Blob { x: number; z: number; r: number; a: number; free?: boolean }

/** The Flag Lads' clusters, each a soft red blob fading out at its edge, and pubs won back green.
 *  Never smaller than px pixels across, so they still show zoomed right out. */
function drawTint(g: CanvasRenderingContext2D, tint: Blob[], P: (x: number, z: number) => number[], scale: number, px = 6) {
  for (const t of tint) {
    const [x, y] = P(t.x, t.z), r = Math.max(px, t.r * scale);
    const rgb = t.free ? "79,209,139" : "214,40,52", a = t.free ? 0.35 : 0.22 + 0.4 * t.a;
    const fill = g.createRadialGradient(x, y, 0, x, y, r);
    fill.addColorStop(0, `rgba(${rgb},${a.toFixed(3)})`);
    fill.addColorStop(0.55, `rgba(${rgb},${(a * 0.65).toFixed(3)})`);
    fill.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = fill;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
}

/** The speed camera badge, centred on (x, y), k pixels to the unit (about 12 units across): a
 *  yellow box with a dark lens in it, the way the speed traps look in the street. */
export function trapIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number) {
  sprite(g, x, y, 13 * k + 2, `trap|${k}`, false, (s, x, y) => drawTrapIcon(s, x, y, k));
}
function drawTrapIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number) {
  g.save();
  g.translate(x, y);
  g.shadowColor = "#f5c400"; g.shadowBlur = 3 * k;
  g.beginPath(); g.roundRect(-5.5 * k, -4.5 * k, 11 * k, 9 * k, 1.6 * k);
  g.fillStyle = "#f5c400"; g.fill();
  g.shadowBlur = 0;
  g.lineWidth = 1.1 * k; g.strokeStyle = "#14161c"; g.stroke();
  g.beginPath(); g.arc(-0.6 * k, 0.3 * k, 2.7 * k, 0, Math.PI * 2);
  g.fillStyle = "#14161c"; g.fill();
  g.beginPath(); g.arc(-1.4 * k, -0.5 * k, 0.9 * k, 0, Math.PI * 2);
  g.fillStyle = "#ffffff"; g.fill();
  // the flash, top right
  g.fillStyle = "#14161c"; g.fillRect(2.6 * k, -3.2 * k, 1.8 * k, 1.4 * k);
  g.restore();
}

/** Bendy's marker, centred on (x, y), k pixels to the unit (about 13 units across): a black disc
 *  ringed in purple with the lamp in his forehead glowing yellow, and his long arms hanging down.
 *  after: he's locked on to someone, so the lamp and the ring go red. */
export function bendyIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number, after = false) {
  sprite(g, x, y, 16 * k + 2, `bendy|${k}|${after}`, false, (s, x, y) => drawBendyIcon(s, x, y, k, after));
}
function drawBendyIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number, after = false) {
  const ring = after ? "#ff3b30" : "#b06be0";
  g.save();
  g.translate(x, y);
  g.shadowColor = ring; g.shadowBlur = 4 * k;
  g.beginPath(); g.arc(0, 0, 6.2 * k, 0, Math.PI * 2);
  g.fillStyle = "#0d0b10"; g.fill();
  g.shadowBlur = 0;
  g.lineWidth = 1.3 * k; g.strokeStyle = ring; g.stroke();
  // the arms, long and bent, down to the rim
  g.strokeStyle = "#cfc4dc"; g.lineWidth = 0.9 * k; g.lineCap = "round";
  g.beginPath(); g.moveTo(-1.6 * k, 0.4 * k); g.lineTo(-3.4 * k, 2 * k); g.lineTo(-2.6 * k, 4.6 * k); g.stroke();
  g.beginPath(); g.moveTo(1.6 * k, 0.4 * k); g.lineTo(3.4 * k, 2 * k); g.lineTo(2.6 * k, 4.6 * k); g.stroke();
  // the lamp
  const lamp = after ? "#ff5a4a" : "#ffe36a";
  g.shadowColor = lamp; g.shadowBlur = 4 * k;
  g.beginPath(); g.arc(0, -2.2 * k, 1.9 * k, 0, Math.PI * 2);
  g.fillStyle = lamp; g.fill();
  g.restore();
}

/** A strange structure's badge: a square in its colour with two dark frames stacked askew on it.
 *  next: the one taking objects now, which swells and glows with a white ring so it's the one to head for. */
export function structIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number, colour: string, next = false) {
  const beat = next ? challengeBeat() : 0;
  sprite(g, x, y, 30 * k + 2, `struct|${k}|${colour}|${next}|${beat}`, true, (s, x, y) => drawStructIcon(s, x, y, k, colour, next, beat));
}
function drawStructIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number, colour: string, next: boolean, beat: number) {
  g.save();
  g.translate(x, y);
  const r = (next ? 6.4 + 0.8 * beat : 5.4) * k;
  g.shadowColor = colour; g.shadowBlur = (next ? 4 + 8 * beat : 2) * k;
  g.beginPath(); g.roundRect(-r, -r, 2 * r, 2 * r, 1.6 * k);
  g.fillStyle = colour; g.fill();
  g.shadowBlur = 0;
  g.lineWidth = (next ? 1.8 : 1.2) * k; g.strokeStyle = next ? "#ffffff" : "#14161c"; g.stroke();
  g.strokeStyle = "#14161c"; g.lineWidth = 1.1 * k;
  for (const [s, dy, a] of [[3.3, 1.4, 0], [2.3, -1.6, 0.35]]) {
    g.save(); g.translate(0.3 * dy * -k, dy * k); g.rotate(a);
    g.strokeRect(-s * k, -s * 0.55 * k, 2 * s * k, 1.1 * s * k);
    g.restore();
  }
  g.restore();
}

/** What a structure's marker is called. */
export function structName(s: StructSpot) {
  const state = s.filled >= s.sockets ? "full" : `${s.filled} of ${s.sockets}`;
  return `Structure, ${s.place ? `${s.place} (${s.zone})` : s.zone}: ${state}${s.next ? ", the one taking them now" : ""}`;
}

/** A job's badge, a speed trap's camera, or a challenge's question mark. */
function spotBadge(g: CanvasRenderingContext2D, x: number, y: number, k: number, j: JobSpot) {
  if (j.trap) trapIcon(g, x, y, k);
  else if (j.challenge) challengeIcon(g, x, y, k, j.colour, j.done);
  else jobIcon(g, x, y, k, j.colour, j.glyph, j.done);
}

/** How far through its glow a challenge's badge is just now, in sixteenths. */
const challengeBeat = () => Math.round(16 * (0.5 + 0.5 * Math.sin(performance.now() / 260))) / 16;

/** A team challenge: a round badge bigger than a job's, a dark question mark on it, and a glow
 *  that swells and fades so it catches the eye among everything else. */
export function challengeIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number, colour: string, done = false) {
  const beat = done ? 0 : challengeBeat();
  sprite(g, x, y, 34 * k + 2, `challenge|${k}|${colour}|${done}|${beat}`, true, (s, x, y) => drawChallengeIcon(s, x, y, k, colour, done, beat));
}
function drawChallengeIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number, colour: string, done: boolean, beat: number) {
  g.save();
  g.translate(x, y);
  g.globalAlpha = done ? 0.45 : 1;
  g.shadowColor = colour; g.shadowBlur = (done ? 3 : 5 + 7 * beat) * k;
  g.beginPath(); g.arc(0, 0, 8 * k, 0, Math.PI * 2);
  g.fillStyle = colour; g.fill();
  g.shadowBlur = 0;
  g.lineWidth = 1.4 * k; g.strokeStyle = "#14161c"; g.stroke();
  g.fillStyle = "#14161c";
  g.font = `900 ${12 * k}px "Barlow Condensed", system-ui, sans-serif`;
  g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText("?", 0, 0.8 * k);
  g.restore();
}

/** Shade everything outside the force field (its circle, and any strip reaching out past it: map.ts)
 *  on a canvas size pixels square, and draw its edge. P turns data (x, y) into canvas pixels. */
function fieldEdge(g: CanvasRenderingContext2D, map: GameMap, P: (x: number, y: number) => number[], size: number) {
  const edge = () => { map.fieldOutline().forEach(([x, z], i) => (i ? g.lineTo(...(P(x, -z) as [number, number])) : g.moveTo(...(P(x, -z) as [number, number])))); g.closePath(); };
  g.fillStyle = "rgba(10, 20, 35, 0.55)";
  g.beginPath();
  g.rect(0, 0, size, size);
  edge();
  g.fill("evenodd");
  g.strokeStyle = "#69c3ff";
  g.lineWidth = 3;
  g.beginPath(); edge(); g.stroke();
}

export interface ZoneView { shut: number[][]; wall: number[][]; names: { n: string; x: number; z: number; open: boolean }[]; every?: { cells: number[][]; lines: number[][]; start: number[] } }

/** The zones not open yet, shaded, and the wall round the ones that are. P turns scene (x, z) into canvas pixels. */
function drawZones(g: CanvasRenderingContext2D, z: ZoneView, P: (x: number, z: number) => number[], dpr: number, names: number) {
  if (z.every) { drawEveryZone(g, z, P, dpr, names); return; }
  g.save();
  g.fillStyle = "rgba(10, 20, 35, 0.5)";
  g.beginPath();
  for (const [x0, z0, x1, z1] of z.shut) { const [ax, ay] = P(x0, z0), [bx, by] = P(x1, z1); g.rect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)); }
  g.fill();
  g.strokeStyle = "#69c3ff"; g.lineWidth = 2.5 * dpr; g.lineCap = "round";
  g.beginPath();
  for (const [ax, az, bx, bz] of z.wall) { const a = P(ax, az), b = P(bx, bz); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); }
  g.stroke();
  if (names) {
    g.font = `700 ${names}px "Barlow Condensed", system-ui, sans-serif`;
    g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
    for (const n of z.names) {
      const [x, y] = P(n.x, n.z);
      g.strokeStyle = "rgba(10,14,18,0.9)"; g.lineWidth = 4 * dpr; g.strokeText(n.n.toUpperCase(), x, y);
      g.fillStyle = n.open ? "#f4f1ea" : "#9fb6c8"; g.fillText(n.n.toUpperCase(), x, y);
    }
  }
  g.restore();
}

/** For ?zonemap: every zone tinted by when it opens, green first to red last, with its number and name. */
function drawEveryZone(g: CanvasRenderingContext2D, z: ZoneView, P: (x: number, z: number) => number[], dpr: number, names: number) {
  const n = Math.max(2, z.names.length);
  g.save();
  for (const [x0, z0, x1, z1, k] of z.every!.cells) {
    const [ax, ay] = P(x0, z0), [bx, by] = P(x1, z1);
    g.fillStyle = `hsla(${Math.round(120 - (120 * k) / (n - 1))}, 85%, 50%, 0.42)`;
    g.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax) + 0.5, Math.abs(by - ay) + 0.5);
  }
  g.strokeStyle = "#0b1622"; g.lineWidth = 3 * dpr; g.lineCap = "round";
  g.beginPath();
  for (const [ax, az, bx, bz] of z.every!.lines) { const a = P(ax, az), b = P(bx, bz); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); }
  g.stroke();
  const [sx, sy] = P(z.every!.start[0], z.every!.start[1]);
  g.beginPath(); g.arc(sx, sy, 9 * dpr, 0, Math.PI * 2);
  g.fillStyle = "#ffffff"; g.fill(); g.lineWidth = 3 * dpr; g.strokeStyle = "#0b1622"; g.stroke();
  g.beginPath(); g.arc(sx, sy, 4 * dpr, 0, Math.PI * 2); g.fillStyle = "#d22"; g.fill();
  const size = Math.max(14, names || 18);
  g.font = `700 ${size}px "Barlow Condensed", system-ui, sans-serif`;
  g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
  const placed: number[][] = [];
  z.names.forEach((nm, i) => {
    const t = `${i + 1}. ${nm.n.toUpperCase()}`, w = g.measureText(t).width / 2 + 4, h = size * 0.6;
    let [x, y] = P(nm.x, nm.z);
    // two middles close together would print one name over the other
    while (placed.some(([px, py, pw]) => Math.abs(px - x) < pw + w && Math.abs(py - y) < 2 * h)) y += 2 * h;
    placed.push([x, y, w]);
    g.strokeStyle = "rgba(10,14,18,0.95)"; g.lineWidth = 5 * dpr; g.strokeText(t, x, y);
    g.fillStyle = "#ffffff"; g.fillText(t, x, y);
  });
  g.restore();
}

/** A race's route: a dark-edged line in its colour, a ring at each checkpoint still to pass, and
 *  a chequered flag-ish square at the finish. */
function drawRoutes(g: CanvasRenderingContext2D, routes: RouteLine[], P: (x: number, z: number) => number[], dpr: number) {
  for (const r of routes) {
    if (r.pts.length < 4) continue;
    g.save();
    g.lineJoin = "round"; g.lineCap = "round";
    g.beginPath();
    for (let k = 0; k < r.pts.length; k += 2) { const [x, y] = P(r.pts[k], r.pts[k + 1]); if (k) g.lineTo(x, y); else g.moveTo(x, y); }
    g.strokeStyle = "rgba(10,14,18,0.85)"; g.lineWidth = 6 * dpr; g.stroke();
    g.strokeStyle = r.colour; g.lineWidth = 3 * dpr; g.stroke();
    for (let k = 0; k < r.gates.length; k += 2) {
      const [x, y] = P(r.gates[k], r.gates[k + 1]), big = k === 0;
      g.beginPath(); g.arc(x, y, (big ? 6 : 4) * dpr, 0, Math.PI * 2);
      g.fillStyle = big ? "#ffffff" : "rgba(10,14,18,0.9)"; g.fill();
      g.strokeStyle = r.colour; g.lineWidth = 2 * dpr; g.stroke();
    }
    const [fx, fy] = P(r.pts[r.pts.length - 2], r.pts[r.pts.length - 1]), q = 3.5 * dpr;
    for (let i = -1; i < 1; i++) for (let j = -1; j < 1; j++) { g.fillStyle = (i + j) & 1 ? "#111" : "#fff"; g.fillRect(fx + i * q, fy + j * q, q, q); }
    g.restore();
  }
}

/** "450 m", "2.1 km". */
const metres = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

/** A word or two by the rim, upright on screen whichever way the map's turned: (ox, oy) is where, in
 *  the map's turned frame. In the font already set (the minimap's draw sets it once for all of them). */
function rimLabel(g: CanvasRenderingContext2D, text: string, ox: number, oy: number, yaw: number, colour: string, dpr: number) {
  g.save();
  g.rotate(yaw);
  g.translate(ox, oy);
  g.rotate(-yaw);
  g.textAlign = "center"; g.textBaseline = "middle";
  g.lineWidth = 3 * dpr; g.strokeStyle = "rgba(0,0,0,0.85)"; g.strokeText(text, 0, 0);
  g.fillStyle = colour; g.fillText(text, 0, 0);
  g.restore();
}

/** An arrow on the rim pointing out along (ux, uz), a unit vector in the map's turned frame, with a label just inside it. */
function rimArrow(g: CanvasRenderingContext2D, ux: number, uz: number, at: number, colour: string, text: string, yaw: number, dpr: number) {
  const px = ux * at, pz = uz * at, s = 7 * dpr, sx = -uz, sz = ux;
  g.save();
  g.fillStyle = colour; g.strokeStyle = "rgba(0,0,0,0.8)"; g.lineWidth = 1.5 * dpr;
  g.beginPath();
  g.moveTo(px + ux * s, pz + uz * s);
  g.lineTo(px - ux * s * 0.6 + sx * s, pz - uz * s * 0.6 + sz * s);
  g.lineTo(px - ux * s * 0.6 - sx * s, pz - uz * s * 0.6 - sz * s);
  g.closePath(); g.fill(); g.stroke();
  g.translate(px - ux * 16 * dpr, pz - uz * 16 * dpr);
  g.rotate(-yaw);
  g.font = `700 ${10.5 * dpr}px "Barlow Condensed", system-ui, sans-serif`;
  g.textAlign = "center"; g.textBaseline = "middle";
  g.lineWidth = 3 * dpr; g.strokeStyle = "rgba(0,0,0,0.85)"; g.strokeText(text, 0, 0);
  g.fillStyle = colour; g.fillText(text, 0, 0);
  g.restore();
}

/** Search circles, as a dashed ring with a faint fill. P turns scene (x, z) into canvas pixels; scale is canvas pixels to the metre. */
function drawCircles(g: CanvasRenderingContext2D, circles: Circle[], P: (x: number, z: number) => number[], scale: number, dpr: number) {
  for (const c of circles) {
    const [cx, cy] = P(c.x, c.z), r = Math.max(6 * dpr, c.r * scale);
    g.save();
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2);
    if (c.pulse) {
      // a bold, breathing ring, dark-edged so it shows on any map
      const beat = 0.5 + 0.5 * Math.sin(performance.now() / 350);
      g.globalAlpha = 0.18 + 0.14 * beat; g.fillStyle = c.colour; g.fill();
      g.setLineDash([]);
      g.globalAlpha = 0.8; g.strokeStyle = "#14161c"; g.lineWidth = (6 + 2 * beat) * dpr; g.stroke();
      g.globalAlpha = 0.7 + 0.3 * beat; g.strokeStyle = c.colour; g.lineWidth = (3.5 + 1.5 * beat) * dpr; g.stroke();
      g.restore();
      continue;
    }
    g.globalAlpha = 0.16; g.fillStyle = c.colour; g.fill();
    g.globalAlpha = 0.95; g.strokeStyle = c.colour; g.lineWidth = 2 * dpr; g.setLineDash([6 * dpr, 4 * dpr]); g.stroke();
    g.restore();
  }
}

/** The point-of-interest marker, centred on (x, y), k pixels to the unit (about 11 units across):
 *  a dark disc ringed in bright cyan with a white star in it. */
export function spotIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number) {
  sprite(g, x, y, 13 * k + 2, `spot|${k}`, false, (s, x, y) => drawSpotIcon(s, x, y, k));
}
function drawSpotIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number) {
  g.save();
  g.translate(x, y);
  g.shadowColor = POI; g.shadowBlur = 3 * k;
  g.beginPath(); g.arc(0, 0, 5.5 * k, 0, Math.PI * 2);
  g.fillStyle = "#14161c"; g.fill();
  g.shadowBlur = 0;
  g.lineWidth = 1.1 * k; g.strokeStyle = POI; g.stroke();
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = (i % 2 ? 1.5 : 3.6) * k, a = (i * Math.PI) / 5;
    g.lineTo(Math.sin(a) * r, -Math.cos(a) * r + 0.2 * k);
  }
  g.closePath();
  g.fillStyle = "#ffffff"; g.fill();
  g.restore();
}

/** A map pin with its point on (x, y), k pixels to the unit (about 17 units tall), in colour c.
 *  Your own has a white dot in it, everyone else's a dark one. */
export function pinIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number, c: string, mine = false) {
  sprite(g, x, y, 25 * k + 2, `pin|${k}|${c}|${mine}`, false, (s, x, y) => drawPinIcon(s, x, y, k, c, mine));
}
function drawPinIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number, c: string, mine = false) {
  g.save();
  g.translate(x, y);
  g.beginPath();
  g.moveTo(0, 0);
  g.bezierCurveTo(-1.5 * k, -4 * k, -6 * k, -7 * k, -6 * k, -11 * k);
  g.arc(0, -11 * k, 6 * k, Math.PI, 0);
  g.bezierCurveTo(6 * k, -7 * k, 1.5 * k, -4 * k, 0, 0);
  g.closePath();
  g.shadowColor = "rgba(0,0,0,0.6)"; g.shadowBlur = 3 * k;
  g.fillStyle = c; g.fill();
  g.shadowBlur = 0;
  g.lineWidth = 1.2 * k; g.strokeStyle = "rgba(14,16,18,0.85)"; g.stroke();
  g.beginPath(); g.arc(0, -11 * k, 2.3 * k, 0, Math.PI * 2);
  g.fillStyle = mine ? "#ffffff" : "rgba(14,16,18,0.85)"; g.fill();
  g.restore();
}

/** The minigames on a north-up map, at canvas points at. Markers that would sit on top of each
 *  other (zoomed out, the mines and the deli are a street apart) are fanned out, with a thin line
 *  back to where each really is. */
function drawSpots(g: CanvasRenderingContext2D, at: number[][], dpr: number): number[][] {
  const R = 12 * dpr, k = 2 * dpr;
  const pos = at.map(([x, y]) => [x, y]);
  for (let i = 0; i < pos.length; i++)
    for (let j = 0; j < i; j++) {
      let dx = pos[i][0] - pos[j][0], dy = pos[i][1] - pos[j][1];
      const d = Math.hypot(dx, dy);
      if (d >= 2.4 * R) continue;
      if (d < 1e-3) { dx = 0; dy = 1; } else { dx /= d; dy /= d; }
      const push = (2.4 * R - d) / 2;
      pos[i][0] += dx * push; pos[i][1] += dy * push;
      pos[j][0] -= dx * push; pos[j][1] -= dy * push;
    }
  pos.forEach(([x, y], i) => {
    if (Math.hypot(x - at[i][0], y - at[i][1]) > 1) {
      g.strokeStyle = POI; g.lineWidth = 1.5 * dpr;
      g.beginPath(); g.moveTo(at[i][0], at[i][1]); g.lineTo(x, y); g.stroke();
      g.fillStyle = POI; g.beginPath(); g.arc(at[i][0], at[i][1], 2.5 * dpr, 0, Math.PI * 2); g.fill();
    }
    spotIcon(g, x, y, k);
  });
  return pos;
}

function pinKey(p: Pin) { return `${p.x},${p.z}`; }

/** What a job's badge is called when it's marked: a race's noticeboard is where it starts. */
function jobName(j: JobSpot): string {
  if (j.layer === "job-race") return "Race start";
  return j.label ?? "A job";
}

/** What a marker says on the big map: what it's on, if it was put down on something, and whose it is. */
export function markerLabel(m: Marker): string {
  if (m.what) return m.mine ? m.what : `${m.name}: ${m.what}`;
  return m.mine ? "Your marker" : m.name;
}

/** The cable car's colour on the maps. */
const CABLE = "#e8463a";

/** A cable car badge, centred on (x, y), k pixels to the unit (about 11 units across): a dark disc
 *  ringed in red, with a white cabin hanging from its rope. */
export function cableIcon(g: CanvasRenderingContext2D, x: number, y: number, k: number) {
  g.save();
  g.translate(x, y);
  g.beginPath(); g.arc(0, 0, 5.5 * k, 0, Math.PI * 2);
  g.fillStyle = "#14161c"; g.fill();
  g.lineWidth = 1.1 * k; g.strokeStyle = CABLE; g.stroke();
  g.strokeStyle = "#ffffff"; g.fillStyle = "#ffffff"; g.lineCap = "round";
  // the rope, sloping, and the hanger down to the cabin
  g.lineWidth = 0.6 * k;
  g.beginPath(); g.moveTo(-4 * k, -3.4 * k); g.lineTo(4 * k, -2 * k); g.stroke();
  g.beginPath(); g.moveTo(0, -2.7 * k); g.lineTo(0, -1.2 * k); g.stroke();
  // the cabin, with two windows
  g.beginPath(); g.roundRect(-2.6 * k, -1.2 * k, 5.2 * k, 4 * k, 0.8 * k); g.fill();
  g.fillStyle = "#14161c";
  g.fillRect(-1.9 * k, -0.5 * k, 1.6 * k, 1.4 * k); g.fillRect(0.3 * k, -0.5 * k, 1.6 * k, 1.4 * k);
  g.restore();
}

/** The cable car on a map: its line between the two stations at canvas points a and b, red and
 *  white like a rope, and a cable car badge at each end. */
function drawCable(g: CanvasRenderingContext2D, a: number[], b: number[], dpr: number, k: number) {
  g.save();
  g.lineCap = "butt";
  g.strokeStyle = "rgba(20,24,28,0.85)"; g.lineWidth = 5 * dpr;
  g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
  g.strokeStyle = CABLE; g.lineWidth = 3 * dpr;
  g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
  g.strokeStyle = "#ffffff"; g.setLineDash([5 * dpr, 5 * dpr]);
  g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
  g.restore();
  cableIcon(g, a[0], a[1], k);
  cableIcon(g, b[0], b[1], k);
}

/** A small arrow pointing up, centred on the origin, k pixels to the unit. */
export function arrow(g: CanvasRenderingContext2D, k: number) {
  g.beginPath(); g.moveTo(0, -9 * k); g.lineTo(6 * k, 7 * k); g.lineTo(0, 3 * k); g.lineTo(-6 * k, 7 * k); g.closePath();
}

const ids = new WeakMap<object, number>();
let lastId = 0;
/** A number for a list that stays the same as long as it's the same list. */
function idOf(o: object | null): number {
  if (!o) return 0;
  let i = ids.get(o);
  if (i === undefined) ids.set(o, (i = ++lastId));
  return i;
}

export class Minimap {
  private base = document.createElement("canvas");
  private ctx: CanvasRenderingContext2D;
  private mpp: number;      // metres per base pixel
  private x0: number; private y1: number;
  private size = 0;
  /** The minigames' doors, marked on every map. */
  spots: Spot[] = [];
  /** The strange structures in the zones open so far. */
  structures: StructSpot[] = [];
  /** The players' map markers (markers.ts), set by the game each frame. */
  markers: Marker[] = [];
  /** Today's jobs (quests.ts), and any areas to search. */
  jobs: JobSpot[] = [];
  circles: Circle[] = [];
  routes: RouteLine[] = [];
  /** The zones not open yet, the wall round the ones that are, and each zone's name (zones.ts), scene coordinates. */
  zones: ZoneView | null = null;
  /** The Flag Lads' clusters and the pubs won back, as blobs (invasion.ts). */
  tint: Blob[] = [];
  /** Today's scars and the pubs you've won back (yours.ts), for the big map. */
  mine: Mine | null = null;
  /** The bus stops round about (scene x, z), and the bus route you're driving, if you are. */
  stops: { x: number; z: number; n?: string }[] = [];
  bus: BusLine | null = null;
  /** Bendy (bendy.ts) while he's about and near enough to show, and whether he's after someone. */
  boss: { x: number; z: number; after: boolean } | null = null;
  /** The layers switched off in the big map's key (mapkey.ts). */
  off = new Set<string>();
  /** A crosshair on the full map (fractions across and down), when the mouse is captured and moves it. */
  cursor: [number, number] | null = null;
  /** Where an uncaptured pointer is over the full map (fractions across and down), for its tooltip. */
  hover: [number, number] | null = null;
  private hits: MapHit[] = [];
  private nHits = 0;
  private clusters: Cluster[] = [];
  private taken: number[] = [];   // the boxes of the labels drawn so far this frame, four numbers each
  private pinHit: number[] = [];  // each pub's place in hits this frame (-1: off the map)
  // the pubs moved aside from what covered them last frame, so their pint isn't drawn under it as well
  private aside = new Set<string>();
  /** How far the full map is zoomed in, and the data point in its middle when it is. */
  private zoom = 1;
  private centre: [number, number] | null = null;
  private labels: { name: string; x: number; y: number; angle: number; len: number }[] = [];
  private field: number;                    // half the width of a square round the whole force field
  private fx: number; private fy: number;   // and that square's middle, data coords (map.fieldFrame)
  private full?: { canvas: HTMLCanvasElement; names: HTMLCanvasElement; size: number; scale: number; streets: boolean };
  private fullAt?: HTMLCanvasElement;
  private wide?: { canvas: HTMLCanvasElement; x0: number; y1: number; mpp: number };
  private local?: { canvas: HTMLCanvasElement; x0: number; y1: number; mpp: number; cx: number; cy: number };
  private map?: GameMap;
  private sharp?: { canvas: HTMLCanvasElement; x0: number; y1: number; mpp: number; size: number };
  private sharpT = 0;
  private sharpKey = "";

  /** The cable car's two stations, in scene x, z, if the map has one. */
  private cable: [number, number][] = [];

  constructor(map: GameMap, private canvas: HTMLCanvasElement) {
    if (map.cable) this.cable = map.cable.d.st.map(([, cx, cy]) => [cx, -cy] as [number, number]);
    const frame = map.fieldFrame();
    this.field = frame.r;
    this.fx = frame.x; this.fy = frame.y;
    this.ctx = canvas.getContext("2d")!;
    const D = map.d, [x0, y0, x1, y1] = D.b;
    this.x0 = x0; this.y1 = y1;
    this.mpp = Math.max(x1 - x0, y1 - y0) / BASE || 1;   // (a map whose ground all comes in squares has no picture of its own)
    this.base.width = this.base.height = BASE;
    const g = this.base.getContext("2d")!;
    const P = (x: number, y: number): [number, number] => [(x - x0) / this.mpp, (y1 - y) / this.mpp];

    // ground types from the terrain grid
    const T = D.t;
    g.fillStyle = GROUND[0];
    g.fillRect(0, 0, BASE, BASE);
    const cw = T.dx / this.mpp + 0.6, ch = T.dy / this.mpp + 0.6;
    for (let j = 0; j < T.ny; j++) for (let i = 0; i < T.nx; i++) {
      const k = T.k.charCodeAt(j * T.nx + i) - 48;
      if (!(k > 0)) continue;
      g.fillStyle = GROUND[k] ?? GROUND[0];
      const [px, py] = P(T.x0 + i * T.dx, T.y0 + j * T.dy);
      g.fillRect(px - cw / 2, py - ch / 2, cw, ch);
    }
    // water
    g.fillStyle = WATER;
    for (const w of D.wp) {
      g.beginPath();
      for (const ring of w.r) ring.forEach(([x, y], i) => (i ? g.lineTo(...P(x, y)) : g.moveTo(...P(x, y))));
      g.fill("evenodd");
    }
    g.strokeStyle = WATER;
    g.lineWidth = 1.5 / this.mpp;
    for (const l of D.wl) this.line(g, l.p, P);
    // roads: paths thin and faint, streets wide and bright, the main roads brightest
    g.lineCap = g.lineJoin = "round";
    g.strokeStyle = PATH;
    g.lineWidth = 1.2 / this.mpp;
    for (const r of D.rd) if (PATHS.has(r.c)) this.line(g, r.p, P);
    // tunnels: dashed, under everything above them
    g.setLineDash([5 / this.mpp, 4 / this.mpp]);
    g.strokeStyle = TUNNEL;
    g.lineWidth = 3 / this.mpp;
    for (const t of D.tn ?? []) this.line(g, t.p, P);
    g.setLineDash([]);
    for (const main of [false, true]) for (const r of D.rd) {
      if (PATHS.has(r.c) || MAIN_ROADS.has(r.c) !== main) continue;
      g.strokeStyle = main ? MAIN : STREET;
      g.lineWidth = (main ? 9 : r.c === "service" ? 4 : 6) / this.mpp;
      this.line(g, r.p, P);
    }
    this.railway(g, map, P, this.mpp);
    // one label per street, halfway along its longest stretch inside the field
    const best = new Map<string, { x: number; y: number; angle: number; len: number }>();
    for (const r of D.rd) {
      if (!r.n || PATHS.has(r.c) || r.p.length < 3) continue;
      let len = 0;
      for (let i = 1; i < r.p.length; i++) len += Math.hypot(r.p[i][0] - r.p[i - 1][0], r.p[i][1] - r.p[i - 1][1]);
      const cur = best.get(r.n);
      if (cur && cur.len >= len) continue;
      let acc = 0, k = 1;
      for (; k < r.p.length - 1; k++) { acc += Math.hypot(r.p[k][0] - r.p[k - 1][0], r.p[k][1] - r.p[k - 1][1]); if (acc >= len / 2) break; }
      const a = r.p[Math.max(0, k - 2)], b = r.p[Math.min(r.p.length - 1, k + 2)];
      if (map.fieldEdge(r.p[k][0], -r.p[k][1]) < 20) continue;
      best.set(r.n, { x: r.p[k][0], y: r.p[k][1], angle: Math.atan2(-(b[1] - a[1]), b[0] - a[0]), len });
    }
    // the wider map's long streets too (its roads come in pieces of up to 384 m)
    for (const r of map.wide?.rd ?? []) {
      if (!r.n || PATHS.has(r.c) || r.p.length < 2) continue;
      let len = 0;
      for (let i = 1; i < r.p.length; i++) len += Math.hypot(r.p[i][0] - r.p[i - 1][0], r.p[i][1] - r.p[i - 1][1]);
      const cur = best.get(r.n);
      if ((cur && cur.len >= len) || len < 150) continue;
      const a = r.p[0], b = r.p[r.p.length - 1], mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      if (map.fieldEdge(mx, -my) < 20) continue;
      best.set(r.n, { x: mx, y: my, angle: Math.atan2(-(b[1] - a[1]), b[0] - a[0]), len });
    }
    this.labels = [...best].map(([name, v]) => ({ name, ...v }));
    // buildings
    g.fillStyle = BUILDING;
    for (const b of D.bl) {
      g.beginPath();
      for (const ring of b.r) { ring.forEach(([x, y], i) => (i ? g.lineTo(...P(x, y)) : g.moveTo(...P(x, y)))); g.closePath(); }
      g.fill("evenodd");
    }
    if (map.wide) { this.drawWide(map); return; }
    // outside the force field
    fieldEdge(g, map, P, BASE);
  }

  /** The whole-map picture and its bounds in data metres, for maps with a wider map round them. */
  picture(): { canvas: HTMLCanvasElement; x0: number; y0: number; x1: number; y1: number } | null {
    const w = this.wide;
    if (!w) return null;
    const span = w.canvas.width * w.mpp;
    return { canvas: w.canvas, x0: w.x0, y0: w.y1 - span, x1: w.x0 + span, y1: w.y1 };
  }

  /** The wider map, on a canvas of its own about 6 m to the pixel, with the force field round it. */
  private drawWide(map: GameMap) {
    const W = map.wide!, canvas = document.createElement("canvas");
    // out to the wider map's edge, or further where the force field reaches out past it (map.ts)
    const R = Math.max(W.d.r, ...map.fieldOutline().map(([x, z]) => Math.max(Math.abs(x - W.fx), Math.abs(-z - W.fy)) + 60));
    const x0 = W.fx - R, y1 = W.fy + R, mpp = (2 * R) / BASE;
    canvas.width = canvas.height = BASE;
    const g = canvas.getContext("2d")!;
    this.paintWide(g, map, x0, y1, mpp, BASE, null);
    this.wide = { canvas, x0, y1, mpp };
    this.map = map;
  }

  /**
   * Paint the wider map onto g, size px square, from (x0, y1) at its top left (data coords),
   * mpp metres to the pixel: ground, water, roads and buildings, then the detailed map on top and
   * the dark outside the force field. chunks: only these squares' roads and buildings (null: all).
   */
  private paintWide(g: CanvasRenderingContext2D, map: GameMap, x0: number, y1: number, mpp: number, size: number, chunks: WideChunk[] | null) {
    const W = map.wide!;
    const P = (x: number, y: number): [number, number] => [(x - x0) / mpp, (y1 - y) / mpp];
    g.fillStyle = GROUND[0];
    g.fillRect(0, 0, size, size);
    // ground types, one pixel per grid cell, smoothed up to size
    const i0 = Math.max(0, Math.floor((x0 - W.x0) / W.dx)), i1 = Math.min(W.nx - 1, Math.ceil((x0 + size * mpp - W.x0) / W.dx));
    const j0 = Math.max(0, Math.floor((y1 - size * mpp - W.y0) / W.dx)), j1 = Math.min(W.ny - 1, Math.ceil((y1 - W.y0) / W.dx));
    if (i1 > i0 && j1 > j0) {
      const kc = document.createElement("canvas");
      kc.width = i1 - i0 + 1; kc.height = j1 - j0 + 1;
      const kg = kc.getContext("2d")!, img = kg.createImageData(kc.width, kc.height);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const col = parseInt((GROUND[W.k[j * W.nx + i]] ?? GROUND[0]).slice(1), 16), o = ((j1 - j) * kc.width + (i - i0)) * 4;
        img.data[o] = col >> 16; img.data[o + 1] = (col >> 8) & 255; img.data[o + 2] = col & 255; img.data[o + 3] = 255;
      }
      kg.putImageData(img, 0, 0);
      g.imageSmoothingEnabled = true;
      const [ax, ay] = P(W.x0 + (i0 - 0.5) * W.dx, W.y0 + (j1 + 0.5) * W.dx);
      g.drawImage(kc, ax, ay, kc.width * W.dx / mpp, kc.height * W.dx / mpp);
    }
    // and the squares' own ground over it, at full detail
    map.groundKinds?.paint(g, x0, y1, mpp, size);
    const pick = <T,>(all: T[], key: "wp" | "wl" | "rd" | "bl") => chunks ? chunks.flatMap((c) => c[key].map((i) => all[i])) : all;
    g.fillStyle = g.strokeStyle = WATER;
    for (const w of pick(W.wp, "wp")) {
      g.beginPath();
      for (const ring of w.r) ring.forEach(([x, y], i) => (i ? g.lineTo(...P(x, y)) : g.moveTo(...P(x, y))));
      g.fill("evenodd");
    }
    g.lineWidth = Math.max(1, 1.5 / mpp);
    for (const l of pick(W.wl, "wl")) this.line(g, l.p, P);
    const roads = pick(W.rd, "rd");
    g.lineCap = g.lineJoin = "round";
    g.strokeStyle = PATH;
    g.lineWidth = Math.max(0.5, 1.2 / mpp);
    for (const r of roads) if (PATHS.has(r.c)) this.line(g, r.p, P);
    for (const main of [false, true]) for (const r of roads) {
      if (PATHS.has(r.c) || MAIN_ROADS.has(r.c) !== main) continue;
      g.strokeStyle = main ? MAIN : STREET;
      g.lineWidth = Math.max(1, (main ? 9 : r.c === "service" ? 4 : 6) / mpp);
      this.line(g, r.p, P);
    }
    this.railway(g, map, P, mpp);
    g.fillStyle = BUILDING;
    for (const b of pick(W.bl, "bl")) {
      g.beginPath();
      for (const ring of b.r) { ring.forEach(([x, y], i) => (i ? g.lineTo(...P(x, y)) : g.moveTo(...P(x, y)))); g.closePath(); }
      g.fill("evenodd");
    }
    // the detailed map on top, then outside the force field
    const [bx0, by0, bx1, by1] = map.d.b;
    if (map.d.t.nx) g.drawImage(this.base, ...P(bx0, by1), (bx1 - bx0) / mpp, (by1 - by0) / mpp);
    fieldEdge(g, map, P, size);
  }

  /** A sharp patch of the wider map round the player (scene x, z) for the corner minimap, redrawn
   *  once they've gone far enough that its edge could show. */
  private localPatch(x: number, z: number) {
    const L = this.local, W = this.map?.wide;
    if (!W || (L && Math.hypot(x - L.cx, -z - L.cy) < LOCAL / 2 - RANGE * ZOOM_OUT * 1.1)) return L;
    const canvas = L?.canvas ?? document.createElement("canvas");
    canvas.width = canvas.height = LOCAL_PX;
    const mpp = LOCAL / LOCAL_PX, cx = x, cy = -z, x0 = cx - LOCAL / 2, y1 = cy + LOCAL / 2;
    const chunks: WideChunk[] = [];
    for (let ci = Math.floor((x0 - W.x0) / W.size); ci <= Math.floor((x0 + LOCAL - W.x0) / W.size); ci++)
      for (let cj = Math.floor((y1 - LOCAL - W.y0) / W.size); cj <= Math.floor((y1 - W.y0) / W.size); cj++) {
        const c = W.chunk(ci, cj);
        if (c) chunks.push(c);
      }
    this.paintWide(canvas.getContext("2d")!, this.map!, x0, y1, mpp, LOCAL_PX, chunks);
    return (this.local = { canvas, x0, y1, mpp, cx, cy });
  }

  /** The railways, as a map draws them: a dark line with white dashes down it (the tunnels dotted, the platforms beside the stations). */
  private railway(g: CanvasRenderingContext2D, map: GameMap, P: (x: number, y: number) => [number, number], mpp: number) {
    const R = map.railData;
    if (!R) return;
    g.lineCap = "butt";
    for (const t of R.tracks) {
      // in pieces: on the ground or on a bridge it's drawn whole, in a tunnel dotted
      let run: number[][] = [], inTunnel = false;
      const flush = () => {
        if (run.length > 1) {
          g.setLineDash(inTunnel ? [2 / mpp, 3 / mpp] : []);
          g.strokeStyle = "#8a9096"; g.lineWidth = Math.max(1.2, 3 / mpp);
          this.line(g, run, P);
          if (!inTunnel) { g.setLineDash([4 / mpp, 4 / mpp]); g.strokeStyle = "#2c3136"; g.lineWidth = Math.max(0.6, 1.4 / mpp); this.line(g, run, P); }
        }
        run = [];
      };
      for (const q of t.p) {
        const tunnel = q[3] === 2;
        if (tunnel !== inTunnel) { run.push(q); flush(); inTunnel = tunnel; }
        run.push(q);
      }
      flush();
    }
    g.setLineDash([]);
    for (const pl of R.platforms) {
      g.beginPath();
      pl.r.forEach(([x, y], i) => (i ? g.lineTo(...P(x, y)) : g.moveTo(...P(x, y))));
      g.lineWidth = Math.max(1, 2.5 / mpp); g.strokeStyle = "#646a70";
      g.stroke();
    }
    g.lineCap = "round";
  }

  private line(g: CanvasRenderingContext2D, pts: number[][], P: (x: number, y: number) => [number, number]) {
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(...P(x, y)) : g.moveTo(...P(x, y))));
    g.stroke();
  }

  /** Full-screen map, north up, with street names, the player, the other players and any blips. */
  drawFull(c: HTMLCanvasElement, x: number, z: number, yaw: number, blips: Blip[], mates: Mate[] = []) {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const size = sizeOf(c), css = Math.min(size.w, size.h);
    if (!css) return;
    const S = Math.round(css * dpr);
    if (c.width !== S) { c.width = c.height = S; }
    // the static part (map, and the street names on a sheet of their own so the squares' tints go under them) is drawn once per size
    const streets = !this.off.has("streets");
    if (!this.full || this.full.size !== S || this.full.streets !== streets) {
      const fc = document.createElement("canvas"), nc = document.createElement("canvas");
      fc.width = fc.height = nc.width = nc.height = S;
      const g = fc.getContext("2d")!, n = nc.getContext("2d")!;
      const span = this.field * 2.08, scale = S / span;   // screen px per metre
      const cx = (this.fx - this.x0) / this.mpp, cy = (this.y1 - this.fy) / this.mpp;   // the field's centre in base px
      g.fillStyle = "#1c2329"; g.fillRect(0, 0, S, S);
      const wd = this.wide;
      if (wd) g.drawImage(wd.canvas, S / 2 - (this.fx - wd.x0) * scale, S / 2 - (wd.y1 - this.fy) * scale, BASE * wd.mpp * scale, BASE * wd.mpp * scale);
      else g.drawImage(this.base, S / 2 - cx * this.mpp * scale, S / 2 - cy * this.mpp * scale, BASE * this.mpp * scale, BASE * this.mpp * scale);
      n.font = `600 ${Math.max(10, Math.round(S / 95))}px "Barlow Condensed", system-ui, sans-serif`;
      n.textAlign = "center"; n.textBaseline = "middle";
      n.lineJoin = "round";
      for (const l of streets ? this.labels : []) {
        const w = n.measureText(l.name).width;
        if (w > l.len * scale * 1.1) continue;    // longer than the street at this size
        let a = l.angle;
        if (a > Math.PI / 2) a -= Math.PI; else if (a < -Math.PI / 2) a += Math.PI;
        n.save();
        n.translate(S / 2 + (l.x - this.fx) * scale, S / 2 - (l.y - this.fy) * scale);
        n.rotate(a);
        n.strokeStyle = "rgba(20,24,28,0.85)"; n.lineWidth = 3 * dpr;
        n.strokeText(l.name, 0, 0);
        n.fillStyle = "#f4f1ea";
        n.fillText(l.name, 0, 0);
        n.restore();
      }
      this.full = { canvas: fc, names: nc, size: S, scale, streets };
    }
    this.fullAt = c;
    // zoomed in, it's painted fresh each frame round wherever it's been moved to
    const g = c.getContext("2d")!, scale = this.full.scale * this.zoom, [vx, vy] = this.centre ?? [this.fx, this.fy];
    const P = (sx: number, sz: number) => [S / 2 + (sx - vx) * scale, S / 2 + (sz + vy) * scale];
    const on = (layer?: string) => !layer || !this.off.has(layer);
    const mine = on("yours") ? this.mine : null;
    const under = () => {
      if (mine) drawMineUnder(g, mine, P, scale, dpr);
      if (on("flags")) drawTint(g, this.tint, P, scale, 9 * dpr);
    };
    if (this.zoom === 1 && !this.centre) { g.drawImage(this.full.canvas, 0, 0); under(); g.drawImage(this.full.names, 0, 0); }
    else this.backdrop(g, S, S, vx, vy, 1 / scale, dpr, () => {}, under);
    // the zones' names are for finding your way round the whole map: zoomed in, the street names do that
    if (this.zones) drawZones(g, this.zones, P, dpr, this.zoom < LABELS_ZOOM ? Math.max(12, Math.round(S / 60)) : 0);
    for (const b of blips) {
      // naughty boys and cats are for the minimap, close by: on the big map they're just noise
      if (!on(b.layer)) continue;
      const [bx, by] = P(b.x, b.z);
      g.fillStyle = b.colour; g.beginPath(); g.arc(bx, by, 6 * dpr, 0, Math.PI * 2); g.fill();
    }
    if (on("cable") && this.cable.length === 2) drawCable(g, P(...this.cable[0]), P(...this.cable[1]), dpr, 1.6 * dpr);
    this.nHits = 0; this.taken.length = 0; this.pinHit.length = 0;
    if (on("cable") && this.cable.length === 2) this.cable.forEach(([cx, cz]) => { const [sx, sy] = P(cx, cz); this.hit(sx, sy, 10 * dpr, cx, cz, "Cable car station", "cable"); });
    if (on("games")) {
      // hit where each is drawn, fanned out, but marked where it really is
      const drawn = drawSpots(g, this.spots.map((s) => P(s.x, s.z)), dpr);
      this.spots.forEach((s, i) => this.hit(drawn[i][0], drawn[i][1], 12 * dpr, s.x, s.z, s.name ?? "Something here", "game"));
    }
    drawRoutes(g, this.routes, P, dpr);
    for (const r of this.routes) {
      if (r.gates.length >= 2) { const [gx, gy] = P(r.gates[0], r.gates[1]); this.hit(gx, gy, 8 * dpr, r.gates[0], r.gates[1], "Next checkpoint", "gate"); }
      const n = r.pts.length;
      if (n >= 4) { const [fx, fy] = P(r.pts[n - 2], r.pts[n - 1]); this.hit(fx, fy, 8 * dpr, r.pts[n - 2], r.pts[n - 1], "Race finish", "gate"); }
    }
    if (on("search")) drawCircles(g, this.circles, P, scale, dpr);
    // opened to go to a pub, the pints go over everything else
    const pintsOnTop = on("pubs") && this.pinsBold;
    if (on("pubs") && !pintsOnTop) this.drawPins(g, P, dpr, Math.max(11, Math.round(S / 85)));
    if (mine) {
      drawMinePubs(g, mine, P, dpr);
      for (const pb of mine.pubs) {
        const [sx, sy] = P(pb.x, pb.z), pin = this.pins.find((q) => Math.abs(q.x - pb.x) < 2 && Math.abs(q.z - pb.z) < 2);
        this.hit(sx, sy, 8 * dpr, pb.x, pb.z, pin?.tip || (pb.name ?? "Your pub"), "pub");
      }
    }
    // the bus stops (zoomed in), and the route you're driving, its next stop named
    if (on("stops")) for (const st of this.stops) {
      const [sx, sy] = P(st.x, st.z);
      if (sx < -20 || sy < -20 || sx > S + 20 || sy > S + 20) continue;
      stopIcon(g, sx, sy, 1.2 * dpr);
      this.hit(sx, sy, 7 * dpr, st.x, st.z, st.n ? `Bus stop: ${st.n}` : "Bus stop", "stop");
    }
    if (this.bus && on("route")) {
      routeLine(g, this.bus, P, Math.max(2.5 * dpr, Math.min(7 * dpr, 6 * scale)));
      g.font = `700 ${Math.max(11, Math.round(S / 85))}px "Barlow Condensed", system-ui, sans-serif`;
      g.textAlign = "center"; g.textBaseline = "bottom"; g.lineJoin = "round";
      for (const st of this.bus.stops) {
        const [sx, sy] = P(st.x, st.z);
        stopIcon(g, sx, sy, (st.next ? 1.7 : 1.3) * dpr, this.bus.colour, st.next);
        this.hit(sx, sy, 8 * dpr, st.x, st.z, `Bus stop: ${st.name}`, "stop");
        if (!st.next && this.zoom < 4) continue;
        g.strokeStyle = "rgba(20,24,28,0.9)"; g.lineWidth = 3 * dpr; g.strokeText(st.name, sx, sy - 9 * dpr);
        g.fillStyle = st.next ? "#ffdd00" : "#f4f1ea"; g.fillText(st.name, sx, sy - 9 * dpr);
      }
    }
    this.drawJobs(g, P, S, dpr, on);
    // over the jobs, which often have noticeboards on the same open ground
    if (on("structures")) this.drawStructs(g, P, S, dpr);
    if (pintsOnTop) this.drawPins(g, P, dpr, Math.max(11, Math.round(S / 85)));
    // the map markers, with whose they are and what they're on
    g.font = `700 ${Math.max(11, Math.round(S / 85))}px "Barlow Condensed", system-ui, sans-serif`;
    g.textAlign = "center"; g.textBaseline = "bottom"; g.lineJoin = "round";
    for (const m of on("markers") ? this.markers : []) {
      const [mx, my] = P(m.x, m.z);
      if (m.kind) {
        // on something: a ring round its icon in the marker's colour, so it's plain what was picked
        g.beginPath(); g.arc(mx, my, 14 * dpr, 0, Math.PI * 2);
        g.lineWidth = 4.5 * dpr; g.strokeStyle = "rgba(14,16,18,0.85)"; g.stroke();
        g.lineWidth = 2.5 * dpr; g.strokeStyle = m.colour; g.stroke();
      }
      pinIcon(g, mx, my, 1.5 * dpr, m.colour, m.mine);
      const label = markerLabel(m);
      g.strokeStyle = "rgba(20,24,28,0.85)"; g.lineWidth = 3 * dpr;
      g.strokeText(label, mx, my - 28 * dpr);
      g.fillStyle = m.colour; g.fillText(label, mx, my - 28 * dpr);
      this.hit(mx, my - 16 * dpr, 12 * dpr, m.x, m.z, m.job ? m.name : label, m.job ? "mark" : "", m.mine);
    }
    this.pintsAside(g, dpr, Math.max(11, Math.round(S / 85)));
    // the other players, named
    g.font = `600 ${Math.max(11, Math.round(S / 80))}px "Barlow Condensed", system-ui, sans-serif`;
    g.textAlign = "center"; g.textBaseline = "top"; g.lineJoin = "round";
    for (const m of on("players") ? mates : []) {
      const [mx, my] = P(m.x, m.z);
      this.mate(g, mx, my, -m.yaw, m, 1.3 * dpr, dpr);
      g.strokeStyle = "rgba(20,24,28,0.85)"; g.lineWidth = 3 * dpr;
      g.strokeText(m.name, mx, my + 16 * dpr);
      g.fillStyle = m.colour;
      g.fillText(m.name, mx, my + 16 * dpr);
    }
    if (this.boss && on("bendy")) { const [bx, by] = P(this.boss.x, this.boss.z); bendyIcon(g, bx, by, 2 * dpr, this.boss.after); }
    // you: an arrow pointing the way you face (north is up)
    const [px, py] = P(x, z);
    g.save();
    g.translate(px, py); g.rotate(-yaw);
    g.fillStyle = "#ffdd00"; g.strokeStyle = "rgba(0,0,0,0.7)"; g.lineWidth = 2 * dpr;
    arrow(g, 1.6 * dpr);
    g.fill(); g.stroke();
    g.restore();
    const pointer = this.cursor ?? this.hover;
    if (pointer) this.tooltip(g, pointer[0] * S, pointer[1] * S, S, dpr);
    // with the mouse captured, a crosshair you move with the mouse to put your marker down
    if (this.cursor) {
      const cx = this.cursor[0] * S, cy = this.cursor[1] * S, r = 9 * dpr;
      g.lineCap = "butt";
      for (const [w, col] of [[4 * dpr, "rgba(14,16,18,0.85)"], [1.6 * dpr, "#ffdd00"]] as const) {
        g.strokeStyle = col; g.lineWidth = w;
        g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2);
        g.moveTo(cx - 2 * r, cy); g.lineTo(cx - r * 0.5, cy); g.moveTo(cx + r * 0.5, cy); g.lineTo(cx + 2 * r, cy);
        g.moveTo(cx, cy - 2 * r); g.lineTo(cx, cy - r * 0.5); g.moveTo(cx, cy + r * 0.5); g.lineTo(cx, cy + 2 * r);
        g.stroke();
      }
    }
    // north marker
    g.fillStyle = "#e8553f";
    g.beginPath(); g.arc(S - 28 * dpr, 28 * dpr, 14 * dpr, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#fff"; g.font = `700 ${15 * dpr}px "Barlow Condensed", system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("N", S - 28 * dpr, 29 * dpr);
  }

  private hit(x: number, y: number, r: number, wx: number, wz: number, name: string, kind: string, mine = false, cluster = -1) {
    const h = this.hits[this.nHits] ??= { x: 0, y: 0, r: 0, wx: 0, wz: 0, name: "", kind: "", cluster: -1, mine: false };
    h.x = x; h.y = y; h.r = r; h.wx = wx; h.wz = wz; h.name = name; h.kind = kind; h.mine = mine; h.cluster = cluster;
    this.nHits++;
  }

  /** A label for (x, y) unless it would land on one already drawn: (w, h) its box, centred across. */
  private room(x: number, y: number, w: number, h: number): boolean {
    const t = this.taken, l = x - w / 2;
    for (let i = 0; i < t.length; i += 4) if (l < t[i] + t[i + 2] && l + w > t[i] && y < t[i + 1] + t[i + 3] && y + h > t[i + 1]) return false;
    t.push(l, y, w, h);
    return true;
  }

  /** The structures on the big map, the next one last so it's on top, with how full it is under it
   *  (and under the others too once zoomed in). */
  private drawStructs(g: CanvasRenderingContext2D, P: (x: number, z: number) => number[], S: number, dpr: number) {
    const k = 1.9 * dpr;
    g.font = `700 ${Math.max(10, Math.round(S / 90))}px "Barlow Condensed", system-ui, sans-serif`;
    g.textAlign = "center"; g.textBaseline = "top"; g.lineJoin = "round";
    for (const s of [...this.structures].sort((a, b) => +a.next - +b.next)) {
      const [x, y] = P(s.x, s.z), full = s.filled >= s.sockets, colour = full ? STRUCT_FULL : STRUCT_WANTS;
      structIcon(g, x, y, k, colour, s.next);
      this.hit(x, y, 14 * dpr, s.x, s.z, structName(s), "structure");
      if (!s.next && this.zoom < LABELS_ZOOM) continue;
      const text = full ? "Full" : `${s.filled} of ${s.sockets}`, ty = y + 16 * dpr;
      if (!this.room(x, ty, g.measureText(text).width + 4 * dpr, 14 * dpr)) continue;
      g.strokeStyle = "rgba(20,24,28,0.9)"; g.lineWidth = 3 * dpr; g.strokeText(text, x, ty);
      g.fillStyle = colour; g.fillText(text, x, ty);
    }
  }

  /** Today's jobs, speed traps and challenges on the big map, all of them at every zoom. Jobs right on
   *  top of each other are one badge with how many there are; zoomed in they're named, where there's room. The challenges go on top, never lumped in. */
  private drawJobs(g: CanvasRenderingContext2D, P: (x: number, z: number) => number[], S: number, dpr: number, on: (layer?: string) => boolean) {
    const R = CLUSTER_PX * dpr, named = this.zoom >= LABELS_ZOOM, k = 1.9 * dpr;
    g.font = `700 ${Math.max(10, Math.round(S / 90))}px "Barlow Condensed", system-ui, sans-serif`;
    g.textAlign = "center"; g.textBaseline = "top"; g.lineJoin = "round";
    const label = (j: JobSpot, x: number, y: number) => {
      if (!j.label || !named) return;
      const w = g.measureText(j.label).width + 4 * dpr;
      if (!this.room(x, y + 14 * dpr, w, 14 * dpr)) return;
      g.globalAlpha = j.done ? 0.55 : 1;
      g.strokeStyle = "rgba(20,24,28,0.9)"; g.lineWidth = 3 * dpr; g.strokeText(j.label, x, y + 14 * dpr);
      g.fillStyle = j.colour; g.fillText(j.label, x, y + 14 * dpr);
      g.globalAlpha = 1;
    };
    let nc = 0;
    for (const j of this.jobs) {
      if (!on(j.layer) || j.challenge) continue;
      const [jx, jy] = P(j.x, j.z);
      if (j.trap) {
        trapIcon(g, jx, jy, k * 0.85);
        this.hit(jx, jy, 11 * dpr, j.x, j.z, j.label ?? "Speed trap", "trap");
        continue;
      }
      let c = 0;
      while (c < nc && (Math.abs(this.clusters[c].x0 - jx) > R || Math.abs(this.clusters[c].y0 - jy) > R)) c++;
      const q = this.clusters[c] ??= { x0: 0, y0: 0, sx: 0, sy: 0, m: [], done: true };
      if (c === nc) { nc++; q.x0 = jx; q.y0 = jy; q.sx = q.sy = 0; q.m.length = 0; q.done = true; }
      q.sx += jx; q.sy += jy; q.m.push(j); q.done &&= !!j.done;
    }
    for (let c = 0; c < nc; c++) {
      const q = this.clusters[c], j = q.m[0];
      if (q.m.length === 1) {
        spotBadge(g, q.x0, q.y0, k, j);
        label(j, q.x0, q.y0);
        this.hit(q.x0, q.y0, 13 * dpr, j.x, j.z, jobName(j), "job");
        continue;
      }
      const x = q.sx / q.m.length, y = q.sy / q.m.length;
      clusterIcon(g, x, y, k, q.m.length, j.colour, q.done);
      this.room(x, y - 15 * dpr, 30 * dpr, 30 * dpr);
      this.hit(x, y, 15 * dpr, j.x, j.z, "", "", false, c);
    }
    for (const j of this.jobs) {
      if (!j.challenge || !on(j.layer)) continue;
      const [jx, jy] = P(j.x, j.z);
      spotBadge(g, jx, jy, k, j);
      label(j, jx, jy);
      this.hit(jx, jy, 16 * dpr, j.x, j.z, jobName(j), "challenge");
    }
  }

  /** The thing on the big map under canvas point (x, y), or near enough, from the last frame: on
   *  icons drawn over each other, the one on top (they're kept in the order they're drawn); off
   *  them all, the one whose edge is nearest, within reach (a finger gets more, reach > 1). */
  private hitAt(x: number, y: number, dpr: number, reach = 1): MapHit | null {
    const h = this.topHitAt(x, y, dpr, reach);
    // a pint is drawn under the rest, but a bus stop outside a pub mustn't hide it: pointing nearer the pint gets the pub
    if (!h || h.kind === "pub") return h;
    const dh = Math.hypot(h.x - x, h.y - y);
    for (let i = 0; i < this.nHits; i++) {
      const p = this.hits[i];
      if (p.kind === "pub" && Math.hypot(p.x - x, p.y - y) < Math.min(dh, p.r)) return p;
    }
    return h;
  }

  private topHitAt(x: number, y: number, dpr: number, reach: number): MapHit | null {
    let best: MapHit | null = null, bd = REACH_PX * 0.5 * reach * dpr;
    for (let i = this.nHits - 1; i >= 0; i--) {
      const h = this.hits[i], d = Math.hypot(h.x - x, h.y - y) - h.r;
      if (d <= 0) return h;
      if (d < bd) { bd = d; best = h; }
    }
    return best;
  }

  /** Of a cluster's jobs, the one whose own spot is nearest canvas point (x, y), as a hit on it. */
  private clusterMember(h: MapHit, x: number, y: number): MapHit {
    const q = this.clusters[h.cluster], scale = (this.full?.scale ?? 1) * this.zoom, S = this.full?.size ?? 0, [vx, vy] = this.centre ?? [this.fx, this.fy];
    let best = q.m[0], bd = Infinity;
    for (const j of q.m) {
      const d = Math.hypot(S / 2 + (j.x - vx) * scale - x, S / 2 + (j.z + vy) * scale - y);
      if (d < bd) { bd = d; best = j; }
    }
    return { ...h, wx: best.x, wz: best.z, name: jobName(best), kind: best.trap ? "trap" : best.challenge ? "challenge" : "job", cluster: -1 };
  }

  /** What a hit is called: a cluster's jobs listed. */
  private hitName(h: MapHit): string {
    if (h.cluster < 0) return h.name;
    const m = this.clusters[h.cluster].m, names = m.slice(0, 3).map((j) => j.label ?? "a job").join(", ");
    return `${m.length} jobs here: ${names}${m.length > 3 ? "…" : ""}`;
  }

  /** The thing under the pointer lit up, with its name in a box beside it. */
  private tooltip(g: CanvasRenderingContext2D, x: number, y: number, S: number, dpr: number) {
    const h = this.hitAt(x, y, dpr);
    // a pub whose card is open says it all there
    if (!h || (h.kind === "pub" && this.pins.some((p) => p.on && p.x === h.wx && p.z === h.wz))) return;
    const name = this.hitName(h);
    g.save();
    g.beginPath(); g.arc(h.x, h.y, h.r + 3 * dpr, 0, Math.PI * 2);
    g.lineWidth = 2.5 * dpr; g.strokeStyle = "#ffffff"; g.stroke();
    if (name) {
      // the same small BathText card as the key's notes and a pub's card (style.css .ttmini)
      g.font = `${Math.round(19 * dpr)}px VT323, ui-monospace, Menlo, monospace`;
      g.textAlign = "left"; g.textBaseline = "middle";
      const w = g.measureText(name).width + 14 * dpr, bh = 24 * dpr;
      let bx = h.x + h.r + 8 * dpr, by = h.y - bh / 2;
      if (bx + w > S - 4 * dpr) bx = h.x - h.r - 8 * dpr - w;
      by = Math.max(4 * dpr, Math.min(S - bh - 4 * dpr, by));
      g.fillStyle = "#000";
      g.fillRect(bx, by, w, bh);
      g.fillStyle = "#00f"; g.fillRect(bx, by, 3 * dpr, bh);
      g.fillStyle = "#ff0"; g.fillText(name, bx + 8 * dpr, by + bh / 2 + 1 * dpr);
    }
    g.restore();
  }

  /** The thing on the full map at a point a fraction (u, v) across and down it, if there's one
   *  within reach: what a click there would mark. */
  pickAt(u: number, v: number, reach = 1): (MapHit & { name: string }) | null {
    const f = this.full, dpr = Math.min(2, devicePixelRatio || 1);
    if (!f) return null;
    const h = this.hitAt(u * f.size, v * f.size, dpr, reach);
    return h ? { ...h, name: this.hitName(h) } : null;
  }

  /** What a click at (u, v) on a cluster of jobs picks: zoomed in as far as it goes (so they're
   *  still on top of each other), the one nearest the click; otherwise null, to zoom in on them. */
  pickInCluster(h: MapHit, u: number, v: number): MapHit | null {
    const f = this.full;
    if (!f || h.cluster < 0 || this.zoom < MAX_ZOOM * 0.99) return null;
    return this.clusterMember(h, u * f.size, v * f.size);
  }

  /** Where on the full map (fractions) the thing nearest (u, v) within reach is, for the pad's cursor to pull towards. */
  magnetAt(u: number, v: number): [number, number] | null {
    const f = this.full, dpr = Math.min(2, devicePixelRatio || 1);
    const h = f ? this.hitAt(u * f.size, v * f.size, dpr) : null;
    // faint pints are everywhere in town: the cursor dragging on to each would make it crawl
    if (h?.kind === "pub" && this.pintAlpha < 0.6) return null;
    return h && f ? [h.x / f.size, h.y / f.size] : null;
  }

  /** Which pins are within reach (CSS pixels) of a point a fraction (u, v) across and down the full map, nearest first. */
  pinsAt(u: number, v: number, reach: number): number[] {
    const f = this.full, w = this.fullAt?.clientWidth;
    if (!f || !w) return [];
    const out: [number, number][] = [];
    this.pins.forEach((p, i) => {
      const at = this.toFull(p.x, p.z);
      const d = at ? Math.hypot(at[0] - u, at[1] - v) * w : Infinity;
      if (d < reach) out.push([d, i]);
    });
    return out.sort((a, b) => a[0] - b[0]).map(([, i]) => i);
  }

  /** Zoomed in as far as the full map goes. */
  get fullZoomedIn() { return this.zoom >= MAX_ZOOM * 0.99; }

  /** The thing that can be marked nearest scene (x, z), within r metres: a job, a challenge, a
   *  minigame or one of the jobs' own markers (a pub the Flag Lads hold, say). */
  snapNear(x: number, z: number, r: number): { x: number; z: number; name: string; kind: string } | null {
    let best: { x: number; z: number; name: string; kind: string } | null = null, bd = r;
    const consider = (px: number, pz: number, name: string | undefined, kind: string) => {
      const d = Math.hypot(px - x, pz - z);
      if (name && d < bd) { bd = d; best = { x: px, z: pz, name, kind }; }
    };
    for (const j of this.jobs) if (!j.trap && !this.off.has(j.layer ?? "")) consider(j.x, j.z, jobName(j), j.challenge ? "challenge" : "job");
    for (const s of this.spots) consider(s.x, s.z, s.name, "game");
    for (const m of this.markers) if (m.job) consider(m.x, m.z, m.name, "mark");
    return best;
  }

  /** How far the full map is zoomed in (1: the whole map). */
  get fullZoom() { return this.zoom; }

  /** Bring the full map round to scene (x, z), zooming in on it if it's showing the whole map. */
  centreFull(x: number, z: number) {
    if (this.zoom < 3) this.zoom = 3;
    this.centre = [x, -z];
    this.panFull(0, 0);
  }

  /** Where on the ground (scene x, z) a point on the full map is, given in page pixels, and how
   *  many metres one page pixel covers there. Undefined until the full map has been drawn. */
  fromFull(clientX: number, clientY: number): { x: number; z: number; mpp: number } | undefined {
    const r = this.fullAt?.getBoundingClientRect();
    if (!r?.width) return;
    return this.fromFullAt((clientX - r.left) / r.width, (clientY - r.top) / r.width);
  }

  /** The same, for a point given as a fraction of the way across (u) and down (v) the full map. */
  fromFullAt(u: number, v: number): { x: number; z: number; mpp: number } | undefined {
    const c = this.fullAt, f = this.full;
    if (!c || !f || !c.clientWidth) return;
    const k = f.size / (f.scale * this.zoom), [vx, vy] = this.centre ?? [this.fx, this.fy];
    return { x: (u - 0.5) * k + vx, z: (v - 0.5) * k - vy, mpp: k / c.clientWidth };
  }

  /** Where scene (x, z) is on the full map, as fractions across and down. */
  toFull(x: number, z: number): [number, number] | undefined {
    const f = this.full;
    if (!f) return;
    const k = f.size / (f.scale * this.zoom), [vx, vy] = this.centre ?? [this.fx, this.fy];
    return [0.5 + (x - vx) / k, 0.5 + (z + vy) / k];
  }

  /** Zoom the full map in (by > 1) or out, keeping the point a fraction (u, v) across and down where it is. */
  zoomFull(by: number, u = 0.5, v = 0.5) {
    const f = this.full, at = this.fromFullAt(u, v);
    if (!f || !at) return;
    this.zoom = Math.min(MAX_ZOOM, Math.max(1, this.zoom * by));
    if (this.zoom === 1) { this.centre = null; return; }
    const k = f.size / (f.scale * this.zoom);
    this.centre = [at.x - (u - 0.5) * k, (v - 0.5) * k - at.z];
    this.panFull(0, 0);
  }

  /** Slide the full map by a fraction of its width (du) and height (dv), as if dragging it. */
  panFull(du: number, dv: number) {
    const f = this.full;
    if (!f || this.zoom === 1) return;
    const k = f.size / (f.scale * this.zoom), [vx, vy] = this.centre ?? [this.fx, this.fy];
    let x = vx - du * k, y = vy + dv * k;
    // no further than the edge of the force field
    const d = Math.hypot(x - this.fx, y - this.fy), r = this.field;
    if (d > r) { x = this.fx + (x - this.fx) * r / d; y = this.fy + (y - this.fy) * r / d; }
    this.centre = [x, y];
  }

  /** Back to the whole map. */
  resetFull() { this.zoom = 1; this.centre = null; }

  /** The map round data point (cx, cy) at mpp metres to the pixel on g, W by H pixels, with the
   *  street names that fit: a sharper picture of round there is painted once it stops moving, and
   *  redraw is called when it's ready. under: drawn over the ground, beneath the street names. */
  private backdrop(g: CanvasRenderingContext2D, W: number, H: number, cx: number, cy: number, mpp: number, dpr: number, redraw: () => void, under = () => {}) {
    const P = (x: number, y: number): [number, number] => [W / 2 + (x - cx) / mpp, H / 2 - (y - cy) / mpp];
    const image = (img: CanvasImageSource, x0: number, y1: number, m: number, size: number) => {
      const [ax, ay] = P(x0, y1);
      g.drawImage(img, ax, ay, size * m / mpp, size * m / mpp);
    };
    g.fillStyle = "#1c2329"; g.fillRect(0, 0, W, H);
    g.imageSmoothingEnabled = true;
    const wd = this.wide;
    if (wd) image(wd.canvas, wd.x0, wd.y1, wd.mpp, BASE);
    else image(this.base, this.x0, this.y1, this.mpp, BASE);
    // zoomed in on the wider map: a sharper picture of round here, painted once you stop moving it
    if (wd && mpp < wd.mpp * 0.7) {
      const sh = this.sharp, span = Math.max(W, H) * mpp;
      const fits = sh && sh.mpp < mpp * 1.6 && sh.mpp > mpp / 1.6 && cx - span / 2 > sh.x0 && cx + span / 2 < sh.x0 + sh.size * sh.mpp
        && cy + span / 2 < sh.y1 && cy - span / 2 > sh.y1 - sh.size * sh.mpp;
      if (sh && sh.mpp < wd.mpp * 0.7 && sh.mpp < mpp * 4) image(sh.canvas, sh.x0, sh.y1, sh.mpp, sh.size);
      // (the full map asks every frame: only start the wait again when the view has moved)
      const key = `${Math.round(cx)},${Math.round(cy)},${mpp.toFixed(3)}`;
      if (!fits && key !== this.sharpKey) {
        clearTimeout(this.sharpT);
        this.sharpKey = key;
        this.sharpT = window.setTimeout(() => { this.sharpKey = ""; this.paintSharp(cx, cy, mpp, span * 2); redraw(); }, 150);
      }
    }
    under();
    // street names that fit along their streets at this size
    g.font = `600 ${Math.round(13 * dpr)}px "Barlow Condensed", system-ui, sans-serif`;
    g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
    for (const l of this.off.has("streets") ? [] : this.labels) {
      const [lx, ly] = P(l.x, l.y);
      if (lx < -200 || ly < -200 || lx > W + 200 || ly > H + 200) continue;
      if (g.measureText(l.name).width > (l.len / mpp) * 1.1) continue;
      let a = l.angle;
      if (a > Math.PI / 2) a -= Math.PI; else if (a < -Math.PI / 2) a += Math.PI;
      g.save();
      g.translate(lx, ly); g.rotate(a);
      g.strokeStyle = "rgba(20,24,28,0.85)"; g.lineWidth = 3 * dpr; g.strokeText(l.name, 0, 0);
      g.fillStyle = "#f4f1ea"; g.fillText(l.name, 0, 0);
      g.restore();
    }
  }

  /** Every pub: a pint glass each, drawn on the full map. */
  pins: Pin[] = [];
  /** The pints at full strength however far out the map is (opened to go to a pub, from the pause menu). */
  pinsBold = false;
  private get pintAlpha() { return this.pinsBold ? 1 : Math.min(1, 0.35 + 0.65 * (this.zoom - 1) / (PINTS_ZOOM - 1)); }

  /** A pint glass on each pin, and their names where there's room (the one picked always). */
  private drawPins(g: CanvasRenderingContext2D, P: (x: number, z: number) => number[], dpr: number, fontPx: number) {
    const pins = this.pins;
    if (!pins.length) return;
    const at = pins.map((p) => P(p.x, p.z)), S = this.full?.size ?? 0;
    const pint = (x: number, y: number, k: number) => pintIcon(g, x, y, k, 1.5 * dpr);
    g.save();
    g.globalAlpha = this.pintAlpha;
    pins.forEach((p, i) => {
      const [x, y] = at[i];
      this.pinHit[i] = -1;
      if (x < -20 || y < -20 || x > S + 20 || y > S + 20) return;
      if (!p.on && !this.aside.has(pinKey(p))) pint(x, y, 1.5 * dpr);
      this.pinHit[i] = this.nHits;
      this.hit(x, y, 9 * dpr, p.x, p.z, p.tip || p.label, "pub");
    });
    g.restore();
    g.font = `700 ${fontPx}px "Barlow Condensed", system-ui, sans-serif`;
    g.textAlign = "left"; g.textBaseline = "alphabetic"; g.lineJoin = "round";
    const hover = pins.findIndex((p) => p.on), taken: number[][] = [];
    const label = (text: string, x: number, y: number, force: boolean) => {
      const w = g.measureText(text).width, h = 16 * dpr, bx = x + 9 * dpr, by = y - h / 2;
      if (!force && taken.some(([tx, ty, tw, th]) => bx < tx + tw && bx + w > tx && by < ty + th && by + h > ty)) return;
      taken.push([bx, by, w + 6 * dpr, h]);
      g.strokeStyle = "rgba(20,24,28,0.9)"; g.lineWidth = 4 * dpr; g.strokeText(text, bx, y);
      g.fillStyle = force ? "#ffdd00" : "#f4f1ea"; g.fillText(text, bx, y);
    };
    // the others claim their room first, so pointing at a pub doesn't make their names come and go
    if (this.zoom >= (this.pinsBold ? 3 : PINT_NAMES_ZOOM)) pins.forEach((p, i) => { if (!p.on && !this.aside.has(pinKey(p))) label(p.label, at[i][0], at[i][1], false); });
    if (hover >= 0 && !this.aside.has(pinKey(pins[hover]))) { pint(at[hover][0], at[hover][1], 2.1 * dpr); label(pins[hover].label, at[hover][0] + 4 * dpr, at[hover][1], true); }
  }

  /** A pub with another icon over the middle of its pint (a job at the pub, a bus stop outside it)
   *  has its pint moved out beside that icon, with a thin line back to where the pub really is, so
   *  both can be seen and pointed at. Its hit moves with it, but marking it still marks the pub. */
  private pintsAside(g: CanvasRenderingContext2D, dpr: number, fontPx: number) {
    this.aside.clear();
    const hits = this.hits, n = this.nHits;
    this.pinHit.forEach((hi, i) => {
      if (hi < 0) return;
      const p = hits[hi];
      let c: MapHit | null = null;
      for (let j = 0; j < n && !c; j++) {
        const h = hits[j];
        if (h.kind !== "pub" && Math.abs(h.x - p.x) < h.r && Math.abs(h.y - p.y) < h.r && Math.hypot(h.x - p.x, h.y - p.y) < h.r) c = h;
      }
      if (!c) return;
      const pin = this.pins[i], d = Math.hypot(p.x - c.x, p.y - c.y);
      // straight out to the right when they're dead on top of each other, clear of the job's name underneath
      const ux = d > 1 ? (p.x - c.x) / d : 1, uy = d > 1 ? (p.y - c.y) / d : 0;
      const x = c.x + ux * (c.r + 10 * dpr), y = c.y + uy * (c.r + 10 * dpr);
      this.aside.add(pinKey(pin));
      g.save();
      g.globalAlpha = pin.on ? 1 : this.pintAlpha;
      g.lineCap = "round";
      g.strokeStyle = "rgba(20,24,28,0.85)"; g.lineWidth = 3.5 * dpr;
      g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(x, y); g.stroke();
      g.strokeStyle = "#d9932b"; g.lineWidth = 1.5 * dpr; g.stroke();
      pintIcon(g, x, y, (pin.on ? 2.1 : 1.5) * dpr, 1.5 * dpr);
      if (pin.on || this.zoom >= (this.pinsBold ? 3 : PINT_NAMES_ZOOM)) {
        g.font = `700 ${fontPx}px "Barlow Condensed", system-ui, sans-serif`;
        g.textAlign = "left"; g.textBaseline = "alphabetic"; g.lineJoin = "round";
        const lx = x + (ux < -0.5 ? -9 * dpr - g.measureText(pin.label).width : 9 * dpr);
        g.strokeStyle = "rgba(20,24,28,0.9)"; g.lineWidth = 4 * dpr; g.strokeText(pin.label, lx, y);
        g.fillStyle = pin.on ? "#ffdd00" : "#f4f1ea"; g.fillText(pin.label, lx, y);
      }
      g.restore();
      // on top now, so it's found before what it was under; the old hit is put out of reach
      this.hit(x, y, p.r, p.wx, p.wz, p.name, "pub");
      p.r = -1e6;
    });
  }

  /** Paint the wider map span metres across round (cx, cy) at about mpp metres to the pixel. */
  private paintSharp(cx: number, cy: number, mpp: number, span: number) {
    const W = this.map?.wide;
    if (!W) return;
    const size = Math.min(2048, Math.ceil(span / mpp)), m = span / size, x0 = cx - span / 2, y1 = cy + span / 2;
    const chunks: WideChunk[] = [];
    for (let ci = Math.floor((x0 - W.x0) / W.size); ci <= Math.floor((x0 + span - W.x0) / W.size); ci++)
      for (let cj = Math.floor((y1 - span - W.y0) / W.size); cj <= Math.floor((y1 - W.y0) / W.size); cj++) {
        const c = W.chunk(ci, cj);
        if (c) chunks.push(c);
      }
    const canvas = this.sharp?.canvas ?? document.createElement("canvas");
    canvas.width = canvas.height = size;
    this.paintWide(canvas.getContext("2d")!, this.map!, x0, y1, m, size, chunks);
    this.sharp = { canvas, x0, y1, mpp: m, size };
  }

  /** One other player at (px, py) on the canvas, turned by angle: their arrow on a dark disc (some of
   *  the players' colours are close to the grass's), ringed red if they're firing. */
  private mate(g: CanvasRenderingContext2D, px: number, py: number, angle: number, m: Mate, k: number, dpr: number) {
    g.save();
    g.translate(px, py);
    g.fillStyle = "rgba(14,17,20,0.72)"; g.strokeStyle = m.firing ? "#ff4a3a" : "rgba(255,255,255,0.9)"; g.lineWidth = (m.firing ? 2.5 : 1.5) * dpr;
    g.beginPath(); g.arc(0, 0, 11 * k, 0, Math.PI * 2); g.fill(); g.stroke();
    g.rotate(angle);
    g.translate(0, 1.5 * k);
    g.fillStyle = m.colour; g.strokeStyle = "#ffffff"; g.lineWidth = 1.2 * dpr;
    arrow(g, 0.95 * k);
    g.fill(); g.stroke();
    g.restore();
  }

  /** Everything the minimap shows, as a string: the same as last frame and there's nothing to redraw.
   *  "" when something on it is pulsing, which needs drawing every frame. Lists that come afresh
   *  only now and then (the zones, the bus stops, a route's line) count by which list it is. */
  private drawKey(x: number, z: number, yaw: number, dpr: number, blips: Blip[], mates: Mate[]): string {
    if (this.circles.some((c) => c.pulse)) return "";
    const beat = this.jobs.some((j) => j.challenge && !j.done) || this.structures.some((s) => s.next) ? challengeBeat() : 0;
    const bus = this.bus;
    return JSON.stringify([this.size, dpr, x, z, yaw, beat, fontLoads, !!this.map?.wide, idOf(this.zones), idOf(this.stops), idOf(this.tint), [...this.off],
      blips, mates, this.jobs, this.circles, this.markers, this.spots, this.structures, this.boss,
      this.routes.map((r) => [idOf(r.pts), r.gates, r.colour]), bus && [idOf(bus.pts), bus.colour, bus.stops]]);
  }
  private drawn = "";
  // how fast you're going (m/s, smoothed, from how far you've come), and how far out the minimap's zoomed for it
  private seen: { x: number; z: number; t: number } | null = null;
  private pace = 0;
  private out = 1;

  /** How far out to zoom for going at the speed you are, eased so it doesn't pump in and out. */
  private zoomFor(x: number, z: number): number {
    const t = performance.now() / 1000, s = this.seen;
    if (s && t > s.t) {
      const dt = Math.min(0.5, t - s.t), v = Math.hypot(x - s.x, z - s.z) / (t - s.t);
      if (v < 120) this.pace += (v - this.pace) * Math.min(1, dt * 2);   // (not a jump to somewhere else)
      const want = 1 + (ZOOM_OUT - 1) * Math.min(1, Math.max(0, (this.pace - 6) / 22));
      this.out += (want - this.out) * Math.min(1, dt * (want > this.out ? 0.8 : 0.5));
      if (Math.abs(want - this.out) < 0.005) this.out = want;
    }
    this.seen = { x, z, t };
    return Math.round(this.out * 100) / 100;
  }

  /** Draw the minimap around the player at scene (x, z) facing yaw, with the other players at the
   *  rim, pointing their way, when they're out of range. */
  draw(x: number, z: number, yaw: number, blips: Blip[], mates: Mate[] = []) {
    const c = this.canvas, dpr = Math.min(2, devicePixelRatio || 1);
    const css = sizeOf(c).w;
    if (!css) return;
    if (this.size !== Math.round(css * dpr)) { this.size = Math.round(css * dpr); c.width = c.height = this.size; }
    const S = this.size, R = S / 2, g = this.ctx;
    const out = this.zoomFor(x, z), range = RANGE * out;
    const key = this.drawKey(x, z, yaw, dpr, blips, mates) + out;
    if (key && key === this.drawn) return;
    this.drawn = key;
    const scale = R / range;                       // screen px per metre
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, S, S);
    g.save();
    g.beginPath(); g.arc(R, R, R - 1, 0, Math.PI * 2); g.clip();
    g.fillStyle = "#1c2329"; g.fillRect(0, 0, S, S);
    g.translate(R, R);
    g.rotate(yaw);                                 // heading up
    const bx = (x - this.x0) / this.mpp, by = (this.y1 + z) / this.mpp;   // scene z = -north
    const k = scale * this.mpp;
    g.imageSmoothingEnabled = true;
    const lp = this.localPatch(x, z);
    if (lp) g.drawImage(lp.canvas, -(x - lp.x0) * scale, -(lp.y1 + z) * scale, LOCAL_PX * lp.mpp * scale, LOCAL_PX * lp.mpp * scale);
    else g.drawImage(this.base, -bx * k, -by * k, BASE * k, BASE * k);
    const on = (layer?: string) => !layer || !this.off.has(layer);
    if (this.zones) drawZones(g, this.zones, (px, pz) => [(px - x) * scale, (pz - z) * scale], dpr, 0);
    if (on("flags")) drawTint(g, this.tint.filter((t) => Math.hypot(t.x - x, t.z - z) < range * 1.5 + t.r), (px, pz) => [(px - x) * scale, (pz - z) * scale], scale, 0);
    // the bus route you're driving, under everything else; then the bus stops, upright
    const bus = on("route") ? this.bus : null;
    if (bus) routeLine(g, bus, (px, pz) => [(px - x) * scale, (pz - z) * scale], 3.2 * dpr);
    const stop = (sx: number, sz: number, route: string, next: boolean, pin: boolean) => {
      let dx = (sx - x) * scale, dz = (sz - z) * scale;
      const d = Math.hypot(dx, dz), edge = R - 10 * dpr;
      if (d > edge) { if (!pin) return; dx *= edge / d; dz *= edge / d; }
      g.save(); g.translate(dx, dz); g.rotate(-yaw);
      stopIcon(g, 0, 0, (next ? 1.25 : 1) * dpr, route, next);
      g.restore();
    };
    if (on("stops")) for (const st of this.stops) if (!bus?.stops.some((b) => Math.hypot(b.x - st.x, b.z - st.z) < 4)) stop(st.x, st.z, "", false, false);
    for (const st of bus?.stops ?? []) if (!st.next) stop(st.x, st.z, bus!.colour, false, false);
    for (const st of bus?.stops ?? []) if (st.next) stop(st.x, st.z, bus!.colour, true, true);
    for (const b of blips) {
      if (!on(b.layer)) continue;
      g.fillStyle = b.colour;
      g.beginPath(); g.arc((b.x - x) * scale, (b.z - z) * scale, 4.5 * dpr, 0, Math.PI * 2); g.fill();
    }
    // the cable car: its line, and a badge, upright, at each station on the map
    if (on("cable") && this.cable.length === 2) {
      const [a, b] = this.cable.map(([cx, cz]) => [(cx - x) * scale, (cz - z) * scale]);
      g.save();
      g.strokeStyle = CABLE; g.lineWidth = 2.5 * dpr;
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
      g.strokeStyle = "#ffffff"; g.setLineDash([4 * dpr, 4 * dpr]);
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
      g.restore();
      for (const [dx, dz] of [a, b]) {
        if (Math.hypot(dx, dz) > R) continue;
        g.save(); g.translate(dx, dz); g.rotate(-yaw);
        cableIcon(g, 0, 0, 1.45 * dpr);
        g.restore();
      }
    }
    drawRoutes(g, this.routes, (cx, cz) => [(cx - x) * scale, (cz - z) * scale], dpr);
    if (on("search")) drawCircles(g, this.circles, (cx, cz) => [(cx - x) * scale, (cz - z) * scale], scale, dpr);
    // a search circle wholly off the minimap: an arrow on the rim its way, with how far to its edge
    for (const c of on("search") ? this.circles : []) {
      const dx = (c.x - x) * scale, dz = (c.z - z) * scale, d = Math.hypot(dx, dz), near = d - c.r * scale;
      // a job's own marker inside it already points there from the rim
      if (near > R && !this.markers.some((m) => m.job && Math.hypot(m.x - c.x, m.z - c.z) < c.r)) rimArrow(g, dx / d, dz / d, R - 15 * dpr, c.colour, `Circle ${metres(near / scale)}`, yaw, dpr);
    }
    // today's jobs and the speed traps: on the map, or within a walk on the rim pointing the way
    for (const j of this.jobs) {
      if (!on(j.layer)) continue;
      let dx = (j.x - x) * scale, dz = (j.z - z) * scale;
      const d = Math.hypot(dx, dz), edge = R - 13 * dpr;
      if (d > edge) {
        if ((d / scale > JOB_RANGE && !j.challenge) || j.done || j.trap) continue;
        dx *= edge / d; dz *= edge / d;
      }
      g.save(); g.translate(dx, dz); g.rotate(-yaw);
      spotBadge(g, 0, 0, 1.25 * dpr, j);
      g.restore();
    }
    // the map markers: on the map in range, otherwise pinned to the rim in their direction
    // rimLabel's font, set once here: setting a canvas's font is slow, and this is drawn most frames
    g.font = `700 ${10.5 * dpr}px "Barlow Condensed", system-ui, sans-serif`;
    for (const m of on("markers") ? this.markers : []) {
      let dx = (m.x - x) * scale, dz = (m.z - z) * scale;
      const d = Math.hypot(dx, dz), edge = R - 16 * dpr, off = d > edge;
      if (off) { dx *= edge / d; dz *= edge / d; }
      g.save(); g.translate(dx, dz); g.rotate(-yaw);
      pinIcon(g, 0, 0, 0.95 * dpr, m.colour, m.mine);
      // a job's marker off the edge says how far, so the rim reads as a direction to go in
      if (off && m.job) rimLabel(g, metres(d / scale), -(dx / edge) * 20 * dpr, -(dz / edge) * 20 * dpr, yaw, m.colour, dpr);
      g.restore();
    }
    // the minigames: their marker, upright, on the map or (within a walk) on the rim pointing the way
    for (const s of on("games") ? this.spots : []) {
      let dx = (s.x - x) * scale, dz = (s.z - z) * scale;
      const d = Math.hypot(dx, dz), edge = R - 13 * dpr;
      if (d > edge) {
        if (d / scale > SPOT_RANGE) continue;
        dx *= edge / d; dz *= edge / d;
      }
      g.save(); g.translate(dx, dz); g.rotate(-yaw);
      spotIcon(g, 0, 0, 1.45 * dpr);
      g.restore();
    }
    // the structures: on the map, or on the rim pointing the way, within a walk or (the one taking
    // objects now) from anywhere, saying how far
    for (const s of on("structures") ? this.structures : []) {
      let dx = (s.x - x) * scale, dz = (s.z - z) * scale;
      const d = Math.hypot(dx, dz), edge = R - 14 * dpr, off = d > edge;
      if (off) {
        if (d / scale > SPOT_RANGE && !s.next) continue;
        dx *= edge / d; dz *= edge / d;
      }
      const colour = s.filled >= s.sockets ? STRUCT_FULL : STRUCT_WANTS;
      g.save(); g.translate(dx, dz); g.rotate(-yaw);
      structIcon(g, 0, 0, (s.next ? 1.3 : 1.1) * dpr, colour, s.next);
      if (off && s.next) rimLabel(g, metres(d / scale), -(dx / edge) * 24 * dpr, -(dz / edge) * 24 * dpr, yaw, colour, dpr);
      g.restore();
    }
    // Bendy: on the map, or on the rim pointing his way
    if (this.boss && on("bendy")) {
      let dx = (this.boss.x - x) * scale, dz = (this.boss.z - z) * scale;
      const d = Math.hypot(dx, dz), edge = R - 14 * dpr;
      if (d > edge) { dx *= edge / d; dz *= edge / d; }
      g.save(); g.translate(dx, dz); g.rotate(-yaw);
      bendyIcon(g, 0, 0, 1.3 * dpr, this.boss.after);
      g.restore();
    }
    // the other players, over everything else so the rim's badges can't hide them: on the map in
    // range, otherwise pinned to the rim in their direction; a touch screen's smaller map, smaller
    const mk = dpr * Math.max(0.75, Math.min(1, css / 168));
    for (const m of on("players") ? mates : []) {
      let dx = (m.x - x) * scale, dz = (m.z - z) * scale;
      const d = Math.hypot(dx, dz), edge = R - 13 * mk;
      if (d > edge) { dx *= edge / d; dz *= edge / d; }
      this.mate(g, dx, dz, -m.yaw, m, mk, dpr);
    }
    g.restore();
    // you: an arrow pointing up
    g.fillStyle = "#ffdd00"; g.strokeStyle = "rgba(0,0,0,0.6)"; g.lineWidth = 1.5 * dpr;
    g.beginPath();
    g.moveTo(R, R - 8 * dpr); g.lineTo(R + 6 * dpr, R + 6 * dpr); g.lineTo(R, R + 2.5 * dpr); g.lineTo(R - 6 * dpr, R + 6 * dpr);
    g.closePath(); g.fill(); g.stroke();
    // rim
    g.strokeStyle = "rgba(255,255,255,0.35)"; g.lineWidth = 2 * dpr;
    g.beginPath(); g.arc(R, R, R - 1.5 * dpr, 0, Math.PI * 2); g.stroke();
    // north marker on the rim
    const nr = R - 11 * dpr, nx = R + Math.sin(yaw) * nr, ny = R - Math.cos(yaw) * nr;
    g.fillStyle = "#e8553f";
    g.beginPath(); g.arc(nx, ny, 9 * dpr, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#ffffff";
    g.font = `700 ${11 * dpr}px "Barlow Condensed", system-ui, sans-serif`;
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("N", nx, ny + 0.5 * dpr);
  }
}
