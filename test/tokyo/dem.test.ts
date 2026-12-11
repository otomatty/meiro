import { expect, it } from "vitest";
import { DEM_TILE_SIZE, demPixel, demSampler, parseDemTile } from "../../prototypes/shibuya/src/shared/dem.ts";

it("parses signed decimal elevations and missing pixels in a DEM tile", () => {
	const row = Array.from({ length: DEM_TILE_SIZE }, (_, x) => (x === 0 ? "e" : x === 1 ? "-2.5" : "12.25")).join(",");
	const data = parseDemTile(Array.from({ length: DEM_TILE_SIZE }, () => row).join("\r\n"));
	expect(data).toHaveLength(DEM_TILE_SIZE ** 2);
	expect(data[0]).toBeNaN();
	expect(data[1]).toBe(-2.5);
	expect(data[DEM_TILE_SIZE - 1]).toBe(12.25);
	expect(() => parseDemTile(row)).toThrow("Invalid DEM tile height");
});

it("converts geographic coordinates to global pixel centers at zoom 15", () => {
	const half = (DEM_TILE_SIZE * 2 ** 15) / 2;
	expect(demPixel(0, 0)).toEqual({ x: half - 0.5, y: half - 0.5 });
	const test = demPixel(35.6595, 139.7005);
	expect(Math.floor(test.x / DEM_TILE_SIZE)).toBe(29099);
	expect(Math.floor(test.y / DEM_TILE_SIZE)).toBe(12905);
});

it("interpolates across a tile edge and fills missing samples from the closest valid pixel", () => {
	const west = new Float32Array(DEM_TILE_SIZE ** 2).fill(NaN);
	const east = new Float32Array(DEM_TILE_SIZE ** 2).fill(NaN);
	west[255] = 10;
	east[0] = 14;
	west[511] = 12;
	east[256] = 16;
	const sample = demSampler(
		new Map([
			["0/0", west],
			["1/0", east],
		]),
		3,
	);
	expect(sample(255.5, 0.25)).toBe(12.5);
	expect(sample(254.5, 0.25)).toBe(10.5);
});

it.each([
	{ x: 0, y: 0, east: NaN, south: NaN, height: 10 },
	{ x: 0, y: 0.5, east: NaN, south: 14, height: 12 },
	{ x: 0.5, y: 0, east: 14, south: NaN, height: 12 },
])("skips missing pixels with zero weight at ($x, $y)", ({ x, y, east, south, height }) => {
	const tile = new Float32Array(DEM_TILE_SIZE ** 2).fill(NaN);
	tile[0] = 10;
	tile[1] = east;
	tile[DEM_TILE_SIZE] = south;
	const sample = demSampler(new Map([["0/0", tile]]), 0);
	expect(sample(x, y)).toBe(height);
});
