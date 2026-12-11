import { expect, it } from "vitest";
import world from "../../prototypes/shibuya/public/chunk-public/world.json";
import {
	chunkLocations,
	extendSkirt,
	readBuildings,
	readGround,
	readWorld,
	vertexBounds,
	writeBuildings,
	writeGround,
} from "../../prototypes/shibuya/src/shared/chunkFormat.ts";
import type { BuildingVertex } from "../../prototypes/shibuya/src/shared/chunkFormat.ts";
import { cutawayHeight, shouldCutBuilding } from "../../prototypes/shibuya/src/shared/cutaway.ts";
import { METERS_PER_UNIT } from "../../prototypes/shibuya/src/shared/geo.ts";

it("stores a vertex in 16 bytes and round-trips position, normals, atlas UVs and uint16 IDs", () => {
	const vertices: BuildingVertex[] = [
		{ position: [-0.571, 3, 8.23], normal: [0, 1, -0.4], uv: [0.25, 0.75], building: 0x1234 },
		{ position: [2.116, 3, -8], normal: [0, -1, 0.75], uv: [0.5, 0.125], building: 65535 },
	];
	const box = vertexBounds([
		{ position: [-47.5, 3, -30], normal: [0, 1, 0], uv: [0, 0], building: 0 },
		{ position: [59, 3, 30], normal: [0, 1, 0], uv: [1, 1], building: 0 },
	]);
	const bytes = writeBuildings(vertices, box);
	expect(bytes.byteLength).toBe(32);
	expect(bytes[9]).toBe(0);
	expect(bytes.subarray(14, 16)).toEqual(Uint8Array.of(0x34, 0x12));
	const { positions, normals, uvs, ids } = readBuildings(bytes, box);
	for (const [index, vertex] of vertices.entries()) {
		for (const axis of [0, 1, 2] as const) {
			expect(
				Math.abs((positions[index * 3 + axis] ?? NaN) - vertex.position[axis]) * METERS_PER_UNIT,
			).toBeLessThanOrEqual(0.01);
			expect(Math.abs((normals[index * 3 + axis] ?? NaN) / 127 - vertex.normal[axis])).toBeLessThan(0.005);
		}
		for (const axis of [0, 1] as const) {
			expect(Math.abs((uvs[index * 2 + axis] ?? NaN) / 65535 - vertex.uv[axis]) * 4096).toBeLessThanOrEqual(0.1);
		}
		expect(ids[index]).toBe(vertex.building);
	}
	expect(() => readBuildings(bytes.subarray(1), box)).toThrow("Invalid buildings length");
	expect(() => writeBuildings([{ position: [0, 3, 0], normal: [0, 1, 0], uv: [0, 0], building: 65536 }], box)).toThrow(
		"uint16",
	);
});

it("updates the skirt bounds and preserves cutaway height and line-of-sight decisions", () => {
	const vertices: BuildingVertex[] = [2, 2.05, 2.1, 10].map((y) => ({
		position: [3, y, 0],
		normal: [1, 0, 0],
		uv: [0, 0],
		building: 0,
	}));
	const before = vertexBounds(vertices);
	expect(extendSkirt(vertices, 0, before.min[1], 5.5, 4)).toBeCloseTo(3.2);
	expect(vertices.map(({ position }) => position[1])).toEqual([1.25, 1.25, 2.1, 10]);
	const after = vertexBounds(vertices);
	expect(after.min).toEqual([3, 1.25, 0]);
	const camera = { x: 8, y: 12, z: 0 };
	const feet = { x: 0, y: 1, z: 0 };
	expect(shouldCutBuilding(camera, feet, 1, after)).toBe(shouldCutBuilding(camera, feet, 1, before));
	expect(cutawayHeight(after.max[1], feet.y, 0.5)).toBe(cutawayHeight(before.max[1], feet.y, 0.5));
	expect(extendSkirt(vertices, 0, after.min[1], 6, 4)).toBe(0);
});

it("round-trips ground height, kind and collision grids", () => {
	const grid = { minEast: -1, maxNorth: 1, width: 3, height: 1 };
	const ground = {
		heights: Float32Array.of(-0.75, 0, 2),
		kinds: Uint8Array.of(3, 0, 4),
		blocked: Uint8Array.of(0, 1, 2),
	};
	const bytes = writeGround(ground);
	expect(bytes.byteLength).toBe(18);
	expect(readGround(bytes, grid)).toEqual(ground);
	expect(() => readGround(bytes.subarray(1), grid)).toThrow("Invalid ground length");
});

it.each([NaN, Infinity, -Infinity])("rejects a non-finite ground height of %s", (height) => {
	const grid = { minEast: 0, maxNorth: 0, width: 1, height: 1 };
	const ground = { heights: Float32Array.of(height), kinds: Uint8Array.of(0), blocked: Uint8Array.of(0) };
	expect(() => readGround(writeGround(ground), grid)).toThrow("Invalid ground height");
});

it("validates the world manifest and rejects missing or misplaced chunks", () => {
	const parsed = readWorld(world);
	expect(parsed.chunks).toHaveLength(16);
	expect(parsed.chunks[0]).toEqual({ id: "c0_0", dir: "c0_0", minEast: -300, maxNorth: 300, size: 150 });
	expect(parsed.chunks[15]).toEqual({ id: "c3_3", dir: "c3_3", minEast: 150, maxNorth: -150, size: 150 });
	const smaller = { ...world.grid, width: 300, height: 150 };
	expect(readWorld({ ...world, grid: smaller, chunks: chunkLocations(smaller) }).chunks).toHaveLength(2);
	expect(() => readWorld({ ...world, ground: "../ground.bin" })).toThrow("world.json");
	expect(() => readWorld({ ...world, version: 2 })).toThrow("world.json");
	expect(() => readWorld({ ...world, version: 3 })).toThrow("world.json");
	expect(() => readWorld({ ...world, deck: undefined })).toThrow("world.json");
	expect(() => readWorld({ ...world, chunks: [...world.chunks.slice(1), world.chunks[1]] })).toThrow("world.json");
	expect(() => readWorld({ ...world, chunks: world.chunks.slice(1) })).toThrow("world.json");
	expect(() => readWorld({ ...world, chunks: world.chunks.map((entry) => ({ ...entry, maxNorth: 0 })) })).toThrow(
		"world.json",
	);
	expect(() => readWorld({ ...world, terrain: { ...world.terrain, offset: NaN } })).toThrow("world.json");
});

it("cuts obstructing building surfaces above the player and preserves surfaces at foot height", () => {
	const building = { min: [-2, 1, -2], max: [2, 1.5, 8] } as const;
	const camera = { x: 0, y: 2.8, z: 10 };
	expect(shouldCutBuilding(camera, { x: 0, y: 0, z: 0 }, 0.8, building)).toBe(true);
	expect(shouldCutBuilding(camera, { x: 0, y: 1.5, z: 0 }, 0.8, building)).toBe(false);
	expect(cutawayHeight(building.max[1], 1.5, 1)).toBe(1.5);
});
