import { DECK_STEP, ENTRANCE, ENTRANCE_HEIGHT, deckHeight, isEntrance, type Deck } from "./deck.ts";
import type { Triangle } from "./geo.ts";
import { neighbors, rasterize, sampleTriangle, type GridSpec, type Ground } from "./grid.ts";
import { cross, normalize, subtract } from "./planes.ts";

export function surfaceUp([a, b, c]: Triangle): number {
	return normalize(cross(subtract(b, a), subtract(c, a)))[2];
}

// Sample the center of each quarter-meter square in a cell.
const SAMPLE_OFFSETS = [-0.375, -0.125, 0.125, 0.375] as const;
const MIN_SAMPLES = 5;
type DeckSample = { height: number; owner: number };

function* adjacentCells({ width, height }: GridSpec, col: number, row: number) {
	for (let z = Math.max(0, row - 1); z <= Math.min(height - 1, row + 1); z++) {
		for (let x = Math.max(0, col - 1); x <= Math.min(width - 1, col + 1); x++) {
			yield z * width + x;
		}
	}
}

export function rasterDeck(grid: GridSpec, ground: Ground, sources: readonly (readonly Triangle[])[]) {
	const heights = new Float32Array(grid.width * grid.height).fill(NaN);
	const owners = new Int32Array(heights.length).fill(-1);
	const samples = new Map<number, (DeckSample | undefined)[]>();
	for (const [owner, triangles] of sources.entries()) {
		for (const triangle of triangles) {
			if (surfaceUp(triangle) < 0.5) continue;
			rasterize(grid, triangle, (cell, east, north) => {
				const groundLimit = (ground.heights[cell] ?? 0) - ENTRANCE_HEIGHT;
				const points = samples.get(cell) ?? [];
				for (const [row, dz] of SAMPLE_OFFSETS.entries()) {
					for (const [col, dx] of SAMPLE_OFFSETS.entries()) {
						const height = sampleTriangle(triangle, east + dx, north + dz);
						const index = row * SAMPLE_OFFSETS.length + col;
						if (height === undefined || height < groundLimit || height <= (points[index]?.height ?? -Infinity)) {
							continue;
						}
						points[index] = { height, owner };
					}
				}
				if (points.length > 0) samples.set(cell, points);
			});
		}
	}
	for (const [cell, samplesByPoint] of samples) {
		const covered = samplesByPoint.filter((sample) => sample !== undefined);
		if (covered.length < MIN_SAMPLES) continue;
		covered.sort((a, b) => a.height - b.height);
		const quartile = covered[Math.floor(covered.length / 4)];
		if (quartile === undefined) continue;
		heights[cell] = quartile.height;
		owners[cell] = quartile.owner;
	}
	const original = heights.slice();
	const originalOwners = owners.slice();
	for (const [cell, height] of original.entries()) {
		if (Number.isFinite(height) || ground.blocked[cell] !== 0) continue;
		const col = cell % grid.width;
		const row = Math.floor(cell / grid.width);
		const groundLimit = (ground.heights[cell] ?? 0) - ENTRANCE_HEIGHT;
		let lowest = Infinity;
		let source = -1;
		for (const near of adjacentCells(grid, col, row)) {
			const y = original[near] ?? NaN;
			if (!Number.isFinite(y) || y < groundLimit || y >= lowest) continue;
			lowest = y;
			source = originalOwners[near] ?? -1;
		}
		if (Number.isFinite(lowest)) {
			heights[cell] = lowest;
			owners[cell] = source;
		}
	}
	const deck = { heights, flags: new Uint8Array(heights.length) };
	markEntrances(deck, ground);
	return { ...deck, owners };
}

function markEntrances(deck: Deck, ground: Ground): void {
	for (const [cell, y] of deck.heights.entries()) {
		if (Math.abs(y - (ground.heights[cell] ?? NaN)) <= ENTRANCE_HEIGHT) deck.flags[cell] = ENTRANCE;
	}
}

function groups(grid: GridSpec, deck: Deck, allowed: (cell: number) => boolean, seeds: Iterable<number>) {
	const visited = new Set<number>();
	const result: number[][] = [];
	for (const seed of seeds) {
		if (visited.has(seed) || !allowed(seed)) continue;
		const cells = [seed];
		visited.add(seed);
		for (const cell of cells) {
			const y = deckHeight(deck, cell);
			for (const next of neighbors(cell, grid.width)) {
				if (visited.has(next) || !allowed(next) || !(Math.abs(deckHeight(deck, next) - y) <= DECK_STEP)) continue;
				visited.add(next);
				cells.push(next);
			}
		}
		result.push(cells);
	}
	return result;
}

export function deckComponents(grid: GridSpec, deck: Deck) {
	return groups(grid, deck, (cell) => Number.isFinite(deckHeight(deck, cell)), deck.heights.keys());
}

export function pruneDeck(grid: GridSpec, deck: Deck, reachable: Uint8Array) {
	const components = deckComponents(grid, deck);
	const kept = [];
	let removed = 0;
	for (const cells of components) {
		if (cells.some((cell) => reachable[cell + deck.heights.length] === 1)) {
			kept.push(cells);
			continue;
		}
		for (const cell of cells) {
			deck.heights[cell] = NaN;
			deck.flags[cell] = 0;
		}
		removed++;
	}
	return { kept, removed };
}

export function entranceGroups(grid: GridSpec, deck: Deck, cells: readonly number[]) {
	const eligible = new Set(cells.filter((cell) => isEntrance(deck, cell)));
	return groups(grid, deck, (cell) => eligible.has(cell), eligible);
}

export interface DeckStair {
	top: number;
	dx: number;
	dz: number;
	length: number;
	high: number;
	low: number;
}

const DIRECTIONS = [
	[-1, 0],
	[1, 0],
	[0, -1],
	[0, 1],
] as const;

function stairCell(grid: GridSpec, { top, dx, dz }: DeckStair, step: number, lateral: number): number {
	const x = (top % grid.width) + dx * step + dz * lateral;
	const z = Math.floor(top / grid.width) + dz * step - dx * lateral;
	return x >= 0 && x < grid.width && z >= 0 && z < grid.height ? z * grid.width + x : -1;
}

function stairFrom(
	grid: GridSpec,
	ground: Ground,
	deck: Deck,
	reachable: Uint8Array,
	stair: DeckStair,
	overhead?: Float32Array,
): DeckStair | null {
	for (let step = 1; step < Math.max(grid.width, grid.height); step++) {
		const center = stairCell(grid, stair, step, 0);
		const low = ground.heights[center] ?? NaN;
		const rise = stair.high - low;
		for (const side of [-1, 0, 1]) {
			const cell = stairCell(grid, stair, step, side);
			if (ground.blocked[cell] !== 0 || Number.isFinite(deckHeight(deck, cell))) return null;
		}
		if (rise <= 0) return null;
		if (Math.ceil((rise - 1e-6) / 0.6) !== step || (reachable[center] ?? 0) === 0) continue;
		let clear = true;
		for (let i = 1; i <= step && clear; i++) {
			const y = stair.high - (rise * i) / step;
			for (const side of [-1, 0, 1]) {
				const cell = stairCell(grid, stair, i, side);
				const groundY = ground.heights[cell] ?? Infinity;
				if (groundY - y > ENTRANCE_HEIGHT || (overhead?.[cell] ?? -Infinity) >= y) clear = false;
			}
		}
		if (!clear) continue;
		// Leave a clear approach on the far end of the staircase.
		const approach = stairCell(grid, stair, step + 1, 0);
		if ((reachable[approach] ?? 0) === 0 || Number.isFinite(deckHeight(deck, approach))) continue;
		return { ...stair, length: step, low };
	}
	return null;
}

export function addDeckStairs(
	grid: GridSpec,
	ground: Ground,
	deck: Deck,
	reachable: Uint8Array,
	overhead?: Float32Array,
) {
	const components = deckComponents(grid, deck).map((cells) => {
		const original = entranceGroups(grid, deck, cells);
		const stairs: DeckStair[] = [];
		const entrances = original.flat();
		while (original.length + stairs.length < 2) {
			let chosen: DeckStair | undefined;
			let best = -Infinity;
			for (const top of cells) {
				const high = deckHeight(deck, top);
				if (high - (ground.heights[top] ?? Infinity) <= ENTRANCE_HEIGHT) continue;
				for (const [dx, dz] of DIRECTIONS) {
					const stair = stairFrom(grid, ground, deck, reachable, { top, dx, dz, high, length: 0, low: 0 }, overhead);
					if (!stair) continue;
					const bottom = stairCell(grid, stair, stair.length, 0);
					let distance = Infinity;
					for (const entry of entrances) {
						distance = Math.min(
							distance,
							Math.hypot(
								(bottom % grid.width) - (entry % grid.width),
								Math.floor(bottom / grid.width) - Math.floor(entry / grid.width),
							),
						);
					}
					if (distance <= 2 || distance < best || (distance === best && chosen && stair.length >= chosen.length))
						continue;
					best = distance;
					chosen = stair;
				}
			}
			if (!chosen) break;
			stairs.push(chosen);
			entrances.push(stairCell(grid, chosen, chosen.length, 0));
			for (let step = 1; step <= chosen.length; step++) {
				const height = chosen.high + ((chosen.low - chosen.high) * step) / chosen.length;
				for (const side of [-1, 0, 1]) {
					deck.heights[stairCell(grid, chosen, step, side)] = height;
				}
			}
		}
		return { cells, original, stairs };
	});
	markEntrances(deck, ground);
	return components;
}
