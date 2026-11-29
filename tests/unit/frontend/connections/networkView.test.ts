import { describe, expect, it } from "vitest";
import {
  cameraOn,
  fitScale,
  homeCamera,
  MAX_ZOOM,
  pinchCamera,
  viewBoxOf,
  zoomAt,
} from "../../../../src/views/connections/networkView";

const box = { x: -500, y: -250, w: 1000, h: 500 };
const size = { width: 1320, height: 500, right: 320 };

describe("networkView", () => {
  it("fits the whole picture in the room the side panel leaves", () => {
    expect(fitScale(box, size)).toBe(1);
    const vb = viewBoxOf(homeCamera(box), box, size);
    // The picture's left edge at the page's, its right edge at the panel's.
    expect(vb.x).toBe(-500);
    expect(vb.x + (size.width - size.right)).toBe(500);
    expect(vb.w).toBe(1320);
  });

  it("keeps the point under the pointer still while it zooms", () => {
    const cam = homeCamera(box);
    const before = viewBoxOf(cam, box, size);
    const px = 200;
    const py = 100;
    const at = { x: before.x + px, y: before.y + py };
    const zoomed = zoomAt(cam, box, size, 2, px, py);
    const after = viewBoxOf(zoomed, box, size);
    const s = fitScale(box, size) * zoomed.zoom;
    expect(after.x + px / s).toBeCloseTo(at.x);
    expect(after.y + py / s).toBeCloseTo(at.y);
  });

  it("stops zooming at the limit", () => {
    const cam = { ...homeCamera(box), zoom: MAX_ZOOM };
    expect(zoomAt(cam, box, size, 4, 0, 0).zoom).toBe(MAX_ZOOM);
  });

  it("frames a disc in the middle of the free room", () => {
    const cam = cameraOn({ x: 100, y: 50 }, 100, box, size);
    expect(cam).toMatchObject({ cx: 100, cy: 50 });
    // 2.4 radii across the shorter side of the free room.
    expect(fitScale(box, size) * cam.zoom * 240).toBeCloseTo(500);
  });

  it("zooms with the spread of two fingers round the point between them", () => {
    const cam = homeCamera(box);
    const before = viewBoxOf(cam, box, size);
    const a0 = { x: 150, y: 100 };
    const b0 = { x: 250, y: 100 };
    const under = { x: before.x + 200, y: before.y + 100 };
    // The fingers spread to twice as far apart and move 40 px right.
    const pinched = pinchCamera(
      cam,
      box,
      size,
      a0,
      b0,
      { x: 140, y: 100 },
      { x: 340, y: 100 },
    );
    expect(pinched.zoom).toBeCloseTo(2);
    const after = viewBoxOf(pinched, box, size);
    const s = fitScale(box, size) * pinched.zoom;
    expect(after.x + 240 / s).toBeCloseTo(under.x);
    expect(after.y + 100 / s).toBeCloseTo(under.y);
  });

  it("pans with two fingers that keep their spread", () => {
    const cam = { ...homeCamera(box), zoom: 2 };
    const a = { x: 100, y: 100 };
    const b = { x: 200, y: 200 };
    const moved = pinchCamera(
      cam,
      box,
      size,
      a,
      b,
      { x: 130, y: 90 },
      { x: 230, y: 190 },
    );
    const s = fitScale(box, size) * 2;
    expect(moved.zoom).toBeCloseTo(2);
    expect(moved.cx).toBeCloseTo(cam.cx - 30 / s);
    expect(moved.cy).toBeCloseTo(cam.cy + 10 / s);
  });
});
