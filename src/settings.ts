import type { GroupBy } from "./graph.ts";
import type { StyleChoice } from "./layout.ts";
import type { LinkMode } from "./render.ts";

export interface GalaxySettings {
  groupBy: GroupBy;
  style: StyleChoice;
  includeOrphans: boolean;
  maxGalaxies: number;
  rotate: boolean;
  speed: number;
  twinkle: boolean;
  linkMode: LinkMode;
  labels: boolean;
  openInNewTab: boolean;
  localDepth: number;
  excludeFolders: string[];
  handwriting: boolean;
  seenTour: boolean;
  comets: boolean;
  recentDays: number;
  snapshotFolder: string;
  /** 紙感面板：工具列、資訊卡、圖例和導覽改成米白毛玻璃紙卡（星空畫布維持夜色） */
  paperPanels: boolean;
}

export const DEFAULT_SETTINGS: GalaxySettings = {
  groupBy: "folder",
  style: "mixed",
  includeOrphans: true,
  maxGalaxies: 40,
  rotate: true,
  speed: 1,
  twinkle: true,
  linkMode: "all",
  labels: true,
  openInNewTab: true,
  localDepth: 2,
  // 收件匣羅盤的紀錄和週回顧放在這裡，預設不畫進星空
  excludeFolders: ["_compass"],
  handwriting: true,
  seenTour: false,
  comets: true,
  recentDays: 7,
  snapshotFolder: "星系截圖",
  paperPanels: true,
};

export function isExcluded(path: string, folders: string[]): boolean {
  return folders.some((f) => {
    const n = f.replace(/^\/+|\/+$/g, "");
    return n && (path === n || path.startsWith(n + "/"));
  });
}
