import { Plugin, PluginSettingTab, Setting, requireApiVersion, type App, type SettingDefinitionItem, type SliderComponent, type WorkspaceLeaf } from "obsidian";
import { setBrandFonts } from "./fonts.ts";
import { GalaxyView, VIEW_TYPE } from "./view.ts";
import { DEFAULT_SETTINGS, LOOK_LABELS, type GalaxySettings, type Look } from "./settings.ts";
import { STYLE_LABELS, STYLES, type StyleChoice } from "./layout.ts";
import type { GroupBy } from "./graph.ts";
import type { LinkMode } from "./render.ts";

export default class GalaxyGraphPlugin extends Plugin {
  settings: GalaxySettings = { ...DEFAULT_SETTINGS };
  private timer = 0;

  async onload() {
    const saved = (await this.loadData()) as Partial<GalaxySettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
    setBrandFonts(this.settings.handwriting);
    this.register(() => setBrandFonts(false));
    this.registerView(VIEW_TYPE, (leaf: WorkspaceLeaf) => new GalaxyView(leaf, this));
    this.addRibbonIcon("orbit", "開啟星系關聯圖", () => this.open());
    this.addCommand({ id: "open", name: "開啟星系關聯圖", callback: () => this.open() });
    this.addCommand({ id: "open-local", name: "以目前筆記為中心開啟星系關聯圖", callback: () => this.open(true) });
    this.addCommand({ id: "replay", name: "時間回放：看星系怎麼長出來", callback: async () => { await this.open(); this.views()[0]?.replay(); } });
    this.addCommand({ id: "snapshot", name: "把星空存成圖片", callback: async () => { await this.open(); await this.views()[0]?.snapshot(); } });
    this.addCommand({ id: "tour", name: "顯示新手導覽", callback: async () => { await this.open(); this.views()[0]?.tour(); } });
    this.addCommand({ id: "wander", name: "隨機漫遊：飛到一顆舊筆記", callback: async () => { await this.open(); window.setTimeout(() => this.views()[0]?.wander(), 400); } });
    this.addCommand({ id: "comets", name: "流浪筆記：列出還沒有連結的筆記", callback: async () => { await this.open(); this.views()[0]?.pickComet(); } });
    ([["timeline", "時間長軸：依日期排開所有筆記"], ["scatter", "散點圖：建立時間和連結數"], ["nodes", "連線結點圖：筆記和連結"]] as const).forEach(([k, name]) => {
      this.addCommand({ id: `view-${k}`, name, callback: async () => { await this.open(); this.views()[0]?.setView(k); } });
    });
    this.addSettingTab(new GalaxySettingTab(this.app, this));
    const later = () => this.scheduleRefresh();
    this.app.workspace.onLayoutReady(() => {
      this.registerEvent(this.app.metadataCache.on("resolved", later));
      this.registerEvent(this.app.vault.on("rename", later));
      this.registerEvent(this.app.vault.on("delete", later));
    });
  }

  onunload() { window.clearTimeout(this.timer); }

  views(): GalaxyView[] {
    return this.app.workspace.getLeavesOfType(VIEW_TYPE).map((l) => l.view).filter((v): v is GalaxyView => v instanceof GalaxyView);
  }

  scheduleRefresh() {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.views().forEach((v) => v.rebuild({ intro: false })), 900);
  }

  async open(local = false) {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      // Obsidian 剛啟動、版面還沒排好時沒有分頁群組可以開新分頁，先等它排好
      if (!this.app.workspace.layoutReady) await new Promise<void>((r) => this.app.workspace.onLayoutReady(r));
      // 版面正在重排（例如剛關掉最後一個分頁）時偶爾找不到分頁群組，稍等再試
      for (let i = 0; ; i++) {
        try { leaf = this.app.workspace.getLeaf("tab"); break; } catch (e) {
          if (i >= 10) throw e;
          await new Promise((r) => window.setTimeout(r, 100));
        }
      }
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    if (local) {
      const btn = leaf.view.containerEl.querySelectorAll<HTMLButtonElement>(".gg-seg button")[1];
      btn?.click();
    }
  }

  async saveSettings() {
    await this.saveData(this.settings);
    this.views().forEach((v) => v.applySettings());
  }
}

/** 1.13 以後滑桿旁邊會直接顯示數值；舊版才需要開提示。 */
function showValue(sl: SliderComponent): void {
  if (!requireApiVersion("1.13.0")) (sl as unknown as { setDynamicTooltip?: () => void }).setDynamicTooltip?.();
}

class GalaxySettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: GalaxyGraphPlugin) { super(app, plugin); }

  // ---------- Obsidian 1.13 以後：宣告式設定（可以在設定裡搜尋） ----------

  getSettingDefinitions(): SettingDefinitionItem[] {
    const styles: Record<string, string> = {};
    (["mixed", ...STYLES] as StyleChoice[]).forEach((k) => { styles[k] = STYLE_LABELS[k]; });
    return [
      {
        type: "group",
        items: [
          { name: "星系怎麼分", desc: "每個星系代表一個資料夾或標籤。", control: { type: "dropdown", key: "groupBy", options: { folder: "第一層資料夾", subfolder: "前兩層資料夾", tag: "第一個標籤" } } },
          { name: "預設星系樣式", desc: "混合星系會讓每個星系各有一種樣子。", control: { type: "dropdown", key: "style", options: styles } },
          { name: "顯示沒有連結的筆記", desc: "關掉後，孤零零的星球會被藏起來。", control: { type: "toggle", key: "includeOrphans" } },
          { name: "最多幾個星系", desc: "超過的小星系會併進「邊境星團」。", control: { type: "slider", key: "maxGalaxies", min: 5, max: 80, step: 1 } },
          { name: "排除資料夾", desc: "一行一個，這些資料夾的筆記不會出現在星圖裡。預設排除收件匣羅盤的紀錄資料夾 _compass。", control: { type: "textarea", key: "excludeFolders", rows: 4 } },
        ],
      },
      {
        type: "group", heading: "動態效果",
        items: [
          { name: "星球公轉", desc: "如果電腦開了「減少動態效果」，動畫會自動關閉。", control: { type: "toggle", key: "rotate" } },
          { name: "公轉速度", control: { type: "slider", key: "speed", min: 0.2, max: 3, step: 0.1 } },
          { name: "星光閃爍和流星", control: { type: "toggle", key: "twinkle" } },
          { name: "流浪彗星", desc: "還沒有任何連結的筆記，畫成拖著尾巴的彗星，提醒你幫它找朋友。", control: { type: "toggle", key: "comets" } },
          { name: "最近修改會發光", desc: "幾天內修改過的星球會有暖色光暈。填 0 就不發光。", control: { type: "slider", key: "recentDays", min: 0, max: 30, step: 1 } },
        ],
      },
      {
        type: "group", heading: "顯示",
        items: [
          { name: "截圖存放資料夾", desc: "工具列的相機按鈕會把星空存成 PNG 放到這裡。", control: { type: "folder", key: "snapshotFolder" } },
          { name: "星軌", control: { type: "dropdown", key: "linkMode", options: { all: "全部", within: "只看星系內", none: "隱藏" } } },
          { name: "外觀", desc: "類紙：淺色的紙和墨色的星球。深色：適合晚上看。面板、星空和圖表會一起換。", control: { type: "dropdown", key: "look", options: { ...LOOK_LABELS } } },
          { name: "page-369 字體", desc: "星空、工具列和導覽換成 page-369 的字：中文用蘋方（iPhone、iPad、Mac 內建；其他裝置從 Google Fonts 下載長得很像的思源黑體），英文和數字用外掛內附的 JetBrains Mono，不用連網。關掉就用 Obsidian 原本的字體。", control: { type: "toggle", key: "handwriting" } },
          { name: "顯示名稱", control: { type: "toggle", key: "labels" } },
          { name: "在新分頁開啟筆記", control: { type: "toggle", key: "openInNewTab" } },
          { name: "目前筆記模式的範圍", desc: "1 = 只看直接連到的；2 = 再多一層。", control: { type: "slider", key: "localDepth", min: 1, max: 3, step: 1 } },
        ],
      },
      {
        type: "group", heading: "說明",
        items: [
          { name: "新手導覽", desc: "再看一次第一次打開時的使用說明。", action: () => { void this.plugin.open().then(() => this.plugin.views()[0]?.tour()); } },
          { name: `Galaxy Graph ${this.plugin.manifest.version} · page-369`, desc: "© 2026 page-369. 保留所有權利。All rights reserved.", searchable: false },
        ],
      },
    ];
  }

  getControlValue(key: string): unknown {
    const s = this.plugin.settings;
    if (key === "excludeFolders") return s.excludeFolders.join("\n");
    return (s as unknown as Record<string, unknown>)[key];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const s = this.plugin.settings as unknown as Record<string, unknown>;
    if (key === "excludeFolders") this.plugin.settings.excludeFolders = String(value).split("\n").map((x) => x.trim()).filter(Boolean);
    else if (key === "snapshotFolder") this.plugin.settings.snapshotFolder = String(value).trim() || "星系截圖";
    else if (key in s && typeof s[key] === typeof value) s[key] = value;
    else return;
    if (key === "handwriting") setBrandFonts(this.plugin.settings.handwriting);
    await this.plugin.saveSettings();
  }

  // ---------- Obsidian 1.13 以前：舊的設定畫面 ----------

  display() {
    const { containerEl } = this;
    const s = this.plugin.settings;
    containerEl.empty();
    const save = () => { void this.plugin.saveSettings(); };

    new Setting(containerEl).setName("星系怎麼分").setDesc("每個星系代表一個資料夾或標籤。")
      .addDropdown((d) => d.addOptions({ folder: "第一層資料夾", subfolder: "前兩層資料夾", tag: "第一個標籤" })
        .setValue(s.groupBy).onChange((v) => { s.groupBy = v as GroupBy; save(); }));
    new Setting(containerEl).setName("預設星系樣式").setDesc("混合星系會讓每個星系各有一種樣子。")
      .addDropdown((d) => {
        (["mixed", ...STYLES] as StyleChoice[]).forEach((k) => d.addOption(k, STYLE_LABELS[k]));
        d.setValue(s.style).onChange((v) => { s.style = v as StyleChoice; save(); });
      });
    new Setting(containerEl).setName("顯示沒有連結的筆記").setDesc("關掉後，孤零零的星球會被藏起來。")
      .addToggle((t) => t.setValue(s.includeOrphans).onChange((v) => { s.includeOrphans = v; save(); }));
    new Setting(containerEl).setName("最多幾個星系").setDesc("超過的小星系會併進「邊境星團」。")
      .addSlider((sl) => sl.setLimits(5, 80, 1).setValue(s.maxGalaxies).then(showValue)
        .onChange((v) => { s.maxGalaxies = v; save(); }));
    new Setting(containerEl).setName("排除資料夾").setDesc("一行一個，這些資料夾的筆記不會出現在星圖裡。預設排除收件匣羅盤的紀錄資料夾 _compass。")
      .addTextArea((t) => t.setValue(s.excludeFolders.join("\n"))
        .onChange((v) => { s.excludeFolders = v.split("\n").map((x) => x.trim()).filter(Boolean); save(); }));

    new Setting(containerEl).setName("動態效果").setHeading();
    containerEl.createEl("p", { cls: "setting-item-description", text: "如果電腦開了「減少動態效果」，這些會自動關閉。" });
    new Setting(containerEl).setName("星球公轉").addToggle((t) => t.setValue(s.rotate).onChange((v) => { s.rotate = v; save(); }));
    new Setting(containerEl).setName("公轉速度").addSlider((sl) => sl.setLimits(0.2, 3, 0.1).setValue(s.speed)
      .then(showValue).onChange((v) => { s.speed = v; save(); }));
    new Setting(containerEl).setName("星光閃爍和流星").addToggle((t) => t.setValue(s.twinkle).onChange((v) => { s.twinkle = v; save(); }));
    new Setting(containerEl).setName("流浪彗星").setDesc("還沒有任何連結的筆記，畫成拖著尾巴的彗星，提醒你幫它找朋友。")
      .addToggle((t) => t.setValue(s.comets).onChange((v) => { s.comets = v; save(); }));
    new Setting(containerEl).setName("最近修改會發光").setDesc("幾天內修改過的星球會有暖色光暈。填 0 就不發光。")
      .addSlider((sl) => sl.setLimits(0, 30, 1).setValue(s.recentDays).then(showValue).onChange((v) => { s.recentDays = v; save(); }));
    new Setting(containerEl).setName("截圖存放資料夾").setDesc("工具列的相機按鈕會把星空存成 PNG 放到這裡。")
      .addText((t) => t.setValue(s.snapshotFolder).onChange((v) => { s.snapshotFolder = v.trim() || "星系截圖"; save(); }));

    new Setting(containerEl).setName("顯示").setHeading();
    new Setting(containerEl).setName("星軌").addDropdown((d) => d.addOptions({ all: "全部", within: "只看星系內", none: "隱藏" })
      .setValue(s.linkMode).onChange((v) => { s.linkMode = v as LinkMode; save(); }));
    new Setting(containerEl).setName("外觀").setDesc("類紙：淺色的紙和墨色的星球。深色：適合晚上看。面板、星空和圖表會一起換。")
      .addDropdown((d) => d.addOptions({ ...LOOK_LABELS }).setValue(s.look).onChange((v) => { s.look = v as Look; save(); }));
    new Setting(containerEl).setName("page-369 字體").setDesc("星空、工具列和導覽換成 page-369 的字：中文用蘋方（iPhone、iPad、Mac 內建；其他裝置從 Google Fonts 下載長得很像的思源黑體），英文和數字用外掛內附的 JetBrains Mono，不用連網。關掉就用 Obsidian 原本的字體。")
      .addToggle((t) => t.setValue(s.handwriting).onChange((v) => { s.handwriting = v; setBrandFonts(v); save(); }));
    new Setting(containerEl).setName("顯示名稱").addToggle((t) => t.setValue(s.labels).onChange((v) => { s.labels = v; save(); }));
    new Setting(containerEl).setName("在新分頁開啟筆記").addToggle((t) => t.setValue(s.openInNewTab).onChange((v) => { s.openInNewTab = v; save(); }));
    new Setting(containerEl).setName("目前筆記模式的範圍").setDesc("1 = 只看直接連到的；2 = 再多一層。")
      .addSlider((sl) => sl.setLimits(1, 3, 1).setValue(s.localDepth).then(showValue)
        .onChange((v) => { s.localDepth = v; save(); }));

    new Setting(containerEl).setName("新手導覽").setDesc("再看一次第一次打開時的使用說明。")
      .addButton((b) => b.setButtonText("顯示導覽").onClick(async () => { await this.plugin.open(); this.plugin.views()[0]?.tour(); }));

    const copy = containerEl.createDiv({ cls: "gg-copy" });
    copy.createDiv({ text: "Galaxy Graph 0.1.0 · page-369" });
    copy.createDiv({ text: "© 2026 page-369. 保留所有權利。All rights reserved." });
  }
}
