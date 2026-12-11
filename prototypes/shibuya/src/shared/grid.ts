import type { Triangle } from "./geo.ts";

export interface GridSpec {
	minEast: number;
	maxNorth: number;
	width: number;
	height: number;
}

export interface RoadTriangle {
	positions: Triangle;
	kind: number;
}

export interface Ground {
	heights: Float32Array;
	kinds: Uint8Array;
	blocked: Uint8Array;
}

export function gridIndex(grid: GridSpec, east: number, north: number): number {
	const column = Math.floor(east - grid.minEast);
	const row = Math.floor(grid.maxNorth - north);
	return column < 0 || column >= grid.width || row < 0 || row >= grid.height ? -1 : row * grid.width + column;
}

export function isBlocked(grid: GridSpec, ground: Ground, east: number, north: number): boolean {
	const index = gridIndex(grid, east, north);
	return index < 0 || ground.blocked[index] !== 0;
}

export function sampleTriangle([a, b, c]: Triangle, east: number, north: number): number | undefined {
	const abx = b[0] - a[0];
	const aby = b[1] - a[1];
	const acx = c[0] - a[0];
	const acy = c[1] - a[1];
	const det = abx * acy - aby * acx;
	if (Math.abs(det) < 1e-10) return undefined;
	const x = east - a[0];
	const y = north - a[1];
	const u = (x * acy - y * acx) / det;
	const v = (abx * y - aby * x) / det;
	if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) return undefined;
	return a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]);
}

export function rasterize(
	grid: GridSpec,
	triangle: Triangle,
	visit: (index: number, east: number, north: number) => void,
) {
	const [a, b, c] = triangle;
	const minCol = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]) - grid.minEast));
	const maxCol = Math.min(grid.width - 1, Math.floor(Math.max(a[0], b[0], c[0]) - grid.minEast));
	const minRow = Math.max(0, Math.floor(grid.maxNorth - Math.max(a[1], b[1], c[1])));
	const maxRow = Math.min(grid.height - 1, Math.floor(grid.maxNorth - Math.min(a[1], b[1], c[1])));
	for (let row = minRow; row <= maxRow; row++) {
		for (let col = minCol; col <= maxCol; col++) {
			visit(row * grid.width + col, grid.minEast + col + 0.5, grid.maxNorth - row - 0.5);
		}
	}
}

function overlapsCell(triangle: Triangle, east: number, north: number): boolean {
	// The raster bounds test the cell axes. Test each triangle edge axis as well.
	const [a, b, c] = triangle;
	const edges = [
		[a, b],
		[b, c],
		[c, a],
	] as const;
	for (const [start, end] of edges) {
		const x = end[1] - start[1];
		const y = start[0] - end[0];
		const center = east * x + north * y;
		const radius = (Math.abs(x) + Math.abs(y)) / 2;
		const pa = a[0] * x + a[1] * y;
		const pb = b[0] * x + b[1] * y;
		const pc = c[0] * x + c[1] * y;
		if (Math.max(pa, pb, pc) < center - radius || Math.min(pa, pb, pc) > center + radius) return false;
	}
	return true;
}

export function footprintMinHeight(grid: GridSpec, heights: Float32Array, triangles: readonly Triangle[]): number {
	let min = Infinity;
	const sampleFootprint = (triangle: Triangle) => {
		rasterize(grid, triangle, (index, east, north) => {
			if (!overlapsCell(triangle, east, north)) return;
			const row = Math.floor(index / grid.width);
			const col = index % grid.width;
			for (let y = Math.max(0, row - 1); y <= Math.min(grid.height - 1, row + 1); y++) {
				for (let x = Math.max(0, col - 1); x <= Math.min(grid.width - 1, col + 1); x++) {
					min = Math.min(min, heights[y * grid.width + x] ?? Infinity);
				}
			}
		});
	};
	for (const triangle of triangles) sampleFootprint(triangle);
	return min;
}

const CLIFF_STEP_METERS = 1;

export function markCliffs(grid: GridSpec, ground: Ground, roadHeights: Float32Array): number {
	const { heights, blocked } = ground;
	let count = 0;
	for (const [index, height] of heights.entries()) {
		if (blocked[index] !== 0) continue;
		const road = Number.isFinite(roadHeights[index]);
		if (
			neighbors(index, grid.width).some(
				(next) =>
					!(road && Number.isFinite(roadHeights[next])) &&
					Math.abs(height - (heights[next] ?? height)) > CLIFF_STEP_METERS,
			)
		) {
			blocked[index] = 2;
			count++;
		}
	}
	return count;
}

const ROAD_TOLERANCE = 2.5;
const SMOOTH_PASSES = 30;
const MAX_ROAD_EDGE_STEP = 0.5;

export function isGroundRoadHeight(height: number, alignedDem: number): boolean {
	return Math.abs(height - alignedDem) <= ROAD_TOLERANCE;
}

export function median(values: number[]): number {
	values.sort((a, b) => a - b);
	const index = Math.floor(values.length / 2);
	const middle = values[index];
	if (middle === undefined) throw new Error("Cannot compute median of an empty sample");
	return values.length % 2 === 0 ? ((values[index - 1] ?? middle) + middle) / 2 : middle;
}

export function neighbors(index: number, width: number): number[] {
	return [index % width > 0 ? index - 1 : -1, index % width < width - 1 ? index + 1 : -1, index - width, index + width];
}

function fillResiduals({ width }: GridSpec, residuals: Float32Array): void {
	const queue: number[] = [];
	for (let i = 0; i < residuals.length; i++) {
		if (Number.isFinite(residuals[i])) queue.push(i);
	}
	if (queue.length === 0) {
		residuals.fill(0);
		return;
	}
	for (let head = 0; head < queue.length; head++) {
		const index = queue[head];
		if (index === undefined) throw new Error("Missing residual queue entry");
		const value = residuals[index] ?? 0;
		for (const neighbor of neighbors(index, width)) {
			if (Number.isNaN(residuals[neighbor])) {
				residuals[neighbor] = value;
				queue.push(neighbor);
			}
		}
	}
}

function smoothResiduals(
	{ width, height }: GridSpec,
	residuals: Float32Array,
	roads: Float32Array,
	dem: Float32Array,
	offset: number,
): Float32Array {
	const lower = new Float64Array(residuals.length).fill(-Infinity);
	const upper = new Float64Array(residuals.length).fill(Infinity);
	for (const [index, road] of roads.entries()) {
		if (!Number.isFinite(road)) continue;
		for (const neighbor of neighbors(index, width)) {
			if (!Number.isNaN(roads[neighbor])) continue;
			const base = (dem[neighbor] ?? 0) + offset;
			lower[neighbor] = Math.max(lower[neighbor] ?? -Infinity, road - MAX_ROAD_EDGE_STEP - base);
			upper[neighbor] = Math.min(upper[neighbor] ?? Infinity, road + MAX_ROAD_EDGE_STEP - base);
		}
	}
	let current = residuals;
	let next: Float32Array = new Float32Array(residuals.length);
	for (let pass = 0; pass < SMOOTH_PASSES; pass++) {
		for (let row = 0; row < height; row++) {
			for (let col = 0; col < width; col++) {
				const index = row * width + col;
				if (Number.isFinite(roads[index])) {
					next[index] = current[index] ?? 0;
					continue;
				}
				let sum = 0;
				let count = 0;
				for (let y = Math.max(0, row - 1); y <= Math.min(height - 1, row + 1); y++) {
					for (let x = Math.max(0, col - 1); x <= Math.min(width - 1, col + 1); x++) {
						sum += current[y * width + x] ?? 0;
						count++;
					}
				}
				const min = lower[index] ?? -Infinity;
				const max = upper[index] ?? Infinity;
				// When fixed roads disagree by more than twice the limit, minimize the larger step.
				next[index] = min > max ? (min + max) / 2 : Math.min(max, Math.max(min, sum / count));
			}
		}
		[current, next] = [next, current];
	}
	return current;
}

function openUnderpasses({ width, height }: GridSpec, kinds: Uint8Array, blocked: Uint8Array): number {
	const overlap = blocked.map((value, cell) => (value === 1 && (kinds[cell] ?? 0) > 0 ? 1 : 0));
	const offsets = [-width - 1, -width, -width + 1, -1, 0, 1, width - 1, width, width + 1];
	let opened = 0;
	// Dilate only the centers that survived the full 3 × 3 erosion.
	for (let row = 1; row < height - 1; row++) {
		for (let col = 1; col < width - 1; col++) {
			const center = row * width + col;
			if (!offsets.every((offset) => overlap[center + offset] === 1)) continue;
			for (const offset of offsets) {
				const cell = center + offset;
				if (blocked[cell] !== 1) continue;
				blocked[cell] = 0;
				opened++;
			}
		}
	}
	return opened;
}

export function buildGround(
	grid: GridSpec,
	roads: readonly RoadTriangle[],
	buildings: readonly Triangle[],
	dem: Float32Array,
) {
	const count = grid.width * grid.height;
	if (dem.length !== count || !dem.every((value) => Number.isFinite(value))) {
		throw new Error("Invalid DEM grid");
	}
	const roadHeights = new Float32Array(count).fill(NaN);
	const kinds = new Uint8Array(count);
	const blocked = new Uint8Array(count);
	const visitRoads = (visit: (index: number, up: number, kind: number) => void) => {
		for (const { positions, kind } of roads) {
			rasterize(grid, positions, (index, east, north) => {
				const up = sampleTriangle(positions, east, north);
				if (up !== undefined) visit(index, up, kind);
			});
		}
	};
	// Use one preliminary road height per cell, independent of triangle density.
	visitRoads((index, up) => {
		const previous = roadHeights[index];
		if (previous === undefined || Number.isNaN(previous) || up > previous) roadHeights[index] = up;
	});
	const differences = [];
	for (const [index, height] of roadHeights.entries()) {
		if (Number.isFinite(height)) differences.push(height - (dem[index] ?? 0));
	}
	const offset = differences.length === 0 ? 0 : median(differences);
	roadHeights.fill(NaN);
	const rejected = new Uint8Array(count);
	let elevatedCells = 0;
	visitRoads((index, up, kind) => {
		if (!isGroundRoadHeight(up, (dem[index] ?? 0) + offset)) {
			if (rejected[index] === 0) elevatedCells++;
			rejected[index] = 1;
			return;
		}
		const previous = roadHeights[index] ?? NaN;
		if (Number.isNaN(previous) || up >= previous) {
			roadHeights[index] = up;
			kinds[index] = kind;
		}
	});
	const residuals = roadHeights.map((height, index) => height - ((dem[index] ?? 0) + offset));
	fillResiduals(grid, residuals);
	const smoothed = smoothResiduals(grid, residuals, roadHeights, dem, offset);
	const heights = new Float32Array(count);
	let minHeight = Infinity;
	let maxHeight = -Infinity;
	for (const [index, height] of roadHeights.entries()) {
		const value = Number.isFinite(height) ? height : Math.fround((dem[index] ?? 0) + offset + (smoothed[index] ?? 0));
		heights[index] = value;
		minHeight = Math.min(minHeight, value);
		maxHeight = Math.max(maxHeight, value);
	}
	for (const triangle of buildings) {
		rasterize(grid, triangle, (index, east, north) => {
			if (overlapsCell(triangle, east, north)) blocked[index] = 1;
		});
	}
	const underpassCells = openUnderpasses(grid, kinds, blocked);
	return {
		ground: { heights, kinds, blocked },
		roadHeights,
		underpassCells,
		terrain: { offset, minHeight, maxHeight, elevatedCells },
	};
}
