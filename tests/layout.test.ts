import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGraph, neighborhood, subgraph } from "../src/graph.ts";
import { computeLayout, computeLocalLayout, GALAXY_GAP, placeGalaxies, positionsAt, STYLES, styleFor } from "../src/layout.ts";

function synthetic(n: number, folders: number, seed = 1) {
  let s = seed;
  const r = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  const files = Array.from({ length: n }, (_, i) => ({ path: `F${i % folders}/n${i}.md`, tags: [] }));
  const links: Record<string, Record<string, number>> = {};
  files.forEach((f, i) => {
    if (i === 0) return;
    const k = 1 + Math.floor(r() * 3);
    for (let j = 0; j < k; j++) (links[f.path] ??= {})[files[Math.floor(r() * i)].path] = 1;
  });
  return buildGraph(files, links, { groupBy: "folder", includeOrphans: true, maxGalaxies: 40 });
}

test("每種樣式都算得出位置，沒有 NaN", () => {
  const g = synthetic(400, 7);
  for (const st of [...STYLES, "mixed" as const]) {
    const L = computeLayout(g, st);
    const out = new Float32Array(2 * g.nodes.length);
    for (const t of [0, 3.7, 120]) {
      positionsAt(L.orbits, t, out);
      assert.ok(out.every((v) => Number.isFinite(v)), `${st} t=${t}`);
    }
    const dust = new Float32Array(2 * L.dust.length);
    positionsAt(L.dust, 5, dust);
    assert.ok(dust.every((v) => Number.isFinite(v)), `${st} dust`);
    assert.equal(L.dustGalaxy.length, L.dust.length);
  }
});

test("同樣的筆記庫，每次排出來都一樣", () => {
  const g = synthetic(200, 5);
  const a = computeLayout(g, "mixed"), b = computeLayout(g, "mixed");
  assert.deepEqual(a.orbits, b.orbits);
  assert.deepEqual(a.galaxies, b.galaxies);
});

test("星球待在自己星系的範圍裡", () => {
  const g = synthetic(600, 6);
  for (const st of STYLES) {
    const L = computeLayout(g, st);
    const out = new Float32Array(2 * g.nodes.length);
    positionsAt(L.orbits, 42, out);
    g.nodes.forEach((n, i) => {
      const gal = L.galaxies[n.group];
      const d = Math.hypot(out[2 * i] - gal.x, out[2 * i + 1] - gal.y);
      assert.ok(d <= gal.R * 1.25, `${st} 星球跑太遠：${d} > ${gal.R}`);
    });
  }
});

test("星系彼此不重疊", () => {
  const radii = [300, 200, 180, 150, 120, 90, 80, 60, 60, 40, 40, 30];
  const pos = placeGalaxies(radii, 7);
  for (let i = 0; i < radii.length; i++)
    for (let j = i + 1; j < radii.length; j++)
      assert.ok(Math.hypot(pos[i].x - pos[j].x, pos[i].y - pos[j].y) >= radii[i] + radii[j] + GALAXY_GAP - 0.01, `${i}-${j}`);
});

test("混合模式：同名星系永遠拿到同一種樣式", () => {
  assert.equal(styleFor("Projects", "mixed"), styleFor("Projects", "mixed"));
  assert.equal(styleFor("Projects", "ring"), "ring");
  const seen = new Set(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"].map((x) => styleFor(x, "mixed")));
  assert.ok(seen.size >= 3);
});

test("星球會公轉：時間不同，位置不同", () => {
  const g = synthetic(50, 2);
  const L = computeLayout(g, "solar");
  const a = new Float32Array(2 * g.nodes.length), b = new Float32Array(2 * g.nodes.length);
  positionsAt(L.orbits, 0, a);
  positionsAt(L.orbits, 10, b);
  let moved = 0;
  for (let i = 0; i < g.nodes.length; i++) if (Math.hypot(a[2 * i] - b[2 * i], a[2 * i + 1] - b[2 * i + 1]) > 1) moved++;
  assert.ok(moved > g.nodes.length / 2);
});

test("本地模式：中心是太陽、一層鄰居比二層近", () => {
  const g = synthetic(300, 4);
  const dist = neighborhood(g, 0, 2);
  const ids = [...dist.keys()];
  const { graph } = subgraph(g, ids);
  const local = new Map(ids.map((id, i) => [i, dist.get(id)!] as [number, number]));
  const L = computeLocalLayout(graph, 0, local);
  const out = new Float32Array(2 * graph.nodes.length);
  positionsAt(L.orbits, 0, out);
  assert.equal(out[0], 0);
  assert.equal(out[1], 0);
  const r = (i: number) => Math.hypot(out[2 * i], out[2 * i + 1]);
  const max1 = Math.max(...[...local].filter(([, d]) => d === 1).map(([i]) => r(i)));
  const min2 = Math.min(...[...local].filter(([, d]) => d === 2).map(([i]) => r(i)));
  assert.ok(max1 < min2, `${max1} < ${min2}`);
});

test("一萬篇筆記：建圖和排版在 1.5 秒內，每格位置計算低於 8 毫秒", () => {
  const t0 = performance.now();
  const g = synthetic(10000, 30, 9);
  const L = computeLayout(g, "mixed");
  const t1 = performance.now();
  const out = new Float32Array(2 * g.nodes.length);
  const t2 = performance.now();
  for (let f = 0; f < 60; f++) positionsAt(L.orbits, f / 60, out);
  const per = (performance.now() - t2) / 60;
  assert.ok(t1 - t0 < 1500, `建圖排版 ${t1 - t0}ms`);
  assert.ok(per < 8, `每格 ${per}ms`);
  console.log(`  一萬顆星球：建圖排版 ${(t1 - t0).toFixed(0)}ms，每格位置 ${per.toFixed(2)}ms，星塵 ${L.dust.length} 粒`);
});
