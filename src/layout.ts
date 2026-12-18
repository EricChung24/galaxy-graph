// 星系排版：每顆星球拿到一組「軌道參數」，位置隨時間計算，所以可以公轉。
import type { Graph } from "./graph.ts";

export const STYLES = ["spiral", "elliptical", "ring", "nebula", "binary", "solar"] as const;
export type StyleName = (typeof STYLES)[number];
export type StyleChoice = StyleName | "mixed";

export const STYLE_LABELS: Record<StyleChoice, string> = {
  mixed: "混合星系",
  spiral: "螺旋星系",
  elliptical: "橢圓星系",
  ring: "環狀星系",
  nebula: "星雲",
  binary: "雙星系統",
  solar: "太陽系",
};

/** 星球的軌道。位置 = 星系中心 + 核心繞行 + 自己的橢圓軌道 */
export interface Orbit {
  gx: number; gy: number; // 星系中心
  coreR: number; coreA: number; coreW: number; // 核心（星團、雙星）繞星系中心
  r: number; e: number; phi: number; // 軌道半徑、扁率（短軸/長軸）、軌道傾角
  a0: number; w: number; // 起始角度、角速度（弧度/秒）
  size: number; // 星球半徑（世界座標）
}

export interface GalaxyPlace {
  x: number; y: number; R: number; style: StyleName; hue: number;
}

export interface Layout {
  orbits: Orbit[];
  /** 裝飾用的星塵：讓每種星系的形狀一眼看得出來 */
  dust: Orbit[];
  dustGalaxy: Uint16Array;
  galaxies: GalaxyPlace[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

// ---- 可重現的亂數 ----
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(r: () => number): number {
  const u = Math.max(1e-9, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

const TAU = Math.PI * 2;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

export function planetSize(degree: number): number {
  return Math.min(22, 4.6 + 2.4 * Math.sqrt(degree));
}

export function galaxyRadius(n: number): number {
  return 58 + 14 * Math.sqrt(n);
}

export function styleFor(name: string, choice: StyleChoice): StyleName {
  if (choice !== "mixed") return choice;
  return STYLES[hashString(name) % STYLES.length];
}

export function galaxyHue(i: number, name: string): number {
  return (i * 137.508 + (hashString(name) % 23)) % 360;
}

/** 星系之間至少留這麼寬，名字和「幾顆星球」才不會壓到隔壁星系 */
export const GALAXY_GAP = 72;

/** 把星系擺在宇宙中：大的放中間，其他沿黃金角螺旋向外，不互相重疊 */
export function placeGalaxies(radii: number[], seed = 1): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  const gap = GALAXY_GAP;
  radii.forEach((R, i) => {
    if (i === 0) { out.push({ x: 0, y: 0 }); return; }
    let k = 1;
    const r = rng(seed + i * 7919);
    const turn = r() * TAU;
    for (;;) {
      const dist = Math.sqrt(k) * (radii[0] * 0.5 + R * 0.85) + radii[0] * 0.5;
      const a = turn + k * GOLDEN;
      const x = Math.cos(a) * dist, y = Math.sin(a) * dist * 0.9;
      const ok = out.every((p, j) => Math.hypot(p.x - x, p.y - y) >= radii[j] + R + gap);
      if (ok) { out.push({ x, y }); return; }
      k++;
    }
  });
  return out;
}

/** 單一星系內的軌道 */
export function galaxyOrbits(
  members: number[], degrees: number[], style: StyleName, R: number, seed: number,
): Omit<Orbit, "gx" | "gy" | "size">[] {
  const r = rng(seed);
  const order = [...members].sort((a, b) => degrees[b] - degrees[a] || a - b);
  const n = order.length;
  const res = new Map<number, Omit<Orbit, "gx" | "gy" | "size">>();
  const base = 0.045; // 公轉速度基準（弧度/秒）
  const tilt = r() * Math.PI;
  const put = (id: number, o: Partial<Omit<Orbit, "gx" | "gy" | "size">>) =>
    res.set(id, { coreR: 0, coreA: 0, coreW: 0, r: 0, e: 1, phi: 0, a0: 0, w: 0, ...o });

  if (style === "spiral") {
    const arms = 2 + (seed % 3);
    const wind = 3.2 + r() * 1.6;
    order.forEach((id, i) => {
      if (i === 0) { put(id, {}); return; }
      const t = i / Math.max(1, n - 1);
      const rad = R * (0.1 + 0.9 * Math.sqrt(t));
      const arm = i % arms;
      const spread = 0.16 * (1 - 0.4 * t);
      put(id, {
        r: rad, e: 1,
        a0: (arm * TAU) / arms + (rad / R) * wind + gauss(r) * spread,
        w: base * 0.8, // 整個星系一起轉，旋臂不會散掉
      });
    });
  } else if (style === "elliptical") {
    const e = 0.55 + r() * 0.25;
    order.forEach((id, i) => {
      if (i === 0) { put(id, { phi: tilt }); return; }
      const rad = Math.min(R, Math.abs(gauss(r)) * R * 0.42 + R * 0.05);
      put(id, { r: rad, e, phi: tilt, a0: r() * TAU, w: base * 1.4 / (0.35 + rad / R) });
    });
  } else if (style === "ring") {
    const ringCount = n < 12 ? 1 : n < 60 ? 2 : 3;
    const e = 0.38 + r() * 0.2;
    const per = Math.ceil((n - 1) / ringCount);
    order.forEach((id, i) => {
      if (i === 0) { put(id, { phi: tilt }); return; }
      const ring = Math.floor((i - 1) / per);
      const idx = (i - 1) % per;
      const rad = R * (0.42 + 0.55 * ((ring + 1) / ringCount)) + gauss(r) * R * 0.025;
      put(id, {
        r: rad, e, phi: tilt,
        a0: (idx / per) * TAU + ring * 0.37,
        w: base * (ring % 2 === 0 ? 1 : -0.8) * (1.2 - ring * 0.2),
      });
    });
  } else if (style === "nebula") {
    const clumps = 3 + (seed % 4);
    const cores = Array.from({ length: clumps }, (_, c) => ({
      coreR: R * (0.18 + 0.42 * r()),
      coreA: (c / clumps) * TAU + r() * 0.8,
      coreW: base * 0.25 * (r() < 0.5 ? 1 : -1),
    }));
    order.forEach((id, i) => {
      const c = cores[i % clumps];
      const rad = Math.min(R * 0.4, Math.abs(gauss(r)) * R * 0.14);
      put(id, { ...c, r: rad, e: 0.7 + r() * 0.3, phi: r() * Math.PI, a0: r() * TAU, w: base * (0.6 + r()) });
    });
  } else if (style === "binary") {
    const coreW = base * 0.5;
    order.forEach((id, i) => {
      const side = i % 2;
      const local = i < 2 ? 0 : Math.min(R * 0.42, Math.abs(gauss(r)) * R * 0.17 + R * 0.06);
      put(id, {
        coreR: R * 0.45, coreA: tilt + side * Math.PI, coreW,
        r: local, e: 0.8, phi: r() * Math.PI, a0: r() * TAU,
        w: local ? base * 2 / (0.4 + local / R) : 0,
      });
    });
  } else {
    // solar：連結最多的是太陽，其他依連結數排在一圈圈軌道上，越外圈越慢（像克卜勒定律）
    const orbitsN = Math.min(9, Math.max(1, Math.ceil(Math.sqrt(n - 1))));
    const per = Math.ceil((n - 1) / orbitsN);
    order.forEach((id, i) => {
      if (i === 0) { put(id, {}); return; }
      const k = Math.floor((i - 1) / per);
      const idx = (i - 1) % per;
      const rad = R * (0.22 + 0.76 * ((k + 1) / orbitsN));
      put(id, {
        r: rad, e: 0.92, phi: tilt,
        a0: (idx / per) * TAU + k * 1.3,
        w: base * 2.2 * Math.pow(R * 0.3 / rad, 1.5),
      });
    });
  }
  return members.map((id) => res.get(id)!);
}

export function computeLayout(g: Graph, choice: StyleChoice, seed = 369): Layout {
  const degrees = g.nodes.map((n) => n.degree);
  const radii = g.galaxies.map((gal) => galaxyRadius(gal.nodes.length));
  const centers = placeGalaxies(radii, seed);
  const orbits = new Array<Orbit>(g.nodes.length);
  const galaxies: GalaxyPlace[] = g.galaxies.map((gal, i) => {
    const style = styleFor(gal.name, choice);
    const R = radii[i];
    const { x, y } = centers[i];
    const os = galaxyOrbits(gal.nodes, degrees, style, R, hashString(gal.name) ^ seed);
    gal.nodes.forEach((id, j) => {
      const isHub = id === gal.hub;
      orbits[id] = { gx: x, gy: y, ...os[j], size: planetSize(degrees[id]) * (isHub ? 1.35 : 1) };
    });
    return { x, y, R, style, hue: galaxyHue(i, gal.name) };
  });
  const { dust, dustGalaxy } = makeDust(galaxies, g.galaxies.map((x) => x.nodes.length), seed);
  return { orbits, galaxies, dust, dustGalaxy, bounds: boundsOf(galaxies) };
}

/** 本地模式：目前筆記是太陽，第一層鄰居是內圈行星，第二層是外圈小行星帶 */
export function computeLocalLayout(g: Graph, center: number, dist: Map<number, number>, seed = 369): Layout {
  const r = rng(seed);
  const orbits = new Array<Orbit>(g.nodes.length);
  const ring1 = [...dist.entries()].filter(([, d]) => d === 1).map(([id]) => id)
    .sort((a, b) => g.nodes[b].degree - g.nodes[a].degree || a - b);
  const ring2 = [...dist.entries()].filter(([, d]) => d >= 2).map(([id]) => id).sort((a, b) => a - b);
  const R1 = 120 + 9 * Math.sqrt(ring1.length) * 6;
  const R2 = R1 + 140 + 10 * Math.sqrt(ring2.length);
  const base = 0.05;
  const mk = (o: Partial<Orbit>): Orbit => ({
    gx: 0, gy: 0, coreR: 0, coreA: 0, coreW: 0, r: 0, e: 0.9, phi: 0.25, a0: 0, w: 0, size: 6, ...o,
  });
  orbits[center] = mk({ size: planetSize(g.nodes[center].degree) * 1.8 + 6 });
  const lanes = Math.max(1, Math.min(4, Math.ceil(ring1.length / 14)));
  ring1.forEach((id, i) => {
    const lane = i % lanes;
    const rad = R1 * (0.55 + 0.45 * ((lane + 1) / lanes));
    orbits[id] = mk({
      r: rad, a0: (i / ring1.length) * TAU, w: base * 2 * Math.pow(R1 * 0.5 / rad, 1.5),
      size: planetSize(g.nodes[id].degree),
    });
  });
  ring2.forEach((id) => {
    const rad = R2 + gauss(r) * 30;
    orbits[id] = mk({ r: rad, a0: r() * TAU, w: base * 0.5, size: planetSize(g.nodes[id].degree) * 0.75 });
  });
  const galaxies: GalaxyPlace[] = g.galaxies.map((gal, i) => ({
    x: 0, y: 0, R: R2 + 60, style: "solar", hue: galaxyHue(i, gal.name),
  }));
  const R = R2 + 60;
  // 本地模式的星塵：外圈一條小行星帶
  const belt = galaxyOrbits(Array.from({ length: 260 }, (_, i) => i), new Array<number>(260).fill(0), "ring", R2 * 1.05, seed + 7);
  const dust = belt.map((o) => ({ ...o, gx: 0, gy: 0, e: 0.9, phi: 0.25, w: base * 0.35, size: 1 }));
  return { orbits, galaxies, dust, dustGalaxy: new Uint16Array(dust.length), bounds: { minX: -R, minY: -R, maxX: R, maxY: R } };
}

const DUST_TOTAL = 9000;

export function makeDust(gals: GalaxyPlace[], counts: number[], seed: number): { dust: Orbit[]; dustGalaxy: Uint16Array } {
  const want = counts.map((n) => 260 + 16 * n);
  const sum = want.reduce((a, b) => a + b, 0) || 1;
  const scale = Math.min(1, DUST_TOTAL / sum);
  const dust: Orbit[] = [];
  const owner: number[] = [];
  gals.forEach((gal, gi) => {
    const n = Math.max(30, Math.round(want[gi] * scale * (gal.style === "solar" ? 0.6 : 1)));
    const ids = Array.from({ length: n }, (_, i) => i);
    const os = galaxyOrbits(ids, new Array<number>(n).fill(0), gal.style, gal.R * 1.08, (seed * 31 + gi * 977) >>> 0);
    const r = rng(seed + gi * 13);
    os.forEach((o) => {
      dust.push({ ...o, gx: gal.x, gy: gal.y, size: 0.6 + r() * 1.1 });
      owner.push(gi);
    });
  });
  return { dust, dustGalaxy: Uint16Array.from(owner) };
}

function boundsOf(gs: GalaxyPlace[]) {
  if (!gs.length) return { minX: -100, minY: -100, maxX: 100, maxY: 100 };
  return {
    minX: Math.min(...gs.map((g) => g.x - g.R)),
    minY: Math.min(...gs.map((g) => g.y - g.R)),
    maxX: Math.max(...gs.map((g) => g.x + g.R)),
    maxY: Math.max(...gs.map((g) => g.y + g.R)),
  };
}

/** t 秒時的位置，寫進 out[2i], out[2i+1] */
export function positionsAt(orbits: Orbit[], t: number, out: Float32Array): void {
  for (let i = 0; i < orbits.length; i++) {
    const o = orbits[i];
    if (!o) { out[2 * i] = NaN; out[2 * i + 1] = NaN; continue; }
    let x = o.gx, y = o.gy;
    if (o.coreR) {
      const ca = o.coreA + o.coreW * t;
      x += Math.cos(ca) * o.coreR;
      y += Math.sin(ca) * o.coreR;
    }
    if (o.r) {
      const a = o.a0 + o.w * t;
      const lx = Math.cos(a) * o.r, ly = Math.sin(a) * o.r * o.e;
      const c = Math.cos(o.phi), s = Math.sin(o.phi);
      x += lx * c - ly * s;
      y += lx * s + ly * c;
    }
    out[2 * i] = x;
    out[2 * i + 1] = y;
  }
}
