import { cellAt, cellCenter, cellStep, deckHeight, type Level } from "../deck.ts";
import { neighbors } from "../grid.ts";
import type { Point } from "../orbit.ts";
import { canStand, PLAYER_RADIUS, type WalkGrid } from "../walk.ts";
import { distanceBetween, type Fear, inSafety, SAFETY_RADIUS } from "./rules.ts";

const DIRECTIONS = [0, 1, 2, 3];
const REBUILD_SECONDS = 0.5;
const SEARCH_RADIUS = 64;
const SPAWN_MIN = 25;
const SPAWN_MAX = 45;
type PathPoint = Point & { level?: Level };
const WATCHED_SPEED_FACTOR = 0.15;
export const CATCH_RADIUS = 0.9;

export function isPursuerWatched(inView: boolean, reading: boolean): boolean {
	return inView && !reading;
}

function distanceToSegment(point: Point, a: Point, b: Point): number {
	const x = b.x - a.x;
	const z = b.z - a.z;
	const ratio = Math.min(1, Math.max(0, ((point.x - a.x) * x + (point.z - a.z) * z) / (x * x + z * z || 1)));
	return Math.hypot(point.x - a.x - x * ratio, point.z - a.z - z * ratio);
}

export class EscapePath {
	private readonly distances: Int32Array;
	private visited = 0;
	private readonly edges: Int32Array;
	private readonly safeCells: Uint8Array;
	private readonly exposedEdges: Uint8Array;
	private readonly queue: Int32Array;
	private readonly standable: Int8Array;
	private readonly size: number;

	constructor(
		private readonly map: WalkGrid,
		private readonly lamps: readonly Point[],
	) {
		this.size = map.grid.width * map.grid.height;
		const states = this.size * (map.deck ? 2 : 1);
		this.edges = new Int32Array(states * 4).fill(-2);
		this.safeCells = new Uint8Array(states);
		this.exposedEdges = new Uint8Array(states);
		this.queue = new Int32Array(states);
		this.standable = new Int8Array(states);
		this.distances = new Int32Array(states).fill(-1);
	}

	private canUse(index: number, point: PathPoint): boolean {
		if (this.standable[index] === 0) {
			const allowed =
				point.level === 1
					? Number.isFinite(deckHeight(this.map.deck, index % this.size))
					: canStand(this.map, point, PLAYER_RADIUS);
			this.standable[index] = allowed ? 1 : -1;
			this.safeCells[index] = inSafety(point, this.lamps) ? 1 : 0;
		}
		return this.standable[index] === 1;
	}

	private cacheEdges(index: number): void {
		const a = this.point(index);
		if (!a || this.edges[index * 4] !== -2) return;
		const cell = index % this.size;
		for (const [dir, neighbor] of neighbors(cell, this.map.grid.width).entries()) {
			const level = cellStep(this.map, cell, neighbor, a.level ?? 0);
			const next = level === undefined ? -1 : neighbor + level * this.size;
			this.edges[index * 4 + dir] = next;
			const b = this.point(next);
			if (!b) continue;
			const middle = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
			const from = a.level === 1 ? middle : a;
			const to = b.level === 1 ? middle : b;
			const exposed =
				(a.level === 1 && b.level === 1) ||
				!this.lamps.some((lamp) => distanceToSegment(lamp, from, to) <= SAFETY_RADIUS);
			if (exposed) this.exposedEdges[index] = (this.exposedEdges[index] ?? 0) | (1 << dir);
		}
	}

	point(index: number): PathPoint | undefined {
		if (index < 0 || index >= this.distances.length) return undefined;
		const point = cellCenter(this.map, index % this.size);
		return index < this.size ? point : { ...point, level: 1 };
	}

	levelAlong(point: Point, from: PathPoint, to: PathPoint): Level {
		return (cellAt(this.map, point) === cellAt(this.map, to) ? to.level : from.level) ?? 0;
	}

	cell(point: PathPoint): number {
		const { grid, metersPerUnit } = this.map;
		const offset = (point.level ?? 0) * this.size;
		const cell = cellAt(this.map, point);
		const index = cell < 0 ? -1 : cell + offset;
		const center = this.point(index);
		if (center && this.canUse(index, center)) return index;
		const col = point.x * metersPerUnit - grid.minEast - 0.5;
		const row = point.z * metersPerUnit + grid.maxNorth - 0.5;
		const range = SEARCH_RADIUS * metersPerUnit;
		let closest = -1;
		let best = SEARCH_RADIUS;
		for (let y = Math.max(0, Math.ceil(row - range)); y <= Math.min(grid.height - 1, row + range); y++) {
			for (let x = Math.max(0, Math.ceil(col - range)); x <= Math.min(grid.width - 1, col + range); x++) {
				const distance = Math.hypot(x - col, y - row) / metersPerUnit;
				if (distance >= best) continue;
				const candidate = y * grid.width + x + offset;
				const at = this.point(candidate);
				if (at && this.canUse(candidate, at)) {
					closest = candidate;
					best = distance;
				}
			}
		}
		return closest;
	}

	// The returned distances are valid until the next rebuild.
	field(player: PathPoint, respectSafety = true): Int32Array {
		const field = this.distances;
		for (let i = 0; i < this.visited; i++) field[this.queue[i] ?? -1] = -1;
		this.visited = 0;
		const origin = this.cell(player);
		if (origin < 0) return field;
		const safeOrigin = respectSafety && inSafety(player, this.lamps);
		this.queue[0] = origin;
		field[origin] = 0;
		const { grid, metersPerUnit } = this.map;
		const playerCol = player.x * metersPerUnit - grid.minEast - 0.5;
		const playerRow = player.z * metersPerUnit + grid.maxNorth - 0.5;
		const radiusSquared = (SEARCH_RADIUS * metersPerUnit) ** 2;
		let tail = 1;
		for (let head = 0; head < tail; head++) {
			const current = this.queue[head] ?? -1;
			const cost = (field[current] ?? -1) + 1;
			// Walk incoming edges so the field guides the hunter along valid outgoing moves.
			const inside =
				respectSafety &&
				((current === origin && this.safeCells[origin] === 1) || (safeOrigin && this.safeCells[current] === 1));
			const cell = current % this.size;
			for (const [dir, adjacent] of neighbors(cell, grid.width).entries()) {
				if (adjacent < 0 || adjacent >= this.size) continue;
				const dx = (adjacent % grid.width) - playerCol;
				const dz = Math.floor(adjacent / grid.width) - playerRow;
				if (dx * dx + dz * dz > radiusSquared) continue;
				const back = dir ^ 1;
				for (let next = adjacent; next < field.length; next += this.size) {
					if (field[next] !== -1) continue;
					const point = this.point(next);
					if (!point || !this.canUse(next, point)) continue;
					this.cacheEdges(next);
					if (this.edges[next * 4 + back] !== current) continue;
					// The distance field can escape the player's light without routing through other lights.
					if (respectSafety && !inside && !((this.exposedEdges[next] ?? 0) & (1 << back))) continue;
					field[next] = cost;
					this.queue[tail++] = next;
				}
			}
		}
		this.visited = tail;
		return field;
	}

	spawn(player: Point, watched: (point: PathPoint) => boolean): number {
		let farthest = -1;
		let best = -Infinity;
		let fallback = -1;
		let nearest = Infinity;
		for (let i = 0; i < this.visited; i++) {
			const index = this.queue[i] ?? -1;
			const point = this.point(index);
			if (!point || (this.safeCells[index] ?? 0) !== 0) continue;
			const distance = distanceBetween(point, player);
			if (distance < SPAWN_MIN) continue;
			if (distance <= SPAWN_MAX) {
				if (distance > best && !watched(point)) {
					farthest = index;
					best = distance;
				}
			} else if (farthest < 0 && distance < nearest && !watched(point)) {
				fallback = index;
				nearest = distance;
			}
		}
		return farthest >= 0 ? farthest : fallback;
	}

	next(from: number, field: Int32Array): number {
		let best = field[from] ?? -1;
		if (best < 0) return from;
		let next = from;
		this.cacheEdges(from);
		const edges = this.exposedEdges[from] ?? 0;
		for (const dir of DIRECTIONS) {
			if (!(edges & (1 << dir))) continue;
			const neighbor = this.edges[from * 4 + dir] ?? -1;
			const cost = field[neighbor] ?? -1;
			if (cost >= 0 && cost < best) {
				next = neighbor;
				best = cost;
			}
		}
		return next;
	}
}

export class Pursuer {
	position: PathPoint | undefined;
	private current = -1;
	private target = -1;
	private field: Int32Array | undefined;
	private sinceField = REBUILD_SECONDS;

	constructor(private readonly path: EscapePath) {}

	reset(): void {
		this.position = undefined;
		this.current = -1;
		this.target = -1;
		this.sinceField = REBUILD_SECONDS;
	}

	update(
		seconds: number,
		minutes: number,
		fear: Fear,
		player: PathPoint,
		watched: (point: PathPoint) => boolean,
		elapsed = seconds,
	): void {
		this.sinceField += elapsed;
		if (this.sinceField >= REBUILD_SECONDS || !this.field) {
			this.field = this.path.field(player);
			this.sinceField %= REBUILD_SECONDS;
			if (!this.position) {
				this.current = this.path.spawn(player, watched);
				this.target = this.current;
				this.position = this.path.point(this.current);
			}
		}
		let position = this.position;
		if (!position || distanceBetween(position, player) > SEARCH_RADIUS || (this.field[this.current] ?? -1) < 0) return;
		const speed = (2.2 + 0.2 * Math.floor(minutes / 60)) * (fear === "low" ? 0.8 : 1);
		let remaining = seconds * speed * (watched(position) ? WATCHED_SPEED_FACTOR : 1);
		while (remaining > 0) {
			const center = this.path.point(this.current);
			if (!center) break;
			if ((this.field[this.target] ?? -1) < 0) this.target = this.current;
			if (this.current === this.target && position.x === center.x && position.z === center.z) {
				this.target = this.path.next(this.current, this.field);
				if (this.target === this.current) break;
			}
			const destination = this.path.point(this.target);
			if (!destination || distanceBetween(destination, player) > SEARCH_RADIUS) break;
			const distance = distanceBetween(position, destination);
			if (remaining < distance) {
				const ratio = remaining / distance;
				const point = {
					x: position.x + (destination.x - position.x) * ratio,
					z: position.z + (destination.z - position.z) * ratio,
				};
				const level = this.path.levelAlong(point, center, destination);
				position = level === 1 ? { ...point, level } : point;
				break;
			}
			position = destination;
			this.current = this.target;
			remaining -= distance;
		}
		this.position = position;
	}
}
