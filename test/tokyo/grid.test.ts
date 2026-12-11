import { expect, it } from "vitest";
import { buildGround, footprintMinHeight, isBlocked, markCliffs } from "../../prototypes/shibuya/src/shared/grid.ts";

it("rasterizes road heights, fills gaps and blocks even a corner covered by a building", () => {
	const grid = { minEast: 0, maxNorth: 2, width: 3, height: 2 };
	const { ground } = buildGround(
		grid,
		[
			{
				positions: [
					[0, 0, 0],
					[2, 0, 4],
					[0, 2, 0],
				],
				kind: 2,
			},
		],
		[
			[
				[2.8, 1.8, 5],
				[3.2, 1.8, 5],
				[2.8, 2.2, 5],
			],
		],
		Float32Array.of(1, 1, 1, 1, 3, 3),
	);
	expect([...ground.kinds]).toEqual([2, 0, 0, 2, 2, 0]);
	expect([...ground.heights]).toEqual([1, 2, 1.5, 1, 3, 3.5]);
	expect([...ground.blocked]).toEqual([0, 0, 1, 0, 0, 0]);
	expect(isBlocked(grid, ground, 2.5, 1.5)).toBe(true);
	expect(isBlocked(grid, ground, -0.01, 1.5)).toBe(true);
	expect(isBlocked(grid, ground, 1.5, 0.5)).toBe(false);
});

it("marks both sides of sharp steps and keeps buildings and steps between roads", () => {
	const grid = { minEast: 0, maxNorth: 1, width: 7, height: 1 };
	const ground = {
		heights: Float32Array.of(0, 2, 1, 3, 3, 5, 6),
		kinds: Uint8Array.of(1, 1, 1, 0, 0, 0, 0),
		blocked: Uint8Array.of(0, 0, 0, 0, 0, 1, 0),
	};
	expect(markCliffs(grid, ground, Float32Array.of(0, 2, 1, NaN, NaN, NaN, NaN))).toBe(3);
	expect(ground.blocked).toEqual(Uint8Array.of(0, 0, 2, 2, 2, 1, 0));
	expect(isBlocked(grid, ground, 2.5, 0.5)).toBe(true);
});

it("samples the building footprint and its one-cell border", () => {
	const grid = { minEast: 0, maxNorth: 5, width: 5, height: 5 };
	const heights = new Float32Array(25).fill(4);
	heights[18] = -2;
	heights[24] = -10;
	expect(
		footprintMinHeight(grid, heights, [
			[
				[2.1, 2.1, 0],
				[2.9, 2.1, 0],
				[2.1, 2.9, 0],
			],
		]),
	).toBe(-2);
});

it("opens a three-cell road beneath a building while leaving a one-cell overlap and unclassified road blocked", () => {
	const grid = { minEast: 0, maxNorth: 6, width: 6, height: 6 };
	const broad = [
		[
			[0.1, 3.1, 0],
			[2.9, 3.1, 0],
			[0.1, 5.9, 0],
		],
		[
			[2.9, 5.9, 0],
			[0.1, 5.9, 0],
			[2.9, 3.1, 0],
		],
	] as const;
	const narrow = [
		[3.1, 4.1, 0],
		[5.9, 4.1, 0],
		[5.9, 4.9, 0],
	] as const;
	const unknown = [
		[3.1, 0.1, 0],
		[5.9, 0.1, 0],
		[5.9, 2.9, 0],
	] as const;
	const { ground, underpassCells } = buildGround(
		grid,
		[
			...broad.map((positions) => ({ positions, kind: 1 })),
			{ positions: narrow, kind: 3 },
			{ positions: unknown, kind: 0 },
		],
		[...broad, narrow, unknown],
		new Float32Array(36),
	);
	expect(underpassCells).toBe(9);
	expect(ground.blocked[0]).toBe(0);
	expect(ground.blocked[14]).toBe(0);
	expect(ground.blocked[11]).toBe(1);
	expect(ground.blocked[35]).toBe(1);
});
