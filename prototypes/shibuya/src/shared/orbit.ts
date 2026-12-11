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
