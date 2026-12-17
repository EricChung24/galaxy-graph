// 時間文字：給資訊卡和時間回放用（不依賴 Obsidian，可直接測試）

export function monthLabel(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`;
}

export function ago(ms: number, now: number): string {
  const s = Math.max(0, now - ms) / 1000;
  if (s < 60) return "剛剛";
  if (s < 3600) return `${Math.floor(s / 60)} 分鐘前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前`;
  const d = Math.floor(s / 86400);
  if (d < 31) return `${d} 天前`;
  if (d < 365) return `${Math.floor(d / 30)} 個月前`;
  return `${Math.floor(d / 365)} 年前`;
}
