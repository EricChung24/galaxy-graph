import { Plugin, PluginSettingTab, Setting, type App, type WorkspaceLeaf } from "obsidian";
import { GalaxyView, VIEW_TYPE } from "./view.ts";
import { DEFAULT_SETTINGS, type GalaxySettings } from "./settings.ts";
import { STYLE_LABELS, STYLES, type StyleChoice } from "./layout.ts";
import type { GroupBy } from "./graph.ts";
import type { LinkMode } from "./render.ts";

export default class GalaxyGraphPlugin extends Plugin {
  settings: GalaxySettings = { ...DEFAULT_SETTINGS };
  private timer = 0;

  async onload() {
    this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) ?? {}) };
    this.registerView(VIEW_TYPE, (leaf: WorkspaceLeaf) => new GalaxyView(leaf, this));
    this.addRibbonIcon("orbit", "開啟星系關聯圖", () => this.open());
    this.addCommand({ id: "open", name: "開啟星系關聯圖", callback: () => this.open() });
    this.addCommand({ id: "open-local", name: "以目前筆記為中心開啟星系關聯圖", callback: () => this.open(true) });
    this.addCommand({ id: "replay", name: "時間回放：看星系怎麼長出來", callback: async () => { await this.open(); this.views()[0]?.replay(); } });
    this.addCommand({ id: "snapshot", name: "把星空存成圖片", callback: async () => { await this.open(); await this.views()[0]?.snapshot(); } });
    this.addCommand({ id: "tour", name: "顯示新手導覽", callback: async () => { await this.open(); this.views()[0]?.tour(); } });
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
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    this.app.workspace.revealLeaf(leaf);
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

class GalaxySettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: GalaxyGraphPlugin) { super(app, plugin); }

  display() {
    const { containerEl } = this;
    const s = this.plugin.settings;
    containerEl.empty();
    containerEl.createEl("h2", { text: "星系關聯圖" });
    const save = () => this.plugin.saveSettings();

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
      .addSlider((sl) => sl.setLimits(5, 80, 1).setValue(s.maxGalaxies).setDynamicTooltip()
        .onChange((v) => { s.maxGalaxies = v; save(); }));
    new Setting(containerEl).setName("排除資料夾").setDesc("一行一個，這些資料夾的筆記不會出現在星圖裡。")
      .addTextArea((t) => t.setValue(s.excludeFolders.join("\n"))
        .onChange((v) => { s.excludeFolders = v.split("\n").map((x) => x.trim()).filter(Boolean); save(); }));

    containerEl.createEl("h3", { text: "動態效果" });
    containerEl.createEl("p", { cls: "setting-item-description", text: "如果電腦開了「減少動態效果」，這些會自動關閉。" });
    new Setting(containerEl).setName("星球公轉").addToggle((t) => t.setValue(s.rotate).onChange((v) => { s.rotate = v; save(); }));
    new Setting(containerEl).setName("公轉速度").addSlider((sl) => sl.setLimits(0.2, 3, 0.1).setValue(s.speed)
      .setDynamicTooltip().onChange((v) => { s.speed = v; save(); }));
    new Setting(containerEl).setName("星光閃爍和流星").addToggle((t) => t.setValue(s.twinkle).onChange((v) => { s.twinkle = v; save(); }));
    new Setting(containerEl).setName("流浪彗星").setDesc("還沒有任何連結的筆記，畫成拖著尾巴的彗星，提醒你幫它找朋友。")
      .addToggle((t) => t.setValue(s.comets).onChange((v) => { s.comets = v; save(); }));
    new Setting(containerEl).setName("最近修改會發光").setDesc("幾天內修改過的星球會有暖色光暈。填 0 就不發光。")
      .addSlider((sl) => sl.setLimits(0, 30, 1).setValue(s.recentDays).setDynamicTooltip().onChange((v) => { s.recentDays = v; save(); }));
    new Setting(containerEl).setName("截圖存放資料夾").setDesc("工具列的相機按鈕會把星空存成 PNG 放到這裡。")
      .addText((t) => t.setValue(s.snapshotFolder).onChange((v) => { s.snapshotFolder = v.trim() || "星系截圖"; save(); }));

    containerEl.createEl("h3", { text: "顯示" });
    new Setting(containerEl).setName("星軌").addDropdown((d) => d.addOptions({ all: "全部", within: "只看星系內", none: "隱藏" })
      .setValue(s.linkMode).onChange((v) => { s.linkMode = v as LinkMode; save(); }));
    new Setting(containerEl).setName("手寫風字體").setDesc("需要網路載入字體；載不到時會用 Obsidian 原本的字體。")
      .addToggle((t) => t.setValue(s.handwriting).onChange((v) => { s.handwriting = v; save(); }));
    new Setting(containerEl).setName("顯示名稱").addToggle((t) => t.setValue(s.labels).onChange((v) => { s.labels = v; save(); }));
    new Setting(containerEl).setName("在新分頁開啟筆記").addToggle((t) => t.setValue(s.openInNewTab).onChange((v) => { s.openInNewTab = v; save(); }));
    new Setting(containerEl).setName("目前筆記模式的範圍").setDesc("1 = 只看直接連到的；2 = 再多一層。")
      .addSlider((sl) => sl.setLimits(1, 3, 1).setValue(s.localDepth).setDynamicTooltip()
        .onChange((v) => { s.localDepth = v; save(); }));

    new Setting(containerEl).setName("新手導覽").setDesc("再看一次第一次打開時的使用說明。")
      .addButton((b) => b.setButtonText("顯示導覽").onClick(async () => { await this.plugin.open(); this.plugin.views()[0]?.tour(); }));

    const copy = containerEl.createDiv({ cls: "gg-copy" });
    copy.createDiv({ text: "Galaxy Graph 0.1.0 · page-369" });
    copy.createDiv({ text: "© 2026 page-369. 保留所有權利。All rights reserved." });
  }
}
