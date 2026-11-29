/**
 * The Connections picture on a touch screen.
 *
 * - One finger drags the picture, even when it lands on a contact, and the
 *   contact it began on is not chosen by the drag.
 * - Two fingers pinch to zoom, and the picture under them stays under them.
 * - A tap on a contact still chooses it.
 *
 * Touches go through the DevTools protocol, the only way to put two
 * fingers down at once in Chromium.
 */
import type { CDPSession, Page } from "@playwright/test";
import { devices } from "@playwright/test";
import { test, expect } from "./fixtures/test";

const { defaultBrowserType: _webkit, ...PHONE } = devices["iPhone 13"];

interface Finger {
  x: number;
  y: number;
}

const picture = (page: Page) => page.locator("svg[role='img'][viewBox]");

async function viewBox(page: Page) {
  const value = await picture(page).getAttribute("viewBox");
  const [x, y, w, h] = (value ?? "").split(" ").map(Number);
  return { x, y, w, h };
}

async function touch(
  cdp: CDPSession,
  type: "touchStart" | "touchMove" | "touchEnd",
  fingers: Finger[],
) {
  await cdp.send("Input.dispatchTouchEvent", {
    type,
    touchPoints: fingers.map((f, id) => ({ x: f.x, y: f.y, id })),
  });
}

/** Moves the fingers from `from` to `to` in a few steps, then lifts them. */
async function gesture(cdp: CDPSession, from: Finger[], to: Finger[]) {
  await touch(cdp, "touchStart", from);
  const steps = 8;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await touch(
      cdp,
      "touchMove",
      from.map((f, k) => ({
        x: f.x + (to[k].x - f.x) * t,
        y: f.y + (to[k].y - f.y) * t,
      })),
    );
  }
  await touch(cdp, "touchEnd", []);
}

test.describe("Connections on a phone", () => {
  test.use({ ...PHONE, viewport: { width: 390, height: 844 } });

  test("drags with one finger, pinches with two and taps a contact", async ({
    page,
  }) => {
    await page.goto("/connections");
    await expect(picture(page)).toBeVisible();
    const cdp = await page.context().newCDPSession(page);
    const node = page.locator("[data-node]").first();
    await expect(node).toBeVisible();
    const nodeBox = (await node.boundingBox())!;
    const onNode = {
      x: nodeBox.x + nodeBox.width / 2,
      y: nodeBox.y + nodeBox.height / 2,
    };

    expect(
      await page.evaluate(
        ({ x, y }) =>
          document.elementFromPoint(x, y)?.closest("[data-node]") !== null,
        onNode,
      ),
    ).toBe(true);

    // A drag that starts on a contact moves the picture, and chooses no one.
    const before = await viewBox(page);
    await gesture(cdp, [onNode], [{ x: onNode.x + 80, y: onNode.y + 60 }]);
    const dragged = await viewBox(page);
    expect(dragged.w).toBeCloseTo(before.w);
    expect(dragged.x).toBeLessThan(before.x);
    expect(dragged.y).toBeLessThan(before.y);
    await expect(page.locator("[data-node][aria-pressed='true']")).toHaveCount(
      0,
    );

    // Fingers spreading to twice as far apart zoom in twice as far.
    await gesture(
      cdp,
      [
        { x: 170, y: 400 },
        { x: 220, y: 400 },
      ],
      [
        { x: 145, y: 400 },
        { x: 245, y: 400 },
      ],
    );
    const pinched = await viewBox(page);
    expect(pinched.w).toBeCloseTo(dragged.w / 2, 0);

    // And closing them zooms back out.
    await gesture(
      cdp,
      [
        { x: 145, y: 400 },
        { x: 245, y: 400 },
      ],
      [
        { x: 170, y: 400 },
        { x: 220, y: 400 },
      ],
    );
    expect((await viewBox(page)).w).toBeCloseTo(dragged.w, 0);

    // A tap on a contact still chooses it.
    const target = page.locator("[data-node]").first();
    const box = (await target.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(target).toHaveAttribute("aria-pressed", "true");
  });
});
