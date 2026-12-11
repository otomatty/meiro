import { expect, it } from "vitest";
import { buildGround, isGroundRoadHeight, type RoadTriangle } from "../../prototypes/shibuya/src/shared/grid.ts";

const grid = { minEast: 0, maxNorth: 8, width: 12, height: 8 };
const slope = 0.12;
const dem = Float32Array.from({ length: grid.width * grid.height }, (_, i) => 100 + ((i % grid.width) + 0.5) * slope);

function road(left: number, right: number, residual: number, kind: number): RoadTriangle[] {
	const a = [left, 0, left * slope + residual] as const;
	const b = [right, 0, right * slope + residual] as const;
	const c = [right, 8, right * slope + residual] as const;
	const d = [left, 8, left * slope + residual] as const;
	return [
		{ positions: [a, b, c], kind },
		{ positions: [c, d, a], kind },
	];
}

it("preserves road heights and follows the DEM slope away from roads", () => {
	const { ground, terrain } = buildGround(grid, road(0, 2, 0, 3), [], dem);
	expect(terrain.offset).toBeCloseTo(-100);
	expect(ground.kinds[0]).toBe(3);
	expect(ground.heights[0]).toBeCloseTo(slope / 2);
	expect(ground.heights[11]).toBeCloseTo(11.5 * slope);
	expect(buildGround(grid, [], [], dem).ground.heights).toEqual(dem);
});

it("smooths the residual without a greater than half-meter step at the road edge", () => {
	const roads = [...road(0, 2, -0.8, 1), ...road(10, 12, 0.8, 3)];
	const result = buildGround(grid, roads, [], dem);
	const { heights } = result.ground;
	expect(heights[1]).toBeCloseTo(1.5 * slope - 0.8);
	expect(heights[10]).toBeCloseTo(10.5 * slope + 0.8);
	for (let row = 0; row < grid.height; row++) {
		for (const col of [1, 9]) {
			const i = row * grid.width + col;
			expect(Math.abs((heights[i + 1] ?? NaN) - (heights[i] ?? NaN))).toBeLessThanOrEqual(0.5);
		}
	}
	expect(buildGround(grid, roads, [], dem)).toEqual(result);
});

it("chooses the highest valid road and counts each cell with rejected candidates once", () => {
	const roads = [
		...road(0, 6, 0, 1),
		...road(0, 1, 1, 3),
		...road(0, 1, 8, 4),
		...road(0, 1, -8, 2),
		...road(9, 10, 8, 4),
	];
	const { ground, terrain } = buildGround(grid, roads, [], dem);
	expect(terrain.elevatedCells).toBe(16);
	expect(ground.kinds[0]).toBe(3);
	expect(ground.heights[0]).toBeCloseTo(1 + slope / 2);
	expect(ground.kinds[9]).toBe(0);
	expect(ground.heights[9]).toBeLessThan(3);
	expect(isGroundRoadHeight(12.5, 10)).toBe(true);
	expect(isGroundRoadHeight(7.49, 10)).toBe(false);
});

it("limits the edge step where the DEM changes sharply beside a road", () => {
	const steep = dem.map((height, index) => height + (index % grid.width >= 2 ? 1.5 : 0));
	const { ground } = buildGround(grid, road(0, 2, 0, 1), [], steep);
	expect(ground.heights[1]).toBeCloseTo(1.5 * slope);
	expect((ground.heights[2] ?? NaN) - (ground.heights[1] ?? NaN)).toBeCloseTo(0.5);
	expect((ground.heights[3] ?? NaN) - (ground.heights[2] ?? NaN)).toBeLessThan(0.5);
	expect((ground.heights[11] ?? NaN) - (ground.heights[10] ?? NaN)).toBeCloseTo(slope, 1);
});
