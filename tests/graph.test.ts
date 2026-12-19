import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGraph, groupKey, neighborhood, orphanNotes, subgraph, topTags, FRINGE_GALAXY, ROOT_GALAXY } from "../src/graph.ts";

const files = [
  { path: "A/a1.md", tags: ["#x"] },
  { path: "A/a2.md", tags: [] },
  { path: "A/sub/a3.md", tags: ["#y/z"] },
  { path: "B/b1.md", tags: ["#x"] },
  { path: "root.md", tags: [] },
  { path: "lonely.md", tags: [] },
];
const links = {
  "A/a1.md": { "A/a2.md": 1, "B/b1.md": 2, "missing.md": 1 },
  "A/a2.md": { "A/a1.md": 1, "A/sub/a3.md": 1 },
  "B/b1.md": { "B/b1.md": 1 },
  "root.md": { "A/a1.md": 1 },
};
const opt = { groupBy: "folder" as const, includeOrphans: true, maxGalaxies: 40 };

test("連結去重、不算自己連自己、忽略不存在的筆記", () => {
  const g = buildGraph(files, links, opt);
  assert.equal(g.nodes.length, 6);
  assert.equal(g.links.length, 4);
  const a1 = g.nodes.find((n) => n.path === "A/a1.md")!;
  assert.equal(a1.degree, 3);
  assert.equal(g.adj[a1.id].length, 3);
});

test("依第一層資料夾分星系，大的排前面，根目錄自成一個", () => {
  const g = buildGraph(files, links, opt);
  assert.deepEqual(g.galaxies.map((x) => x.name), ["A", ROOT_GALAXY, "B"]);
  const A = g.galaxies[0];
  assert.equal(A.nodes.length, 3);
  assert.equal(g.nodes[A.hub].path, "A/a1.md");
  for (const n of g.nodes) assert.ok(n.group >= 0);
});

test("可以改用前兩層資料夾或第一個標籤分組", () => {
  assert.equal(groupKey({ path: "A/sub/a3.md", tags: [] }, "subfolder"), "A/sub");
  assert.equal(groupKey({ path: "A/sub/a3.md", tags: ["#y/z"] }, "tag"), "y");
  assert.equal(groupKey({ path: "x.md", tags: [] }, "tag"), "沒有標籤");
});

test("關掉孤兒筆記後，沒連結的星球消失", () => {
  const g = buildGraph(files, links, { ...opt, includeOrphans: false });
  assert.ok(!g.nodes.some((n) => n.path === "lonely.md"));
  assert.equal(g.links.length, 4);
});

test("星系太多時，小的併進邊境星團", () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ path: `F${i}/n.md`, tags: [] }));
  const g = buildGraph(many, {}, { ...opt, maxGalaxies: 4 });
  assert.equal(g.galaxies.length, 4);
  assert.equal(g.galaxies[3].name, FRINGE_GALAXY);
  assert.equal(g.galaxies[3].nodes.length, 7);
});

test("本地模式：取出兩層鄰居並重新編號", () => {
  const g = buildGraph(files, links, opt);
  const c = g.nodes.find((n) => n.path === "A/a2.md")!.id;
  const d1 = neighborhood(g, c, 1);
  assert.equal(d1.size, 3);
  const d2 = neighborhood(g, c, 2);
  assert.equal(d2.size, 5);
  const { graph, origin } = subgraph(g, [...d2.keys()]);
  assert.equal(graph.nodes.length, 5);
  assert.equal(origin[0], c);
  for (const [a, b] of graph.links) assert.ok(a < 5 && b < 5);
  for (const n of graph.nodes) assert.ok(n.group >= 0 && n.group < graph.galaxies.length);
});

test("時間回放：起訖、已誕生數量、最近修改", async () => {
  const { buildGraph, timeSpan, bornBy, recentIds } = await import("../src/graph.ts");
  const D = 86400000, now = 100 * D;
  const files = [
    { path: "A/a.md", tags: [], ctime: 10 * D, mtime: 99 * D },
    { path: "A/b.md", tags: [], ctime: 20 * D, mtime: 50 * D },
    { path: "B/c.md", tags: [], ctime: 30 * D, mtime: 95 * D },
    { path: "d.md", tags: [] },
  ];
  const g = buildGraph(files, { "A/a.md": { "A/b.md": 1 } }, { groupBy: "folder", includeOrphans: true, maxGalaxies: 10 });
  assert.deepEqual(timeSpan(g), [10 * D, 30 * D]);
  assert.equal(bornBy(g, 15 * D), 2); // a 和沒有時間的 d
  assert.equal(bornBy(g, 30 * D), 4);
  const recent = recentIds(g, now, 7).map((i) => g.nodes[i].path).sort();
  assert.deepEqual(recent, ["A/a.md", "B/c.md"]);
  assert.deepEqual(recentIds(g, now, 0), []);
  // 只留最新的幾顆
  const top1 = recentIds(g, now, 7, 1);
  assert.equal(top1.length, 1);
  assert.equal(top1[0], recentIds(g, now, 7).map((i) => g.nodes[i]).sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0))[0].id);
  const none = buildGraph([{ path: "x.md", tags: [] }], {}, { groupBy: "folder", includeOrphans: true, maxGalaxies: 10 });
  assert.equal(timeSpan(none), null);
});

test("時間文字", async () => {
  const { ago, monthLabel } = await import("../src/time.ts");
  const now = Date.UTC(2026, 11, 17);
  assert.equal(ago(now - 30e3, now), "剛剛");
  assert.equal(ago(now - 5 * 60e3, now), "5 分鐘前");
  assert.equal(ago(now - 3 * 86400e3, now), "3 天前");
  assert.equal(ago(now - 400 * 86400e3, now), "1 年前");
  assert.match(monthLabel(Date.UTC(2026, 2, 15)), /^2026 年 3 月$/);
});

test("topTags：照使用次數排，子標籤算在上層標籤", () => {
  const g = buildGraph(files, links, opt);
  assert.deepEqual(topTags(g), [{ tag: "#x", count: 2 }, { tag: "#y", count: 1 }]);
  assert.equal(topTags(g, 1).length, 1);
});

test("orphanNotes：只列沒有任何連結的筆記", () => {
  const g = buildGraph(files, links, opt);
  assert.deepEqual(orphanNotes(g).map((n) => n.path), ["lonely.md"]);
});
