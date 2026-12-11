import { expect, it } from "vitest";
import type { Vec3 } from "../../prototypes/shibuya/src/shared/geo.ts";
import { genericWall, maskFace, rasterSize, rasterize } from "../../prototypes/shibuya/src/shared/raster.ts";
import type { RasterTriangle } from "../../prototypes/shibuya/src/shared/raster.ts";

const red: Vec3 = [240, 0, 0];
const blue: Vec3 = [0, 0, 240];
const bounds = { minU: 0, maxU: 4, minV: 0, maxV: 2 };
const sample = (u: number) => (u < 0.5 ? red : blue);
const stepped = (u: number) => (u < 0.55 ? red : blue);
const left: RasterTriangle = {
	points: [
		[0, 2],
		[4, 2],
		[0, 0],
	],
	uv: [
		[0, 0],
		[1, 0],
		[0, 1],
	],
	sample,
};
const right: RasterTriangle = {
	points: [
		[4, 2],
		[4, 0],
		[0, 0],
	],
	uv: [
		[1, 0],
		[1, 1],
		[0, 1],
	],
	sample,
};

const pixel = (pixels: Uint8Array, x: number, y: number, width: number) =>
	Array.from(pixels.subarray((y * width + x) * 3, (y * width + x + 1) * 3));

it("samples both triangles of a face and extends edge colors into the one-pixel border", () => {
	const pixels = rasterize(bounds, 1, [left, right], [0, 0, 0]);
	expect(pixels.length).toBe(6 * 4 * 3);
	for (let y = 0; y < 4; y++) {
		expect(Array.from({ length: 6 }, (_, x) => pixel(pixels, x, y, 6))).toEqual([red, red, red, blue, blue, blue]);
	}
});

it("averages nine samples even when their positions cross the shared triangle edge", () => {
	const pixels = rasterize(
		bounds,
		0.25,
		[
			{ ...left, sample: stepped },
			{ ...right, sample: stepped },
		],
		[0, 0, 0],
	);
	expect(pixel(pixels, 1, 1, 3)).toEqual([160, 0, 80]);
});

it("fills holes with the nearest painted pixel before extending the border", () => {
	const pixels = rasterize(bounds, 1, [left], [0, 0, 0]);
	expect(pixel(pixels, 3, 2, 6)).toEqual(blue);
	expect(pixel(pixels, 4, 2, 6)).toEqual(blue);
	expect(pixel(pixels, 5, 3, 6)).toEqual(blue);
	expect(pixel(pixels, 2, 2, 6)).toEqual(red);
});

it("replaces only opaque mask pixels with the face median and covers copied edge pixels", () => {
	const size = { width: 5, height: 4 };
	const pixels = new Uint8Array(size.width * size.height * 3).fill(250);
	const mask = new Uint8Array(size.width * size.height);
	pixels.set([250, 0, 0, 10, 30, 40, 30, 10, 60], 5 * 3 + 3);
	pixels.set([250, 0, 0, 50, 70, 20, 70, 50, 80], 10 * 3 + 3);
	mask[6] = 255;
	mask[11] = 255;
	mask[7] = 128;
	maskFace(pixels, mask, size, blue);
	for (const index of [0, 1, 5, 6, 10, 11, 15, 16]) {
		expect([...pixels.subarray(index * 3, index * 3 + 3)]).toEqual([40, 40, 50]);
	}
	expect([...pixels.subarray(7 * 3, 8 * 3)]).toEqual([10, 30, 40]);
	expect(() => {
		maskFace(pixels, mask.subarray(1), size, blue);
	}).toThrow("dimensions differ");
});

it("uses the neutral fallback for a completely masked face", () => {
	const size = { width: 3, height: 3 };
	const pixels = new Uint8Array(27).fill(255);
	maskFace(pixels, new Uint8Array(9).fill(255), size, blue);
	expect(pixels).toEqual(Uint8Array.from({ length: 27 }, (_, i) => (i % 3 === 2 ? 240 : 0)));
});

it("draws deterministic window rows every 3.5 m and columns every 2.5 m", () => {
	const wall = { minU: 20, maxU: 27.5, minV: 10, maxV: 17 };
	const size = rasterSize(wall, 4);
	const color: Vec3 = [100, 120, 140];
	const pixels = genericWall(wall, size, color, 10);
	const at = (x: number, y: number) => [...pixels.subarray((y * size.width + x) * 3, (y * size.width + x) * 3 + 3)];
	for (const y of [7, 21]) {
		for (const x of [6, 16, 26]) {
			expect(at(x, y)).toEqual([45, 54, 63]);
		}
		expect(at(11, y)).toEqual(color);
	}
	expect(at(6, 14)).toEqual(color);
	expect(genericWall(wall, size, color, 10)).toEqual(pixels);
});
