import type { Geodetic, Vec3 } from "./geo.ts";
import type { GridSpec, Ground } from "./grid.ts";

export interface BuildingInfo {
	id: string;
	kind: "building" | "furniture" | "bridge";
	name: string | null;
	usage: string | null;
	height: number | null;
	storeys: number | null;
	firstVertex: number;
	vertexCount: number;
	bounds: { min: Vec3; max: Vec3 };
}

export const BUILDINGS_LAYOUT = {
	file: "buildings.bin",
	byteOrder: "little-endian",
	strideBytes: 16,
	topology: "triangles",
	position: { type: "uint16", components: 3, offset: 0 },
	normal: { type: "int8", components: 3, offset: 6 },
	uv: { type: "uint16", components: 2, offset: 10, origin: "top-left" },
	building: { type: "uint16", offset: 14 },
} as const;

export const GROUND_LAYOUT = {
	file: "ground.bin",
	byteOrder: "little-endian",
	strideBytes: 6,
	order: "row-major, north to south, west to east",
	height: { type: "float32", offset: 0, unit: "meter above origin" },
	kind: { type: "uint8", offset: 4 },
	blocked: { type: "uint8", offset: 5 },
} as const;

export const CHUNK_SIZE = 150;
const UINT16_MAX = 65535;

export type Quantization = BuildingInfo["bounds"];

export interface ChunkLocation {
	id: string;
	dir: string;
	minEast: number;
	maxNorth: number;
	size: number;
}

export interface Chunk {
	quantization: Quantization;
	atlas: { file: "atlas.png"; width: number; height: number };
	buildings: BuildingInfo[];
	binaries: { buildings: typeof BUILDINGS_LAYOUT };
}

export interface World {
	version: 4;
	center: Geodetic;
	metersPerUnit: number;
	grid: GridSpec & { cellMeters: 1; pixelsPerMeter: number };
	ground: "ground.bin";
	deck: "deck.bin";
	terrain: { offset: number; minHeight: number; maxHeight: number; elevatedCells: number };
	chunks: ChunkLocation[];
	attribution: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

export function chunkLocations(grid: GridSpec): ChunkLocation[] {
	const locations: ChunkLocation[] = [];
	for (let row = 0; row < grid.height / CHUNK_SIZE; row++) {
		for (let col = 0; col < grid.width / CHUNK_SIZE; col++) {
			const id = `c${col}_${row}`;
			locations.push({
				id,
				dir: id,
				minEast: grid.minEast + col * CHUNK_SIZE,
				maxNorth: grid.maxNorth - row * CHUNK_SIZE,
				size: CHUNK_SIZE,
			});
		}
	}
	return locations;
}

export function readWorld(data: unknown): World {
	if (!isObject(data) || data["version"] !== 4 || data["ground"] !== "ground.bin" || data["deck"] !== "deck.bin") {
		throw new Error("world.json の形式が不正です");
	}
	const { center, metersPerUnit, grid, terrain, chunks, attribution } = data;
	if (
		!isObject(center) ||
		!finite(center["latitude"]) ||
		Math.abs(center["latitude"]) > 90 ||
		!finite(center["longitude"]) ||
		Math.abs(center["longitude"]) > 180 ||
		!finite(center["height"]) ||
		!finite(metersPerUnit) ||
		metersPerUnit <= 0 ||
		typeof attribution !== "string" ||
		attribution.trim() === ""
	) {
		throw new Error("world.json の原点、縮尺または出典が不正です");
	}
	if (
		!isObject(grid) ||
		grid["cellMeters"] !== 1 ||
		grid["pixelsPerMeter"] !== 4 ||
		!finite(grid["minEast"]) ||
		!finite(grid["maxNorth"]) ||
		!finite(grid["width"]) ||
		grid["width"] <= 0 ||
		grid["width"] % CHUNK_SIZE !== 0 ||
		!finite(grid["height"]) ||
		grid["height"] <= 0 ||
		grid["height"] % CHUNK_SIZE !== 0
	) {
		throw new Error("world.json の地面の格子が不正です");
	}
	if (
		!isObject(terrain) ||
		!finite(terrain["offset"]) ||
		!finite(terrain["minHeight"]) ||
		!finite(terrain["maxHeight"]) ||
		terrain["minHeight"] > terrain["maxHeight"] ||
		!finite(terrain["elevatedCells"]) ||
		!Number.isSafeInteger(terrain["elevatedCells"]) ||
		terrain["elevatedCells"] < 0 ||
		terrain["elevatedCells"] > grid["width"] * grid["height"]
	) {
		throw new Error("world.json の標高情報が不正です");
	}
	if (!Array.isArray(chunks) || chunks.length !== (grid["width"] / CHUNK_SIZE) * (grid["height"] / CHUNK_SIZE)) {
		throw new Error("world.json の区画一覧が不正です");
	}
	const entries: readonly unknown[] = chunks;
	const byId = new Map(entries.filter((entry) => isObject(entry)).map((entry) => [entry["id"], entry]));
	const locations = chunkLocations({
		minEast: grid["minEast"],
		maxNorth: grid["maxNorth"],
		width: grid["width"],
		height: grid["height"],
	});
	for (const { id, minEast, maxNorth, size } of locations) {
		const entry = byId.get(id);
		if (
			entry?.["dir"] !== id ||
			entry["minEast"] !== minEast ||
			entry["maxNorth"] !== maxNorth ||
			entry["size"] !== size
		) {
			throw new Error(`world.json の区画 ${id} が不正です`);
		}
	}

	return {
		version: 4,
		center: { latitude: center["latitude"], longitude: center["longitude"], height: center["height"] },
		metersPerUnit,
		grid: {
			minEast: grid["minEast"],
			maxNorth: grid["maxNorth"],
			width: grid["width"],
			height: grid["height"],
			cellMeters: 1,
			pixelsPerMeter: 4,
		},
		ground: "ground.bin",
		deck: "deck.bin",
		terrain: {
			offset: terrain["offset"],
			minHeight: terrain["minHeight"],
			maxHeight: terrain["maxHeight"],
			elevatedCells: terrain["elevatedCells"],
		},
		chunks: locations,
		attribution,
	};
}

export interface BuildingVertex {
	position: Vec3;
	normal: Vec3;
	uv: readonly [number, number];
	building: number;
}

export function vertexBounds(vertices: readonly BuildingVertex[], start = 0): Quantization {
	if (start === vertices.length) return { min: [0, 0, 0], max: [0, 0, 0] };
	const min: [number, number, number] = [Infinity, Infinity, Infinity];
	const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
	for (let i = start; i < vertices.length; i++) {
		const vertex = vertices[i];
		if (vertex === undefined) throw new Error("Missing building vertex");
		for (const axis of [0, 1, 2] as const) {
			min[axis] = Math.min(min[axis], vertex.position[axis]);
			max[axis] = Math.max(max[axis], vertex.position[axis]);
		}
	}
	return { min, max };
}

export function extendSkirt(
	vertices: BuildingVertex[],
	start: number,
	base: number,
	groundMinMeters: number,
	metersPerUnit: number,
): number {
	const target = (groundMinMeters - 0.5) / metersPerUnit;
	let lowered = 0;
	for (let i = start; i < vertices.length; i++) {
		const vertex = vertices[i];
		if (vertex === undefined) throw new Error("Missing building vertex");
		const [x, y, z] = vertex.position;
		if (y <= base + 0.3 / metersPerUnit && y > target) {
			vertex.position = [x, target, z];
			lowered = Math.max(lowered, (y - target) * metersPerUnit);
		}
	}
	return lowered;
}

function unsigned(value: number): number {
	return Math.round(Math.max(0, Math.min(1, value)) * UINT16_MAX);
}

export function writeBuildings(vertices: readonly BuildingVertex[], { min, max }: Quantization): Uint8Array {
	const { strideBytes, normal, uv, building } = BUILDINGS_LAYOUT;
	const view = new DataView(new ArrayBuffer(vertices.length * strideBytes));
	for (const [index, vertex] of vertices.entries()) {
		if (!Number.isInteger(vertex.building) || vertex.building < 0 || vertex.building > UINT16_MAX) {
			throw new Error("Building number exceeds uint16 range");
		}
		const start = index * strideBytes;
		for (const axis of [0, 1, 2] as const) {
			const span = max[axis] - min[axis];
			view.setUint16(start + axis * 2, unsigned(span === 0 ? 0 : (vertex.position[axis] - min[axis]) / span), true);
			view.setInt8(start + normal.offset + axis, Math.round(Math.max(-1, Math.min(1, vertex.normal[axis])) * 127));
		}
		view.setUint16(start + uv.offset, unsigned(vertex.uv[0]), true);
		view.setUint16(start + uv.offset + 2, unsigned(vertex.uv[1]), true);
		view.setUint16(start + building.offset, vertex.building, true);
	}
	return new Uint8Array(view.buffer);
}

export function readBuildings(bytes: Uint8Array, { min, max }: Quantization) {
	const { strideBytes, normal, uv, building } = BUILDINGS_LAYOUT;
	if (bytes.length % strideBytes !== 0) throw new Error("Invalid buildings length");
	const count = bytes.length / strideBytes;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const positions = new Float32Array(count * 3);
	const normals = new Int8Array(count * 3);
	const uvs = new Uint16Array(count * 2);
	const ids = new Uint16Array(count);
	for (let index = 0; index < count; index++) {
		const start = index * strideBytes;
		for (const axis of [0, 1, 2] as const) {
			positions[index * 3 + axis] =
				min[axis] + ((max[axis] - min[axis]) * view.getUint16(start + axis * 2, true)) / UINT16_MAX;
			normals[index * 3 + axis] = view.getInt8(start + normal.offset + axis);
		}
		uvs[index * 2] = view.getUint16(start + uv.offset, true);
		uvs[index * 2 + 1] = view.getUint16(start + uv.offset + 2, true);
		ids[index] = view.getUint16(start + building.offset, true);
	}
	return { positions, normals, uvs, ids };
}

export function writeGround({ heights, kinds, blocked }: Ground): Uint8Array {
	if (heights.length !== kinds.length || heights.length !== blocked.length) throw new Error("Invalid ground arrays");
	const { strideBytes, kind, blocked: collision } = GROUND_LAYOUT;
	const view = new DataView(new ArrayBuffer(heights.length * strideBytes));
	for (const [index, height] of heights.entries()) {
		const offset = index * strideBytes;
		view.setFloat32(offset, height, true);
		view.setUint8(offset + kind.offset, kinds[index] ?? 0);
		view.setUint8(offset + collision.offset, blocked[index] ?? 0);
	}
	return new Uint8Array(view.buffer);
}

export function readGround(bytes: Uint8Array, { width, height }: GridSpec): Ground {
	const count = width * height;
	const { strideBytes, kind, blocked: collision } = GROUND_LAYOUT;
	if (bytes.length !== count * strideBytes) throw new Error("Invalid ground length");
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const heights = new Float32Array(count);
	const kinds = new Uint8Array(count);
	const blocked = new Uint8Array(count);
	for (let index = 0; index < count; index++) {
		const offset = index * strideBytes;
		const elevation = view.getFloat32(offset, true);
		if (!Number.isFinite(elevation)) throw new Error("Invalid ground height");
		heights[index] = elevation;
		kinds[index] = view.getUint8(offset + kind.offset);
		blocked[index] = view.getUint8(offset + collision.offset);
	}
	return { heights, kinds, blocked };
}
