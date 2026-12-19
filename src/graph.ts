// 把筆記庫變成「星系圖」的資料：每篇筆記是一顆星球，每個群組是一個星系。
// 這個檔案不依賴 Obsidian，可以直接在 Node 測試。

export type GroupBy = "folder" | "subfolder" | "tag";

export interface FileInfo {
  path: string;
  tags: string[];
  /** 建立時間（毫秒），時間回放用 */
  ctime?: number;
  /** 最後修改時間（毫秒），最近修改的星球會發光 */
  mtime?: number;
}

export interface GNode {
  id: number;
  path: string;
  title: string;
  folder: string;
  group: number;
  degree: number;
  tags: string[];
  ctime: number;
  mtime: number;
}

export interface Galaxy {
  id: number;
  name: string;
  nodes: number[];
  hub: number; // 連結最多的那顆星球（恆星）
}

export interface Graph {
  nodes: GNode[];
  links: [number, number][];
  galaxies: Galaxy[];
  /** 每顆星球的鄰居 */
  adj: number[][];
}

export interface BuildOptions {
  groupBy: GroupBy;
  includeOrphans: boolean;
  maxGalaxies: number;
}

export const ROOT_GALAXY = "根目錄";
export const FRINGE_GALAXY = "邊境星團";
export const UNTAGGED_GALAXY = "沒有標籤";

export function titleOf(path: string): string {
  const base = path.split("/").pop() ?? path;
  return base.replace(/\.md$/i, "");
}

export function folderOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

export function groupKey(f: FileInfo, by: GroupBy): string {
  if (by === "tag") {
    const t = f.tags[0];
    return t ? t.replace(/^#/, "").split("/")[0] : UNTAGGED_GALAXY;
  }
  const parts = folderOf(f.path).split("/").filter(Boolean);
  if (parts.length === 0) return ROOT_GALAXY;
  return by === "subfolder" ? parts.slice(0, 2).join("/") : parts[0];
}

export function buildGraph(
  files: FileInfo[],
  resolvedLinks: Record<string, Record<string, number>>,
  opt: BuildOptions,
): Graph {
  const index = new Map<string, number>();
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  sorted.forEach((f, i) => index.set(f.path, i));

  const seen = new Set<string>();
  const links: [number, number][] = [];
  const degree = new Array<number>(sorted.length).fill(0);
  for (const src of Object.keys(resolvedLinks).sort()) {
    const a = index.get(src);
    if (a === undefined) continue;
    for (const dst of Object.keys(resolvedLinks[src] ?? {})) {
      const b = index.get(dst);
      if (b === undefined || a === b) continue;
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push(a < b ? [a, b] : [b, a]);
      degree[a]++;
      degree[b]++;
    }
  }

  // 決定要留下哪些筆記
  const keep = sorted.map((_, i) => opt.includeOrphans || degree[i] > 0);
  const remap = new Array<number>(sorted.length).fill(-1);
  const nodes: GNode[] = [];
  sorted.forEach((f, i) => {
    if (!keep[i]) return;
    remap[i] = nodes.length;
    nodes.push({
      id: nodes.length,
      path: f.path,
      title: titleOf(f.path),
      folder: folderOf(f.path),
      group: -1,
      degree: degree[i],
      tags: f.tags,
      ctime: f.ctime ?? 0,
      mtime: f.mtime ?? 0,
    });
  });
  const finalLinks: [number, number][] = [];
  for (const [a, b] of links) {
    if (remap[a] >= 0 && remap[b] >= 0) finalLinks.push([remap[a], remap[b]]);
  }

  // 分組成星系：大的先排；超過上限的併進「邊境星團」
  const groups = new Map<string, number[]>();
  nodes.forEach((n) => {
    const k = groupKey(sorted[index.get(n.path)!], opt.groupBy);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(n.id);
  });
  const entries = [...groups.entries()].sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
  );
  const max = Math.max(1, opt.maxGalaxies);
  const kept = entries.length > max ? entries.slice(0, max - 1) : entries;
  const rest = entries.length > max ? entries.slice(max - 1) : [];
  if (rest.length) kept.push([FRINGE_GALAXY, rest.flatMap((e) => e[1])]);

  const galaxies: Galaxy[] = kept.map(([name, ids], gi) => {
    let hub = ids[0];
    for (const id of ids) {
      if (nodes[id].degree > nodes[hub].degree) hub = id;
      nodes[id].group = gi;
    }
    return { id: gi, name, nodes: ids, hub };
  });

  const adj: number[][] = nodes.map(() => []);
  for (const [a, b] of finalLinks) {
    adj[a].push(b);
    adj[b].push(a);
  }
  return { nodes, links: finalLinks, galaxies, adj };
}

/** 以某篇筆記為中心，取出 depth 層內的鄰居（本地模式用） */
export function neighborhood(g: Graph, center: number, depth: number, cap = 300): Map<number, number> {
  const dist = new Map<number, number>([[center, 0]]);
  let frontier = [center];
  for (let d = 1; d <= depth && frontier.length; d++) {
    const next: number[] = [];
    for (const u of frontier) {
      for (const v of g.adj[u]) {
        if (dist.has(v)) continue;
        if (dist.size >= cap) return dist;
        dist.set(v, d);
        next.push(v);
      }
    }
    frontier = next;
  }
  return dist;
}

/** 只留下指定的星球，重新編號（本地模式用）。回傳新圖和「新編號→舊編號」對照。 */
export function subgraph(g: Graph, ids: number[]): { graph: Graph; origin: number[] } {
  const map = new Map<number, number>();
  ids.forEach((id, i) => map.set(id, i));
  const nodes: GNode[] = ids.map((id, i) => ({ ...g.nodes[id], id: i, group: 0 }));
  const links: [number, number][] = [];
  for (const [a, b] of g.links) {
    const na = map.get(a), nb = map.get(b);
    if (na !== undefined && nb !== undefined) links.push([na, nb]);
  }
  const adj: number[][] = nodes.map(() => []);
  for (const [a, b] of links) { adj[a].push(b); adj[b].push(a); }
  // 本地模式依原本的星系分組，讓顏色和全庫模式一致
  const groupIds = [...new Set(ids.map((id) => g.nodes[id].group))].sort((a, b) => a - b);
  const galaxies: Galaxy[] = groupIds.map((gid, i) => {
    const members = nodes.filter((n) => g.nodes[ids[n.id]].group === gid).map((n) => n.id);
    members.forEach((m) => (nodes[m].group = i));
    let hub = members[0];
    for (const m of members) if (nodes[m].degree > nodes[hub].degree) hub = m;
    return { id: i, name: g.galaxies[gid]?.name ?? "", nodes: members, hub };
  });
  return { graph: { nodes, links, galaxies, adj }, origin: ids };
}

/** 時間回放的起訖：建立時間最早到最晚（沒有時間資料就回傳 null） */
export function timeSpan(g: Graph): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (const n of g.nodes) {
    if (!n.ctime) continue;
    if (n.ctime < lo) lo = n.ctime;
    if (n.ctime > hi) hi = n.ctime;
  }
  return lo < hi ? [lo, hi] : null;
}

/** 回放到某個時間點時，已經誕生的星球有幾顆 */
export function bornBy(g: Graph, at: number): number {
  let c = 0;
  for (const n of g.nodes) if (!n.ctime || n.ctime <= at) c++;
  return c;
}

/** 最近 days 天內修改過的星球 */
/** 最近幾天修改過的星球（最多 max 顆，取最新的；整個庫剛匯入或同步時才不會全部一起發光） */
export function recentIds(g: Graph, now: number, days: number, max = 40): number[] {
  if (days <= 0 || max <= 0) return [];
  const since = now - days * 86400000;
  return g.nodes
    .filter((n) => n.mtime && n.mtime >= since)
    .sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0))
    .slice(0, max)
    .map((n) => n.id);
}

/** 最常用的標籤（只算最上層，#專案/A 算在 #專案），給標籤篩選選單用 */
export function topTags(g: Graph, limit = 40): { tag: string; count: number }[] {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const n of g.nodes) {
    const seen = new Set<string>();
    for (const raw of n.tags) {
      const top = raw.split("/")[0];
      const key = top.toLowerCase();
      if (!top || top === "#" || seen.has(key)) continue;
      seen.add(key);
      const c = counts.get(key);
      if (c) c.count++; else counts.set(key, { tag: top, count: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)).slice(0, limit);
}

/** 流浪彗星：還沒有任何連結的筆記，最近改過的排前面 */
export function orphanNotes(g: Graph): GNode[] {
  return g.nodes.filter((n) => n.degree === 0).sort((a, b) => b.mtime - a.mtime);
}
