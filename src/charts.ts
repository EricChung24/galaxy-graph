// 三種圖表檢視：時間長軸、散點圖、連線結點圖。
// 只用一般的 DOM 和 SVG，不依賴 Obsidian，外掛和網頁示範共用同一份。
import type { GNode, Graph } from "./graph.ts";

export type ChartKind = "timeline" | "scatter" | "nodes";
export const CHART_LABELS: Record<ChartKind, string> = { timeline: "時間長軸", scatter: "散點圖", nodes: "連線結點圖" };

const SVG = "http://www.w3.org/2000/svg";
const DAY = 86400000;
/** 顏色只給最大的三個星系，其他併成「其他」（三色以上，色弱的人分不出來） */
export const SLOTS = 3;
/** 結點圖最多畫幾顆，太多會變成一團毛線 */
export const NODE_CAP = 400;

export interface ChartHooks {
  /** 點了一則筆記（null＝取消選取） */
  onPick?: (path: string | null) => void;
  /** 連點兩下：打開筆記 */
  onOpen?: (path: string) => void;
}

// ---------- 純計算（可以直接在 Node 測試） ----------

/** 每個星系分到哪一格顏色：最大的三個是 0、1、2，其他都是 3 */
export function seriesOf(g: Graph): { slot: number[]; names: string[]; counts: number[] } {
  const order = g.galaxies.map((x, i) => [i, x.nodes.length] as const).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const slotOfGalaxy = new Map<number, number>();
  order.forEach(([gi], k) => slotOfGalaxy.set(gi, Math.min(k, SLOTS)));
  const slot = g.nodes.map((n) => slotOfGalaxy.get(n.group) ?? SLOTS);
  const names: string[] = [], counts: number[] = [];
  order.slice(0, SLOTS).forEach(([gi]) => { names.push(g.galaxies[gi].name); counts.push(0); });
  if (order.length > SLOTS) { names.push("其他"); counts.push(0); }
  slot.forEach((s) => { counts[Math.min(s, counts.length - 1)]++; });
  return { slot, names, counts };
}

/** 筆記的時間：沒有建立時間就用修改時間 */
export function timeOf(n: GNode, field: "ctime" | "mtime" = "ctime"): number {
  return (field === "ctime" ? n.ctime || n.mtime : n.mtime || n.ctime) || 0;
}

/** 時間軸刻度：依每個月有多寬，決定每幾個月標一次 */
export function monthTicks(min: number, max: number, pxPerDay: number): { t: number; label: string; major: boolean }[] {
  const out: { t: number; label: string; major: boolean }[] = [];
  if (!(max > min)) return out;
  const monthPx = pxPerDay * 30;
  const step = monthPx >= 54 ? 1 : monthPx >= 28 ? 2 : monthPx >= 16 ? 3 : monthPx >= 8 ? 6 : 12;
  const d = new Date(min);
  let y = d.getFullYear(), m = d.getMonth();
  for (let guard = 0; guard < 2000; guard++) {
    const t = new Date(y, m, 1).getTime();
    if (t > max) break;
    if (t >= min && m % step === 0) out.push({ t, label: m === 0 ? `${y}` : `${m + 1} 月`, major: m === 0 });
    if (++m > 11) { m = 0; y++; }
  }
  return out;
}

/** 0 到 max 的整齊刻度（例如 0、5、10、15） */
export function niceTicks(max: number, want = 4): number[] {
  if (max <= 0) return [0];
  const raw = max / want, p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw) ?? 10 * p;
  const top = Math.ceil(max / step) * step, out: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

/** 一條線上的點擠在一起時，上下錯開（像蜂群），回傳每個點離中線幾層 */
export function swarm(xs: number[], gap: number): number[] {
  const idx = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const lastX: number[] = []; // 每一層最後一個點的 x
  const level = new Array<number>(xs.length).fill(0);
  for (const [x, i] of idx) {
    let k = 0;
    while (lastX[k] !== undefined && x - lastX[k] < gap) k++;
    lastX[k] = x;
    level[i] = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2);
  }
  return level;
}

function rand(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/** 結點圖：挑連結最多的幾顆，用彈簧和斥力排開。回傳 -1～1 之間的座標 */
export function forceLayout(count: number, links: [number, number][], iterations = 260, seed = 369): { x: number; y: number }[] {
  const r = rand(seed);
  const p = Array.from({ length: count }, (_, i) => {
    const a = i * 2.399963, d = Math.sqrt((i + 0.5) / Math.max(1, count));
    return { x: Math.cos(a) * d + (r() - 0.5) * 0.02, y: Math.sin(a) * d + (r() - 0.5) * 0.02 };
  });
  if (count < 2) return p.map(() => ({ x: 0, y: 0 }));
  const k = Math.sqrt(1 / count) * 0.9;
  const dx = new Float64Array(count), dy = new Float64Array(count);
  for (let it = 0; it < iterations; it++) {
    const temp = 0.12 * (1 - it / iterations) + 0.004;
    dx.fill(0); dy.fill(0);
    for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) {
      let vx = p[i].x - p[j].x, vy = p[i].y - p[j].y;
      let d2 = vx * vx + vy * vy;
      if (d2 < 1e-6) { vx = (r() - 0.5) * 1e-3; vy = (r() - 0.5) * 1e-3; d2 = 1e-6; }
      const f = (k * k) / d2;
      dx[i] += vx * f; dy[i] += vy * f; dx[j] -= vx * f; dy[j] -= vy * f;
    }
    for (const [a, b] of links) {
      const vx = p[a].x - p[b].x, vy = p[a].y - p[b].y, d = Math.sqrt(vx * vx + vy * vy) || 1e-3;
      const f = d / k;
      dx[a] -= vx * f; dy[a] -= vy * f; dx[b] += vx * f; dy[b] += vy * f;
    }
    for (let i = 0; i < count; i++) {
      // 一點點往中間拉，沒有連結的筆記才不會飛出去
      dx[i] -= p[i].x * 0.6; dy[i] -= p[i].y * 0.6;
      const d = Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i]) || 1;
      const s = Math.min(d, temp) / d;
      p[i].x += dx[i] * s; p[i].y += dy[i] * s;
    }
  }
  // 用九成的點來決定大小，少數飛很遠的孤單筆記貼在邊上，不會把整團縮成一小點
  const ext = p.map((q) => Math.max(Math.abs(q.x), Math.abs(q.y))).sort((a, b) => a - b);
  const m = Math.max(1e-9, ext[Math.min(ext.length - 1, Math.floor(ext.length * 0.92))]);
  const c = (v: number) => Math.max(-1, Math.min(1, v / m));
  return p.map((q) => ({ x: c(q.x), y: c(q.y) }));
}

/** 結點圖要畫的那幾顆：連結最多的前 cap 顆（原本的編號照順序） */
export function pickTop(g: Graph, cap = NODE_CAP): number[] {
  if (g.nodes.length <= cap) return g.nodes.map((n) => n.id);
  return [...g.nodes].sort((a, b) => b.degree - a.degree || a.id - b.id).slice(0, cap).map((n) => n.id).sort((a, b) => a - b);
}

// ---------- 畫圖 ----------

type Dot = { i: number; x: number; y: number; r: number };

export class ChartPanel {
  readonly el: HTMLElement;
  private doc: Document;
  private kind: ChartKind = "timeline";
  private g: Graph | null = null;
  private series: ReturnType<typeof seriesOf> | null = null;
  private head!: HTMLElement;
  private legend!: HTMLElement;
  private plot!: HTMLElement;
  private tip!: HTMLElement;
  private note!: HTMLElement;
  private dots: Dot[] = [];
  private dotEls: SVGElement[] = [];
  private selected = -1;
  private tag: string | null = null;
  private query = "";
  private zoom = 1;
  private xField: "ctime" | "mtime" = "ctime";
  private yField: "degree" | "tags" = "degree";
  private ro: ResizeObserver | null = null;
  private layoutCache: { key: Graph; ids: number[]; pos: { x: number; y: number }[] } | null = null;
  private view = { x: 0, y: 0, s: 1 };
  private lastW = 0;
  private lastH = 0;
  private cleanup: (() => void)[] = [];

  private hooks: ChartHooks;

  constructor(host: HTMLElement, hooks: ChartHooks = {}) {
    this.hooks = hooks;
    this.doc = host.ownerDocument;
    this.el = this.div(host, "gg-chart");
    this.head = this.div(this.el, "gg-ch-head");
    this.legend = this.div(this.el, "gg-ch-legend");
    this.plot = this.div(this.el, "gg-ch-plot");
    this.note = this.div(this.el, "gg-ch-note");
    this.tip = this.div(this.el, "gg-ch-tip");
    const win = this.doc.defaultView;
    if (win && "ResizeObserver" in win) {
      this.ro = new win.ResizeObserver(() => {
        const w = this.plot.clientWidth, h = this.plot.clientHeight;
        if (Math.abs(w - this.lastW) > 1 || Math.abs(h - this.lastH) > 1) this.draw();
      });
      this.ro.observe(this.plot);
    }
  }

  get current(): ChartKind { return this.kind; }

  setData(g: Graph): void {
    this.g = g;
    this.series = seriesOf(g);
    this.selected = -1;
    this.view = { x: 0, y: 0, s: 1 };
    this.render();
  }

  show(kind: ChartKind): void {
    if (kind !== this.kind) { this.kind = kind; this.selected = -1; this.view = { x: 0, y: 0, s: 1 }; }
    this.el.classList.add("is-on");
    this.render();
  }

  hide(): void { this.el.classList.remove("is-on"); this.hideTip(); }

  setTag(tag: string | null): number { this.tag = tag; this.restyle(); return this.matchCount(); }
  setSearch(q: string): number { this.query = q.trim().toLowerCase(); this.restyle(); return this.query ? this.matchCount() : 0; }
  firstMatch(): string | null {
    const g = this.g;
    if (!g) return null;
    const hit = this.dots.find((d) => this.lit(g.nodes[d.i]));
    return hit ? g.nodes[hit.i].path : null;
  }

  /** 從外面選取（例如資訊卡的關閉鈕）；null＝取消 */
  select(path: string | null): void {
    const g = this.g;
    this.selected = path && g ? g.nodes.findIndex((n) => n.path === path) : -1;
    this.restyle();
    if (this.selected >= 0) this.revealSelected();
  }

  destroy(): void {
    this.ro?.disconnect();
    this.cleanup.forEach((f) => f());
    this.el.remove();
  }

  // ----- 共用 -----
  private div(parent: HTMLElement, cls: string, text?: string): HTMLElement {
    const d = this.doc.createElement("div");
    d.className = cls;
    if (text) d.textContent = text;
    parent.appendChild(d);
    return d;
  }

  private svg<K extends keyof SVGElementTagNameMap>(parent: Element, tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
    const e = this.doc.createElementNS(SVG, tag);
    for (const k in attrs) e.setAttribute(k, String(attrs[k]));
    parent.appendChild(e);
    return e;
  }

  private button(parent: HTMLElement, text: string, label: string, onClick: () => void): HTMLButtonElement {
    const b = this.doc.createElement("button");
    b.className = "gg-ch-btn";
    b.textContent = text;
    b.setAttribute("aria-label", label);
    b.addEventListener("click", onClick);
    parent.appendChild(b);
    return b;
  }

  private select2(parent: HTMLElement, label: string, opts: [string, string][], value: string, onChange: (v: string) => void) {
    const wrap = this.doc.createElement("label");
    wrap.className = "gg-ch-pick";
    const span = this.doc.createElement("span");
    span.textContent = label;
    const s = this.doc.createElement("select");
    s.className = "dropdown";
    for (const [v, t] of opts) { const o = this.doc.createElement("option"); o.value = v; o.textContent = t; s.appendChild(o); }
    s.value = value;
    s.addEventListener("change", () => onChange(s.value));
    wrap.append(span, s);
    parent.appendChild(wrap);
  }

  private lit(n: GNode): boolean {
    if (this.tag && !n.tags.includes(this.tag)) return false;
    if (this.query && !n.title.toLowerCase().includes(this.query) && !n.path.toLowerCase().includes(this.query)) return false;
    return true;
  }

  private matchCount(): number { return this.g ? this.g.nodes.filter((n) => this.lit(n)).length : 0; }

  private render(): void {
    const g = this.g, se = this.series;
    this.head.replaceChildren();
    this.legend.replaceChildren();
    if (!g || !se) return;
    const title = this.div(this.head, "gg-ch-title");
    this.div(title, "gg-ch-kicker", CHART_LABELS[this.kind]);
    const sub = { timeline: "每一點是一則筆記，依建立時間排在一條長軸上。左右滑動，可以放大縮小。",
      scatter: "越右邊越新，越上面連結越多。點一點看是哪一則筆記。",
      nodes: "每一點是一則筆記，線是筆記之間的連結。拖曳移動，滾輪或兩指縮放。" }[this.kind];
    this.div(title, "gg-ch-sub", sub);
    const ctl = this.div(this.head, "gg-ch-ctl");
    if (this.kind === "timeline") {
      this.button(ctl, "－", "縮小時間軸", () => this.setZoom(this.zoom / 1.6));
      this.button(ctl, "＋", "放大時間軸", () => this.setZoom(this.zoom * 1.6));
    } else if (this.kind === "scatter") {
      this.select2(ctl, "橫軸", [["ctime", "建立時間"], ["mtime", "最後修改"]], this.xField, (v) => { this.xField = v as "ctime" | "mtime"; this.draw(); });
      this.select2(ctl, "直軸", [["degree", "連結數"], ["tags", "標籤數"]], this.yField, (v) => { this.yField = v as "degree" | "tags"; this.draw(); });
    } else {
      this.button(ctl, "看全部", "結點圖看全部", () => { this.view = { x: 0, y: 0, s: 1 }; this.applyView(); });
    }
    se.names.forEach((name, k) => {
      const row = this.div(this.legend, `gg-ch-key gg-s${k}`);
      this.div(row, "gg-ch-swatch");
      this.div(row, "gg-ch-key-name", name);
      this.div(row, "gg-ch-key-n", String(se.counts[k]));
    });
    this.draw();
  }

  private draw(): void {
    this.hideTip();
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
    this.plot.replaceChildren();
    this.note.textContent = "";
    this.dots = []; this.dotEls = [];
    this.lastW = this.plot.clientWidth; this.lastH = this.plot.clientHeight;
    const g = this.g;
    if (!g || !this.el.classList.contains("is-on") || this.lastW < 40 || this.lastH < 40) return;
    if (!g.nodes.length) { this.note.textContent = "這裡還沒有筆記。"; return; }
    if (this.kind === "timeline") this.drawTimeline(g);
    else if (this.kind === "scatter") this.drawScatter(g);
    else this.drawNodes(g);
    this.restyle();
  }

  private dot(parent: SVGElement, i: number, x: number, y: number, r: number): void {
    const c = this.svg(parent, "circle", { cx: x.toFixed(1), cy: y.toFixed(1), r: r.toFixed(1), class: `gg-ch-dot gg-s${this.series!.slot[i]}` });
    this.dots.push({ i, x, y, r });
    this.dotEls.push(c);
  }

  /** 選取、標籤、搜尋改變時，只換樣式不重畫 */
  private restyle(): void {
    const g = this.g;
    if (!g) return;
    const nb = new Set<number>();
    if (this.selected >= 0 && this.kind === "nodes") for (const j of g.adj[this.selected] ?? []) nb.add(j);
    const filtering = !!this.tag || !!this.query;
    this.dots.forEach((d, k) => {
      const e = this.dotEls[k], n = g.nodes[d.i];
      const on = this.lit(n);
      e.classList.toggle("is-dim", (filtering && !on) || (this.selected >= 0 && d.i !== this.selected && !nb.has(d.i)));
      e.classList.toggle("is-sel", d.i === this.selected);
    });
    this.plot.querySelectorAll<SVGElement>(".gg-ch-link").forEach((l) => {
      const a = Number(l.dataset.a), b = Number(l.dataset.b);
      l.classList.toggle("is-hot", this.selected >= 0 && (a === this.selected || b === this.selected));
      l.classList.toggle("is-dim", this.selected >= 0 && a !== this.selected && b !== this.selected);
    });
    // 選了一顆：它和鄰居掛名字，連結多的先掛，擠在一起的就不掛
    const labels = [...this.plot.querySelectorAll<SVGTextElement>(".gg-ch-label")];
    const show = new Set<number>();
    if (this.selected >= 0) {
      const byId = new Map(labels.map((t) => [Number(t.dataset.i), t]));
      const order = [this.selected, ...[...nb].sort((a, b) => g.nodes[b].degree - g.nodes[a].degree)];
      const boxes: { x: number; y: number; w: number }[] = [];
      const k = 1 / this.view.s;
      for (const i of order) {
        const t = byId.get(i);
        if (!t) continue;
        const x = Number(t.getAttribute("x")), y = Number(t.getAttribute("y")), w = ((t.textContent ?? "").length * 12 + 8) * k;
        if (boxes.some((b) => Math.abs(b.x - x) < (b.w + w) / 2 && Math.abs(b.y - y) < 17 * k)) continue;
        boxes.push({ x, y, w });
        show.add(i);
      }
    }
    labels.forEach((t) => {
      const i = Number(t.dataset.i);
      t.classList.toggle("is-on", this.selected < 0 ? t.dataset.top === "1" : show.has(i));
    });
    this.el.classList.toggle("has-sel", this.selected >= 0);
  }

  // 指標：找最近的點（點很小，手指點不準，所以 24px 內都算）
  private nearest(px: number, py: number, max = 24): Dot | null {
    let best: Dot | null = null, bd = max * max;
    const g = this.g!;
    for (const d of this.dots) {
      const x = this.kind === "nodes" ? d.x * this.view.s + this.view.x : d.x;
      const y = this.kind === "nodes" ? d.y * this.view.s + this.view.y : d.y;
      const dd = (x - px) ** 2 + (y - py) ** 2;
      if (dd < bd && this.lit(g.nodes[d.i])) { bd = dd; best = d; }
    }
    return best;
  }

  private bindPointer(surface: SVGSVGElement, toLocal: (e: PointerEvent) => { x: number; y: number }, opts: { pan?: boolean } = {}) {
    let down: { x: number; y: number; vx: number; vy: number } | null = null, moved = false;
    const pts = new Map<number, { x: number; y: number }>();
    let pinch: { d: number; s: number; cx: number; cy: number; vx: number; vy: number } | null = null;
    let lastTap = { i: -1, t: 0 };
    const move = (e: PointerEvent) => {
      const p = toLocal(e);
      if (pts.has(e.pointerId)) pts.set(e.pointerId, p);
      if (opts.pan && pts.size === 2 && pinch) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        const s = Math.min(8, Math.max(0.4, pinch.s * d / pinch.d));
        this.view.x = pinch.cx - (pinch.cx - pinch.vx) * (s / pinch.s);
        this.view.y = pinch.cy - (pinch.cy - pinch.vy) * (s / pinch.s);
        this.view.s = s; this.applyView(); moved = true; return;
      }
      if (down && opts.pan) {
        if (Math.hypot(p.x - down.x, p.y - down.y) > 4) moved = true;
        if (moved) { this.view.x = down.vx + p.x - down.x; this.view.y = down.vy + p.y - down.y; this.applyView(); }
        return;
      }
      if (e.pointerType === "mouse") { const d = this.nearest(p.x, p.y); if (d) this.showTip(d); else this.hideTip(); }
    };
    const start = (e: PointerEvent) => {
      const p = toLocal(e);
      pts.set(e.pointerId, p);
      if (opts.pan) surface.setPointerCapture?.(e.pointerId);
      if (pts.size === 2 && opts.pan) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: this.view.s, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, vx: this.view.x, vy: this.view.y };
        down = null; return;
      }
      down = { x: p.x, y: p.y, vx: this.view.x, vy: this.view.y }; moved = false;
    };
    const end = (e: PointerEvent) => {
      const p = toLocal(e);
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (!down) return;
      down = null;
      if (moved) return;
      const d = this.nearest(p.x, p.y);
      const now = Date.now();
      if (d && lastTap.i === d.i && now - lastTap.t < 380) { this.hooks.onOpen?.(this.g!.nodes[d.i].path); lastTap = { i: -1, t: 0 }; return; }
      lastTap = { i: d ? d.i : -1, t: now };
      this.selected = d ? d.i : -1;
      this.restyle();
      if (d) this.showTip(d); else this.hideTip();
      this.hooks.onPick?.(d ? this.g!.nodes[d.i].path : null);
    };
    const leave = () => { if (!down) this.hideTip(); };
    surface.addEventListener("pointerdown", start);
    surface.addEventListener("pointermove", move);
    surface.addEventListener("pointerup", end);
    surface.addEventListener("pointercancel", (e) => { pts.delete(e.pointerId); down = null; pinch = null; });
    surface.addEventListener("pointerleave", leave);
    if (opts.pan) {
      const wheel = (e: WheelEvent) => {
        e.preventDefault();
        const p = toLocal(e as unknown as PointerEvent);
        const s = Math.min(8, Math.max(0.4, this.view.s * Math.exp(-e.deltaY * 0.0015)));
        this.view.x = p.x - (p.x - this.view.x) * (s / this.view.s);
        this.view.y = p.y - (p.y - this.view.y) * (s / this.view.s);
        this.view.s = s; this.applyView();
      };
      surface.addEventListener("wheel", wheel, { passive: false });
    }
  }

  private showTip(d: Dot): void {
    const n = this.g!.nodes[d.i], se = this.series!;
    this.tip.replaceChildren();
    const v = this.div(this.tip, "gg-ch-tip-v", n.title);
    v.setAttribute("title", n.path);
    const when = timeOf(n, this.kind === "scatter" ? this.xField : "ctime");
    const date = when ? new Date(when) : null;
    const ds = date ? `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}` : "沒有日期";
    const row = this.div(this.tip, `gg-ch-tip-k gg-s${se.slot[d.i]}`);
    this.div(row, "gg-ch-tip-line");
    this.div(row, "gg-ch-tip-t", `${n.folder || "根目錄"} · ${ds} · ${n.degree} 條連結${this.kind === "scatter" && this.yField === "tags" ? ` · ${n.tags.length} 個標籤` : ""}`);
    const box = (this.plot.querySelector(".gg-ch-svg") ?? this.plot).getBoundingClientRect(), host = this.el.getBoundingClientRect();
    let x = (this.kind === "nodes" ? d.x * this.view.s + this.view.x : d.x) + box.left - host.left;
    const y = (this.kind === "nodes" ? d.y * this.view.s + this.view.y : d.y) + box.top - host.top;
    this.tip.classList.add("is-on");
    const w = this.tip.offsetWidth;
    x = Math.max(8, Math.min(host.width - w - 8, x - w / 2));
    const above = y - this.tip.offsetHeight - 14;
    this.tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(above < 4 ? y + 16 : above)}px)`;
  }

  private hideTip(): void { this.tip.classList.remove("is-on"); }

  private revealSelected(): void {
    const d = this.dots.find((q) => q.i === this.selected);
    if (!d) return;
    if (this.kind === "timeline") {
      const sc = this.plot.querySelector<HTMLElement>(".gg-ch-scroll");
      if (sc) sc.scrollLeft = Math.max(0, d.x - sc.clientWidth / 2);
    }
    this.showTip(d);
  }

  // ----- 時間長軸 -----
  private setZoom(z: number): void {
    const sc = this.plot.querySelector<HTMLElement>(".gg-ch-scroll");
    const mid = sc ? (sc.scrollLeft + sc.clientWidth / 2) / (sc.scrollWidth || 1) : 1;
    this.zoom = Math.min(16, Math.max(1, z));
    this.draw();
    const sc2 = this.plot.querySelector<HTMLElement>(".gg-ch-scroll");
    if (sc2) sc2.scrollLeft = mid * sc2.scrollWidth - sc2.clientWidth / 2;
  }

  private drawTimeline(g: Graph): void {
    const se = this.series!;
    const lanes = se.names.length;
    const W = this.lastW, H = this.lastH;
    const labelW = W < 520 ? 0 : 92, axisH = 30, padT = 8;
    // 窄的時候跑道名字寫在跑道上方，跑道要高一點，點才不會壓到名字或掉到時間軸下面
    const tagH = labelW ? 0 : 16;
    const laneH = Math.max(labelW ? 36 : 52, (H - axisH - padT) / lanes);
    const HH = Math.max(H, padT + lanes * laneH + axisH);
    const mid = (k: number) => padT + k * laneH + tagH + (laneH - tagH) / 2;
    const times = g.nodes.map((n) => timeOf(n));
    const known = times.filter((t) => t > 0);
    if (!known.length) { this.note.textContent = "這些筆記沒有日期，沒辦法排上時間軸。"; return; }
    let min = Math.min(...known), max = Math.max(...known, Date.now());
    const pad = Math.max(DAY * 3, (max - min) * 0.03);
    min -= pad; max += pad;
    const innerW = (W - labelW - 24) * this.zoom;
    const x = (t: number) => 12 + ((t - min) / (max - min)) * innerW;

    if (labelW) {
      const side = this.div(this.plot, "gg-ch-lanes");
      se.names.forEach((name, k) => {
        const l = this.div(side, `gg-ch-lane-name gg-s${k}`, name);
        l.style.height = `${laneH}px`;
      });
      side.style.paddingTop = `${padT}px`;
    }
    const sc = this.div(this.plot, "gg-ch-scroll");
    sc.style.left = `${labelW}px`;
    const s = this.svg(sc, "svg", { width: innerW + 24, height: HH, class: "gg-ch-svg" });
    // 跑道和刻度
    for (let k = 0; k < lanes; k++) {
      const y = padT + k * laneH;
      this.svg(s, "line", { x1: 0, x2: innerW + 24, y1: mid(k), y2: mid(k), class: "gg-ch-lane" });
      if (!labelW) { const t = this.svg(s, "text", { x: 6, y: y + 12, class: `gg-ch-lane-tag gg-s${k}` }); t.textContent = se.names[k]; }
    }
    const ticks = monthTicks(min, max, innerW / ((max - min) / DAY));
    const base = HH - axisH;
    this.svg(s, "line", { x1: 0, x2: innerW + 24, y1: base, y2: base, class: "gg-ch-axis" });
    // 刻度字：先算位置，太擠時月份讓位給年份，字不會疊在一起
    const box = (tk: { t: number; label: string; major: boolean }) => {
      const tx = x(tk.t), w = tk.label.length * (tk.major ? 9 : 8) + 4;
      const end = tx > innerW + 24 - w;
      return { tk, tx, end, a: end ? tx - 3 - w : tx + 3, b: end ? tx - 3 : tx + 3 + w };
    };
    const boxes = ticks.map(box);
    const shown = new Set<number>();
    [...boxes.keys()].sort((i, j) => Number(boxes[j].tk.major) - Number(boxes[i].tk.major) || i - j).forEach((i) => {
      const bx = boxes[i];
      if ([...shown].every((k) => bx.b + 6 < boxes[k].a || bx.a > boxes[k].b + 6)) shown.add(i);
    });
    boxes.forEach((bx, i) => {
      const tk = bx.tk;
      this.svg(s, "line", { x1: bx.tx, x2: bx.tx, y1: padT, y2: base + 4, class: tk.major ? "gg-ch-grid is-major" : "gg-ch-grid" });
      if (!shown.has(i)) return;
      const cls = tk.major ? "gg-ch-tick is-major" : "gg-ch-tick";
      const t = this.svg(s, "text", bx.end ? { x: bx.tx - 3, y: base + 18, class: cls, "text-anchor": "end" } : { x: bx.tx + 3, y: base + 18, class: cls });
      t.textContent = tk.label;
    });
    const today = x(Date.now());
    this.svg(s, "line", { x1: today, x2: today, y1: padT, y2: base, class: "gg-ch-today" });
    const tt = this.svg(s, "text", { x: today - 4, y: padT + 10, class: "gg-ch-today-t", "text-anchor": "end" });
    tt.textContent = "今天";
    // 點：每條跑道裡像蜂群一樣上下錯開
    const r = 4.5, gap = r * 2 + 2;
    const layer = this.svg(s, "g", {});
    for (let k = 0; k < lanes; k++) {
      const lane = g.nodes.map((_, i) => i).filter((i) => Math.min(se.slot[i], lanes - 1) === k && times[i] > 0);
      const xs = lane.map((i) => x(times[i]));
      const lv = swarm(xs, gap);
      const half = Math.max(1, Math.floor(((laneH - tagH) / 2 - r - 2) / gap));
      lane.forEach((i, j) => {
        const level = Math.max(-half, Math.min(half, lv[j]));
        this.dot(layer, i, xs[j], mid(k) + level * gap, r);
      });
    }
    this.bindPointer(s, (e) => { const b = s.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; });
  }

  // ----- 散點圖 -----
  private drawScatter(g: Graph): void {
    const W = this.lastW, H = this.lastH;
    const m = { l: 40, r: 14, t: 12, b: 30 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const xs = g.nodes.map((n) => timeOf(n, this.xField));
    const ys = g.nodes.map((n) => (this.yField === "degree" ? n.degree : n.tags.length));
    const known = xs.filter((t) => t > 0);
    if (!known.length) { this.note.textContent = "這些筆記沒有日期，沒辦法畫散點圖。"; return; }
    let min = Math.min(...known), max = Math.max(...known);
    const pad = Math.max(DAY * 2, (max - min) * 0.03);
    min -= pad; max += pad;
    const yt = niceTicks(Math.max(1, ...ys));
    const ymax = yt[yt.length - 1];
    const X = (t: number) => m.l + ((t - min) / (max - min)) * iw;
    const Y = (v: number) => m.t + ih - (v / ymax) * ih;
    const s = this.svg(this.plot, "svg", { width: W, height: H, class: "gg-ch-svg" });
    for (const v of yt) {
      this.svg(s, "line", { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), class: v === 0 ? "gg-ch-axis" : "gg-ch-grid" });
      const t = this.svg(s, "text", { x: m.l - 8, y: Y(v) + 4, class: "gg-ch-tick", "text-anchor": "end" });
      t.textContent = String(v);
    }
    for (const tk of monthTicks(min, max, iw / ((max - min) / DAY) / 2.2)) {
      const t = this.svg(s, "text", { x: X(tk.t), y: H - 10, class: tk.major ? "gg-ch-tick is-major" : "gg-ch-tick", "text-anchor": "middle" });
      t.textContent = tk.label;
    }
    const yl = this.svg(s, "text", { x: m.l, y: m.t + 2, class: "gg-ch-axis-t", dx: 6, dy: 8 });
    yl.textContent = this.yField === "degree" ? "連結數" : "標籤數";
    const layer = this.svg(s, "g", {});
    // 同一個數字上的點稍微上下錯開，才不會整排疊成一條
    const jit = rand(7);
    g.nodes.forEach((n, i) => {
      if (xs[i] <= 0) { jit(); return; }
      const j = (jit() - 0.5) * Math.min(10, (ih / ymax) * 0.5);
      this.dot(layer, i, X(xs[i]), Y(ys[i]) + j, 4.5);
    });
    this.bindPointer(s, (e) => { const b = s.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; });
  }

  // ----- 連線結點圖 -----
  private applyView(): void {
    const layer = this.plot.querySelector<SVGGElement>(".gg-ch-world");
    if (layer) layer.setAttribute("transform", `translate(${this.view.x.toFixed(1)} ${this.view.y.toFixed(1)}) scale(${this.view.s.toFixed(3)})`);
    this.plot.querySelectorAll<SVGTextElement>(".gg-ch-label").forEach((t) => {
      t.setAttribute("font-size", (12 / this.view.s).toFixed(2));
    });
    this.hideTip();
  }

  private drawNodes(g: Graph): void {
    const W = this.lastW, H = this.lastH;
    if (!this.layoutCache || this.layoutCache.key !== g) {
      const ids = pickTop(g);
      const local = new Map(ids.map((id, k) => [id, k]));
      const links = g.links.filter(([a, b]) => local.has(a) && local.has(b)).map(([a, b]) => [local.get(a)!, local.get(b)!] as [number, number]);
      this.layoutCache = { key: g, ids, pos: forceLayout(ids.length, links, ids.length > 250 ? 160 : 260) };
    }
    const { ids, pos } = this.layoutCache;
    if (ids.length < g.nodes.length) this.note.textContent = `只畫連結最多的 ${ids.length} 則（共 ${g.nodes.length} 則），才看得清楚。`;
    // 寬的畫面就橫向拉開一點（最多 1.6 倍），不要只用中間一小塊
    const Ry = H / 2 - 24, Rx = Math.min(W / 2 - 24, Ry * 1.6), cx = W / 2, cy = H / 2;
    const P = (k: number) => ({ x: cx + pos[k].x * Rx, y: cy + pos[k].y * Ry });
    const s = this.svg(this.plot, "svg", { width: W, height: H, class: "gg-ch-svg is-pan" });
    const world = this.svg(s, "g", { class: "gg-ch-world" });
    const linkLayer = this.svg(world, "g", {});
    const local = new Map(ids.map((id, k) => [id, k]));
    for (const [a, b] of g.links) {
      const ka = local.get(a), kb = local.get(b);
      if (ka === undefined || kb === undefined) continue;
      const pa = P(ka), pb = P(kb);
      // 連線畫成柔和的弧線；同一個星系的線用那個星系的顏色，跨星系的用灰色
      const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2, bend = 0.14;
      const qx = mx - (pb.y - pa.y) * bend, qy = my + (pb.x - pa.x) * bend;
      const sa = this.series!.slot[a], sb = this.series!.slot[b];
      const l = this.svg(linkLayer, "path", { d: `M${pa.x.toFixed(1)},${pa.y.toFixed(1)} Q${qx.toFixed(1)},${qy.toFixed(1)} ${pb.x.toFixed(1)},${pb.y.toFixed(1)}`, class: sa === sb ? `gg-ch-link is-kin gg-s${sa}` : "gg-ch-link" });
      l.dataset.a = String(a); l.dataset.b = String(b);
    }
    const dotLayer = this.svg(world, "g", {});
    // 只幫連結最多的幾顆掛名字，而且彼此不重疊
    const top = new Set<number>();
    const boxes: { x: number; y: number; w: number }[] = [];
    for (const id of [...ids].sort((a, b) => g.nodes[b].degree - g.nodes[a].degree)) {
      if (top.size >= 10 || g.nodes[id].degree < 2) break;
      const p = P(local.get(id)!), w = Math.min(14, g.nodes[id].title.length) * 12 + 8;
      if (boxes.some((b) => Math.abs(b.x - p.x) < (b.w + w) / 2 && Math.abs(b.y - p.y) < 18)) continue;
      boxes.push({ x: p.x, y: p.y, w });
      top.add(id);
    }
    const labelLayer = this.svg(world, "g", {});
    ids.forEach((id, k) => {
      const p = P(k), n = g.nodes[id];
      const r = Math.min(12, 3.5 + Math.sqrt(n.degree) * 1.4);
      this.dot(dotLayer, id, p.x, p.y, r);
      const t = this.svg(labelLayer, "text", { x: p.x.toFixed(1), y: (p.y - r - 4).toFixed(1), class: "gg-ch-label", "text-anchor": "middle" });
      t.textContent = n.title.length > 14 ? n.title.slice(0, 13) + "…" : n.title;
      t.dataset.i = String(id);
      t.dataset.top = top.has(id) ? "1" : "0";
    });
    this.applyView();
    this.bindPointer(s, (e) => { const b = s.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; }, { pan: true });
  }
}
