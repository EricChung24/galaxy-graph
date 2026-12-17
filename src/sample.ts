// 網頁示範用的假筆記庫（全部是虛構的標題）
import { rng } from "./layout.ts";
import type { FileInfo } from "./graph.ts";

const FOLDERS: [string, string[]][] = [
  ["Projects", ["新官網改版", "會員系統", "行動版 App", "年度報告", "活動企劃", "預算表", "設計規範", "上線檢查表", "需求訪談", "時程表", "風險清單", "競品分析", "使用者旅程", "測試計畫", "交接文件", "里程碑", "回顧會議", "成本估算"]],
  ["Areas/會議", ["週會 12-02", "週會 12-09", "週會 12-16", "一對一 小林", "一對一 阿哲", "季度規劃", "客戶訪談 A", "客戶訪談 B", "腦力激盪", "專案啟動會", "設計評審", "月會 11 月", "月會 12 月", "跨部門同步"]],
  ["Resources/閱讀", ["原子習慣", "深度工作", "卡片盒筆記", "思考的藝術", "設計的心理學", "人月神話", "第二大腦", "精實創業", "番茄工作法", "心流", "快思慢想", "寫作的技藝", "做對的事"]],
  ["Journal", ["2026-12-01", "2026-12-03", "2026-12-05", "2026-12-08", "2026-12-10", "2026-12-12", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-11-28", "2026-11-30"]],
  ["Ideas", ["筆記變星球", "自動分類收件匣", "每週回顧模板", "閱讀清單機器人", "語音轉筆記", "標籤地圖", "習慣追蹤", "靈感抽屜", "小工具清單"]],
  ["People", ["小林", "阿哲", "美玲", "大衛", "Iris", "老王", "Kevin"]],
  ["Topics", ["生產力", "知識管理", "寫作", "產品設計", "領導力", "健康", "理財", "學習方法", "AI 工具", "Obsidian"]],
  ["Travel", ["京都行程", "台南美食", "花蓮步道", "打包清單"]],
];

// 每個資料夾從第幾個月開始長出來（時間回放時，星系會一個接一個出現）
const START_MONTH = [0, 2, 1, 4, 6, 3, 1, 9];

export function sampleVault(seed = 369, now = Date.now()): { files: FileInfo[]; links: Record<string, Record<string, number>> } {
  const r = rng(seed);
  const files: FileInfo[] = [];
  const DAY = 86400000, span = 420 * DAY, begin = now - span;
  FOLDERS.forEach(([folder, titles], fi) => titles.forEach((t, i) => {
    const start = (START_MONTH[fi] / 14) * span;
    const ctime = begin + start + Math.pow((i + r()) / titles.length, 1.3) * (span - start - 2 * DAY);
    // 約一成的筆記這週剛改過，會發光
    const mtime = r() < 0.12 ? now - r() * 6 * DAY : ctime + r() * (now - ctime) * 0.6;
    files.push({ path: `${folder}/${t}.md`, tags: [`#${folder.split("/").pop()}`], ctime, mtime });
  }));
  const links: Record<string, Record<string, number>> = {};
  const add = (a: string, b: string) => { if (a !== b) (links[a] ??= {})[b] = 1; };
  const byFolder = FOLDERS.map(([folder, titles]) => titles.map((t) => `${folder}/${t}.md`));
  const topics = byFolder[6], people = byFolder[5];
  byFolder.forEach((paths, fi) => {
    // 星系內：偏向連到前幾篇（像真實筆記庫的樞紐）
    paths.forEach((p, i) => {
      if (i === 0) return;
      const k = 1 + Math.floor(r() * 2.2);
      for (let j = 0; j < k; j++) add(p, paths[Math.floor(Math.pow(r(), 2) * i)]);
    });
    // 跨星系：連到主題和人物
    paths.forEach((p) => {
      if (fi !== 6 && r() < 0.55) add(p, topics[Math.floor(Math.pow(r(), 1.6) * topics.length)]);
      if ((fi === 0 || fi === 1) && r() < 0.6) add(p, people[Math.floor(r() * people.length)]);
      if (fi === 3 && r() < 0.5) add(p, byFolder[4][Math.floor(r() * byFolder[4].length)]);
      if (fi === 2 && r() < 0.35) add(p, byFolder[4][Math.floor(r() * byFolder[4].length)]);
    });
  });
  // 一些孤單的小行星
  ["散落的便條", "未命名", "待讀網址", "某天的靈感"].forEach((t, i) => files.push({ path: `${t}.md`, tags: [], ctime: begin + (0.3 + i * 0.2) * span, mtime: now - (i + 1) * 9 * DAY }));
  return { files, links };
}
