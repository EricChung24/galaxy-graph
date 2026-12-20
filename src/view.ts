import { FuzzySuggestModal, ItemView, type FuzzyMatch, MarkdownView, Notice, TFile, getAllTags, setIcon, type App, type WorkspaceLeaf } from "obsidian";
import { buildGraph, neighborhood, orphanNotes, subgraph, topTags, type FileInfo, type GNode, type Graph } from "./graph.ts";
import { ago, monthLabel } from "./time.ts";
import { computeLayout, computeLocalLayout, STYLE_LABELS, STYLES, type Layout, type StyleChoice } from "./layout.ts";
import { GalaxyRenderer, prefersReducedMotion, type LinkMode } from "./render.ts";
import { CHART_LABELS, ChartPanel, type ChartKind } from "./charts.ts";
import { isExcluded } from "./settings.ts";
import { GALAXY_TOUR, showTour } from "./tour.ts";
import type GalaxyGraphPlugin from "./main.ts";

export const VIEW_TYPE = "galaxy-graph-view";

type Mode = "global" | "local";
export type ViewKind = "galaxy" | ChartKind;

export class GalaxyView extends ItemView {
  private renderer: GalaxyRenderer | null = null;
  private full: Graph | null = null;
  private shown: Graph | null = null;
  private layout: Layout | null = null;
  private mode: Mode = "global";
  private localPath: string | null = null;
  private style: StyleChoice;
  private stage!: HTMLElement;
  private legendEl!: HTMLElement;
  private card!: HTMLElement;
  private closeMore: () => void = () => {};
  private tagSel: HTMLSelectElement | null = null;
  private banner!: HTMLElement;
  private countEl!: HTMLElement;
  private tourTimer = 0;
  private closeTour: (() => void) | null = null;
  private bannerTimer = 0;
  private tlEl!: HTMLElement;
  private replayBtn!: HTMLElement;
  private chart: ChartPanel | null = null;
  private viewKind: ViewKind = "galaxy";
  private viewBtns: Partial<Record<ViewKind, HTMLElement>> = {};
  private searchEl: HTMLInputElement | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: GalaxyGraphPlugin) {
    super(leaf);
    this.style = plugin.settings.style;
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return this.mode === "local" ? "星系關聯圖（目前筆記）" : "星系關聯圖"; }
  getIcon() { return "orbit"; }

  async onOpen() {
    const root = this.contentEl;
    root.empty();
    root.addClass("gg-root");
    if (prefersReducedMotion()) root.addClass("gg-reduced");
    root.toggleClass("gg-plain", !this.plugin.settings.handwriting);
    this.applyLook();
    this.stage = root.createDiv({ cls: "gg-stage" });
    this.buildToolbar(root);
    // 點星空時把展開的「更多」收起來
    this.registerDomEvent(this.stage, "pointerdown", () => this.closeMore());
    this.legendEl = root.createDiv({ cls: "gg-legend" });
    this.card = root.createDiv({ cls: "gg-card" });
    this.banner = root.createDiv({ cls: "gg-banner" });
    this.tlEl = root.createDiv({ cls: "gg-timeline" });
    this.chart = new ChartPanel(root, {
      onPick: (path) => this.showCard(path),
      onOpen: (path) => { void this.openNote(path, false); },
    });
    const s = this.plugin.settings;
    this.renderer = new GalaxyRenderer(this.stage, {
      rotate: s.rotate, twinkle: s.twinkle, linkMode: s.linkMode, labels: s.labels, speed: s.speed,
      comets: s.comets, recentDays: s.recentDays, theme: s.look === "dark" ? "night" : "paper",
    }, {
      onTimeline: (at, born, done) => this.showTimeline(at, born, done),
      onMeasure: () => this.measureInsets(),
      onOpen: (path, newTab) => { void this.openNote(path, newTab); },
      onFocus: (path) => this.showCard(path),
    });
    if (this.renderer.opts.reducedMotion) this.renderer.setOptions({ rotate: false, twinkle: false });
    this.app.workspace.onLayoutReady(() => {
      this.rebuild({ intro: true });
      if (!this.plugin.settings.seenTour) this.tourTimer = window.setTimeout(() => this.tour(), 1600);
    });
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => {
      if (this.mode !== "local") return;
      const f = this.app.workspace.getActiveFile();
      if (f && f.extension === "md" && f.path !== this.localPath) {
        this.localPath = f.path;
        this.showLocal(true);
      }
    }));
  }

  async onClose() {
    window.clearTimeout(this.tourTimer);
    this.closeTour?.();
    this.closeTour = null;
    this.renderer?.destroy();
    this.renderer = null;
    this.chart?.destroy();
    this.chart = null;
    window.clearTimeout(this.bannerTimer);
  }

  // ---------- 介面 ----------
  private buildToolbar(root: HTMLElement) {
    const bar = root.createDiv({ cls: "gg-toolbar" });
    const seg = bar.createDiv({ cls: "gg-seg" });
    const bGlobal = seg.createEl("button", { text: "全庫", cls: "is-active" });
    const bLocal = seg.createEl("button", { text: "目前筆記" });
    const setSeg = (m: Mode) => { bGlobal.toggleClass("is-active", m === "global"); bLocal.toggleClass("is-active", m === "local"); };
    bGlobal.onclick = () => { this.mode = "global"; setSeg("global"); this.rebuild({ intro: true }); };
    bLocal.onclick = () => {
      const f = this.app.workspace.getActiveFile() ?? this.lastMarkdown();
      if (!f) { new Notice("先打開一篇筆記，再切到「目前筆記」"); return; }
      this.mode = "local"; this.localPath = f.path; setSeg("local"); this.showLocal(true);
    };

    const find = bar.createDiv({ cls: "gg-find" });
    const search = find.createEl("input", { cls: "gg-search", attr: { type: "search", placeholder: "找星球…", "aria-label": "找星球" } });
    this.searchEl = search;
    search.oninput = () => {
      const n = this.renderer?.setSearch(search.value) ?? 0;
      const m = this.chart?.setSearch(search.value) ?? 0;
      this.countEl.setText(search.value.trim() ? `${this.viewKind === "galaxy" ? n : m} 則` : "");
    };
    search.onkeydown = (e) => {
      if (e.key === "Enter" && this.viewKind !== "galaxy") {
        const p = this.chart?.firstMatch() ?? null;
        if (p) { this.chart?.select(p); this.showCard(p); }
        return;
      }
      if (e.key === "Enter") { const i = this.renderer?.firstMatch() ?? -1; if (i >= 0) this.renderer?.focusNode(i); }
      if (e.key === "Escape") { search.value = ""; search.oninput?.(new Event("input")); }
    };
    this.countEl = find.createSpan({ cls: "gg-count" });

    // 手機或窄窗格：樣式、星軌和小圖示收進「更多」，工具列只佔一行
    const more = this.iconButton(bar, "sliders-horizontal", "更多選項");
    more.addClass("gg-more");
    more.setAttr("aria-expanded", "false");
    more.onclick = () => {
      const open = !bar.hasClass("is-open");
      bar.toggleClass("is-open", open);
      more.toggleClass("is-active", open);
      more.setAttr("aria-expanded", String(open));
    };
    this.closeMore = () => { bar.removeClass("is-open"); more.removeClass("is-active"); more.setAttr("aria-expanded", "false"); };

    const opts = bar.createDiv({ cls: "gg-opts" });
    const style = opts.createEl("select", { cls: "dropdown gg-select gg-galaxy-only", attr: { "aria-label": "星系樣式" } });
    (["mixed", ...STYLES] as StyleChoice[]).forEach((k) => style.createEl("option", { text: STYLE_LABELS[k], value: k }));
    style.value = this.style;
    style.onchange = () => this.setStyle(style.value as StyleChoice);

    const links = opts.createEl("select", { cls: "dropdown gg-select gg-galaxy-only", attr: { "aria-label": "星軌" } });
    ([["all", "全部星軌"], ["within", "只看星系內"], ["none", "隱藏星軌"]] as [LinkMode, string][])
      .forEach(([v, t]) => links.createEl("option", { text: t, value: v }));
    links.value = this.plugin.settings.linkMode;
    links.onchange = () => this.renderer?.setOptions({ linkMode: links.value as LinkMode });

    // 標籤篩選：只亮出有這個標籤的星球
    const tagSel = opts.createEl("select", { cls: "dropdown gg-select gg-tagsel", attr: { "aria-label": "標籤篩選" } });
    tagSel.onchange = () => { this.applyTag(tagSel.value || null); this.closeMore(); };
    this.tagSel = tagSel;

    const spin = this.iconButton(opts, "rotate-cw", "公轉 開／關");
    spin.addClass("gg-galaxy-only");
    spin.toggleClass("is-active", !!this.renderer?.opts.rotate || this.plugin.settings.rotate);
    spin.onclick = () => {
      const on = !this.renderer?.opts.rotate;
      this.renderer?.setOptions({ rotate: on });
      spin.toggleClass("is-active", on);
    };

    // 小圖示按鈕收在同一組，靠右；窄窗格時整組換到下一行，不會散開
    const tools = bar.createDiv({ cls: "gg-tools" });
    this.replayBtn = this.iconButton(tools, "history", "時間回放：看星系怎麼長出來");
    this.replayBtn.onclick = () => this.replay();
    this.replayBtn.addClass("gg-galaxy-only");
    const shot = this.iconButton(tools, "camera", "存成圖片");
    shot.addClass("gg-galaxy-only");
    shot.onclick = () => void this.snapshot();

    const fit = this.iconButton(tools, "maximize", "看全部");
    fit.onclick = () => this.renderer?.fit();
    fit.addClass("gg-galaxy-only");
    const refresh = this.iconButton(tools, "refresh-cw", "重新整理");
    refresh.onclick = () => this.rebuild({ intro: true });
    const wander = this.iconButton(tools, "shuffle", "隨機漫遊：飛到一顆舊筆記");
    wander.onclick = () => this.wander();
    wander.addClass("gg-galaxy-only");
    const comets = this.iconButton(tools, "unlink", "流浪筆記：還沒有連結的筆記");
    comets.onclick = () => this.pickComet();
    const help = this.iconButton(tools, "help-circle", "怎麼使用");
    help.onclick = () => this.tour();

    // 檢視切換：星系、時間長軸、散點圖、連線結點圖
    const views = bar.createDiv({ cls: "gg-views", attr: { role: "tablist", "aria-label": "檢視方式" } });
    (["galaxy", "timeline", "scatter", "nodes"] as ViewKind[]).forEach((k) => {
      const b = views.createEl("button", { text: k === "galaxy" ? "星系" : k === "nodes" ? "結點圖" : CHART_LABELS[k], attr: { role: "tab", "aria-selected": String(k === this.viewKind) } });
      b.toggleClass("is-active", k === this.viewKind);
      b.onclick = () => { this.setView(k); this.closeMore(); };
      this.viewBtns[k] = b;
    });
  }

  /** 換檢視：星系是會動的星空，其他三種是圖表 */
  setView(kind: ViewKind) {
    if (kind === this.viewKind && kind !== "galaxy") return;
    this.viewKind = kind;
    (Object.keys(this.viewBtns) as ViewKind[]).forEach((k) => {
      this.viewBtns[k]?.toggleClass("is-active", k === kind);
      this.viewBtns[k]?.setAttr("aria-selected", String(k === kind));
    });
    const chart = kind !== "galaxy";
    this.contentEl.toggleClass("gg-mode-chart", chart);
    this.card.removeClass("is-on");
    this.renderer?.setPaused(chart);
    if (chart) {
      this.renderer?.clearFocus();
      this.chart?.show(kind);
    } else {
      this.chart?.hide();
    }
    this.measureInsets();
    if (this.searchEl?.value) this.searchEl.oninput?.(new Event("input"));
    if (kind === "galaxy") this.flash("星系");
  }

  /** 重新整理標籤選單（換資料時呼叫）；原本選的標籤還在就保留 */
  private renderTags() {
    const sel = this.tagSel, g = this.shown;
    if (!sel || !g) return;
    const keep = sel.value;
    sel.empty();
    sel.createEl("option", { text: "全部標籤", value: "" });
    const tags = topTags(g);
    tags.forEach((t) => sel.createEl("option", { text: `${t.tag}（${t.count}）`, value: t.tag }));
    sel.toggleClass("is-empty", !tags.length);
    sel.value = tags.some((t) => t.tag === keep) ? keep : "";
    sel.toggleClass("is-active", !!sel.value);
    this.renderer?.setTagFilter(sel.value || null);
    this.chart?.setTag(sel.value || null);
  }

  private applyTag(tag: string | null) {
    let n = this.renderer?.setTagFilter(tag) ?? 0;
    const m = this.chart?.setTag(tag) ?? 0;
    if (this.viewKind !== "galaxy") n = m;
    this.tagSel?.toggleClass("is-active", !!tag);
    this.flash(tag ? `${tag}・${n} 顆星球` : "顯示全部星球");
  }

  wander() {
    const title = this.renderer?.wander();
    if (title) this.flash(`隨機漫遊・${title}`);
  }

  pickComet() {
    const list = this.shown ? orphanNotes(this.shown) : [];
    if (!list.length) { new Notice("沒有流浪筆記：每篇筆記都有連結了"); return; }
    new CometPicker(this.app, list, (n) => this.renderer?.focusPath(n.path), this.plugin.settings.look === "dark").open();
  }

  replay() {
    const r = this.renderer;
    if (!r) return;
    if (r.replaying) { r.stopTimeline(); return; }
    if (!r.replayTimeline()) { new Notice("這些筆記沒有建立時間，沒辦法回放"); return; }
    this.replayBtn.addClass("is-active");
  }

  private showTimeline(at: number, born: number, done: boolean) {
    if (done) {
      this.replayBtn?.removeClass("is-active");
      this.tlEl.removeClass("is-on");
      if (at) this.flash(`回放完畢・${born} 顆星球`);
      return;
    }
    const total = this.shown?.nodes.length || 1;
    this.tlEl.empty();
    this.tlEl.createDiv({ cls: "gg-tl-date", text: monthLabel(at) });
    this.tlEl.createDiv({ cls: "gg-tl-count", text: `${born} 顆星球` });
    const bar = this.tlEl.createDiv({ cls: "gg-tl-bar" });
    bar.createDiv().style.width = `${(born / total) * 100}%`;
    this.tlEl.addClass("is-on");
  }

  async snapshot() {
    const blob = await this.renderer?.snapshot();
    if (!blob) { new Notice("沒辦法存成圖片"); return; }
    const folder = this.plugin.settings.snapshotFolder.replace(/^\/+|\/+$/g, "") || "星系截圖";
    if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const name = `${folder}/星系 ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.png`;
    await this.app.vault.createBinary(name, await blob.arrayBuffer());
    this.flash("已存成圖片");
    new Notice(`星空截圖存在「${name}」`);
  }

  tour() {
    if (this.closeTour || !this.renderer) return;
    this.closeTour = showTour(this.contentEl, GALAXY_TOUR, () => {
      this.closeTour = null;
      this.plugin.settings.seenTour = true;
      void this.plugin.saveData(this.plugin.settings);
    });
  }

  private iconButton(parent: HTMLElement, icon: string, label: string) {
    const b = parent.createEl("button", { cls: "gg-icon clickable-icon", attr: { "aria-label": label } });
    setIcon(b, icon);
    return b;
  }

  private flash(text: string) {
    this.banner.setText(text);
    this.banner.removeClass("is-on");
    void this.banner.offsetWidth; // 重新觸發動畫
    this.banner.addClass("is-on");
    window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => this.banner.removeClass("is-on"), 1600);
  }

  /** 量工具列和圖例蓋住多少，鏡頭對準時避開它們（圖例擺左邊或下面，挑浪費比較少的那一邊） */
  private measureInsets() {
    const r = this.renderer;
    const root = this.contentEl;
    if (!r || !this.legendEl) return;
    const box = root.getBoundingClientRect();
    if (box.width < 40 || box.height < 40) return;
    const bar = root.querySelector<HTMLElement>(".gg-toolbar")?.getBoundingClientRect();
    const t = bar ? Math.max(0, bar.bottom - box.top + 6) : 0;
    const lg = this.legendEl.getBoundingClientRect();
    let l = 0, b = 0;
    if (lg.width > 0 && lg.height > 0) {
      const side = lg.right - box.left + 8, under = box.bottom - lg.top + 8;
      if (side * box.height < under * box.width) l = side; else b = under;
    }
    r.insets = { t, r: 0, b, l };
    root.style.setProperty("--gg-top", `${Math.round(t)}px`);
  }

  private renderLegend() {
    const g = this.shown, L = this.layout;
    this.legendEl.empty();
    if (!g || !L) return;
    this.legendEl.createDiv({ cls: "gg-legend-kicker", text: "GALAXIES / 星系" });
    const list = g.galaxies.slice(0, 12);
    list.forEach((gal, i) => {
      const row = this.legendEl.createEl("button", { cls: "gg-legend-row" });
      row.style.setProperty("--gg-hue", String(L.galaxies[i].hue));
      row.style.setProperty("--gg-delay", `${i * 45}ms`);
      row.createSpan({ cls: "gg-dot" });
      row.createSpan({ cls: "gg-legend-name", text: gal.name });
      row.createSpan({ cls: "gg-legend-n", text: String(gal.nodes.length) });
      row.setAttr("aria-label", `${gal.name}：${gal.nodes.length} 顆星球`);
      row.onclick = () => this.renderer?.flyToGalaxy(i);
    });
    if (g.galaxies.length > list.length) this.legendEl.createDiv({ cls: "gg-legend-more", text: `還有 ${g.galaxies.length - list.length} 個星系` });
  }

  private showCard(path: string | null) {
    const g = this.shown;
    if (!path || !g) { this.card.removeClass("is-on"); return; }
    const n = g.nodes.find((d) => d.path === path);
    if (!n) return;
    this.card.empty();
    this.card.style.setProperty("--gg-hue", String(this.layout?.galaxies[n.group]?.hue ?? 210));
    const close = this.iconButton(this.card, "x", "關閉");
    close.addClass("gg-card-close");
    close.onclick = () => { this.renderer?.clearFocus(); this.chart?.select(null); this.card.removeClass("is-on"); };
    this.card.createDiv({ cls: "gg-card-kicker", text: "PLANET / 星球" });
    this.card.createDiv({ cls: "gg-card-galaxy", text: g.galaxies[n.group]?.name ?? "" });
    this.card.createDiv({ cls: "gg-card-title", text: n.title });
    const when = n.mtime ? `・${ago(n.mtime, Date.now())}修改` : "";
    const kind = n.degree === 0 ? (this.viewKind === "galaxy" ? "流浪彗星（還沒有連結）" : "還沒有連結") : `${n.degree} 條${this.viewKind === "galaxy" ? "星軌" : "連結"}`;
    this.card.createDiv({ cls: "gg-card-meta", text: `${kind}${when}${n.tags.length ? "・" + n.tags.slice(0, 3).join(" ") : ""}` });
    const row = this.card.createDiv({ cls: "gg-card-actions" });
    row.createEl("button", { text: "開啟筆記", cls: "mod-cta" }).onclick = () => this.openNote(n.path, false);
    row.createEl("button", { text: "以它為中心" }).onclick = () => {
      this.mode = "local"; this.localPath = n.path;
      this.contentEl.querySelectorAll(".gg-seg button").forEach((b, i) => b.toggleClass("is-active", i === 1));
      this.showLocal(true);
    };
    this.card.removeClass("is-on");
    void this.card.offsetWidth;
    this.card.addClass("is-on");
  }

  // ---------- 資料 ----------
  private collect(): Graph {
    const s = this.plugin.settings;
    const files: FileInfo[] = this.app.vault.getMarkdownFiles()
      .filter((f) => !isExcluded(f.path, s.excludeFolders))
      .map((f) => {
        const cache = this.app.metadataCache.getFileCache(f);
        return { path: f.path, tags: cache ? getAllTags(cache) ?? [] : [], ctime: f.stat.ctime, mtime: f.stat.mtime };
      });
    return buildGraph(files, this.app.metadataCache.resolvedLinks, {
      groupBy: s.groupBy, includeOrphans: s.includeOrphans, maxGalaxies: s.maxGalaxies,
    });
  }

  /** 筆記庫有變動時重畫；intro=true 時播放進場動畫 */
  rebuild(how: { intro?: boolean } = {}) {
    if (!this.renderer) return;
    this.full = this.collect();
    if (this.mode === "local") { this.showLocal(!!how.intro); return; }
    this.shown = this.full;
    this.layout = computeLayout(this.full, this.style);
    this.renderLegend();
    this.measureInsets();
    this.renderer.setData(this.full, this.layout, { intro: !!how.intro && this.viewKind === "galaxy", keepCamera: !how.intro });
    this.chart?.setData(this.full);
    this.renderTags();
    if (how.intro) this.flash(`${this.full.galaxies.length} 個星系・${this.full.nodes.length} 顆星球`);
  }

  private showLocal(intro: boolean) {
    if (!this.renderer) return;
    if (!this.full) this.full = this.collect();
    const g = this.full;
    const c = g.nodes.find((n) => n.path === this.localPath);
    if (!c) { new Notice("這篇筆記不在星圖裡（可能被排除了）"); return; }
    const dist = neighborhood(g, c.id, this.plugin.settings.localDepth);
    const ids = [...dist.keys()];
    const { graph } = subgraph(g, ids);
    const localDist = new Map<number, number>();
    ids.forEach((id, i) => localDist.set(i, dist.get(id)!));
    this.shown = graph;
    this.layout = computeLocalLayout(graph, 0, localDist);
    this.renderLegend();
    this.measureInsets();
    this.renderer.setData(graph, this.layout, { intro: intro && this.viewKind === "galaxy" });
    this.chart?.setData(graph);
    this.renderTags();
    this.flash(`以「${c.title}」為太陽`);
  }

  setStyle(style: StyleChoice) {
    this.style = style;
    if (this.mode !== "global" || !this.full || !this.renderer) return;
    this.layout = computeLayout(this.full, style);
    this.renderLegend();
    this.measureInsets();
    this.renderer.setLayout(this.layout);
    this.flash(STYLE_LABELS[style]);
  }

  private lastMarkdown(): TFile | null {
    const v = this.app.workspace.getActiveViewOfType(MarkdownView);
    return v?.file ?? null;
  }

  private async openNote(path: string, newTab: boolean) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    const leaf = newTab || this.plugin.settings.openInNewTab ? this.app.workspace.getLeaf("tab") : this.app.workspace.getLeaf(false);
    await leaf.openFile(f);
  }

  /** 外觀：類紙或深色，面板、圖表跟著換（畫布由 renderer 的 theme 處理） */
  private applyLook() {
    const dark = this.plugin.settings.look === "dark";
    this.contentEl.toggleClass("gg-paper", !dark);
    this.contentEl.toggleClass("gg-dark", dark);
  }

  applySettings() {
    const s = this.plugin.settings;
    this.contentEl.toggleClass("gg-plain", !s.handwriting);
    this.applyLook();
    this.renderer?.setOptions({ twinkle: s.twinkle, labels: s.labels, speed: s.speed, comets: s.comets, recentDays: s.recentDays, theme: s.look === "dark" ? "night" : "paper" });
    this.rebuild({ intro: false });
  }
}

/** 流浪筆記：還沒有連結的筆記（在星空裡畫成彗星），選一則就飛過去 */
class CometPicker extends FuzzySuggestModal<GNode> {
  constructor(app: App, private list: GNode[], private onPick: (n: GNode) => void, dark = false) {
    super(app);
    this.modalEl.addClass("gg-wander");
    if (dark) this.modalEl.addClass("gg-dark");
    const head = createDiv({ cls: "gg-w-head" });
    head.createDiv({ cls: "gg-w-kicker", text: "WANDERING NOTES / 流浪筆記" });
    const h = head.createDiv({ cls: "gg-w-title" });
    h.appendText("這些筆記，");
    h.createEl("br");
    h.appendText("還沒有連上任何地方。");
    head.createDiv({ cls: "gg-w-desc", text: `共 ${list.length} 則。點一則就飛過去，幫它找一個朋友。` });
    this.modalEl.prepend(head);
    this.setPlaceholder("打字找一則筆記");
    this.setInstructions([{ command: "↑↓", purpose: "選擇" }, { command: "Enter", purpose: "飛過去" }, { command: "Esc", purpose: "關閉" }]);
  }
  getItems(): GNode[] { return this.list; }
  getItemText(n: GNode): string { return n.path.replace(/\.md$/i, ""); }
  renderSuggestion(m: FuzzyMatch<GNode>, el: HTMLElement): void {
    const n = m.item;
    el.addClass("gg-w-row");
    el.createDiv({ cls: "gg-w-num", text: String(this.list.indexOf(n) + 1).padStart(2, "0") });
    const body = el.createDiv({ cls: "gg-w-body" });
    body.createDiv({ cls: "gg-w-name", text: n.title });
    body.createDiv({ cls: "gg-w-meta", text: `${n.folder || "根目錄"} · ${n.mtime ? ago(n.mtime, Date.now()) : "很久以前"}改過` });
    el.createDiv({ cls: "gg-w-go", text: "飛過去" });
  }
  onChooseItem(n: GNode): void { this.onPick(n); }
}

