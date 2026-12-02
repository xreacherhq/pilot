import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth, type TUI } from "@earendil-works/pi-tui";

import { configDir } from "./auth.js";
import { askLine } from "./login.js";

/**
 * The `xr` start screen: a night sky where every star is a lead. Leads link up
 * around the XREACHER wordmark, messages run out along the links from two ports
 * beside it, some leads answer in mint, then it all goes still and stays as the
 * header. Also the welcome block, the working indicator (one link with a message
 * crossing it) and the first-run choice. install.sh plays the same scene in awk.
 */

export const VERSION: string = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;

// ── Palette: [hex for truecolor, 256-colour index]. Keep in step with install.sh (PAL). ──────
const DARK = {
  dust: ["#3B5161", 239], // far star
  dust2: ["#7E98AA", 110], // near star
  deep: ["#14506E", 24], // settled link that never carried a message
  edge: ["#1A7AA8", 31], // settled link that carried one; rules
  edgeHi: ["#2A9BD0", 32], // link being drawn
  node: ["#3A8DB8", 67], // lead not contacted yet
  blue: ["#00AEEF", 39], // Xreacher blue
  ice: ["#8FE3FF", 117], // highlight
  white: ["#F2FBFF", 231], // message head, flare
  mint: ["#5CF2C1", 85], // a reply
  text: ["#D5E2EA", 253],
  muted: ["#8193A1", 245],
  dim: ["#55677A", 240],
  red: ["#FF6B6B", 203], // an error
  ink: ["#03141D", 16], // text on the blue pill
  pill: ["#00AEEF", 39], // the pill keeps Xreacher blue in both palettes
  w0: ["#B5EEFF", 159], // wordmark rows, top to bottom
  w1: ["#4FCBF7", 45],
  w2: ["#00AEEF", 39],
  w3: ["#0786C0", 31],
} satisfies Record<string, [string, number]>;
export type Tone = keyof typeof DARK;

/** Light terminals: highlights get darker instead of lighter. */
const LIGHT: Partial<Record<Tone, [string, number]>> = {
  dust: ["#B4C3CE", 250],
  dust2: ["#8CA2B2", 109],
  deep: ["#B2D2E4", 153],
  edge: ["#8EC1DB", 110],
  edgeHi: ["#3A9FD6", 74],
  blue: ["#0096D6", 32],
  ice: ["#0077B6", 31],
  white: ["#003F63", 23],
  mint: ["#0E9F6E", 35],
  text: ["#1C2B36", 235],
  muted: ["#5B6B78", 242],
  dim: ["#8696A3", 246],
  w0: ["#00A3E0", 38],
  w1: ["#008CC8", 32],
  w2: ["#0074AD", 31],
  w3: ["#005B87", 24],
};

export type ColorMode = "none" | "256" | "24";
export type Paint = (tone: Tone | null, text: string, o?: { b?: boolean; bg?: Tone }) => string;

/** No colour for NO_COLOR, TERM=dumb or a pipe; else Pi's mode (or COLORTERM without Pi). */
export function colorMode(env: NodeJS.ProcessEnv = process.env, tty = !!process.stdout.isTTY, piMode?: string): ColorMode {
  if (env.NO_COLOR || env.TERM === "dumb" || !tty) return "none";
  if (piMode) return piMode === "truecolor" ? "24" : "256";
  return /^(truecolor|24bit)$/i.test(env.COLORTERM || "") ? "24" : "256";
}

/** paint(tone, text, { b, bg }): the light palette is asked for on every call (Pi may switch after the first frame). */
export function painter(mode: ColorMode, light: () => boolean = () => false): Paint {
  const sgr = (tone: Tone, bg = false) => {
    const [hex, idx] = (light() && LIGHT[tone]) || DARK[tone];
    if (mode === "256") return `${bg ? 48 : 38};5;${idx}`;
    return `${bg ? 48 : 38};2;${parseInt(hex.slice(1, 3), 16)};${parseInt(hex.slice(3, 5), 16)};${parseInt(hex.slice(5, 7), 16)}`;
  };
  return (tone, text, o = {}) => {
    if (mode === "none" || !text) return text;
    const codes = [tone && sgr(tone), o.bg && sgr(o.bg, true), o.b && "1"].filter(Boolean).join(";");
    return `\x1b[${codes}m${text}\x1b[0m`;
  };
}

/** Chinese, Japanese and Korean locales draw ●•✦◆· two cells wide: they get the narrow layout. */
export const cjk = (env: NodeJS.ProcessEnv = process.env) => /^(ja|zh|ko)/i.test(env.LC_ALL || env.LC_CTYPE || env.LANG || "");

// ── Wordmark: an original 6x8 pixel font drawn with half blocks (4 rows, 55 columns) ─────────
const FONT: Record<string, string[]> = {
  X: ["##..##", "##..##", ".####.", "..##..", "..##..", ".####.", "##..##", "##..##"],
  R: ["#####.", "##..##", "##..##", "#####.", "##.##.", "##..##", "##..##", "##..##"],
  E: ["######", "##....", "##....", "#####.", "##....", "##....", "##....", "######"],
  A: [".####.", "##..##", "##..##", "######", "##..##", "##..##", "##..##", "##..##"],
  C: [".#####", "##....", "##....", "##....", "##....", "##....", "##....", ".#####"],
  H: ["##..##", "##..##", "##..##", "######", "##..##", "##..##", "##..##", "##..##"],
};
export const WORDMARK = (() => {
  const rows = ["", "", "", ""];
  [..."XREACHER"].forEach((ch, i) => {
    for (let r = 0; r < 4; r++) {
      if (i) rows[r] += " ";
      for (let c = 0; c < 6; c++) {
        const top = FONT[ch][2 * r][c] === "#";
        const bot = FONT[ch][2 * r + 1][c] === "#";
        rows[r] += top && bot ? "█" : top ? "▀" : bot ? "▄" : " ";
      }
    }
  });
  return rows;
})();

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────
/** MINSTD: the same numbers in JS and in the installer's awk. */
function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const easeOut = (x: number) => 1 - (1 - clamp01(x)) ** 3;
// Braille dot bits by [sub-row][sub-col].
const BIT = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]];
/** A line cut (never wrapped) to the width: pi-tui throws on a line wider than the terminal. */
const fit = (line: string, width: number) => (visibleWidth(line) > width ? truncateToWidth(line, width, "…") : line);

// ── Timeline (seconds), shared with install.sh ──────────────────────────────────────────────
export const T = {
  wordIn: [0.3, 0.8], // wordmark sweeps in left to right
  edgesAt: 0.5, // links start growing, outward from the ports
  level: 0.11, // one tree level later per hop
  growSpeed: 170, // braille dots per second
  pulsesAt: 1.1, // first messages leave the ports
  speed: 150, // message speed, braille dots per second
  subAt: 0.9, // the sub line types in
  hudIn: [1.45, 1.95], // welcome lines appear one by one
  glint: [1.95, 2.35], // a last light sweep over the wordmark
  hudPulse: [1.9, 2.35], // a message runs along the welcome rule
  end: 2.45, // everything still; the timer stops
} as const;

type Pt = { c: number; r: number; x: number; y: number; born: number; port?: boolean; reply?: boolean; relay?: boolean; hit: number; depth?: number };
type Cell = { c: number; r: number; lit: number; calm: number; p: number };
type Edge = {
  a: Pt;
  b: Pt;
  len: number;
  tree?: boolean;
  dir?: Pt;
  depth?: number;
  grow?: number;
  grown?: number;
  pulsed?: boolean;
  cells: Cell[];
  /** After the intro: a message every `per` s from `ph`, `trv` s on the way; with `replies`, every other one comes back (mint). */
  per?: number;
  ph?: number;
  trv?: number;
  replies?: boolean;
};
type Pulse = { e: Edge; start: number; end: number };
type Star = { c: number; r: number; near: boolean; born: number; phase: number; drift: number };
export type Scene = ReturnType<typeof buildScene>;

/** The sky for a canvas W x H cells: stars, leads, ports, links and when each message flies. */
export function buildScene(W: number, H: number, { compact = false, seed = 20261130 } = {}) {
  const rnd = rng(seed);
  const ww = WORDMARK[0].length;
  const wmX = Math.floor((W - ww) / 2);
  const wmY = compact ? 2 : 3;
  const subY = wmY + (compact ? 4 : 5);
  const padY = compact ? 0 : 1;
  const boxes = [[wmX - 2, wmY - padY, wmX + ww + 1, wmY + 3 + padY], [wmX - 2, subY, wmX + ww + 1, subY]];
  const blocked = (c: number, r: number) =>
    c < 0 || c >= W || r < 0 || r >= H || boxes.some(([a, b, c2, d]) => c >= a && c <= c2 && r >= b && r <= d);
  const crosses = (ax: number, ay: number, bx: number, by: number) => {
    const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
    if (!n) return true;
    for (let i = 0; i <= n; i++) {
      const x = Math.round(ax + ((bx - ax) * i) / n);
      const y = Math.round(ay + ((by - ay) * i) / n);
      if (blocked(x >> 1, y >> 2)) return true;
    }
    return false;
  };
  let free = 0;
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (!blocked(c, r)) free++;

  // Ports: where the network plugs into the wordmark.
  const ports: Pt[] = [
    { c: wmX - 3, r: wmY + 1 },
    { c: wmX + ww + 2, r: wmY + 2 },
  ]
    .filter((p) => p.c >= 1 && p.c < W - 1)
    .map((p) => ({ ...p, x: 2 * p.c + 1, y: 4 * p.r + 2, born: 0.25, port: true, hit: Infinity }));
  // Leads: dart throwing with a minimum gap (braille dots are square, so distances are true).
  const nodes: Pt[] = [];
  const want = Math.max(4, Math.round(free / 38));
  for (let k = 0; nodes.length < want && k < want * 80; k++) {
    const c = 3 + Math.floor(rnd() * (W - 6));
    const r = Math.floor(rnd() * H);
    if (blocked(c, r)) continue;
    const x = 2 * c + 1;
    const y = 4 * r + 2;
    if ([...ports, ...nodes].some((n) => Math.hypot(n.x - x, n.y - y) < 15)) continue;
    // Leads in one row or column read as a picture frame.
    if (nodes.some((n) => (n.r === r && Math.abs(n.c - c) < 26) || (Math.abs(n.c - c) < 3 && Math.abs(n.r - r) < 8)) && rnd() < 0.92) continue;
    nodes.push({ c, r, x, y, born: 0.1 + rnd() * 0.45, reply: rnd() < 0.2, hit: Infinity });
  }
  const all = [...ports, ...nodes];

  // Links: each port to its 2 nearest leads on its side, then a minimum spanning tree, plus a few short extras.
  const edges: Edge[] = [];
  const dist = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y);
  const has = (a: Pt, b: Pt) => edges.some((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a));
  const inTree = new Set<Pt>(ports);
  const left = new Set<Pt>(nodes);
  const roots = [...ports];
  for (const p of ports) {
    const side = p.c < W / 2 ? -1 : 1;
    const near = nodes
      .filter((n) => Math.sign(n.c - p.c) === side && !crosses(p.x, p.y, n.x, n.y))
      .sort((u, v) => dist(p, u) - dist(p, v));
    for (const n of near.slice(0, 2)) {
      edges.push({ a: p, b: n, len: dist(p, n), tree: true, cells: [] });
      inTree.add(n);
      left.delete(n);
    }
  }
  while (left.size) {
    let best: { a: Pt; b: Pt; d: number } | null = null;
    for (const a of inTree)
      for (const b of left) {
        const d = dist(a, b) * (a.port ? 1.15 : 1);
        const flat = (Math.abs(a.y - b.y) < 3 && d > 36) || (Math.abs(a.x - b.x) < 3 && d > 30);
        if ((!best || d < best.d) && !flat && !crosses(a.x, a.y, b.x, b.y)) best = { a, b, d };
      }
    if (!best) {
      // The rest are walled off by the wordmark: the nearest to the middle relays, a little later.
      const relay = [...left].sort((u, v) => Math.abs(u.c - W / 2) - Math.abs(v.c - W / 2))[0];
      relay.relay = true;
      roots.push(relay);
      inTree.add(relay);
      left.delete(relay);
      continue;
    }
    edges.push({ a: best.a, b: best.b, len: dist(best.a, best.b), tree: true, cells: [] });
    inTree.add(best.b);
    left.delete(best.b);
  }
  for (const n of nodes) {
    if (rnd() > 0.3) continue;
    const m = nodes.filter((o) => o !== n && !has(n, o)).sort((p, q) => dist(n, p) - dist(n, q))[0];
    if (m && dist(n, m) < 34 && !crosses(n.x, n.y, m.x, m.y) && Math.abs(n.y - m.y) >= 3 && Math.abs(n.x - m.x) >= 3)
      edges.push({ a: n, b: m, len: dist(n, m), cells: [] });
  }

  // Messages: breadth-first from the roots; each lead hears once, then passes it on.
  roots.forEach((p, i) => {
    p.hit = T.pulsesAt + (p.relay ? 0.35 + rnd() * 0.2 : i * 0.12);
    p.depth = p.relay ? 2 : 0;
  });
  const queue = [...roots];
  const pulses: Pulse[] = [];
  while (queue.length) {
    const from = queue.shift()!;
    for (const e of edges) {
      if (!e.tree) continue;
      const to = e.a === from ? e.b : e.b === from ? e.a : null;
      if (!to || to.port || to.hit !== Infinity) continue;
      e.dir = from;
      e.depth = from.depth! + 1;
      to.depth = e.depth;
      e.grow = T.edgesAt + (e.depth - 1) * T.level + rnd() * 0.04;
      e.grown = e.grow + e.len / T.growSpeed;
      const start = Math.max(from.hit + 0.03 + rnd() * 0.05, e.grown);
      to.hit = start + e.len / T.speed;
      pulses.push({ e, start, end: to.hit });
      queue.push(to);
    }
  }
  for (const e of edges) {
    e.dir ??= (e.a.depth ?? 9) <= (e.b.depth ?? 9) ? e.a : e.b;
    e.depth ??= Math.max(e.a.depth ?? 3, e.b.depth ?? 3) + 1;
    e.grow ??= T.edgesAt + (e.depth - 1) * T.level + rnd() * 0.04;
    e.grown ??= e.grow + e.len / T.growSpeed;
    e.pulsed = pulses.some((p) => p.e === e);
  }

  // Each link as braille cells in travel order: "lit" has every dot, "calm" every other one.
  const nodeCell = new Set(all.map((n) => `${n.c},${n.r}`));
  for (const e of edges) {
    const s = e.dir!;
    const t = s === e.a ? e.b : e.a;
    const n = Math.ceil(Math.max(Math.abs(t.x - s.x), Math.abs(t.y - s.y)));
    for (let i = 0; i <= n; i++) {
      const x = Math.round(s.x + ((t.x - s.x) * i) / n);
      const y = Math.round(s.y + ((t.y - s.y) * i) / n);
      const c = x >> 1;
      const r = y >> 2;
      if (nodeCell.has(`${c},${r}`)) continue;
      const bit = BIT[y & 3][x & 1];
      const last = e.cells.at(-1);
      if (last && last.c === c && last.r === r) {
        last.lit |= bit;
        if (i % 2 === 0) last.calm |= bit;
      } else e.cells.push({ c, r, lit: bit, calm: i % 2 ? 0 : bit, p: i / n });
    }
    for (const cell of e.cells) cell.calm ||= cell.lit;
  }

  // Background stars; near ones drift further as they settle.
  const dust: Star[] = [];
  const busy = new Set([...nodeCell, ...edges.flatMap((e) => e.cells.map((x) => `${x.c},${x.r}`))]);
  for (let k = 0; dust.length < free / 8 && k < free; k++) {
    const c = Math.floor(rnd() * W);
    const r = Math.floor(rnd() * H);
    if (blocked(c, r) || busy.has(`${c},${r}`)) continue;
    busy.add(`${c},${r}`);
    const near = rnd() < 0.3;
    dust.push({ c, r, near, born: rnd() * 0.6, phase: rnd() * 6.28, drift: near ? 7 : 3 });
  }
  // After the intro (as install.sh while npm runs): each link that carried a message sends one now and then.
  for (const e of edges) if (e.pulsed) (e.per = 5 + rnd() * 6), (e.ph = rnd() * e.per), (e.trv = e.len / 45), (e.replies = rnd() < 0.3);
  return { W, H, wmX, wmY, subY, ww, nodes, ports, edges, pulses, dust, blocked };
}

type Grid = [string, Tone | null, boolean][][];

/** One canvas frame at t seconds: rows of [char, tone, bold] cells. */
/** The sky at t seconds. `ambient`: past the intro it keeps living (messages out, some replies back, a glint) instead of going still. */
export function frame(scene: Scene, t: number, ambient = false): Grid {
  const { W, H, wmX, wmY, subY, ww } = scene;
  const grid: Grid = Array.from({ length: H }, () => Array.from({ length: W }, () => [" ", null, false]));
  const put = (c: number, r: number, ch: string, tone: Tone, b = false) => {
    if (c >= 0 && c < W && r >= 0 && r < H) grid[r][c] = [ch, tone, b];
  };
  const still = t >= T.end && !ambient;

  // 1. Stars drift in from the right and settle.
  for (const d of scene.dust) {
    const age = t - d.born;
    if (age < 0) continue;
    const c = d.c + Math.round(d.drift * (1 - easeOut(t / 1.6)));
    if (scene.blocked(c, d.r)) continue;
    const twinkle = still ? d.near : Math.sin(t * 7 + d.phase) > 0.75 || d.near;
    put(c, d.r, d.near ? "∙" : "·", age < 0.12 || !twinkle ? "dust" : "dust2");
  }

  // 2. Links grow outward from the ports, then carry messages.
  const mask = new Map<number, number>();
  const tone = new Map<number, Tone>();
  const rank: Partial<Record<Tone, number>> = { deep: 1, edge: 2, edgeHi: 3, blue: 4, ice: 5, mint: 5, white: 6 };
  const mark = (cell: Cell, col: Tone) => {
    const k = cell.r * W + cell.c;
    mask.set(k, (mask.get(k) ?? 0) | ((rank[col] ?? 0) >= 3 ? cell.lit : cell.calm));
    if ((rank[col] ?? 0) > (rank[tone.get(k)!] ?? 0)) tone.set(k, col);
  };
  for (const e of scene.edges) {
    if (t < e.grow!) continue;
    const g = clamp01((t - e.grow!) / (e.grown! - e.grow!));
    const settled: Tone = still ? (e.pulsed ? "edge" : "deep") : g < 1 ? "edge" : e.pulsed && t > e.dir!.hit ? "edge" : "deep";
    for (const cell of e.cells) {
      if (cell.p > g) break;
      mark(cell, g < 1 ? (cell.p > g - 0.15 ? "ice" : "edgeHi") : settled);
    }
  }
  const heads: [Cell, Tone][] = [];
  if (!still)
    for (const p of scene.pulses) {
      if (t < p.start || t > p.end + 0.25) continue;
      const head = ((t - p.start) / (p.end - p.start)) * p.e.len; // dots travelled
      let front: Cell | null = null;
      for (const cell of p.e.cells) {
        const d = head - cell.p * p.e.len;
        const col: Tone | null = d < 0 ? null : d < 5 ? "ice" : d < 12 ? "blue" : d < 20 ? "edgeHi" : null;
        if (col) mark(cell, col);
        if (d >= 0 && t <= p.end) front = cell;
      }
      if (front) heads.push([front, "white"]);
    }
  // After the intro: a message now and then on each link it lit, out to the lead (it flares), on some a reply back (mint).
  const flare = new Map<Pt, { since: number; mint: boolean }>();
  if (ambient && t > T.end)
    for (const e of scene.edges) {
      if (!e.per) continue;
      let v = t - T.end - e.ph!;
      if (v < 0) continue;
      const n = Math.floor(v / e.per);
      v -= n * e.per;
      if (v > e.trv! + 0.5) continue;
      const back = !!e.replies && n % 2 === 1;
      const head = (v / e.trv!) * e.len;
      let front: Cell | null = null;
      for (const cell of e.cells) {
        const d = head - (back ? 1 - cell.p : cell.p) * e.len;
        const col: Tone | null = d < 0 ? null : d < 5 ? (back ? "mint" : "ice") : d < 12 ? (back ? "mint" : "blue") : d < 20 ? "edgeHi" : null;
        if (col) mark(cell, col);
        if (d >= 0 && (!back || !front)) front = cell;
      }
      if (front && v <= e.trv!) heads.push([front, back ? "mint" : "white"]);
      if (v > e.trv!) flare.set(back ? e.dir! : e.dir === e.a ? e.b : e.a, { since: v - e.trv!, mint: back });
    }
  for (const [k, m] of mask) put(k % W, Math.floor(k / W), String.fromCodePoint(0x2800 + m), tone.get(k)!);
  for (const [h, col] of heads) put(h.c, h.r, "•", col); // the message itself

  // 3. Ports and leads: appear, drift in, get a message (flare), maybe answer (mint).
  // A port with no lead on its side (narrow windows) stays hidden.
  for (const p of scene.ports)
    if (t >= p.born && scene.edges.some((e) => e.a === p || e.b === p))
      put(p.c, p.r, "◆", flare.has(p) ? (flare.get(p)!.mint ? "mint" : "ice") : t >= p.hit ? "blue" : "edgeHi");
  for (const n of scene.nodes) {
    const age = t - n.born;
    if (age < 0) continue;
    const c = n.c + Math.round((Math.sign(n.c - W / 2) || 1) * 4 * (1 - easeOut(age / 0.5)));
    const since = t - n.hit;
    let ch = "•";
    let col: Tone = "node";
    if (age < 0.1) (ch = "·"), (col = "dust");
    else if (age < 0.22) (ch = "∙"), (col = "dust2");
    if (since >= 0) {
      if (since < 0.12) (ch = "✦"), (col = "white");
      else if (since < 0.26) (ch = "✦"), (col = "ice");
      else (ch = "●"), (col = "blue");
      if (n.reply && since > 0.38) (ch = since < 0.62 && !still ? "✦" : "●"), (col = "mint");
    }
    const f = flare.get(n);
    if (f) (ch = "✦"), (col = f.mint ? (f.since < 0.15 ? "white" : "mint") : f.since < 0.12 ? "white" : f.since < 0.3 ? "ice" : "blue");
    put(c, n.r, ch, col);
  }

  // 4. Wordmark: a left-to-right reveal with a hot edge, then a last glint.
  const tones: Tone[] = ["w0", "w1", "w2", "w3"];
  const [w0, w1] = T.wordIn;
  const [g0, g1] = T.glint;
  // Once in the intro; after it, every 6 s.
  const lap = (t - T.end - 3) % 6;
  const glintAt =
    !still && t > g0 && t < g1 ? ((t - g0) / (g1 - g0)) * (ww + 12) - 6 : ambient && t > T.end + 3 && lap < 0.4 ? (lap / 0.4) * (ww + 12) - 6 : -99;
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < ww; c++) {
      const ch = WORDMARK[r][c];
      if (ch === " ") continue;
      const age = t - (w0 + ((w1 - w0) * c) / ww);
      if (age < 0) continue;
      let col: Tone = age < 0.05 ? "white" : age < 0.14 ? "ice" : tones[r];
      if (Math.abs(c + r * 1.5 - glintAt) < 1.6) col = "white";
      put(wmX + c, wmY + r, ch, col, true);
    }

  // 5. The line under the wordmark types in.
  const leftText = "open-source outbound agent";
  const rightText = "P I L O T";
  const shown = Math.floor(Math.max(0, t - T.subAt) * 70);
  for (let i = 0; i < Math.min(shown, leftText.length); i++) put(wmX + i, subY, leftText[i], "muted");
  for (let i = 0; i < Math.min(Math.max(0, shown - 8), rightText.length); i++) put(wmX + ww - rightText.length + i, subY, rightText[i], "ice", true);
  return grid;
}

/** Cells to one ANSI string per row (a colour change only where the tone changes). */
export function toAnsi(grid: Grid, paint: Paint): string[] {
  return grid.map((row) => {
    let out = "";
    let run = "";
    let cur: [Tone | null, boolean] | null = null;
    const flush = () => {
      if (run) out += cur ? paint(cur[0], run, { b: cur[1] }) : run;
      run = "";
    };
    for (const [ch, col, b] of row) {
      const same = cur ? cur[0] === col && cur[1] === b : col === null;
      if (!same) flush(), (cur = col ? [col, b] : null);
      run += ch;
    }
    flush();
    return out.replace(/\s+$/, "");
  });
}

// ── Welcome block ────────────────────────────────────────────────────────────────────────────
/** choosing: the first-run choice sits under the welcome, so the welcome keeps only its top line. */
export type SplashInfo = { mode: "cloud" | "local"; version: string; email?: string; model?: string; folder: string; choosing?: boolean };

/** The welcome under the sky. The rule is a link: at T.hudPulse a message runs from the brand node to the status dot. */
export function hud(width: number, t: number, info: SplashInfo, paint: Paint): string[] {
  const w = Math.min(width - 4, 84);
  const L = " ".repeat(Math.max(2, Math.floor((width - w) / 2)));
  const cloud = info.mode === "cloud";
  const brand = `${paint("blue", "◆")} ${paint("text", "Xreacher Pilot", { b: true })} ${paint("dim", info.version)}`;
  const lit = t >= T.hudPulse[1] - 0.05;
  const status = cloud ? `${paint(lit ? "mint" : "dim", "●")} ${paint("text", "signed in")}` : `${paint(lit ? "blue" : "dim", "○")} ${paint("text", "local mode")}`;
  const ruleLen = Math.max(4, w - visibleWidth(brand) - visibleWidth(status) - 2);
  const [h0, h1] = T.hudPulse;
  const head = t >= T.end ? -99 : ((t - h0) / (h1 - h0)) * (ruleLen + 6);
  const [i0, i1] = T.hudIn;
  const drawn = t >= T.end ? ruleLen : Math.floor(clamp01((t - i0) / (i1 - i0)) * ruleLen * 1.6); // the rule draws like a link
  let rule = "";
  for (let i = 0; i < ruleLen; i++) {
    const d = head - i;
    if (i >= drawn) rule += " ";
    else if (i >= drawn - 2 && drawn < ruleLen) rule += paint("ice", "─");
    else rule += paint(d >= 0 && d < 1 ? "white" : d >= 1 && d < 3 ? "ice" : d >= 3 && d < 6 ? "blue" : "edge", "─");
  }
  const row = (label: string, value: string) => `${L}  ${paint("dim", label.padEnd(10))}${value}`;
  const sep = paint("dim", " · ");
  const lines = [`${L}${brand} ${rule} ${status}`];
  if (cloud) {
    lines.push(row("account", paint("text", info.email || "signed in")));
    lines.push(row("model", `${paint("text", "Pilot in the cloud")}${info.model ? `${sep}${paint("muted", info.model)}` : ""}`));
  } else {
    lines.push(row("model", info.model ? `${paint("text", info.model)}${sep}${paint("muted", "your own key")}` : paint("muted", "no model yet: /login or /model")));
    lines.push(
      row(
        "leads",
        width >= 86
          ? `${paint("muted", "1.9B+ leads, enrichment and sending need a free account:")} ${paint("blue", "xr login", { b: true })}`
          : `${paint("blue", "xr login", { b: true })} ${paint("muted", "free account: 1.9B+ leads, enrichment, sending")}`,
      ),
    );
  }
  lines.push(row("folder", `${paint("text", info.folder)}${sep}${paint("muted", "tools can't leave this folder")}`));
  const keys = cloud
    ? [["/chats", "chats"], ["/resume", "older"], ["!", "shell"], ["esc", "stop"]]
    : [["/model", "switch"], ["/", "commands"], ["!", "shell"], ["esc", "stop"]];
  lines.push(row("keys", keys.map(([k, v]) => `${paint("blue", k)} ${paint("muted", v)}`).join("   ")));
  if (info.choosing) lines.length = 1;
  // Lines appear one by one; their rows are kept from the start so nothing below jumps.
  const shown = t >= T.end ? lines.length : Math.floor(((t - i0) / (i1 - i0)) * lines.length) + (t >= i0 ? 1 : 0);
  return lines.map((l, i) => (i >= shown ? "" : fit(l, width)));
}

/** Under 60 columns (or CJK): one line with a small link and a message on it, then short lines. */
function narrow(width: number, t: number, info: SplashInfo, paint: Paint): string[] {
  const track = 6;
  const head = t >= T.end ? -9 : Math.floor((t / T.end) * (track + 3)) % (track + 3);
  let link = paint("blue", "•");
  for (let i = 0; i < track; i++) link += paint(i === head ? "white" : i === head - 1 ? "ice" : "deep", i === head ? "●" : "·");
  link += paint(head >= track ? "white" : "blue", head >= track ? "✦" : "●");
  const word = [..."XREACHER"].map((ch, i) => paint((["w0", "w1", "w1", "w2", "w2", "w2", "w3", "w3"] as Tone[])[i], ch, { b: true })).join("");
  const cloud = info.mode === "cloud";
  const lines = [
    "",
    ` ${link} ${word} ${paint("ice", "pilot", { b: true })}`,
    "",
    ` ${cloud ? `${paint("mint", "●")} ${paint("text", info.email || "signed in")}` : `${paint("muted", "○")} ${paint("text", "local mode")}`}`,
    ` ${paint("dim", "model ")} ${paint("text", cloud ? "Pilot (cloud)" : info.model || "none: /login or /model")}`,
    ` ${paint("dim", "folder")} ${paint("text", info.folder)}`,
    cloud ? ` ${paint("blue", "/threads")} ${paint("muted", "chats")}  ${paint("blue", "/")} ${paint("muted", "commands")}` : ` ${paint("blue", "xr login", { b: true })} ${paint("muted", "free account")}`,
  ];
  return lines.map((l) => fit(l, width));
}

/**
 * The header: sky + welcome. The sky is 11 rows when the screen holds it with the welcome and
 * what sits below (editor and footer, or the first-run choice), else an 8-row strip, else (or
 * under 60 columns, or CJK) the narrow layout. Sized again when the window's height changes.
 */
export function header({ rows = () => 40, info, paint, narrowOnly = false }: { rows?: () => number; info: SplashInfo; paint: Paint; narrowOnly?: boolean }) {
  let scene: Scene | null = null;
  let sized = { rows: -1, H: 0 };
  return {
    render(width: number, t: number, ambient = false): string[] {
      if (sized.rows !== rows()) {
        const below = info.choosing ? choice(width, 0, paint).length + 3 : info.mode === "cloud" ? 4 : 5; // + Pi's footer
        const room = rows() - 2 - hud(width, 99, info, paint).length - below;
        sized = { rows: rows(), H: room >= 11 ? 11 : room >= 8 ? 8 : 0 };
      }
      if (width < 60 || !sized.H || narrowOnly) return narrow(width, t, info, paint);
      const W = Math.min(width, 160);
      if (!scene || scene.W !== W || scene.H !== sized.H) scene = buildScene(W, sized.H, { compact: sized.H < 11 });
      const pad = " ".repeat(Math.floor((width - W) / 2));
      return [...toAnsi(frame(scene, t, ambient), paint).map((l) => (l ? pad + l : l)), "", ...hud(width, t, info, paint)];
    },
  };
}

/** The working indicator: a message crosses one link and the far lead lights up. All frames are 8 cells wide. */
export function workingFrames(paint: Paint): string[] {
  const n = 6;
  const frames: string[] = [];
  for (let f = 0; f <= n + 2; f++) {
    let s = paint("blue", "•");
    for (let i = 0; i < n; i++) {
      const d = f - 1 - i;
      s += d === 0 ? paint("white", "●") : d === 1 ? paint("ice", "•") : d === 2 ? paint("edgeHi", "∙") : paint("edge", "·");
    }
    s += f === n + 1 ? paint("white", "✦") : f === n + 2 ? paint("ice", "✦") : paint("node", "•");
    frames.push(s);
  }
  return frames;
}

/** Plain words to lines of at most n characters. */
const wrap = (text: string, n: number) =>
  text.split(" ").reduce<string[]>((out, word) => {
    const last = out.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= n) out[out.length - 1] = `${last} ${word}`;
    else out.push(word);
    return out;
  }, []);

/** First run, not signed in: two cards (a ctx.ui.custom component), lined up with the welcome. */
export function choice(width: number, sel: number, paint: Paint): string[] {
  const w = Math.min(width - 4, 84);
  const L = " ".repeat(Math.max(2, Math.floor((width - w) / 2)));
  const opts: [string, string, string][] = [
    ["Sign in with Xreacher", "free · no card", "1.9B+ leads, enrichment and sending on X, LinkedIn, Telegram and email."],
    ["Use my own model key", "local mode", "Anthropic or OpenRouter key: files, shell and web. No leads or sending."],
  ];
  const out = [`${L}${paint("text", "How do you want to start?", { b: true })}`, ""];
  opts.forEach(([title, tag, desc], i) => {
    const on = i === sel;
    const bar = on ? paint("blue", "▌") : " ";
    const dot = on ? paint("blue", "●") : paint("dim", "○");
    const head = `${bar}${dot} ${paint(on ? "text" : "muted", title, { b: on })}`;
    out.push(`${L}${head}${" ".repeat(Math.max(1, w - tag.length - visibleWidth(head)))}${paint(on ? "blue" : "dim", tag)}`);
    for (const d of wrap(desc, Math.max(20, Math.min(w, width - L.length) - 3))) out.push(`${L}${bar}  ${paint(on ? "muted" : "dim", d)}`);
  });
  out.push("", `${L}${paint("dim", width >= 60 ? "↑↓ choose · enter confirm · esc later · ctrl+d quit" : "↑↓ enter · esc later")}`);
  return out.map((l) => fit(l, width));
}

/** ~/outbound for a folder under the home directory. */
export function folderLabel(cwd: string): string {
  const home = process.env.HOME || "";
  return home && (cwd === home || cwd.startsWith(`${home}/`)) ? `~${cwd.slice(home.length)}` : cwd;
}

/** The splash plays in full once per version, then from the first messages on (1.1 s in). */
function startAt(): number {
  const seen = join(configDir(), "splash-seen");
  try {
    if (existsSync(seen) && readFileSync(seen, "utf8").trim() === VERSION) return T.pulsesAt;
    writeFileSync(seen, `${VERSION}\n`);
  } catch {
    // no config dir yet: play it in full
  }
  return 0;
}

export type Splash = { paint: Paint; landed: Promise<void>; update(patch: Partial<SplashInfo>): void };
let titleSaved = false;

/**
 * Mounts the header, the title and the working indicator. animate: the sky plays
 * (at startup); else its last frame shows at once. It stops for good after
 * T.end, at any key, or as soon as the screen no longer holds everything (Pi
 * redraws the whole screen when a changed line has scrolled away).
 */
export function mountSplash(ctx: ExtensionContext, info: SplashInfo, opts: { animate: boolean }): Splash {
  const env = process.env;
  const ui = ctx.ui;
  const safe = <R>(f: () => R): R | undefined => {
    try {
      return f();
    } catch {
      return undefined;
    }
  };
  const mode = colorMode(env, !!process.stdout.isTTY, safe(() => ui.theme.getColorMode()));
  const paint = painter(mode, () => safe(() => ui.theme.appearance === "light") ?? false);
  let land = () => {};
  const landed = new Promise<void>((r) => (land = r));
  let redraw = () => {};
  const splash: Splash = { paint, landed, update: (patch) => (Object.assign(info, patch), redraw()) };
  if (ctx.mode !== "tui") return land(), splash;

  if (process.stdout.isTTY && !titleSaved) {
    // Pi only sets the title: keep the terminal's own and put it back when xr exits.
    titleSaved = true;
    process.stdout.write("\x1b[22;0t");
    process.once("exit", () => process.stdout.write("\x1b[23;0t"));
  }
  ui.setTitle(`xr — ${info.folder}`);
  ui.setWorkingIndicator({ frames: workingFrames(paint), intervalMs: 90 });
  ui.setWorkingMessage("Pilot is working");
  const animate = opts.animate && mode !== "none" && !env.XREACHER_NO_ANIM && !env.XR_NO_ANIM && !env.CI;
  ui.setHeader((tui: TUI) => {
    const h = header({ rows: () => tui.terminal.rows, info, paint, narrowOnly: cjk(env) });
    redraw = () => tui.requestRender();
    let timer: ReturnType<typeof setInterval> | undefined;
    let unhook = () => {};
    let t0 = 0;
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = undefined;
      unhook();
      unhook = () => {};
      tui.requestRender();
      land();
    };
    // Too short a window for the sky and the editor: the last frame at once.
    const fits = tui.terminal.rows >= h.render(tui.terminal.columns, 99).length + 7;
    if (animate && fits) {
      t0 = performance.now() - startAt() * 1000;
      let tick = 0;
      // The intro, then the sky keeps living while it is on screen. It goes still for good once
      // the chat would push it off (redrawing above the screen makes Pi repaint everything).
      timer = setInterval(() => {
        const t = (performance.now() - t0) / 1000;
        if (t >= T.end) land();
        if (tui.render(tui.terminal.columns).length > tui.terminal.rows) stop();
        else if (t < T.end || ++tick % 2 === 0) tui.requestRender(); // 20 fps intro, 10 after
      }, 50);
      timer.unref?.();
      // Any key skips the intro (the key still goes to Pi); the sky carries on.
      unhook = ui.onTerminalInput(() => {
        if ((performance.now() - t0) / 1000 < T.end) t0 = performance.now() - T.end * 1000;
        return undefined;
      });
    } else land();
    return {
      render: (width: number) => ["", ...h.render(width, timer ? (performance.now() - t0) / 1000 : 99, !!timer)],
      invalidate() {},
      dispose: () => {
        if (timer) clearInterval(timer);
        timer = undefined;
        unhook();
        land();
      },
    };
  });
  return splash;
}

/** `xr login` in a terminal: where to get the code, then a prompt to paste it. */
export function loginLook(out: NodeJS.WriteStream = process.stdout) {
  const paint = painter(colorMode());
  const step = (n: string, text: string) => `  ${paint("blue", n)}  ${text}\n`;
  return {
    show(url: string) {
      out.write(
        `\n  ${paint("blue", "◆")} ${paint(null, "Sign in to Xreacher Pilot", { b: true })}\n\n` +
          step("1", `Open ${paint("blue", url)} ${paint("muted", "(opening in your browser; sign up free if you're new)")}`) +
          step("2", `Click ${paint(null, "Copy code", { b: true })}`) +
          step("3", "Paste it here") +
          "\n",
      );
    },
    ask: (again: boolean) => askLine(`  ${paint("blue", again ? "›" : "◆")} ${paint("muted", again ? "new code" : "code")}  `),
    wrong: (why: string) => out.write(`  ${paint("red", "✗")} ${why}\n`),
    done: (line: string, ok: boolean) => out.write(`\r\x1b[K  ${ok ? paint("mint", "✦") : paint("red", "✗")} ${line}\n`),
  };
}
