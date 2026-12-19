import type { Facing } from "./facing.ts";

export interface Point {
	x: number;
	z: number;
}

const TURN = Math.PI * 2;
const STEP = TURN / 8;

function wrap(angle: number): number {
	return ((((angle + Math.PI) % TURN) + TURN) % TURN) - Math.PI;
}

/** Yaw is in radians, measured from south toward east. */
export function turnTarget(target: number, direction: -1 | 1): number {
	return wrap(target + direction * STEP);
}

export function approachYaw(yaw: number, target: number, seconds: number): number {
	const remaining = wrap(target - yaw);
	if (Math.abs(remaining) < 0.001) return target;
	return wrap(yaw + remaining * (1 - Math.exp(-12 * seconds)));
}

/** Convert screen right and screen down to ground axes, normalizing diagonal input. */
export function movement(right: number, down: number, yaw: number): Point {
	const length = Math.max(1, Math.hypot(right, down));
	const sin = Math.sin(yaw);
	const cos = Math.cos(yaw);
	return { x: (right * cos + down * sin) / length, z: (down * cos - right * sin) / length };
}

export function facingColumn(heading: number, yaw: number): Facing {
	const direction = wrap(heading - yaw);
	const diagonal = Math.PI / 4;
	if (Math.abs(direction) <= diagonal) return "down";
	if (Math.abs(direction) >= 3 * diagonal) return "up";
	return direction > 0 ? "right" : "left";
}

/** Values of WheelEvent.deltaMode, kept here so the conversion does not depend on the DOM. */
export const WHEEL_DELTA = { pixel: 0, line: 1, page: 2 } as const;
const LINE_PIXELS = 16;
const MIN_DISTANCE = 8;
const MAX_DISTANCE = 60;

export function clampDistance(distance: number): number {
	return Math.max(MIN_DISTANCE, Math.min(MAX_DISTANCE, distance));
}

/** Convert a wheel delta to pixels. A page is the height of the view in CSS pixels. */
export function wheelPixels(delta: number, deltaMode: number, pageHeight: number): number {
	if (deltaMode === WHEEL_DELTA.line) return delta * LINE_PIXELS;
	if (deltaMode === WHEEL_DELTA.page) return delta * pageHeight;
	return delta;
}

export function zoomDistance(distance: number, pixels: number): number {
	return clampDistance(distance * Math.exp(pixels * 0.001));
}
