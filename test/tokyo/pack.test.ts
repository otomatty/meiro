import { expect, it } from "vitest";
import { packAtlas } from "../../prototypes/shibuya/src/shared/pack.ts";

it("chooses the smallest rectangular atlas and returns rectangles in input order", () => {
	const input = [
		{ width: 500, height: 300 },
		{ width: 1025, height: 900 },
		{ width: 520, height: 750 },
	];
	const { width, height, placements } = packAtlas(input);
	expect([width, height]).toEqual([2048, 1024]);
	for (const [index, rect] of placements.entries()) {
		expect(rect).toMatchObject(input[index] ?? {});
		expect(rect.x).toBeGreaterThanOrEqual(0);
		expect(rect.y).toBeGreaterThanOrEqual(0);
		expect(rect.x + rect.width).toBeLessThanOrEqual(width);
		expect(rect.y + rect.height).toBeLessThanOrEqual(height);
		for (const other of placements.slice(index + 1)) {
			expect(
				rect.x + rect.width <= other.x ||
					other.x + other.width <= rect.x ||
					rect.y + rect.height <= other.y ||
					other.y + other.height <= rect.y,
			).toBe(true);
		}
	}
	expect(packAtlas([{ width: 4, height: 5 }])).toMatchObject({ width: 4, height: 8 });
	expect(packAtlas([{ width: 4, height: 3000 }])).toMatchObject({ width: 4, height: 4096 });
});

it("fills gaps below shorter rectangles before increasing the atlas area", () => {
	const input = [
		{ width: 600, height: 850 },
		{ width: 400, height: 600 },
		{ width: 400, height: 400 },
	];
	expect(packAtlas(input)).toEqual({
		width: 1024,
		height: 1024,
		placements: [
			{ ...input[0], x: 0, y: 0 },
			{ ...input[1], x: 600, y: 0 },
			{ ...input[2], x: 600, y: 600 },
		],
	});
});

it("fails when the rectangles do not fit in a 4096 square", () => {
	expect(() =>
		packAtlas([
			{ width: 4096, height: 4096 },
			{ width: 1, height: 1 },
		]),
	).toThrow("do not fit");
});
