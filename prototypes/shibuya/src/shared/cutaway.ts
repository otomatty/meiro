import type { BuildingInfo } from "./chunkFormat.ts";
import type { Point } from "./orbit.ts";

export const CORRIDOR = 2.5;
export const CUT_HEIGHT = 1.5;
export const CLEAR_FRACTION = 0.6;
const CUT_SECONDS = 0.25;

interface Position extends Point {
	y: number;
}

export function ditherRadius(bodyRadius: number, bodyWidth: number): number {
	return (bodyRadius + bodyWidth) / CLEAR_FRACTION;
}

export function shouldCutBuilding(
	camera: Position,
	feet: Position,
	chestHeight: number,
	{ min, max }: BuildingInfo["bounds"],
): boolean {
	if (max[1] <= feet.y) return false;
	const dx = camera.x - feet.x;
	const dz = camera.z - feet.z;
	const frontX = dx >= 0 ? max[0] : min[0];
	const frontZ = dz >= 0 ? max[2] : min[2];
	// Expanding the bounds must not pull a building from behind the player into view.
	if ((frontX - feet.x) * dx + (frontZ - feet.z) * dz <= 0) return false;

	let enter = 0;
	let exit = 1;
	for (const [start, delta, low, high] of [
		[feet.x, dx, min[0] - CORRIDOR, max[0] + CORRIDOR],
		[feet.z, dz, min[2] - CORRIDOR, max[2] + CORRIDOR],
	] as const) {
		if (delta === 0) {
			if (start < low || start > high) return false;
			continue;
		}
		const a = (low - start) / delta;
		const b = (high - start) / delta;
		enter = Math.max(enter, Math.min(a, b));
		exit = Math.min(exit, Math.max(a, b));
		if (enter > exit) return false;
	}

	const chestY = feet.y + chestHeight;
	const rise = camera.y - chestY;
	const lowestSightY = chestY + rise * (rise >= 0 ? enter : exit);
	return max[1] > lowestSightY - 0.5;
}

export function advanceCutaway(progress: number, cut: boolean, seconds: number): number {
	const step = seconds / CUT_SECONDS;
	return cut ? Math.min(1, progress + step) : Math.max(0, progress - step);
}

export function cutawayHeight(top: number, feetY: number, progress: number): number {
	const target = Math.min(top, feetY + CUT_HEIGHT);
	const eased = progress * progress * (3 - 2 * progress);
	return top + (target - top) * eased;
}
