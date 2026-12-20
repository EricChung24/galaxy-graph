// 星空畫布：畫星系、星球、星軌，處理拖曳縮放與所有動畫。
// 只用瀏覽器的 Canvas API，所以外掛和網頁示範共用同一份。
import { recentIds, timeSpan, type Graph } from "./graph.ts";
import { positionsAt, type Layout } from "./layout.ts";
import {
  type Cam, clampK, easeInOutCubic, easeOutBack, easeOutCubic, fitBounds, flyDuration, flyPath,
  screenToWorld, worldToScreen, zoomAt,
} from "./camera.ts";

export type LinkMode = "all" | "within" | "none";
export type CanvasTheme = "paper" | "night";

/** 畫布配色：紙（淺底、墨色、柔和的顏色）和夜（深底、會發光）兩套 */
interface Palette {
  paper: boolean;
  add: GlobalCompositeOperation;      // 發光效果的疊法：夜用 lighter，紙用一般疊法
  dot: (hue: number) => string;       // 很小的星球
  dust: (hue: number) => string;      // 星塵
  link: (hue: number, a: number) => string;
  cross: (a: number) => string;
  hot: (a: number) => string;
  flow: (a: number) => string;
  comet: (a: number) => [string, string];
  recent: (a: number) => [string, string];
  ring: (hue: number) => string;
  burst: (hue: number, a: number) => string;
  match: (a: number) => string;
  focus: (a: number) => string;
  hover: (hue: number, a: number) => string;
  textShadow: string;
  galName: (hue: number) => string;
  galSub: string;
  nodeName: string;
  tipBg: string; tipLine: (hue: number) => string; tipTitle: string; tipMeta: string; tipHint: string;
  mark: string;
}

const PALETTES: Record<CanvasTheme, Palette> = {
  night: {
    paper: false, add: "lighter",
    dot: (h) => `hsl(${h},75%,78%)`,
    dust: (h) => `hsl(${h + 15},85%,80%)`,
    link: (h, a) => `hsla(${h},80%,72%,${a})`,
    cross: (a) => `rgba(190,205,255,${a})`,
    hot: (a) => `rgba(255,255,255,${a})`,
    flow: (a) => `rgba(255,230,160,${a})`,
    comet: (a) => [`rgba(170,230,255,${0.55 * a})`, "rgba(120,180,255,0)"],
    recent: (a) => [`rgba(255,190,110,${a})`, "rgba(255,150,80,0)"],
    ring: (h) => `hsla(${h + 30},60%,82%,0.8)`,
    burst: (h, a) => `hsla(${h},90%,84%,${a})`,
    match: (a) => `rgba(255,214,102,${a})`,
    focus: (a) => `rgba(255,255,255,${a})`,
    hover: (h, a) => `hsla(${h},90%,84%,${a})`,
    textShadow: "rgba(4,6,20,0.75)",
    galName: (h) => `hsl(${h},90%,84%)`,
    galSub: "rgba(220,226,255,0.78)",
    nodeName: "#eef1ff",
    tipBg: "rgba(10,12,28,0.86)", tipLine: (h) => `hsla(${h},80%,70%,0.6)`, tipTitle: "#ffffff", tipMeta: "rgba(210,218,255,0.8)", tipHint: "rgba(255,214,102,0.9)",
    mark: "rgba(230,235,255,.75)",
  },
  paper: {
    paper: true, add: "source-over",
    dot: (h) => `hsl(${h},42%,52%)`,
    dust: (h) => `hsl(${h},30%,62%)`,
    link: (h, a) => `hsla(${h},35%,42%,${a * 0.9})`,
    cross: (a) => `rgba(29,29,31,${a * 0.9})`,
    hot: (a) => `rgba(29,29,31,${a * 0.85})`,
    flow: (a) => `rgba(255,255,255,${a})`,
    comet: (a) => [`rgba(29,29,31,${0.32 * a})`, "rgba(29,29,31,0)"],
    recent: (a) => [`rgba(255,149,0,${a * 0.3})`, "rgba(255,149,0,0)"],
    ring: (h) => `hsla(${h},30%,40%,0.55)`,
    burst: (h, a) => `hsla(${h},45%,45%,${a})`,
    match: (a) => `rgba(255,149,0,${a})`,
    focus: (a) => `rgba(29,29,31,${a})`,
    hover: (h, a) => `hsla(${h},40%,40%,${a})`,
    textShadow: "rgba(255,255,255,0.9)",
    galName: () => "#1d1d1f",
    galSub: "rgba(60,60,67,0.6)",
    nodeName: "#1d1d1f",
    tipBg: "rgba(255,255,255,0.96)", tipLine: () => "rgba(0,0,0,0.08)", tipTitle: "#1d1d1f", tipMeta: "rgba(60,60,67,0.7)", tipHint: "#1d1d1f",
    mark: "rgba(29,29,31,.45)",
  },
};

export interface RenderOptions {
  rotate: boolean;      // 星球公轉
  twinkle: boolean;     // 星光閃爍
  linkMode: LinkMode;
  labels: boolean;
  speed: number;        // 公轉速度倍率
  reducedMotion: boolean;
  wheelNeedsFocus: boolean; // 嵌在網頁裡時：先點一下畫布，滾輪才會縮放（不搶網頁捲動）
  comets: boolean;      // 沒有連結的筆記畫成彗星
  recentDays: number;   // 幾天內修改過的星球會發光（0 = 不發光）
  theme: CanvasTheme;   // 畫布底色：紙或夜
}

export interface RenderCallbacks {
  onOpen?: (path: string, newTab: boolean) => void;
  onFocus?: (path: string | null) => void;
  /** 對準全部星系前呼叫，讓外面更新 insets（工具列換行、圖例大小會變） */
  onMeasure?: () => void;
  /** 時間回放進行中：目前回放到的時間、已誕生幾顆、是否結束 */
  onTimeline?: (at: number, born: number, done: boolean) => void;
}

interface Star { x: number; y: number; s: number; a: number; ph: number; sp: number }
interface Meteor { x: number; y: number; vx: number; vy: number; life: number; max: number }

const now = () => performance.now();
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export function prefersReducedMotion(win: Window = window): boolean {
  return !!win.matchMedia && win.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export class GalaxyRenderer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private w = 0; private h = 0; private dpr = 1;
  private graph: Graph | null = null;
  private layout: Layout | null = null;
  private pos = new Float32Array(0);   // 軌道上的真實位置
  private draw = new Float32Array(0);  // 實際畫出的位置（含轉場）
  private spos = new Float32Array(0);  // 螢幕座標
  private srad = new Float32Array(0);  // 螢幕半徑
  private alpha = new Float32Array(0); // 進場透明度
  private recent = new Set<number>();      // 最近修改過的星球
  private timeline: { start: number; dur: number; from: number; to: number } | null = null;
  private dpos = new Float32Array(0);  // 星塵位置
  private dustFade = 1;
  private orbitT = 0;
  private trans: { from: Float32Array; start: number; dur: number } | null = null;
  private intro: { start: number; dur: number } | null = null;
  cam: Cam = { x: 0, y: 0, k: 1 };
  private camAnim: { from: Cam; start: number; dur: number; target: () => Cam; done?: () => void } | null = null;
  private zoomTarget: { k: number; sx: number; sy: number } | null = null;
  private vel = { x: 0, y: 0 };
  private hover = -1;
  private focus = -1;
  private following = false;
  private bursts: { i: number; t0: number }[] = []; // 鏡頭抵達星球時的光波
  private hoverFx = { i: -1, t0: 0 };                // 滑到星球上時的光圈淡入
  private tagShown: Set<number> | null = null; // 標籤篩選：留下來的星球
  private tagOn = false;
  private tagMix = 0;                            // 篩選淡入淡出 0..1
  private hl = 0;            // 高亮混合 0..1（動畫）
  private hlTarget = 0;
  private matches = new Set<number>();
  private ringMin = Infinity;
  private stars: Star[][] = [];
  private meteors: Meteor[] = [];
  private nextMeteor = 0;
  private sprites = new Map<string, HTMLCanvasElement>();
  private glows = new Map<number, HTMLCanvasElement>();
  private bg: HTMLCanvasElement | null = null;
  private raf = 0;
  private last = 0;
  private dirty = true;
  private pointers = new Map<number, { x: number; y: number }>();
  private down: { x: number; y: number; t: number; moved: boolean } | null = null;
  private pinch: { d: number; k: number } | null = null;
  private ro: ResizeObserver | null = null;
  private font = "system-ui, sans-serif";
  /** 被工具列、圖例蓋住的邊（像素）；「看全部」時把星系擺在剩下的空間正中央 */
  insets = { t: 0, r: 0, b: 0, l: 0 };
  private destroyed = false;
  private cost = 0;          // 最近每格的繪圖時間（毫秒），太慢時自動降低細節
  opts: RenderOptions;
  private win: Window;

  constructor(private host: HTMLElement, opts: Partial<RenderOptions> = {}, private cb: RenderCallbacks = {}) {
    this.win = host.ownerDocument.defaultView ?? window;
    const reduced = opts.reducedMotion ?? prefersReducedMotion(host.ownerDocument.defaultView ?? window);
    this.opts = {
      rotate: !reduced, twinkle: !reduced, linkMode: "all", labels: true, speed: 1, reducedMotion: reduced, wheelNeedsFocus: false,
      comets: true, recentDays: 7, theme: "paper", ...opts,
    };
    this.canvas = host.ownerDocument.createElement("canvas");
    this.canvas.className = "gg-canvas";
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute("role", "img");
    this.canvas.setAttribute("aria-label", "星系關聯圖");
    host.appendChild(this.canvas);
    this.ctx = this.canvas.getContext("2d")!;
    const ff = host.ownerDocument.defaultView?.getComputedStyle(host).fontFamily;
    if (ff) this.font = ff;
    // 網路字型載好後重畫一次，名稱才會用上介面字體
    void host.ownerDocument.fonts?.ready.then(() => this.kick());
    this.bind();
    this.resize();
    if (typeof ResizeObserver !== "undefined") {
      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(host);
    }
    this.kick();
  }

  // ---------- 資料 ----------
  setData(graph: Graph, layout: Layout, how: { intro?: boolean; keepCamera?: boolean } = {}): void {
    const intro = how.intro ?? true;
    const prevFocus = this.focus >= 0 && this.graph ? this.graph.nodes[this.focus]?.path : null;
    this.graph = graph;
    this.layout = layout;
    const n = graph.nodes.length;
    this.pos = new Float32Array(2 * n);
    this.draw = new Float32Array(2 * n);
    this.spos = new Float32Array(2 * n);
    this.srad = new Float32Array(n);
    this.alpha = new Float32Array(n).fill(1);
    this.recent = new Set(recentIds(graph, Date.now(), this.opts.recentDays));
    if (this.timeline) { this.timeline = null; this.cb.onTimeline?.(0, n, true); }
    this.hover = -1;
    this.focus = -1;
    this.bursts = [];
    this.tagShown = null; this.tagOn = false; this.tagMix = 0;
    this.following = false;
    this.trans = null;
    this.matches.clear();
    this.glows.clear();
    const degs = graph.nodes.map((d) => d.degree).sort((a, b) => b - a);
    this.ringMin = Math.max(6, degs[Math.floor(degs.length * 0.04)] ?? Infinity);
    positionsAt(layout.orbits, this.orbitT, this.pos);
    this.draw.set(this.pos);
    this.dpos = new Float32Array(2 * layout.dust.length);
    if (!how.keepCamera) {
      this.cam = this.w >= 40 && this.h >= 40 ? this.fitAll(this.w, this.h) : fitBounds(layout.bounds, 800, 600);
      this.camAnim = null;
    }
    this.intro = intro && !this.opts.reducedMotion ? { start: now(), dur: 1500 } : null;
    if (how.keepCamera && prevFocus) {
      const n = graph.nodes.find((d) => d.path === prevFocus);
      if (n) { this.focus = n.id; this.following = true; }
    }
    this.kick();
  }

  /** 換星系樣式：星球沿路徑滑到新位置 */
  setLayout(layout: Layout): void {
    if (!this.graph) return;
    const from = new Float32Array(this.draw);
    this.layout = layout;
    this.glows.clear();
    this.dpos = new Float32Array(2 * layout.dust.length);
    positionsAt(layout.orbits, this.orbitT, this.pos);
    this.trans = this.opts.reducedMotion ? null : { from, start: now(), dur: 1200 };
    if (!this.trans) this.draw.set(this.pos);
    if (this.focus < 0) this.flyTo(this.fitAll(this.w, this.h));
    this.kick();
  }

  private get pal(): Palette { return PALETTES[this.opts.theme] ?? PALETTES.paper; }

  setOptions(o: Partial<RenderOptions>): void {
    const themed = o.theme !== undefined && o.theme !== this.opts.theme;
    Object.assign(this.opts, o);
    if (themed) { this.bg = null; this.sprites.clear(); this.glows.clear(); }
    if (o.recentDays !== undefined && this.graph) this.recent = new Set(recentIds(this.graph, Date.now(), o.recentDays));
    this.kick();
  }

  /** 時間回放：照筆記建立的先後，一顆顆點亮，看星系怎麼長出來。沒有時間資料時回傳 false */
  replayTimeline(seconds = 9): boolean {
    if (!this.graph) return false;
    const span = timeSpan(this.graph);
    if (!span) return false;
    if (this.opts.reducedMotion) { this.cb.onTimeline?.(span[1], this.graph.nodes.length, true); return true; }
    this.intro = null;
    this.timeline = { start: now(), dur: seconds * 1000, from: span[0], to: span[1] };
    this.fit();
    this.kick();
    return true;
  }

  stopTimeline(): void {
    if (!this.timeline || !this.graph) return;
    this.timeline = null;
    this.alpha.fill(1);
    this.cb.onTimeline?.(0, this.graph.nodes.length, true);
    this.kick();
  }

  get replaying(): boolean { return !!this.timeline; }

  /** 匯出目前畫面（含 page-369 浮水印）成 PNG */
  snapshot(): Promise<Blob | null> {
    this.render(now());
    const doc = this.host.ownerDocument;
    const c = doc.createElement("canvas");
    c.width = this.canvas.width; c.height = this.canvas.height;
    const x = c.getContext("2d")!;
    x.drawImage(this.canvas, 0, 0);
    const d = this.dpr;
    x.font = `${15 * d}px ${this.font}`;
    x.textAlign = "right"; x.textBaseline = "bottom";
    x.fillStyle = this.pal.mark;
    const day = new Date().toLocaleDateString("zh-TW");
    x.fillText(`Galaxy Graph · page-369 · ${day}`, c.width - 14 * d, c.height - 12 * d);
    return new Promise((res) => c.toBlob((b) => res(b), "image/png"));
  }

  setSearch(q: string): number {
    this.matches.clear();
    const s = q.trim().toLowerCase();
    if (s && this.graph) {
      this.graph.nodes.forEach((n) => {
        if (n.title.toLowerCase().includes(s) || n.path.toLowerCase().includes(s)) this.matches.add(n.id);
      });
    }
    this.kick();
    return this.matches.size;
  }

  /** 標籤篩選：只亮出有這個標籤（含子標籤）的星球；傳 null 取消。回傳符合幾顆 */
  setTagFilter(tag: string | null): number {
    const g = this.graph;
    if (!tag || !g) { this.tagOn = false; this.kick(); return 0; }
    const t = tag.toLowerCase();
    const set = new Set<number>();
    g.nodes.forEach((n) => { if (n.tags.some((x) => { const v = x.toLowerCase(); return v === t || v.startsWith(t + "/"); })) set.add(n.id); });
    this.tagShown = set;
    this.tagOn = true;
    this.kick();
    return set.size;
  }

  /** 隨機挑一顆星球飛過去；比較久沒改的筆記機會比較大，舊筆記才會被想起來 */
  wander(): string | null {
    const g = this.graph;
    if (!g || !g.nodes.length) return null;
    const nowMs = Date.now();
    const pool = this.tagOn && this.tagShown?.size ? [...this.tagShown] : g.nodes.map((n) => n.id);
    const weights = pool.map((i) => { const m = g.nodes[i].mtime; return m ? 1 + Math.min(12, (nowMs - m) / 2_592_000_000) : 1; });
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    let pick = pool[0];
    for (let k = 0; k < pool.length; k++) { r -= weights[k]; if (r <= 0) { pick = pool[k]; break; } }
    if (pick === this.focus && pool.length > 1) pick = pool[(pool.indexOf(pick) + 1) % pool.length];
    this.focusNode(pick);
    return g.nodes[pick].title;
  }

  firstMatch(): number {
    let best = -1;
    for (const m of this.matches) if (best < 0 || this.graph!.nodes[m].degree > this.graph!.nodes[best].degree) best = m;
    return best;
  }

  // ---------- 鏡頭 ----------
  flyTo(target: Cam | (() => Cam), done?: () => void): void {
    const fn = typeof target === "function" ? target : () => target;
    const dur = flyDuration(this.cam, fn(), this.opts.reducedMotion);
    if (dur <= 0) { this.cam = fn(); done?.(); this.kick(); return; }
    this.camAnim = { from: { ...this.cam }, start: now(), dur, target: fn, done };
    this.zoomTarget = null;
    this.vel = { x: 0, y: 0 };
    this.kick();
  }

  fit(): void {
    this.setFocus(-1);
    if (this.layout) this.flyTo(this.fitAll(this.w, this.h));
  }

  /** 對準全部星系，避開工具列和圖例；底下多留一點給星系名字 */
  private fitAll(w: number, h: number): Cam {
    this.cb.onMeasure?.();
    const b = this.layout!.bounds;
    const { t, r, l } = this.insets;
    const bot = this.insets.b + 34;
    const fw = Math.max(80, w - l - r), fh = Math.max(80, h - t - bot);
    const c = fitBounds(b, fw, fh);
    return { k: c.k, x: c.x - (l - r) / 2 / c.k, y: c.y - (t - bot) / 2 / c.k };
  }

  flyToGalaxy(i: number): void {
    const g = this.layout?.galaxies[i];
    if (!g) return;
    this.setFocus(-1);
    this.flyTo(fitBounds({ minX: g.x - g.R, minY: g.y - g.R, maxX: g.x + g.R, maxY: g.y + g.R }, this.w, this.h, 0.8));
  }

  focusPath(path: string): boolean {
    const n = this.graph?.nodes.find((d) => d.path === path);
    if (!n) return false;
    this.focusNode(n.id);
    return true;
  }

  focusNode(i: number): void {
    if (!this.graph || i < 0) return;
    this.setFocus(i);
    const targetK = clampK(Math.max(this.cam.k, Math.min(3, 26 / (this.layout!.orbits[i]?.size ?? 6))));
    this.following = false;
    this.flyTo(() => ({ x: this.pos[2 * i], y: this.pos[2 * i + 1], k: targetK }), () => {
      this.following = true;
      // 抵達時從星球放出兩圈光波，告訴你「就是這顆」
      if (!this.opts.reducedMotion && this.focus === i) { this.bursts.push({ i, t0: now() }); this.kick(); }
    });
  }

  /** 取消目前選取的星球（資訊卡的關閉鈕用） */
  clearFocus(): void {
    this.setFocus(-1);
  }

  private setFocus(i: number): void {
    if (this.focus === i) return;
    this.focus = i;
    if (i < 0) this.following = false;
    this.cb.onFocus?.(i >= 0 && this.graph ? this.graph.nodes[i].path : null);
    this.kick();
  }

  // ---------- 生命週期 ----------
  resize(): void {
    const r = this.host.getBoundingClientRect();
    const dpr = Math.min(2, (this.host.ownerDocument.defaultView ?? window).devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    // 分頁還沒顯示時寬高是 0；等到第一次拿到真正的大小再把鏡頭對準全部星系
    const first = this.w < 40 || this.h < 40;
    this.w = w; this.h = h; this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + "px";
    this.canvas.style.height = h + "px";
    this.makeStars();
    this.bg = null;
    if (first && w >= 40 && h >= 40 && this.layout && this.focus < 0) { this.cam = this.fitAll(w, h); this.camAnim = null; }
    this.kick();
  }

  destroy(): void {
    this.destroyed = true;
    this.win.cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    this.canvas.remove();
  }

  private paused = false;
  /** 換成圖表檢視時暫停星空，不在背後白白耗電 */
  setPaused(on: boolean): void {
    this.paused = on;
    if (on) { this.win.cancelAnimationFrame(this.raf); this.raf = 0; } else this.kick();
  }

  /** 要求下一格畫面；沒有東西在動時會自己停下來省電 */
  kick(): void {
    this.dirty = true;
    if (this.raf || this.destroyed || this.paused) return;
    this.last = now();
    this.raf = this.win.requestAnimationFrame(this.frame);
  }

  private animating(): boolean {
    return (
      (this.opts.rotate && !this.opts.reducedMotion) || (this.opts.twinkle && !this.opts.reducedMotion) ||
      !!this.trans || !!this.intro || !!this.timeline || !!this.camAnim || !!this.zoomTarget ||
      Math.abs(this.hl - this.hlTarget) > 0.01 || Math.abs(this.tagMix - (this.tagOn ? 1 : 0)) > 0.01 || Math.hypot(this.vel.x, this.vel.y) > 0.01 ||
      this.meteors.length > 0 || this.bursts.length > 0 || (this.hoverFx.i >= 0 && now() - this.hoverFx.t0 < 320) || this.following || (this.focus >= 0 && !this.opts.reducedMotion) ||
      (this.matches.size > 0 && !this.opts.reducedMotion)
    );
  }

  private frame = (): void => {
    this.raf = 0;
    if (this.destroyed || this.paused) return;
    const t = now();
    const dt = Math.min(0.1, (t - this.last) / 1000);
    this.last = t;
    this.step(t, dt);
    const r0 = performance.now();
    this.render(t);
    this.cost = this.cost * 0.9 + (performance.now() - r0) * 0.1;
    this.dirty = false;
    if (this.animating() || this.dirty) this.raf = this.win.requestAnimationFrame(this.frame);
  };

  // ---------- 每一格的更新 ----------
  private step(t: number, dt: number): void {
    const reduced = this.opts.reducedMotion;
    if (this.opts.rotate && !reduced) this.orbitT += dt * this.opts.speed;
    if (this.layout) {
      positionsAt(this.layout.orbits, this.orbitT, this.pos);
      positionsAt(this.layout.dust, this.orbitT, this.dpos);
    }
    this.dustFade = this.trans ? clamp01(((now() - this.trans.start) / this.trans.dur - 0.35) / 0.65) : 1;

    // 樣式轉場：每顆星球稍微錯開出發，看起來像流動
    if (this.trans) {
      const p = (t - this.trans.start) / this.trans.dur;
      const n = this.pos.length / 2;
      for (let i = 0; i < n; i++) {
        const stagger = ((i * 0.618) % 1) * 0.3;
        const e = easeInOutCubic(clamp01((p - stagger) / 0.7));
        const fx = this.trans.from[2 * i], fy = this.trans.from[2 * i + 1];
        const tx = this.pos[2 * i], ty = this.pos[2 * i + 1];
        if (Number.isNaN(fx)) { this.draw[2 * i] = tx; this.draw[2 * i + 1] = ty; continue; }
        // 走一點弧線，不是直線
        const mx = (fx + tx) / 2 - (ty - fy) * 0.15, my = (fy + ty) / 2 + (tx - fx) * 0.15;
        const u = 1 - e;
        this.draw[2 * i] = u * u * fx + 2 * u * e * mx + e * e * tx;
        this.draw[2 * i + 1] = u * u * fy + 2 * u * e * my + e * e * ty;
      }
      if (p >= 1) this.trans = null;
    } else {
      this.draw.set(this.pos);
    }

    // 進場：星球從星系中心爆開
    if (this.intro && this.layout) {
      const p = (t - this.intro.start) / this.intro.dur;
      const n = this.pos.length / 2;
      for (let i = 0; i < n; i++) {
        const o = this.layout.orbits[i];
        if (!o) continue;
        const delay = Math.min(0.45, (o.r + o.coreR) / 900);
        const q = clamp01((p - delay) / 0.55);
        const e = easeOutBack(q);
        this.draw[2 * i] = o.gx + (this.draw[2 * i] - o.gx) * e;
        this.draw[2 * i + 1] = o.gy + (this.draw[2 * i + 1] - o.gy) * e;
        this.alpha[i] = easeOutCubic(q);
      }
      if (p >= 1) { this.intro = null; this.alpha.fill(1); }
    }

    // 時間回放：還沒誕生的星球先藏起來，誕生時淡入並彈一下
    if (this.timeline && this.graph) {
      const tl = this.timeline;
      const p = clamp01((t - tl.start) / tl.dur);
      const at = tl.from + (tl.to - tl.from) * easeInOutCubic(p);
      const fade = (tl.to - tl.from) * 0.035 || 1;
      let born = 0;
      const nodes = this.graph.nodes;
      for (let i = 0; i < nodes.length; i++) {
        const c = nodes[i].ctime;
        const q = !c ? 1 : clamp01((at - c) / fade);
        this.alpha[i] = q;
        if (q > 0) born++;
        if (q > 0 && q < 1) {
          const o = this.layout?.orbits[i];
          if (o) {
            const e = easeOutBack(q);
            this.draw[2 * i] = o.gx + (this.draw[2 * i] - o.gx) * (0.6 + 0.4 * e);
            this.draw[2 * i + 1] = o.gy + (this.draw[2 * i + 1] - o.gy) * (0.6 + 0.4 * e);
          }
        }
      }
      if (p >= 1) { this.timeline = null; this.alpha.fill(1); }
      this.cb.onTimeline?.(at, p >= 1 ? nodes.length : born, p >= 1);
    }

    // 鏡頭
    if (this.camAnim) {
      const a = this.camAnim;
      const p = (t - a.start) / a.dur;
      const path = flyPath(a.from, a.target(), this.w, this.h);
      this.cam = path(Math.min(1, p));
      if (p >= 1) { this.camAnim = null; a.done?.(); }
    } else if (this.following && this.focus >= 0) {
      const tx = this.draw[2 * this.focus], ty = this.draw[2 * this.focus + 1];
      const f = reduced ? 1 : 1 - Math.pow(0.001, dt);
      this.cam = { ...this.cam, x: this.cam.x + (tx - this.cam.x) * f, y: this.cam.y + (ty - this.cam.y) * f };
    }
    if (this.zoomTarget) {
      const z = this.zoomTarget;
      const f = reduced ? 1 : 1 - Math.pow(0.0005, dt);
      const k = Math.exp(Math.log(this.cam.k) + (Math.log(z.k) - Math.log(this.cam.k)) * f);
      this.cam = zoomAt(this.cam, this.w, this.h, z.sx, z.sy, k);
      if (Math.abs(Math.log(k / z.k)) < 0.002) this.zoomTarget = null;
    }
    if (!this.down && Math.hypot(this.vel.x, this.vel.y) > 0.01) {
      this.cam = { ...this.cam, x: this.cam.x - (this.vel.x * dt) / this.cam.k, y: this.cam.y - (this.vel.y * dt) / this.cam.k };
      const decay = Math.pow(0.02, dt);
      this.vel.x *= decay; this.vel.y *= decay;
      if (Math.hypot(this.vel.x, this.vel.y) < 5) this.vel = { x: 0, y: 0 };
    }

    // 高亮淡入淡出
    this.hlTarget = this.hover >= 0 || this.focus >= 0 ? 1 : 0;
    const hf = reduced ? 1 : 1 - Math.pow(0.0001, dt);
    this.hl += (this.hlTarget - this.hl) * hf;
    const tagTarget = this.tagOn ? 1 : 0;
    this.tagMix += (tagTarget - this.tagMix) * (reduced ? 1 : 1 - Math.pow(0.002, dt));
    if (!this.tagOn && this.tagMix < 0.01) { this.tagMix = 0; this.tagShown = null; }

    // 流星
    if (!reduced && this.opts.twinkle) {
      if (t > this.nextMeteor) {
        if (this.nextMeteor) {
          const fromLeft = Math.random() < 0.5;
          const sp = 700 + Math.random() * 500;
          const ang = (fromLeft ? 0.35 : Math.PI - 0.35) + (Math.random() - 0.5) * 0.3;
          this.meteors.push({
            x: fromLeft ? Math.random() * this.w * 0.5 : this.w * (0.5 + Math.random() * 0.5),
            y: Math.random() * this.h * 0.4, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0, max: 0.9,
          });
        }
        this.nextMeteor = t + 6000 + Math.random() * 9000;
      }
      for (const m of this.meteors) { m.x += m.vx * dt; m.y += m.vy * dt; m.life += dt; }
      this.meteors = this.meteors.filter((m) => m.life < m.max);
    } else this.meteors = [];
  }

  // ---------- 繪圖 ----------
  private render(t: number): void {
    const { ctx, w, h, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    this.drawBackground();
    this.drawStars(t);
    if (!this.pal.paper) for (const m of this.meteors) {
      const a = Math.sin((m.life / m.max) * Math.PI);
      const g = ctx.createLinearGradient(m.x, m.y, m.x - m.vx * 0.12, m.y - m.vy * 0.12);
      g.addColorStop(0, `rgba(255,255,255,${0.9 * a})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.strokeStyle = g; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(m.x - m.vx * 0.12, m.y - m.vy * 0.12); ctx.stroke();
    }
    const g = this.graph, L = this.layout;
    if (!g || !L) return;
    const cam = this.cam, k = cam.k;
    const n = g.nodes.length;
    for (let i = 0; i < n; i++) {
      const x = this.draw[2 * i], y = this.draw[2 * i + 1];
      this.spos[2 * i] = (x - cam.x) * k + w / 2;
      this.spos[2 * i + 1] = (y - cam.y) * k + h / 2;
      this.srad[i] = Math.max(1.1, (L.orbits[i]?.size ?? 4) * k);
    }

    // 星系光暈
    const P = this.pal;
    ctx.globalCompositeOperation = P.add;
    L.galaxies.forEach((gal, gi) => {
      const [sx, sy] = worldToScreen(cam, w, h, gal.x, gal.y);
      const r = gal.R * k * 1.35;
      if (sx + r < 0 || sx - r > w || sy + r < 0 || sy - r > h) return;
      const intro = this.intro ? clamp01((t - this.intro.start) / 900) : 1;
      ctx.globalAlpha = (P.paper ? 0.9 : 0.55) * intro * (1 - this.hl * 0.45);
      ctx.drawImage(this.glow(gi, gal.hue, gal.style), sx - r, sy - r, r * 2, r * 2);
    });
    ctx.globalAlpha = 1;

    // 太慢時：鏡頭移動中先不畫星軌、星塵減半，停下來再補回
    const heavy = this.cost > 22;
    const moving = !!this.camAnim || !!this.zoomTarget || !!this.down?.moved || Math.hypot(this.vel.x, this.vel.y) > 1;
    // 星塵：決定星系的形狀（螺旋臂、光環、星雲團…）
    this.drawDust(L, t, heavy ? 2 : 1);

    // 星軌（連結）
    const focusSet = this.neighborSet();
    if (this.opts.linkMode !== "none" && !(heavy && moving)) this.drawLinks(g, L, focusSet, t);

    // 沒有連結的筆記：流浪彗星，尾巴背向星系中心（像真的彗星背向太陽）
    if (this.opts.comets) this.drawComets(g, L, t);

    // 星球
    ctx.globalCompositeOperation = "source-over";
    const dimmed = 1 - 0.8 * this.hl;
    for (let i = 0; i < n; i++) {
      const sx = this.spos[2 * i], sy = this.spos[2 * i + 1], r = this.srad[i];
      if (Number.isNaN(sx) || sx + r * 3 < 0 || sx - r * 3 > w || sy + r * 3 < 0 || sy - r * 3 > h) continue;
      const lit = !focusSet || focusSet.has(i) || this.matches.has(i);
      let a = this.alpha[i] * (lit ? 1 : dimmed);
      if (this.tagShown && !this.tagShown.has(i)) a *= 1 - 0.88 * this.tagMix;
      if (a <= 0.01) continue;
      const hue = L.galaxies[g.nodes[i].group]?.hue ?? 210;
      if (r < (heavy ? 2.6 : 1.8)) {
        const tw = this.opts.twinkle && !this.opts.reducedMotion ? 0.75 + 0.25 * Math.sin(t / 420 + i * 1.7) : 1;
        ctx.globalAlpha = a * tw;
        ctx.fillStyle = P.dot(hue);
        ctx.fillRect(sx - r, sy - r, r * 2, r * 2);
        continue;
      }
      ctx.globalAlpha = a;
      const variant = g.nodes[i].id % 3;
      const spr = this.sprite(hue + (variant - 1) * 9, r);
      const sr = r * 2.6; // 精靈圖含光暈
      ctx.drawImage(spr, sx - sr, sy - sr, sr * 2, sr * 2);
      if (g.nodes[i].degree >= this.ringMin && r > 3) this.drawRing(sx, sy, r, hue, a, i);
    }
    ctx.globalAlpha = 1;

    // 最近修改過的星球：暖色光暈呼吸
    if (this.recent.size) this.drawRecent(t);

    // 搜尋結果、焦點的脈衝光圈
    const pulse = this.opts.reducedMotion ? 0.5 : (Math.sin(t / 420) + 1) / 2;
    ctx.lineWidth = 1.5;
    for (const m of this.matches) this.halo(m, P.match(0.5 + 0.4 * pulse), 6 + pulse * 5);
    if (this.focus >= 0) this.halo(this.focus, P.focus(0.45 + 0.3 * pulse), 7 + pulse * 4);
    this.drawBursts(t, L, g);
    // 滑到星球上：細光圈在 0.2 秒內淡入、從外往內收
    if (this.hover >= 0 && this.hover !== this.focus) {
      if (this.hoverFx.i !== this.hover) this.hoverFx = { i: this.hover, t0: t };
      const q = this.opts.reducedMotion ? 1 : easeOutCubic(clamp01((t - this.hoverFx.t0) / 280));
      const hue = L.galaxies[g.nodes[this.hover].group]?.hue ?? 210;
      this.halo(this.hover, P.hover(hue, 0.6 * q), 5 + (1 - q) * 7);
    } else this.hoverFx.i = -1;

    if (this.opts.labels) this.drawLabels(g, L, focusSet);
    if (this.hover >= 0) this.drawTooltip(g, this.hover);
  }

  private drawDust(L: Layout, t: number, every = 1): void {
    const { ctx, w, h } = this;
    const cam = this.cam, k = cam.k;
    const intro = this.intro ? clamp01((t - this.intro.start) / 1200) : 1;
    const base = 1 * intro * this.dustFade * (1 - this.hl * 0.6);
    if (base < 0.02) return;
    const tw = this.opts.twinkle && !this.opts.reducedMotion;
    const s0 = Math.max(0.9, Math.min(2.6, 1.3 * Math.sqrt(k)));
    for (let grp = 0; grp < 3; grp++) {
      ctx.globalAlpha = base * (this.pal.paper ? 0.55 : 1) * (tw ? 0.55 + 0.3 * Math.sin(t / 700 + grp * 2.1) : 0.7);
      let lastHue = -1;
      for (let i = grp * every; i < L.dust.length; i += 3 * every) {
        const x = (this.dpos[2 * i] - cam.x) * k + w / 2, y = (this.dpos[2 * i + 1] - cam.y) * k + h / 2;
        if (x < -4 || x > w + 4 || y < -4 || y > h + 4) continue;
        const hue = L.galaxies[L.dustGalaxy[i]].hue;
        if (hue !== lastHue) { ctx.fillStyle = this.pal.dust(hue); lastHue = hue; }
        const s = s0 * L.dust[i].size;
        ctx.fillRect(x - s / 2, y - s / 2, s, s);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  private neighborSet(): Set<number> | null {
    const g = this.graph;
    const c = this.hover >= 0 ? this.hover : this.focus;
    if (!g || c < 0 || this.hl < 0.02) return null;
    const s = new Set<number>([c]);
    for (const v of g.adj[c]) s.add(v);
    if (this.focus >= 0 && c !== this.focus) { s.add(this.focus); for (const v of g.adj[this.focus]) s.add(v); }
    return s;
  }

  private drawLinks(g: Graph, L: Layout, hot: Set<number> | null, t: number): void {
    const { ctx, w, h } = this;
    const k = this.cam.k;
    const within = this.opts.linkMode === "within";
    const byGal: number[][] = L.galaxies.map(() => []);
    const cross: number[] = [];
    const hotLinks: number[] = [];
    for (let li = 0; li < g.links.length; li++) {
      const [a, b] = g.links[li];
      const ax = this.spos[2 * a], ay = this.spos[2 * a + 1], bx = this.spos[2 * b], by = this.spos[2 * b + 1];
      if ((ax < 0 && bx < 0) || (ax > w && bx > w) || (ay < 0 && by < 0) || (ay > h && by > h)) continue;
      if (Number.isNaN(ax) || Number.isNaN(bx)) continue;
      if (this.alpha[a] < 0.05 || this.alpha[b] < 0.05) continue;
      if (hot && hot.has(a) && hot.has(b) && (a === this.hover || b === this.hover || a === this.focus || b === this.focus)) {
        hotLinks.push(li); continue;
      }
      const ga = g.nodes[a].group, gb = g.nodes[b].group;
      if (ga === gb) byGal[ga].push(li);
      else if (!within) cross.push(li);
    }
    const lw = Math.max(0.4, Math.min(1.4, 0.6 * Math.sqrt(k)));
    const busy = g.links.length > 3000;
    ctx.lineWidth = lw;
    const dim = 1 - 0.75 * this.hl;
    const seg = (li: number) => {
      const [a, b] = g.links[li];
      ctx.moveTo(this.spos[2 * a], this.spos[2 * a + 1]);
      ctx.lineTo(this.spos[2 * b], this.spos[2 * b + 1]);
    };
    const intro = this.intro ? clamp01((t - this.intro.start - 500) / 900) : 1;
    const P = this.pal;
    byGal.forEach((list, gi) => {
      if (!list.length) return;
      ctx.strokeStyle = P.link(L.galaxies[gi].hue, (busy ? 0.14 : 0.22) * dim * intro);
      ctx.beginPath(); list.forEach(seg); ctx.stroke();
    });
    // 很忙的大圖：跨星系的星軌只是淡淡一層霧，太慢時先省掉
    if (cross.length && !(busy && this.cost > 22 && !hot)) {
      ctx.strokeStyle = P.cross(0.065 * dim * intro);
      ctx.beginPath(); cross.forEach(seg); ctx.stroke();
    }
    if (hotLinks.length) {
      // 焦點星球的星軌：亮起來，光點沿線流動
      ctx.globalCompositeOperation = P.add;
      ctx.strokeStyle = P.hot(0.75 * this.hl);
      ctx.lineWidth = lw * 1.6;
      ctx.beginPath(); hotLinks.forEach(seg); ctx.stroke();
      if (!this.opts.reducedMotion) {
        ctx.setLineDash([3, 14]);
        ctx.lineDashOffset = -t / 30;
        ctx.strokeStyle = P.flow(0.9 * this.hl);
        ctx.lineWidth = lw * 2.6;
        ctx.beginPath(); hotLinks.forEach(seg); ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.globalCompositeOperation = "source-over";
  }

  private drawComets(g: Graph, L: Layout, t: number): void {
    const { ctx, w, h } = this;
    const P = this.pal;
    ctx.globalCompositeOperation = P.add;
    for (let i = 0; i < g.nodes.length; i++) {
      if (g.nodes[i].degree !== 0) continue;
      const sx = this.spos[2 * i], sy = this.spos[2 * i + 1];
      if (Number.isNaN(sx) || sx < -80 || sx > w + 80 || sy < -80 || sy > h + 80) continue;
      const a = this.alpha[i];
      if (a < 0.05) continue;
      const gal = L.galaxies[g.nodes[i].group];
      if (!gal) continue;
      const [cx, cy] = worldToScreen(this.cam, w, h, gal.x, gal.y);
      let dx = sx - cx, dy = sy - cy;
      const d = Math.hypot(dx, dy) || 1;
      dx /= d; dy /= d;
      const r = this.srad[i];
      const wob = this.opts.reducedMotion ? 0 : Math.sin(t / 700 + i) * 0.12;
      const len = (r * 7 + 14) * (1 + wob);
      const ex = sx + (dx - dy * wob) * len, ey = sy + (dy + dx * wob) * len;
      const gr = ctx.createLinearGradient(sx, sy, ex, ey);
      const [c0, c1] = P.comet(a);
      gr.addColorStop(0, c0);
      gr.addColorStop(1, c1);
      ctx.strokeStyle = gr;
      ctx.lineCap = "round";
      ctx.lineWidth = Math.max(1.5, r * 1.3);
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.lineWidth = Math.max(0.8, r * 0.5);
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + (ex - sx) * 1.25, sy + (ey - sy) * 1.25); ctx.stroke();
    }
    ctx.lineCap = "butt";
    ctx.globalCompositeOperation = "source-over";
  }

  private drawRecent(t: number): void {
    const { ctx, w, h } = this;
    const still = this.opts.reducedMotion || !(this.opts.rotate || this.opts.twinkle);
    const P = this.pal;
    ctx.globalCompositeOperation = P.add;
    for (const i of this.recent) {
      const sx = this.spos[2 * i], sy = this.spos[2 * i + 1];
      if (Number.isNaN(sx) || sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) continue;
      const a = this.alpha[i];
      if (a < 0.05) continue;
      const p = still ? 0.6 : (Math.sin(t / 520 + i * 0.9) + 1) / 2;
      const r = this.srad[i] * (1.9 + 0.7 * p) + 3;
      const gr = ctx.createRadialGradient(sx, sy, this.srad[i] * 0.6, sx, sy, r);
      const [r0, r1] = P.recent((0.35 + 0.3 * p) * a);
      gr.addColorStop(0, r0);
      gr.addColorStop(1, r1);
      ctx.fillStyle = gr;
      ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";
  }

  private drawRing(sx: number, sy: number, r: number, hue: number, a: number, i: number): void {
    const ctx = this.ctx;
    const tilt = 0.35 + ((i * 0.37) % 0.4);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(-0.4 + ((i * 0.53) % 0.8));
    ctx.globalAlpha = a * 0.7;
    ctx.strokeStyle = this.pal.ring(hue);
    ctx.lineWidth = Math.max(1, r * 0.18);
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.85, r * 1.85 * tilt, 0, Math.PI * 0.05, Math.PI * 0.95, true);
    ctx.stroke();
    ctx.restore();
  }

  /** 抵達光波：一圈柔光從星球慢慢擴散、淡掉，後面跟一圈更淡的，1.1 秒結束 */
  private drawBursts(t: number, L: Layout, g: Graph): void {
    if (!this.bursts.length) return;
    const ctx = this.ctx;
    this.bursts = this.bursts.filter((b) => t - b.t0 < 1100);
    for (const b of this.bursts) {
      const sx = this.spos[2 * b.i], sy = this.spos[2 * b.i + 1];
      if (Number.isNaN(sx) || !g.nodes[b.i]) continue;
      const hue = L.galaxies[g.nodes[b.i].group]?.hue ?? 210;
      const r0 = this.srad[b.i] + 4;
      for (const [delay, strength] of [[0, 0.6], [220, 0.3]] as const) {
        const p = clamp01((t - b.t0 - delay) / 880);
        if (p <= 0 || p >= 1) continue;
        const e = easeOutCubic(p);
        const fade = (1 - p) * (1 - p);
        ctx.lineWidth = 1.4 * (1 - e) + 0.4;
        ctx.strokeStyle = this.pal.burst(hue, strength * fade);
        ctx.beginPath();
        ctx.arc(sx, sy, r0 + e * 36, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.lineWidth = 1.5;
  }

  private halo(i: number, color: string, extra: number): void {
    const sx = this.spos[2 * i], sy = this.spos[2 * i + 1];
    if (Number.isNaN(sx)) return;
    const ctx = this.ctx;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(sx, sy, this.srad[i] + extra, 0, Math.PI * 2);
    ctx.stroke();
  }

  private drawLabels(g: Graph, L: Layout, hot: Set<number> | null): void {
    const { ctx, w, h } = this;
    const k = this.cam.k;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    // 已經畫上去的文字範圍，後面的文字碰到就讓開，名字才不會疊成一團
    const boxes: number[] = [];
    const hits = (x0: number, y0: number, x1: number, y1: number) => {
      for (let j = 0; j < boxes.length; j += 4)
        if (x0 < boxes[j + 2] && x1 > boxes[j] && y0 < boxes[j + 3] && y1 > boxes[j + 1]) return true;
      return false;
    };
    const P = this.pal;
    const shadowText = (text: string, x: number, y: number, fill: string) => {
      ctx.fillStyle = P.textShadow;
      if (P.paper) { ctx.lineWidth = 3; ctx.strokeStyle = P.textShadow; ctx.lineJoin = "round"; ctx.strokeText(text, x, y); }
      else ctx.fillText(text, x + 1, y + 1);
      ctx.fillStyle = fill;
      ctx.fillText(text, x, y);
    };
    // 星系名：比星球名優先
    L.galaxies.forEach((gal, gi) => {
      const sr = gal.R * k;
      if (sr < 16 || sr > Math.max(w, h) * 1.4) return;
      const [sx, sy] = worldToScreen(this.cam, w, h, gal.x, gal.y);
      const fade = sr < 24 ? (sr - 16) / 8 : 0.62 + 0.38 * clamp01((sr - 24) / 50);
      const a = fade * (1 - this.hl * 0.6) * (this.intro ? 0 : 1);
      if (a < 0.02) return;
      const size = Math.round(Math.min(22, 12 + sr / 40));
      const name = g.galaxies[gi].name;
      const sub = `${g.galaxies[gi].nodes.length} 顆星球`;
      ctx.font = `600 ${size}px ${this.font}`;
      const tw = Math.max(ctx.measureText(name).width, 60);
      let y = sy + sr * 0.98 + 6;
      // 碰到別的名字就往下挪一點，最多挪三次
      for (let t = 0; t < 3 && hits(sx - tw / 2, y, sx + tw / 2, y + size + 16); t++) y += size + 8;
      if (y < -40 || y > h + 10 || sx < -tw || sx > w + tw) return;
      boxes.push(sx - tw / 2 - 4, y - 2, sx + tw / 2 + 4, y + size + 17);
      ctx.globalAlpha = a;
      shadowText(name, sx, y, P.galName(gal.hue));
      ctx.font = `400 11px ${this.font}`;
      ctx.globalAlpha = a * 0.85;
      shadowText(sub, sx, y + size + 3, P.galSub);
    });
    // 星球名：放大到夠大、或被高亮時才出現；重要的（被選、被搜到）先畫
    ctx.font = `500 12px ${this.font}`;
    const order: number[] = [];
    if (this.focus >= 0) order.push(this.focus);
    this.matches.forEach((i) => { if (i !== this.focus) order.push(i); });
    const rest: number[] = [];
    for (let i = 0; i < g.nodes.length; i++) {
      if (i === this.focus || this.matches.has(i)) continue;
      const r = this.srad[i];
      const tagged = !!this.tagShown && this.tagMix > 0.5;
      if (tagged && !this.tagShown!.has(i)) continue;
      if (r > 7 || (hot && hot.has(i) && this.hl > 0.3) || (tagged && r > 3)) rest.push(i);
    }
    rest.sort((a, b) => this.srad[b] - this.srad[a]);
    let drawn = 0;
    for (const i of order.concat(rest)) {
      if (drawn >= 160) break;
      if (i === this.hover) continue;
      const r = this.srad[i];
      const sx = this.spos[2 * i], sy = this.spos[2 * i + 1];
      if (sx < -50 || sx > w + 50 || sy < -20 || sy > h + 20 || Number.isNaN(sx)) continue;
      const text = g.nodes[i].title;
      const tw = ctx.measureText(text).width;
      const y = sy + r + (i === this.focus ? 14 : 4); // 被選的星球外面有一圈光環，名字放低一點
      if (hits(sx - tw / 2, y, sx + tw / 2, y + 14)) continue;
      boxes.push(sx - tw / 2 - 3, y - 1, sx + tw / 2 + 3, y + 15);
      ctx.globalAlpha = this.alpha[i] * (hot && !hot.has(i) ? 0.3 : clamp01((r - 5) / 6) * 0.5 + 0.5);
      shadowText(text, sx, y, P.nodeName);
      drawn++;
    }
    ctx.globalAlpha = 1;
  }

  private drawTooltip(g: Graph, i: number): void {
    const { ctx } = this;
    const n = g.nodes[i];
    const sx = this.spos[2 * i], sy = this.spos[2 * i + 1];
    const lines = [
      n.title,
      `${g.galaxies[n.group]?.name ?? ""}・${n.degree} 條星軌`,
      i === this.focus ? "再點一下開啟筆記" : "點一下飛過去",
    ];
    ctx.font = `600 13px ${this.font}`;
    const w1 = ctx.measureText(lines[0]).width;
    ctx.font = `400 11.5px ${this.font}`;
    const bw = Math.max(w1, ctx.measureText(lines[1]).width, ctx.measureText(lines[2]).width) + 22;
    const bh = 62;
    let x = sx + this.srad[i] + 12, y = sy - bh / 2;
    if (x + bw > this.w - 6) x = sx - this.srad[i] - 12 - bw;
    y = Math.max(6, Math.min(this.h - bh - 6, y));
    ctx.globalAlpha = Math.min(1, this.hl * 1.4);
    const P = this.pal;
    ctx.fillStyle = P.tipBg;
    ctx.strokeStyle = P.tipLine(this.layout!.galaxies[n.group]?.hue ?? 210);
    ctx.lineWidth = 1;
    ctx.beginPath();
    roundRect(ctx, x, y, bw, bh, P.paper ? 12 : 8);
    if (P.paper) { ctx.save(); ctx.shadowColor = "rgba(0,0,0,0.12)"; ctx.shadowBlur = 18; ctx.shadowOffsetY = 4; ctx.fill(); ctx.restore(); } else ctx.fill();
    ctx.stroke();
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.font = `600 13px ${this.font}`;
    ctx.fillStyle = P.tipTitle;
    ctx.fillText(lines[0], x + 11, y + 9);
    ctx.font = `400 11.5px ${this.font}`;
    ctx.fillStyle = P.tipMeta;
    ctx.fillText(lines[1], x + 11, y + 28);
    ctx.fillStyle = P.tipHint;
    ctx.fillText(lines[2], x + 11, y + 44);
    ctx.globalAlpha = 1;
  }

  private drawBackground(): void {
    const { ctx, w, h } = this;
    if (!this.bg) {
      const c = this.host.ownerDocument.createElement("canvas");
      // 底紙用畫面原本的大小畫，星圖的細線才不會糊掉（只畫一次，存起來重用）
      const d = this.dpr;
      c.width = Math.max(1, Math.round(w * d)); c.height = Math.max(1, Math.round(h * d));
      const x = c.getContext("2d")!;
      x.scale(d, d);
      const cw = w, ch = h;
      if (this.pal.paper) {
        // 紙：近白的底，加一層極淡的點格，像筆記本內頁
        x.fillStyle = "#fbfbfd";
        x.fillRect(0, 0, cw, ch);
        // 幾團很淡的彩色光，浮在上面的玻璃面板才模糊得出顏色
        const glowAt = (gx: number, gy: number, r: number, rgb: string, a: number) => {
          const gr = x.createRadialGradient(gx, gy, 0, gx, gy, r);
          gr.addColorStop(0, `rgba(${rgb},${a})`); gr.addColorStop(1, `rgba(${rgb},0)`);
          x.fillStyle = gr; x.fillRect(0, 0, cw, ch);
        };
        const R = Math.max(cw, ch);
        glowAt(cw * 0.12, ch * 0.08, R * 0.45, "120,180,255", 0.16);
        glowAt(cw * 0.92, ch * 0.3, R * 0.4, "255,186,140", 0.14);
        glowAt(cw * 0.3, ch * 0.98, R * 0.45, "120,230,200", 0.12);
        x.fillStyle = "rgba(0,0,0,0.07)";
        for (let gy = 12; gy < ch; gy += 24) for (let gx = 12; gx < cw; gx += 24) x.fillRect(gx, gy, 1, 1);
        this.bg = c;
        ctx.drawImage(this.bg, 0, 0, w, h);
        return;
      }
      const g = x.createRadialGradient(cw * 0.5, ch * 0.42, 0, cw * 0.5, ch * 0.5, Math.max(cw, ch) * 0.75);
      // 夜：沉穩的深灰黑，不加花紋
      g.addColorStop(0, "#2a2a2e");
      g.addColorStop(0.6, "#1c1c1e");
      g.addColorStop(1, "#111113");
      x.fillStyle = g;
      x.fillRect(0, 0, cw, ch);
      this.bg = c;
    }
    ctx.drawImage(this.bg, 0, 0, w, h);
  }

  private makeStars(): void {
    const area = this.w * this.h;
    const layers: [number, number, number][] = [[0.5, 0.012, 1.4], [0.3, 0.035, 1.0], [0.2, 0.07, 0.7]];
    const total = Math.min(700, Math.round(area / 2600));
    this.stars = layers.map(([share, , size], li) =>
      Array.from({ length: Math.round(total * share) }, (_, i) => {
        const r = Math.sin((i + 1) * 12.9898 + li * 78.233) * 43758.5453;
        const f = (m: number) => Math.abs((r * m) % 1);
        return { x: f(1), y: f(7.13), s: (0.35 + f(3.7) * 0.9) * size, a: 0.35 + f(5.3) * 0.6, ph: f(9.1) * 6.28, sp: 0.6 + f(2.9) * 2 };
      }),
    );
  }

  private drawStars(t: number): void {
    const { ctx, w, h } = this;
    const factors = [0.012, 0.035, 0.07];
    const bright = [0.95, 0.7, 0.45];
    if (this.pal.paper) return;
    const tw = this.opts.twinkle && !this.opts.reducedMotion;
    ctx.fillStyle = "#ffffff";
    this.stars.forEach((layer, li) => {
      const ox = -this.cam.x * this.cam.k * factors[li], oy = -this.cam.y * this.cam.k * factors[li];
      // 每層分 3 組一起閃，少切換狀態，畫起來比較快
      for (let grp = 0; grp < 3; grp++) {
        ctx.globalAlpha = bright[grp] * (tw ? 0.55 + 0.45 * Math.sin(t / (900 + li * 300) + grp * 2.1 + li) : 0.8);
        for (let i = grp; i < layer.length; i += 3) {
          const s = layer[i];
          const x = (((s.x * w + ox) % w) + w) % w, y = (((s.y * h + oy) % h) + h) % h;
          ctx.fillRect(x, y, s.s, s.s);
        }
      }
    });
    ctx.globalAlpha = 1;
  }

  private sprite(hue: number, r: number): HTMLCanvasElement {
    const bucket = Math.max(2, Math.round(Math.log2(r) * 3) / 3);
    const hq = Math.round(hue / 6) * 6;
    const key = `${hq}|${bucket}`;
    let c = this.sprites.get(key);
    if (c) return c;
    if (this.sprites.size > 400) this.sprites.clear();
    const R = Math.ceil(Math.pow(2, bucket) * this.dpr);
    const S = Math.ceil(R * 2.6);
    c = this.host.ownerDocument.createElement("canvas");
    c.width = c.height = S * 2;
    const x = c.getContext("2d")!;
    if (this.pal.paper) {
      // 紙：實心的圓，柔和的顏色、細白邊，底下一點點陰影
      x.fillStyle = "rgba(0,0,0,0.10)";
      x.beginPath(); x.arc(S, S + R * 0.12, R * 1.02, 0, Math.PI * 2); x.fill();
      const body = x.createRadialGradient(S - R * 0.3, S - R * 0.35, R * 0.1, S, S, R);
      body.addColorStop(0, `hsl(${hq},55%,72%)`);
      body.addColorStop(1, `hsl(${hq},45%,50%)`);
      x.fillStyle = body;
      x.beginPath(); x.arc(S, S, R, 0, Math.PI * 2); x.fill();
      x.lineWidth = Math.max(1, R * 0.12); x.strokeStyle = "rgba(255,255,255,0.9)"; x.stroke();
      this.sprites.set(key, c);
      return c;
    }
    // 外層光暈
    const glow = x.createRadialGradient(S, S, R * 0.6, S, S, S);
    glow.addColorStop(0, `hsla(${hq},90%,70%,0.45)`);
    glow.addColorStop(1, `hsla(${hq},90%,60%,0)`);
    x.fillStyle = glow;
    x.fillRect(0, 0, S * 2, S * 2);
    // 球體：左上亮、右下暗
    const body = x.createRadialGradient(S - R * 0.35, S - R * 0.4, R * 0.08, S, S, R);
    body.addColorStop(0, `hsl(${hq},90%,92%)`);
    body.addColorStop(0.45, `hsl(${hq},70%,64%)`);
    body.addColorStop(1, `hsl(${hq},65%,26%)`);
    x.fillStyle = body;
    x.beginPath(); x.arc(S, S, R, 0, Math.PI * 2); x.fill();
    this.sprites.set(key, c);
    return c;
  }

  private glow(gi: number, hue: number, style: string): HTMLCanvasElement {
    let c = this.glows.get(gi);
    if (c) return c;
    const S = 128;
    c = this.host.ownerDocument.createElement("canvas");
    c.width = c.height = S * 2;
    const x = c.getContext("2d")!;
    const g = x.createRadialGradient(S, S, 0, S, S, S);
    if (this.pal.paper) {
      // 紙：星系是一片很淡的色塊，不發光
      g.addColorStop(0, `hsla(${hue},45%,60%,0.13)`);
      g.addColorStop(0.6, `hsla(${hue},45%,60%,0.06)`);
      g.addColorStop(1, `hsla(${hue},45%,60%,0)`);
      x.fillStyle = g;
      if (style === "ring" || style === "elliptical") { x.save(); x.translate(S, S); x.scale(1, 0.55); x.translate(-S, -S); x.beginPath(); x.arc(S, S, S, 0, Math.PI * 2); x.fill(); x.restore(); }
      else x.fillRect(0, 0, S * 2, S * 2);
      this.glows.set(gi, c);
      return c;
    }
    const core = style === "nebula" ? 0.22 : 0.4;
    g.addColorStop(0, `hsla(${hue},90%,75%,${core})`);
    g.addColorStop(0.3, `hsla(${hue + 20},80%,50%,0.16)`);
    g.addColorStop(0.7, `hsla(${hue + 40},70%,35%,0.06)`);
    g.addColorStop(1, `hsla(${hue},70%,30%,0)`);
    x.fillStyle = g;
    if (style === "ring" || style === "elliptical") {
      x.save(); x.translate(S, S); x.scale(1, 0.55); x.translate(-S, -S);
      x.beginPath(); x.arc(S, S, S, 0, Math.PI * 2); x.fill(); x.restore();
    } else {
      x.fillRect(0, 0, S * 2, S * 2);
    }
    this.glows.set(gi, c);
    return c;
  }

  // ---------- 操作 ----------
  hitTest(sx: number, sy: number): number {
    const g = this.graph;
    if (!g) return -1;
    let best = -1, bestD = Infinity;
    for (let i = 0; i < g.nodes.length; i++) {
      if (this.alpha[i] < 0.3) continue;
      const dx = this.spos[2 * i] - sx, dy = this.spos[2 * i + 1] - sy;
      const d = dx * dx + dy * dy;
      const r = Math.max(8, this.srad[i] + 4);
      if (d < r * r && d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  private local(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private bind(): void {
    const c = this.canvas;
    c.addEventListener("pointerdown", (e) => {
      c.setPointerCapture(e.pointerId);
      c.focus({ preventScroll: true });
      const [x, y] = this.local(e);
      this.pointers.set(e.pointerId, { x, y });
      if (this.pointers.size === 2) {
        const [p, q] = [...this.pointers.values()];
        this.pinch = { d: Math.hypot(p.x - q.x, p.y - q.y), k: this.cam.k };
      }
      this.down = { x, y, t: now(), moved: false };
      this.vel = { x: 0, y: 0 };
      this.camAnim = null;
      this.zoomTarget = null;
    });
    c.addEventListener("pointermove", (e) => {
      const [x, y] = this.local(e);
      const prev = this.pointers.get(e.pointerId);
      if (prev) {
        const dx = x - prev.x, dy = y - prev.y;
        this.pointers.set(e.pointerId, { x, y });
        if (this.pinch && this.pointers.size === 2) {
          const [p, q] = [...this.pointers.values()];
          const d = Math.hypot(p.x - q.x, p.y - q.y);
          this.cam = zoomAt(this.cam, this.w, this.h, (p.x + q.x) / 2, (p.y + q.y) / 2, this.pinch.k * (d / this.pinch.d));
          this.kick();
          return;
        }
        if (this.down && (this.down.moved || Math.hypot(x - this.down.x, y - this.down.y) > 4)) {
          this.down.moved = true;
          this.following = false;
          this.cam = { ...this.cam, x: this.cam.x - dx / this.cam.k, y: this.cam.y - dy / this.cam.k };
          const dt = Math.max(1, e.timeStamp - (this.down.t || e.timeStamp));
          this.vel = { x: (dx / Math.min(dt, 32)) * 1000 * 0.5 + this.vel.x * 0.5, y: (dy / Math.min(dt, 32)) * 1000 * 0.5 + this.vel.y * 0.5 };
          this.down.t = e.timeStamp;
          c.classList.add("is-dragging");
          this.kick();
        }
        return;
      }
      const hit = this.hitTest(x, y);
      if (hit !== this.hover) {
        this.hover = hit;
        c.classList.toggle("is-hovering", hit >= 0);
        this.kick();
      }
    });
    const end = (e: PointerEvent) => {
      const [x, y] = this.local(e);
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinch = null;
      const d = this.down;
      this.down = null;
      c.classList.remove("is-dragging");
      if (this.opts.reducedMotion) this.vel = { x: 0, y: 0 };
      if (!d || d.moved || e.type === "pointercancel") { this.kick(); return; }
      this.vel = { x: 0, y: 0 };
      const hit = this.hitTest(x, y);
      if (hit >= 0 && hit === this.focus) {
        this.cb.onOpen?.(this.graph!.nodes[hit].path, e.ctrlKey || e.metaKey);
      } else if (hit >= 0) {
        this.focusNode(hit);
      } else {
        this.setFocus(-1);
      }
      this.kick();
    };
    c.addEventListener("pointerup", end);
    c.addEventListener("pointercancel", end);
    c.addEventListener("pointerleave", () => {
      if (this.hover >= 0 && !this.down) { this.hover = -1; c.classList.remove("is-hovering"); this.kick(); }
    });
    c.addEventListener("wheel", (e) => {
      if (this.opts.wheelNeedsFocus && c.ownerDocument.activeElement !== c && !e.ctrlKey) return;
      e.preventDefault();
      const [x, y] = this.local(e);
      const base = this.zoomTarget ? this.zoomTarget.k : this.cam.k;
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      this.zoomTarget = { k: clampK(base * Math.exp(-dy * 0.0016)), sx: x, sy: y };
      this.camAnim = null;
      this.following = false;
      this.kick();
    }, { passive: false });
    c.addEventListener("dblclick", (e) => {
      const [x, y] = this.local(e);
      if (this.hitTest(x, y) >= 0) return;
      this.zoomTarget = { k: clampK(this.cam.k * 2), sx: x, sy: y };
      this.kick();
    });
    c.addEventListener("keydown", (e) => {
      const cx = this.w / 2, cy = this.h / 2;
      if (e.key === "+" || e.key === "=") this.zoomTarget = { k: clampK(this.cam.k * 1.5), sx: cx, sy: cy };
      else if (e.key === "-") this.zoomTarget = { k: clampK(this.cam.k / 1.5), sx: cx, sy: cy };
      else if (e.key === "0") this.fit();
      else if (e.key === "Escape") this.setFocus(-1);
      else if (e.key === "Enter" && this.focus >= 0) this.cb.onOpen?.(this.graph!.nodes[this.focus].path, e.ctrlKey || e.metaKey);
      else if (e.key.startsWith("Arrow")) {
        const step = 60 / this.cam.k;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        this.following = false;
        this.flyTo({ ...this.cam, x: this.cam.x + dx, y: this.cam.y + dy });
      } else return;
      e.preventDefault();
      this.kick();
    });
  }

  /** 給測試、示範頁用：目前每顆星球的螢幕座標 */
  screenPos(i: number): [number, number] { return [this.spos[2 * i], this.spos[2 * i + 1]]; }
  worldAt(sx: number, sy: number): [number, number] { return screenToWorld(this.cam, this.w, this.h, sx, sy); }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
