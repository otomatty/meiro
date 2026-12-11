import { describe, expect, it } from "vite-plus/test";
import {
	canStand,
	groundHeight,
	nearestWalkable,
	walk,
	type WalkGrid,
} from "../../prototypes/shibuya/src/shared/walk.ts";

function makeMap(blocked: number[], heights = new Float32Array(25)): WalkGrid {
	return {
		grid: { minEast: 0, maxNorth: 0, width: 5, height: 5 },
		metersPerUnit: 2,
		ground: { heights, kinds: new Uint8Array(25), blocked: Uint8Array.from(blocked) },
	};
}

const WALL = makeMap(Array.from({ length: 25 }, (_, i) => Number(i % 5 === 2)));
const RADIUS = 0.2;

describe("Shibuya walking grid", () => {
	it.each([1, 2])("stops a circle at blocked cell type %d even if the step would cross it", (blocked) => {
		const wall = makeMap(Array.from({ length: 25 }, (_, i) => (i % 5 === 2 ? blocked : 0)));
		const stopped = walk(wall, { x: 0.5, z: 1.25 }, { x: 1.5, z: 0 }, RADIUS);
		expect(stopped.x).toBeGreaterThan(0.6);
		expect(stopped.x).toBeLessThan(0.8);
		expect(stopped.z).toBe(1.25);
		expect(canStand(wall, { x: 0.85, z: 1.25 }, RADIUS)).toBe(false);
		expect(canStand(wall, { x: 0.1, z: 1.25 }, RADIUS)).toBe(false);
	});

	it("slides along the wall on diagonal input", () => {
		const stopped = walk(WALL, { x: 0.5, z: 0.75 }, { x: 0.75, z: 0.75 }, RADIUS);
		expect(stopped.x).toBeLessThan(0.8);
		expect(stopped.z).toBeCloseTo(1.5);
	});

	it("interpolates the four cell centers and converts meters to game units", () => {
		const map = makeMap(
			[],
			Float32Array.from({ length: 25 }, (_, i) => (i % 5) * 4 + Math.floor(i / 5) * 8),
		);
		expect(groundHeight(map, { x: 0.5, z: 0.625 })).toBeCloseTo(4);
		expect(groundHeight(map, { x: 0, z: 0 })).toBe(0);
		expect(groundHeight(map, { x: 2.5, z: 2.5 })).toBe(24);
	});

	it("preserves valid starts and finds the closest standable center from a blocked cell", () => {
		const valid = { x: 0.65, z: 1.1 };
		expect(nearestWalkable(WALL, valid, RADIUS)).toEqual(valid);
		expect(nearestWalkable(WALL, { x: 1.4, z: 1.25 }, RADIUS)).toEqual({ x: 1.75, z: 1.25 });
		expect(nearestWalkable(makeMap(Array.from({ length: 25 }, () => 1)), valid, RADIUS)).toBeUndefined();
	});
});
