/**
 * The Connections canvas's camera: which part of the picture the page shows.
 * A view is the picture's point at the middle of the free area (the page
 * less the open side panel) and a zoom over the fit, where 1 fits the whole
 * picture in the free area. It is plain arithmetic on the page's size, so
 * the drag, the wheel and the fly-to all move the same numbers.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Size {
  width: number;
  height: number;
  /** The room on the right the side panel covers, in px. */
  right: number;
}

export interface Camera {
  cx: number;
  cy: number;
  zoom: number;
}

export const MIN_ZOOM = 0.3;
export const MAX_ZOOM = 10;

export const clampZoom = (zoom: number) =>
  Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

/** The camera that shows the whole picture. */
export const homeCamera = (box: Box): Camera => ({
  cx: box.x + box.w / 2,
  cy: box.y + box.h / 2,
  zoom: 1,
});

/** Px per picture unit at zoom 1: the whole box fits the free area. */
export function fitScale(box: Box, size: Size): number {
  const free = Math.max(1, size.width - size.right);
  return Math.min(free / box.w, Math.max(1, size.height) / box.h);
}

/** Px per picture unit for a camera. */
export const scaleOf = (camera: Camera, box: Box, size: Size) =>
  fitScale(box, size) * camera.zoom;

/** The SVG viewBox a camera shows across the whole page. */
export function viewBoxOf(camera: Camera, box: Box, size: Size): Box {
  const s = scaleOf(camera, box, size);
  const free = size.width - size.right;
  return {
    x: camera.cx - free / 2 / s,
    y: camera.cy - size.height / 2 / s,
    w: size.width / s,
    h: size.height / s,
  };
}

/**
 * Zoom by `factor` round the page point `px, py` (px from the page's top
 * left): the picture under the pointer stays under it.
 */
export function zoomAt(
  camera: Camera,
  box: Box,
  size: Size,
  factor: number,
  px: number,
  py: number,
): Camera {
  const zoom = clampZoom(camera.zoom * factor);
  const vb = viewBoxOf(camera, box, size);
  const s = scaleOf(camera, box, size);
  const s2 = fitScale(box, size) * zoom;
  const wx = vb.x + px / s;
  const wy = vb.y + py / s;
  const free = size.width - size.right;
  return {
    cx: wx - px / s2 + free / 2 / s2,
    cy: wy - py / s2 + size.height / 2 / s2,
    zoom,
  };
}

/** The camera that frames a disc, with a margin round it. */
export function cameraOn(
  center: { x: number; y: number },
  radius: number,
  box: Box,
  size: Size,
): Camera {
  const free = Math.max(1, size.width - size.right);
  const want = Math.min(free, size.height) / (2.4 * Math.max(radius, 40));
  return {
    cx: center.x,
    cy: center.y,
    zoom: clampZoom(want / fitScale(box, size)),
  };
}

/** A step of the way from one camera to another, `t` from 0 to 1. */
export function between(a: Camera, b: Camera, t: number): Camera {
  // Zoom eases on a log scale, so a long zoom feels even all the way.
  const zoom = Math.exp(
    Math.log(a.zoom) + (Math.log(b.zoom) - Math.log(a.zoom)) * t,
  );
  return {
    cx: a.cx + (b.cx - a.cx) * t,
    cy: a.cy + (b.cy - a.cy) * t,
    zoom,
  };
}

export interface Point {
  x: number;
  y: number;
}

/**
 * The camera for a two-finger pinch. The fingers started at `a0, b0` with
 * the camera `start` and are now at `a1, b1` (px from the page's top left).
 * The zoom follows the spread of the fingers, and the picture point that was
 * between them at the start stays between them, so the pinch also pans.
 */
export function pinchCamera(
  start: Camera,
  box: Box,
  size: Size,
  a0: Point,
  b0: Point,
  a1: Point,
  b1: Point,
): Camera {
  const spread0 = Math.max(1, Math.hypot(b0.x - a0.x, b0.y - a0.y));
  const spread1 = Math.max(1, Math.hypot(b1.x - a1.x, b1.y - a1.y));
  const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
  const m1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
  const vb = viewBoxOf(start, box, size);
  const s = scaleOf(start, box, size);
  const wx = vb.x + m0.x / s;
  const wy = vb.y + m0.y / s;
  const zoom = clampZoom(start.zoom * (spread1 / spread0));
  const s2 = fitScale(box, size) * zoom;
  const free = size.width - size.right;
  return {
    cx: wx - m1.x / s2 + free / 2 / s2,
    cy: wy - m1.y / s2 + size.height / 2 / s2,
    zoom,
  };
}
