// 網頁示範：把外掛的畫布放進任何網頁。window.GalaxyDemo.mount(元素)
import { buildGraph } from "./graph.ts";
import { computeLayout, STYLE_LABELS, STYLES, type StyleChoice } from "./layout.ts";
import { GalaxyRenderer, type LinkMode } from "./render.ts";
import { sampleVault } from "./sample.ts";

import { monthLabel } from "./time.ts";

export function mount(el: HTMLElement, opts: { font?: string; onFocus?: (title: string | null) => void } = {}) {
  const { files, links } = sampleVault();
  const graph = buildGraph(files, links, { groupBy: "folder", includeOrphans: true, maxGalaxies: 40 });
  let style: StyleChoice = "mixed";
  let layout = computeLayout(graph, style);
  const r = new GalaxyRenderer(el, { wheelNeedsFocus: true }, {
    onOpen: (path) => {
      const n = graph.nodes.find((d) => d.path === path);
      flashText?.(`（在 Obsidian 裡會打開「${n?.title}」）`);
    },
    onFocus: (path) => opts.onFocus?.(path ? graph.nodes.find((d) => d.path === path)?.title ?? null : null),
    onTimeline: (at, born, done) => timelineFn?.(done ? "" : monthLabel(at), born, graph.nodes.length, done),
  });
  let timelineFn: ((label: string, born: number, total: number, done: boolean) => void) | null = null;
  let flashText: ((t: string) => void) | null = null;
  r.setData(graph, layout, { intro: true });
  return {
    graph,
    styles: (["mixed", ...STYLES] as StyleChoice[]).map((k) => ({ key: k, label: STYLE_LABELS[k] })),
    setStyle(s: StyleChoice) { style = s; layout = computeLayout(graph, s); r.setLayout(layout); },
    setLinks(m: LinkMode) { r.setOptions({ linkMode: m }); },
    setRotate(on: boolean) { r.setOptions({ rotate: on }); },
    rotating() { return r.opts.rotate; },
    search(q: string) { const n = r.setSearch(q); return n; },
    goFirst() { const i = r.firstMatch(); if (i >= 0) r.focusNode(i); },
    fit() { r.fit(); },
    replay() { r.setData(graph, layout, { intro: true }); },
    timeline() { if (r.replaying) { r.stopTimeline(); return false; } return r.replayTimeline(8); },
    onTimeline(fn: (label: string, born: number, total: number, done: boolean) => void) { timelineFn = fn; },
    async snapshot(save?: (blob: Blob, name: string) => Promise<boolean>) {
      const b = await r.snapshot();
      if (!b) return false;
      if (save) return save(b, "galaxy-graph.png");
      const a = el.ownerDocument.createElement("a");
      a.href = URL.createObjectURL(b);
      a.download = "galaxy-graph.png";
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      return true;
    },
    stats() {
      const recent = graph.nodes.filter((n) => n.mtime > Date.now() - 7 * 86400000).length;
      return { planets: graph.nodes.length, links: graph.links.length, galaxies: graph.galaxies.length, comets: graph.nodes.filter((n) => n.degree === 0).length, recent };
    },
    galaxies() { return graph.galaxies.map((g, i) => ({ name: g.name, count: g.nodes.length, hue: layout.galaxies[i].hue })); },
    flyToGalaxy(i: number) { r.flyToGalaxy(i); },
    onFlash(fn: (t: string) => void) { flashText = fn; },
    reduced: r.opts.reducedMotion,
    destroy() { r.destroy(); },
  };
}

(window as unknown as { GalaxyDemo: unknown }).GalaxyDemo = { mount };
