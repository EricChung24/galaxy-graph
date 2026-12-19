import { test } from "node:test";
import assert from "node:assert/strict";
import { fitBounds, flyDuration, flyPath, screenToWorld, worldToScreen, zoomAt, MAX_K, MIN_K , cubicBezier } from "../src/camera.ts";

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test("螢幕座標和世界座標可以互相換回來", () => {
  const c = { x: 120, y: -40, k: 1.7 };
  const [sx, sy] = worldToScreen(c, 800, 600, 33, 77);
  const [wx, wy] = screenToWorld(c, 800, 600, sx, sy);
  close(wx, 33); close(wy, 77);
});

test("以游標為中心縮放：游標底下的點不動", () => {
  const c = { x: 0, y: 0, k: 1 };
  const before = screenToWorld(c, 800, 600, 600, 150);
  const z = zoomAt(c, 800, 600, 600, 150, 3);
  const after = screenToWorld(z, 800, 600, 600, 150);
  close(before[0], after[0]); close(before[1], after[1]);
  assert.equal(zoomAt(c, 800, 600, 0, 0, 1e9).k, MAX_K);
  assert.equal(zoomAt(c, 800, 600, 0, 0, 0).k, MIN_K);
});

test("看全部：整個範圍放得進畫面", () => {
  const c = fitBounds({ minX: -500, minY: -100, maxX: 1500, maxY: 300 }, 1000, 600);
  close(c.x, 500); close(c.y, 100);
  const [l] = worldToScreen(c, 1000, 600, -500, 0);
  const [r] = worldToScreen(c, 1000, 600, 1500, 0);
  assert.ok(l >= 0 && r <= 1000);
});

test("飛行：起點終點正確，遠距離時中途會先拉遠", () => {
  const a = { x: 0, y: 0, k: 2 }, b = { x: 5000, y: 0, k: 2 };
  const p = flyPath(a, b, 800, 600);
  close(p(0).x, 0); close(p(1).x, 5000); close(p(1).k, 2);
  assert.ok(p(0.5).k < 1, `中途 k=${p(0.5).k}`);
  assert.equal(flyDuration(a, b, true), 0);
  assert.ok(flyDuration(a, b, false) > 500 && flyDuration(a, b, false) <= 1800);
});

test("cubicBezier：兩端固定、單調遞增，和 CSS 曲線一樣", () => {
  const f = cubicBezier(0.45, 0, 0.15, 1);
  assert.equal(f(0), 0);
  assert.equal(f(1), 1);
  let prev = 0;
  for (let x = 0.05; x < 1; x += 0.05) { const y = f(x); assert.ok(y >= prev - 1e-9); prev = y; }
  assert.ok(f(0.8) > 0.95, "後段要很快接近終點，慢慢停下");
});
