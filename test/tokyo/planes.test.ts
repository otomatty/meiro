import { expect, it } from "vitest";
import type { Triangle, Vec3 } from "../../prototypes/shibuya/src/shared/geo.ts";
import { faceDensity, groupPlanes } from "../../prototypes/shibuya/src/shared/planes.ts";
import { rasterSize } from "../../prototypes/shibuya/src/shared/raster.ts";

it("groups a box into six planes with horizontal wall u and east/north roof axes", () => {
	const a: Vec3 = [0, 0, 0];
	const b: Vec3 = [2, 0, 0];
	const c: Vec3 = [2, 3, 0];
	const d: Vec3 = [0, 3, 0];
	const e: Vec3 = [0, 0, 4];
	const f: Vec3 = [2, 0, 4];
	const g: Vec3 = [2, 3, 4];
	const h: Vec3 = [0, 3, 4];
	const quads = [
		[e, f, g, h],
		[d, c, b, a],
		[a, b, f, e],
		[b, c, g, f],
		[c, d, h, g],
		[d, a, e, h],
	] as const;
	const triangles = quads.flatMap(([p, q, r, s]): Triangle[] => [
		[p, q, r],
		[p, r, s],
	]);
	const planes = groupPlanes(triangles.map((positions) => ({ positions })));
	expect(planes.map((plane) => plane.triangles.length)).toEqual([2, 2, 2, 2, 2, 2]);
	expect(planes[0]).toMatchObject({ u: [1, 0, 0], v: [0, 1, 0], minU: 0, maxU: 2, minV: 0, maxV: 3 });
	expect(planes[2]).toMatchObject({ u: [1, 0, 0], v: [0, 0, 1], minU: 0, maxU: 2, minV: 0, maxV: 4 });
	expect(planes.slice(0, 3).map((plane) => rasterSize(plane, faceDensity(plane, 4, 2)))).toEqual([
		{ width: 6, height: 8 },
		{ width: 6, height: 8 },
		{ width: 10, height: 18 },
	]);
});

it("splits faces outside the distance or angular tolerance", () => {
	const triangles: Triangle[] = [
		[
			[0, 0, 0],
			[1, 0, 0],
			[0, 1, 0],
		],
		[
			[0, 0, 0.08],
			[1, 0, 0.08],
			[0, 1, 0.08],
		],
		[
			[0, 0, 0.11],
			[1, 0, 0.11],
			[0, 1, 0.11],
		],
		[
			[0, 0, 0],
			[1, 0, 0],
			[0, 1, 0.05],
		],
	];
	expect(groupPlanes(triangles.map((positions) => ({ positions }))).map((plane) => plane.triangles.length)).toEqual([
		2, 1, 1,
	]);
});
