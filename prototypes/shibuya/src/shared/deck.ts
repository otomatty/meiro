import { gridIndex, neighbors, type GridSpec } from "./grid.ts";
import type { Point } from "./orbit.ts";
import { canStand, groundHeight, nearestWalkable, PLAYER_RADIUS, type WalkGrid } from "./walk.ts";

export const ENTRANCE = 1;
export const ENTRANCE_HEIGHT = 0.7;
export const DECK_STEP = 1;
const HEADROOM = 2.2;
export type Level = 0 | 1;
export type LayerPoint = Point & { level: Level };
export interface Deck {
	heights: Float32Array;
	flags: Uint8Array;
}

export function writeDeck({ heights, flags }: Deck): Uint8Array {
	if (heights.length !== flags.length) throw new Error("Invalid deck arrays");
	const view = new DataView(new ArrayBuffer(heights.length * 5));
	for (const [index, height] of heights.entries()) {
		view.setFloat32(index * 5, height, true);
		view.setUint8(index * 5 + 4, flags[index] ?? 0);
	}
	return new Uint8Array(view.buffer);
}

export function readDeck(bytes: Uint8Array, { width, height }: GridSpec): Deck {
	const count = width * height;
	if (bytes.length !== count * 5) throw new Error("Invalid deck length");
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const heights = new Float32Array(count);
	const flags = new Uint8Array(count);
	for (let i = 0; i < count; i++) {
		heights[i] = view.getFloat32(i * 5, true);
		flags[i] = view.getUint8(i * 5 + 4);
	}
	return { heights, flags };
}

export function cellAt({ grid, metersPerUnit }: WalkGrid, { x, z }: Point): number {
	return gridIndex(grid, x * metersPerUnit, -z * metersPerUnit);
}

export function cellCenter({ grid, metersPerUnit }: WalkGrid, cell: number): Point {
	return {
		x: (grid.minEast + (cell % grid.width) + 0.5) / metersPerUnit,
		z: (Math.floor(cell / grid.width) - grid.maxNorth + 0.5) / metersPerUnit,
	};
}

export function deckHeight(deck: Deck | undefined, cell: number): number {
	return deck?.heights[cell] ?? NaN;
}

export function isEntrance(deck: Deck | undefined, cell: number): boolean {
	return ((deck?.flags[cell] ?? 0) & ENTRANCE) !== 0;
}

export function layerHeight(map: WalkGrid, point: LayerPoint): number {
	const { grid, metersPerUnit, deck } = map;
	const base = deckHeight(deck, cellAt(map, point));
	if (point.level === 0 || !Number.isFinite(base)) return groundHeight(map, point);
	const col = point.x * metersPerUnit - grid.minEast - 0.5;
	const row = point.z * metersPerUnit + grid.maxNorth - 0.5;
	const left = Math.floor(col);
	const top = Math.floor(row);
	let sum = 0;
	let weights = 0;
	for (const z of [top, top + 1]) {
		for (const x of [left, left + 1]) {
			if (x < 0 || x >= grid.width || z < 0 || z >= grid.height) continue;
			const height = deckHeight(deck, z * grid.width + x);
			if (!Number.isFinite(height) || Math.abs(height - base) > DECK_STEP) continue;
			const weight = (1 - Math.abs(col - x)) * (1 - Math.abs(row - z));
			sum += height * weight;
			weights += weight;
		}
	}
	return (weights > 0 ? sum / weights : base) / metersPerUnit;
}

function stepSurface(map: WalkGrid, from: number, level: Level, height: number, to: number): Level | undefined {
	if (to < 0 || to >= map.ground.heights.length) return undefined;
	if (from === to) return level;
	const deck = deckHeight(map.deck, to);
	if (Math.abs(deck - height) <= DECK_STEP) return 1;
	const ground = map.ground.heights[to] ?? NaN;
	if (deck - ground < HEADROOM || (level === 1 && Math.abs(ground - height) > DECK_STEP)) return undefined;
	return 0;
}

function tryMove(map: WalkGrid, from: LayerPoint, point: Point, radius: number): LayerPoint | undefined {
	const to = cellAt(map, point);
	if (to < 0) return undefined;
	const cell = cellAt(map, from);
	const height = cell === to ? 0 : layerHeight(map, from) * map.metersPerUnit;
	const level = stepSurface(map, cell, from.level, height, to);
	if (level === undefined || (level === 0 && !canStand(map, point, radius))) return undefined;
	return { ...point, level };
}

export function walkLayers(map: WalkGrid, from: LayerPoint, delta: Point, radius = PLAYER_RADIUS): LayerPoint {
	const steps = Math.max(1, Math.ceil(Math.hypot(delta.x, delta.z) * map.metersPerUnit * 4));
	const dx = delta.x / steps;
	const dz = delta.z / steps;
	let position = from;
	for (let i = 0; i < steps; i++) {
		const { x, z } = position;
		const next = tryMove(map, position, { x: x + dx, z: z + dz }, radius);
		if (next) position = next;
		else {
			if (dx !== 0) position = tryMove(map, position, { x: x + dx, z }, radius) ?? position;
			if (dz !== 0) position = tryMove(map, position, { x: position.x, z: z + dz }, radius) ?? position;
		}
	}
	return position;
}

export function nearestDeck(map: WalkGrid, point: Point, radius = 12): LayerPoint | undefined {
	const { grid, metersPerUnit, deck } = map;
	const col = point.x * metersPerUnit - grid.minEast - 0.5;
	const row = point.z * metersPerUnit + grid.maxNorth - 0.5;
	let best = radius * metersPerUnit;
	let closest: LayerPoint | undefined;
	for (let y = Math.max(0, Math.ceil(row - best)); y <= Math.min(grid.height - 1, Math.floor(row + best)); y++) {
		for (let x = Math.max(0, Math.ceil(col - best)); x <= Math.min(grid.width - 1, Math.floor(col + best)); x++) {
			const cell = y * grid.width + x;
			const distance = Math.hypot(x - col, y - row);
			if (distance >= best || !Number.isFinite(deckHeight(deck, cell))) continue;
			best = distance;
			closest = { ...cellCenter(map, cell), level: 1 };
		}
	}
	return closest;
}

export function cellStep(map: WalkGrid, from: number, to: number, level: Level): Level | undefined {
	const height = level === 0 ? (map.ground.heights[from] ?? NaN) : deckHeight(map.deck, from);
	const next = stepSurface(map, from, level, height, to);
	if (next !== 0) return next;
	const a = cellCenter(map, from);
	const b = cellCenter(map, to);
	if (!canStand(map, b, PLAYER_RADIUS)) return undefined;
	if (!canStand(map, { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }, PLAYER_RADIUS)) return undefined;
	return next;
}

export function reachableLayers(map: WalkGrid, origin: Point): Uint8Array {
	const size = map.grid.width * map.grid.height;
	const seen = new Uint8Array(size * 2);
	const start = nearestWalkable(map, origin, PLAYER_RADIUS);
	if (!start) return seen;
	const initial = cellAt(map, start);
	const queue = [initial];
	seen[initial] = 1;
	for (const current of queue) {
		const cell = current % size;
		for (const to of neighbors(cell, map.grid.width)) {
			const level = cellStep(map, cell, to, current < size ? 0 : 1);
			if (level === undefined) continue;
			const next = to + level * size;
			if ((seen[next] ?? 0) !== 0) continue;
			seen[next] = 1;
			queue.push(next);
		}
	}
	return seen;
}
