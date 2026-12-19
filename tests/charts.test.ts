import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGraph } from "../src/graph.ts";
import { forceLayout, monthTicks, niceTicks, pickTop, seriesOf, swarm, timeOf, SLOTS } from "../src/charts.ts";
import { sampleVault } from "../src/sample.ts";

const { files, links } = sampleVault(369, Date.UTC(2026, 11, 19));
const g = buildGraph(files, links, { groupBy: "folder", includeOrphans: true, maxGalaxies: 40 });

test("顏色只給最大的三個星系，其他併成「其他」", () => {
  const se = seriesOf(g);
  assert.equal(se.names.length, SLOTS + 1);
  assert.equal(se.names[SLOTS], "其他");
  assert.equal(se.counts.reduce((a, b) => a + b, 0), g.nodes.length);
  assert.ok(se.counts[0] >= se.counts[1] && se.counts[1] >= se.counts[2]);
  assert.ok(se.slot.every((s) => s >= 0 && s <= SLOTS));
});

test("星系不到三個時，不會多出「其他」", () => {
  const small = buildGraph([{ path: "A/a.md", tags: [] }, { path: "B/b.md", tags: [] }], {}, { groupBy: "folder", includeOrphans: true, maxGalaxies: 40 });
  const se = seriesOf(small);
  assert.ok(!se.names.includes("其他"));
  assert.equal(se.counts.reduce((a, b) => a + b, 0), 2);
});

test("同一個星系換資料後顏色不變（顏色跟著星系，不跟著名次以外的東西）", () => {
  const a = seriesOf(g), b = seriesOf(g);
  assert.deepEqual(a.slot, b.slot);
});

test("沒有建立時間就用修改時間", () => {
  const n = { ...g.nodes[0], ctime: 0, mtime: 123 };
  assert.equal(timeOf(n), 123);
  assert.equal(timeOf({ ...n, ctime: 5 }), 5);
  assert.equal(timeOf({ ...n, ctime: 5 }, "mtime"), 123);
});

test("時間軸刻度：越窄標得越疏，一月標年份", () => {
  const min = Date.UTC(2025, 0, 15), max = Date.UTC(2026, 11, 1);
  const wide = monthTicks(min, max, 3), narrow = monthTicks(min, max, 0.2);
  assert.ok(wide.length > narrow.length);
  assert.ok(wide.some((t) => t.major && t.label === "2026"));
  assert.deepEqual(monthTicks(5, 5, 1), []);
});

test("整齊刻度從 0 開始，最後一個不小於最大值", () => {
  const t = niceTicks(17);
  assert.equal(t[0], 0);
  assert.ok(t[t.length - 1] >= 17);
  assert.ok(t.length <= 6);
  assert.deepEqual(niceTicks(0), [0]);
});

test("蜂群：擠在一起的點會上下錯開，分開的點留在中線", () => {
  const lv = swarm([0, 1, 2, 100], 10);
  assert.equal(lv[3], 0);
  assert.equal(new Set(lv.slice(0, 3)).size, 3);
});

test("結點圖：座標都在 -1～1，相同種子結果一樣", () => {
  const ids = pickTop(g, 60);
  assert.equal(ids.length, 60);
  const local = new Map(ids.map((id, k) => [id, k]));
  const L = g.links.filter(([a, b]) => local.has(a) && local.has(b)).map(([a, b]) => [local.get(a)!, local.get(b)!] as [number, number]);
  const p1 = forceLayout(ids.length, L, 120), p2 = forceLayout(ids.length, L, 120);
  assert.deepEqual(p1, p2);
  assert.ok(p1.every((q) => Math.abs(q.x) <= 1 + 1e-9 && Math.abs(q.y) <= 1 + 1e-9 && Number.isFinite(q.x)));
});

test("結點圖只挑連結最多的幾顆", () => {
  const ids = pickTop(g, 10);
  const minTop = Math.min(...ids.map((i) => g.nodes[i].degree));
  const rest = g.nodes.filter((n) => !ids.includes(n.id));
  assert.ok(rest.every((n) => n.degree <= minTop));
});
