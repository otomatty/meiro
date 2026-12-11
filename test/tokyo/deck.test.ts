/// <reference types="vite/client" />
import { expect, it } from "vitest";
import world from "../../prototypes/shibuya/public/chunk-public/world.json";
import groundUrl from "../../prototypes/shibuya/public/chunk-public/ground.bin?url&inline";
import deckUrl from "../../prototypes/shibuya/public/chunk-public/deck.bin?url&inline";
import { readGround, readWorld } from "../../prototypes/shibuya/src/shared/chunkFormat.ts";
import {
	cellAt,
	cellCenter,
	ENTRANCE,
	layerHeight,
	reachableLayers,
	readDeck,
	walkLayers,
	writeDeck,
	type LayerPoint,
} from "../../prototypes/shibuya/src/shared/deck.ts";
import { addDeckStairs, deckComponents, pruneDeck, rasterDeck } from "../../prototypes/shibuya/src/shared/deckBuild.ts";
import { EscapePath, Pursuer } from "../../prototypes/shibuya/src/shared/escape/path.ts";
import { inSafety } from "../../prototypes/shibuya/src/shared/escape/rules.ts";
import type { Triangle } from "../../prototypes/shibuya/src/shared/geo.ts";

function grid(width: number, height: number) {
	const size = width * height;
	return {
		grid: { minEast: 0, maxNorth: 0, width, height },
		metersPerUnit: 1,
		ground: { heights: new Float32Array(size), blocked: new Uint8Array(size), kinds: new Uint8Array(size) },
		deck: { heights: new Float32Array(size).fill(NaN), flags: new Uint8Array(size) },
	};
}

function ramp() {
	const map = grid(10, 4);
	map.deck.heights.set([0, 0.6, 1.2, 2, 2.4, 3.6], 11);
	map.deck.flags[11] = ENTRANCE;
	return map;
}

it("boards a rising deck at a landing and returns to ground through the same landing", () => {
	const map = ramp();
	const low: LayerPoint = { x: 0.5, z: 1.5, level: 0 };
	const landing = walkLayers(map, low, { x: 1, z: 0 });
	expect(landing).toEqual({ x: 1.5, z: 1.5, level: 1 });
	expect(walkLayers(map, landing, { x: 0, z: 0 }).level).toBe(1);
	const high = walkLayers(map, landing, { x: 3, z: 0 });
	expect(high.level).toBe(1);
	expect(layerHeight(map, high)).toBeCloseTo(2);
	expect(walkLayers(map, high, { x: -4, z: 0 })).toEqual(low);
});

it("walks under a raised bridge and keeps feet on the ground", () => {
	const map = ramp();
	const under = walkLayers(map, { x: 5.5, z: 2.5, level: 0 }, { x: 0, z: -2 });
	expect(under).toEqual({ x: 5.5, z: 0.5, level: 0 });
	expect(layerHeight(map, { ...under, z: 1.5 })).toBe(0);
});

it("stays on the deck at an edge and at a step taller than 1 m", () => {
	const map = ramp();
	const high: LayerPoint = { x: 5.5, z: 1.5, level: 1 };
	const edge = walkLayers(map, high, { x: 0, z: 2 });
	expect(edge.level).toBe(1);
	expect(edge.z).toBeLessThan(2);
	expect(layerHeight(map, edge)).toBeCloseTo(2.4);
	const step = walkLayers(map, high, { x: 2, z: 0 });
	expect(step.level).toBe(1);
	expect(step.x).toBeLessThan(6);
});

it("interpolates deck height with the existing samples and reads the five-byte records", () => {
	const map = ramp();
	expect(layerHeight(map, { x: 2.75, z: 1.8, level: 1 })).toBeCloseTo(0.75);
	const bytes = writeDeck(map.deck);
	expect(bytes.byteLength).toBe(map.grid.width * map.grid.height * 5);
	expect(readDeck(bytes, map.grid)).toEqual(map.deck);
	expect(() => readDeck(bytes.subarray(1), map.grid)).toThrow("Invalid deck length");
});

it("keeps the highest upward sample, discards buried or sparse faces, and avoids expanding into blocked cells", () => {
	const { grid: spec, ground } = grid(8, 5);
	ground.blocked[10] = 1;
	const tread = deckSurface(2, 2.49, -2, -2.75, 2, 2);
	const lower = deckSurface(2, 2.49, -2, -2.75, 1, 1);
	const underside = deckSurface(2, 2.49, -2, -2.75, 4, 4).map(([a, b, c]): Triangle => [a, c, b]);
	const buried = deckSurface(5, 6, -2, -3, -0.8, -0.8);
	const sparse = deckSurface(7, 7.3, -2, -3, 8, 8);
	const deck = rasterDeck(spec, ground, [[...lower, ...tread, ...underside, ...buried, ...sparse]]);
	expect(deck.heights[18]).toBe(2);
	expect(deck.heights[26]).toBe(2);
	expect(deck.heights[10]).toBeNaN();
	expect(deck.heights[21]).toBeNaN();
	expect(deck.heights[23]).toBeNaN();
});

function buildStairs() {
	const map = grid(20, 11);
	const top = 5 * map.grid.width + 10;
	map.deck.heights[top] = 2.4;
	const [component] = addDeckStairs(map.grid, map.ground, map.deck, new Uint8Array(220).fill(1));
	return { map, top, stairs: component?.stairs ?? [] };
}

it("places two deterministic three-cell-wide stairs to reachable ground", () => {
	const { map, top, stairs } = buildStairs();
	expect(stairs).toEqual(buildStairs().stairs);
	expect(stairs.map(({ dx, dz, length }) => [dx, dz, length])).toEqual([
		[-1, 0, 4],
		[1, 0, 4],
	]);
	expect(Array.from(map.deck.heights.slice(top - 4, top - 2))).toEqual([0, expect.closeTo(0.6)]);
	expect(map.deck.heights[top - 4 - map.grid.width]).toBe(0);
	expect(map.deck.heights[top - 4 + map.grid.width]).toBe(0);
	expect(reachableLayers(map, cellCenter(map, top - 6))[top + 220]).toBe(1);
});

it("guides the pursuer from the ground to the bridge and ignores lamps on the deck", () => {
	const map = ramp();
	const player = { x: 5.5, z: 1.5, level: 1 } as const;
	const start = { x: 0.5, z: 1.5 };
	const lamps = [{ x: 6.5, z: 1.5 }];
	const path = new EscapePath(map, lamps);
	const field = path.field(player);
	let cell = path.cell(start);
	expect(field[cell]).toBe(5);
	for (let step = 0; step < 5; step++) cell = path.next(cell, field);
	expect(path.point(cell)).toEqual(player);
	expect(inSafety(player, lamps)).toBe(false);
	expect(inSafety({ x: player.x, z: player.z, level: 0 }, lamps)).toBe(true);
});

it("moves the pursuer across an entrance onto the player's level", () => {
	const map = grid(50, 3);
	map.deck.heights.set([1.8, 1.2, 0.6, 0], 51);
	map.deck.flags[54] = ENTRANCE;
	const player = { x: 1.5, z: 1.5, level: 1 } as const;
	const pursuer = new Pursuer(new EscapePath(map, []));
	pursuer.update(0, 60, "normal", player, () => false);
	expect(pursuer.position?.level ?? 0).toBe(0);
	pursuer.update(30, 60, "normal", player, () => false);
	expect(pursuer.position).toEqual(player);
});

it.each([
	{ x: 1.5, z: 2.5 },
	{ x: 3.5, z: 2.5 },
	{ x: 2.5, z: 1.5 },
	{ x: 2.5, z: 3.5 },
	{ x: 1.5, z: 1.5 },
])("boards a landing from $x, $z regardless of direction or entry flags", ({ x, z }) => {
	const map = grid(5, 5);
	map.deck.heights[12] = 0.5;
	const result = walkLayers(map, { x, z, level: 0 }, { x: 2.5 - x, z: 2.5 - z });
	expect(result.level).toBe(1);
	expect(result.x).toBeCloseTo(2.5);
	expect(result.z).toBeCloseTo(2.5);
});

it("blocks the side of a low staircase and lets the player walk under a high bridge", () => {
	const map = grid(5, 5);
	map.deck.heights[12] = 1.8;
	map.deck.heights[17] = 2.4;
	expect(walkLayers(map, { x: 1.5, z: 2.5, level: 0 }, { x: 1, z: 0 }).x).toBeLessThan(2);
	expect(walkLayers(map, { x: 1.5, z: 3.5, level: 0 }, { x: 2, z: 0 })).toEqual({
		x: 3.5,
		z: 3.5,
		level: 0,
	});
});

it("walks both ways where the deck meets a hill and ignores ground collision on the deck", () => {
	const map = grid(5, 5);
	map.ground.heights.fill(4);
	map.ground.blocked[13] = 1;
	map.deck.heights[12] = 4;
	map.deck.heights[13] = 4;
	const hill: LayerPoint = { x: 1.5, z: 2.5, level: 0 };
	const deck = walkLayers(map, hill, { x: 1, z: 0 });
	expect(deck).toEqual({ x: 2.5, z: 2.5, level: 1 });
	const overBuilding = walkLayers(map, deck, { x: 1, z: 0 });
	expect(overBuilding).toEqual({ x: 3.5, z: 2.5, level: 1 });
	expect(walkLayers(map, overBuilding, { x: -2, z: 0 })).toEqual(hill);
});

it("removes inaccessible deck components and clears their landing flags", () => {
	const map = grid(6, 5);
	map.deck.heights[8] = 0;
	map.deck.flags[8] = ENTRANCE;
	map.deck.heights[20] = 5;
	map.deck.flags[20] = ENTRANCE;
	const reachable = reachableLayers(map, { x: 1.5, z: 1.5 });
	expect(pruneDeck(map.grid, map.deck, reachable)).toEqual({ kept: [[8]], removed: 1 });
	expect(map.deck.heights[20]).toBeNaN();
	expect(map.deck.flags[20]).toBe(0);
	expect(map.deck.heights[8]).toBe(0);
});

function assetBytes(url: string): Uint8Array {
	return Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (char) => char.codePointAt(0) ?? 0);
}

it("boards the northeast bridge from the reported start and reaches the west bridge from the origin", () => {
	const { grid: spec, metersPerUnit } = readWorld(world);
	const map = {
		grid: spec,
		metersPerUnit,
		ground: readGround(assetBytes(groundUrl), spec),
		deck: readDeck(assetBytes(deckUrl), spec),
	};
	let player: LayerPoint = { x: 41.6, z: -58.1, level: 0 };
	for (let i = 0; i < 21; i++) player = walkLayers(map, player, { x: 0.025, z: 0 });
	expect(player.level).toBe(1);
	for (let i = 0; i < 119; i++) player = walkLayers(map, player, { x: 0, z: 0.025 });
	expect(player.level).toBe(1);
	expect(player.z).toBeCloseTo(-55.125);
	expect(layerHeight(map, player) * metersPerUnit).toBeLessThan(5.5);
	for (let i = 0; i < 10; i++) player = walkLayers(map, player, { x: 0.025, z: 0 });
	for (let i = 0; i < 20; i++) player = walkLayers(map, player, { x: 0, z: 0.025 });
	expect(player.level).toBe(1);
	expect(player.x).toBeCloseTo(42.375);
	expect(player.z).toBeCloseTo(-54.625);
	expect(layerHeight(map, player) * metersPerUnit).toBeGreaterThan(6);
	const visited = reachableLayers(map, { x: 0, z: 0 });
	const westApproach: LayerPoint = { x: 0.375, z: 58.125, level: 0 };
	expect(visited[cellAt(map, westApproach)]).toBe(1);
	player = westApproach;
	for (let i = 0; i < 120; i++) player = walkLayers(map, player, { x: 0.025, z: 0 });
	expect(player.level).toBe(1);
	expect(layerHeight(map, player) * metersPerUnit).toBeGreaterThan(9);
});

function deckSurface(
	west: number,
	east: number,
	north: number,
	south: number,
	northY: number,
	southY: number,
): Triangle[] {
	return [
		[
			[west, south, southY],
			[east, south, southY],
			[west, north, northY],
		],
		[
			[east, north, northY],
			[west, north, northY],
			[east, south, southY],
		],
	];
}

it("uses the 7 m floor of a five-meter bridge and omits its narrow 8 m rails", () => {
	const map = grid(9, 5);
	const sources = [
		[
			...deckSurface(2, 7, 0, -5, 7, 7),
			...deckSurface(1.85, 2.15, 0, -5, 8, 8),
			...deckSurface(6.85, 7.15, 0, -5, 8, 8),
		],
	];
	const deck = rasterDeck(map.grid, map.ground, sources);
	for (let row = 0; row < 5; row++) {
		expect(deck.heights.slice(row * 9, row * 9 + 9)).toEqual(Float32Array.of(NaN, 7, 7, 7, 7, 7, 7, 7, NaN));
	}
	expect(rasterDeck(map.grid, map.ground, sources)).toEqual(deck);
});

it("keeps the slope of a 1.5 m stairway connected from bottom to top between rails", () => {
	const map = grid(6, 8);
	const deck = rasterDeck(map.grid, map.ground, [
		[
			...deckSurface(2.25, 3.75, -1, -7, 0, 3),
			...deckSurface(1.95, 2.25, -1, -7, 1, 4),
			...deckSurface(3.75, 4.05, -1, -7, 1, 4),
		],
	]);
	const treads = [8, 14, 20, 26, 32, 38];
	expect(treads.map((cell) => deck.heights[cell])).toEqual([0.1875, 0.6875, 1.1875, 1.6875, 2.1875, 2.6875]);
	expect(deckComponents(map.grid, deck)).toHaveLength(1);
	expect(deck.heights[2]).toBe(0.1875);
	expect(deck.heights[19]).toBe(0.6875);
});
