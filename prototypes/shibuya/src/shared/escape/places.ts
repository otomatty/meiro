import type { Point } from "../orbit.ts";
import { nearestWalkable, PLAYER_RADIUS, type WalkGrid } from "../walk.ts";
import { SHADOW_TIME } from "./rules.ts";

export function escapePlaces(map: WalkGrid) {
	const snap = (x: number, z: number) => {
		const point = nearestWalkable(map, { x, z }, PLAYER_RADIUS);
		if (!point) throw new Error("脱出ゲームの目印を置ける場所がありません");
		return point;
	};
	return {
		start: snap(0, 0),
		alignment: snap(-14, -8),
		board: snap(-11, -5),
		clock: snap(-6, 14),
		pillar: snap(12, 10),
		shadowTip: snap(7, 16),
		marks: Array.from({ length: 5 }, (_, index) => {
			const angle = (index * 2 * Math.PI) / 5;
			return snap(2 + 6 * Math.sin(angle), 3 - 6 * Math.cos(angle));
		}),
		note: snap(8, -12),
		gate: snap(0, -33),
		lamps: [snap(5, -5), snap(-10, 8), snap(14, -14), snap(-20, -18)],
	};
}

export type EscapePlaces = ReturnType<typeof escapePlaces>;

export function shadowEnd({ pillar, shadowTip }: EscapePlaces, minutes: number): Point {
	const offset = (minutes - SHADOW_TIME) / 300;
	const angle = offset * 1.5;
	const scale = 1 + offset * 0.6;
	const x = shadowTip.x - pillar.x;
	const z = shadowTip.z - pillar.z;
	return {
		x: pillar.x + (x * Math.cos(angle) - z * Math.sin(angle)) * scale,
		z: pillar.z + (x * Math.sin(angle) + z * Math.cos(angle)) * scale,
	};
}
