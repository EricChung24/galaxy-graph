// 第一次打開時的新手導覽（4 步）
export interface TourStep { title: string; text: string; art: string }

export const GALAXY_TOUR: TourStep[] = [
  { art: "galaxy", title: "歡迎來到你的星空", text: "每篇筆記是一顆星球，連結越多越大顆。每個資料夾是一個星系，筆記之間的連結是星軌。" },
  { art: "drag", title: "移動和縮放", text: "拖曳可以移動，滾輪或兩指可以縮放。迷路了就按「看全部」或鍵盤的 0。" },
  { art: "click", title: "點星球", text: "點一下，鏡頭飛過去並跟著它公轉，右下角出現資訊卡。再點一下（或按 Enter）就打開這篇筆記。" },
  { art: "styles", title: "換個樣子", text: "上方選單有 6 種星系可以換。切到「目前筆記」，正在看的筆記會變成太陽，相關筆記繞著它轉。" },
];

export function showTour(parent: HTMLElement, steps: TourStep[], onDone: () => void): () => void {
  const doc = parent.ownerDocument;
  const el = (tag: string, cls: string, text?: string) => {
    const e = doc.createElement(tag);
    e.className = cls;
    if (text) e.textContent = text;
    return e;
  };
  const wrap = el("div", "gg-tour");
  const card = el("div", "gg-tour-card");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "true");
  wrap.appendChild(card);
  parent.appendChild(wrap);
  let i = 0;
  const close = (finished = true) => {
    wrap.classList.add("is-leaving");
    doc.removeEventListener("keydown", onKey, true);
    window.setTimeout(() => wrap.remove(), 300);
    if (finished) onDone();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "ArrowRight" && i < steps.length - 1) { i++; draw(); }
    else if (e.key === "ArrowLeft" && i > 0) { i--; draw(); }
  };
  doc.addEventListener("keydown", onKey, true);
  const draw = () => {
    const s = steps[i];
    card.replaceChildren();
    const art = el("div", `gg-art gg-art-${s.art}`);
    for (let k = 0; k < 6; k++) art.appendChild(el("i", `p${k}`));
    card.appendChild(art);
    card.appendChild(el("div", "gg-tour-step", `${String(i + 1).padStart(2, "0")} / ${String(steps.length).padStart(2, "0")}`));
    card.appendChild(el("h3", "gg-tour-title", s.title));
    card.appendChild(el("p", "gg-tour-text", s.text));
    const dots = el("div", "gg-tour-dots");
    steps.forEach((_, k) => dots.appendChild(el("span", k === i ? "is-on" : "")));
    card.appendChild(dots);
    const row = el("div", "gg-tour-actions");
    const skip = el("button", "gg-tour-skip", "略過") as HTMLButtonElement;
    skip.onclick = () => close();
    row.appendChild(skip);
    if (i > 0) {
      const back = el("button", "", "上一步") as HTMLButtonElement;
      back.onclick = () => { i--; draw(); };
      row.appendChild(back);
    }
    const next = el("button", "mod-cta", i === steps.length - 1 ? "開始探索" : "下一步") as HTMLButtonElement;
    next.onclick = () => { if (i === steps.length - 1) close(); else { i++; draw(); } };
    row.appendChild(next);
    card.appendChild(row);
    card.classList.remove("is-in");
    void card.offsetWidth;
    card.classList.add("is-in");
    next.focus();
  };
  draw();
  return () => { if (wrap.isConnected) close(false); };
}
