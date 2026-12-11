import { readFile } from "node:fs/promises";
import type { DeckStair } from "../../prototypes/shibuya/src/shared/deckBuild.ts";
import type { GridSpec } from "../../prototypes/shibuya/src/shared/grid.ts";
import { cross, normalize, subtract } from "../../prototypes/shibuya/src/shared/planes.ts";
import { parseGlb } from "../../prototypes/shibuya/src/shared/b3dm.ts";
import type { Triangle, Vec3, enuFrame } from "../../prototypes/shibuya/src/shared/geo.ts";
import { bufferView, type DecodedTriangle } from "./decode.ts";
import { array, bridgeTiles, index, number, object } from "./fetch.ts";

function accessor(json: Record<string, unknown>, bin: Uint8Array, id: unknown, size: number, integer = false) {
	const spec = object(array(json["accessors"])[index(id)]);
	const type = size === 3 ? "VEC3" : "SCALAR";
	if (spec["type"] !== type || spec["componentType"] !== (integer ? 5125 : 5126)) {
		throw new Error("Unexpected bridge accessor type");
	}
	const view = object(array(json["bufferViews"])[index(spec["bufferView"])]);
	const bytes = bufferView(json, bin, spec["bufferView"]);
	const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const start = index(spec["byteOffset"] ?? 0);
	const stride = index(view["byteStride"] ?? size * 4);
	const count = index(spec["count"]);
	return {
		count,
		get(row: number, component = 0) {
			if (row >= count) throw new Error("Bridge accessor index out of bounds");
			const offset = start + row * stride + component * 4;
			return integer ? data.getUint32(offset, true) : data.getFloat32(offset, true);
		},
	};
}

function stringColumn(json: Record<string, unknown>, bin: Uint8Array, column: unknown, count: number) {
	const descriptor = object(column);
	if ((descriptor["stringOffsetType"] ?? "UINT32") !== "UINT32") throw new Error("Unsupported bridge string offsets");
	const values = bufferView(json, bin, descriptor["values"]);
	const bytes = bufferView(json, bin, descriptor["stringOffsets"]);
	const offsets = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const decoder = new TextDecoder();
	return Array.from({ length: count }, (_, row) =>
		decoder.decode(values.subarray(offsets.getUint32(row * 4, true), offsets.getUint32((row + 1) * 4, true))),
	);
}

function decodeBridges(bytes: Uint8Array, frame: ReturnType<typeof enuFrame>) {
	const { json: raw, bin } = parseGlb(bytes);
	const json = object(raw);
	const metadata = object(object(json["extensions"])["EXT_structural_metadata"]);
	const tables = array(metadata["propertyTables"]);
	const table = object(tables[0]);
	if (tables.length !== 1 || table["class"] !== "brid_Bridge") throw new Error("Missing bridge metadata table");
	const properties = object(table["properties"]);
	const count = index(table["count"]);
	const ids = stringColumn(json, bin, properties["gml_id"], count);
	const names = stringColumn(json, bin, properties["brid_function"], count);
	const features = ids.map((id, row) => ({ id, name: names[row] ?? "", triangles: new Array<DecodedTriangle>() }));
	for (const node of array(json["nodes"]).map((value) => object(value))) {
		const transform = array(node["translation"]);
		const center: Vec3 = [number(transform[0]), number(transform[1]), number(transform[2])];
		const mesh = object(array(json["meshes"])[index(node["mesh"])]);
		for (const primitive of array(mesh["primitives"]).map((value) => object(value))) {
			const attributes = object(primitive["attributes"]);
			const positions = accessor(json, bin, attributes["POSITION"], 3);
			const normals = accessor(json, bin, attributes["NORMAL"], 3);
			const rows = accessor(json, bin, attributes["_FEATURE_ID_0"], 1);
			const indices = accessor(json, bin, primitive["indices"], 1, true);
			if ((primitive["mode"] ?? 4) !== 4 || indices.count % 3 !== 0) throw new Error("Expected bridge triangles");
			for (let i = 0; i < indices.count; i += 3) {
				const a = indices.get(i);
				const b = indices.get(i + 1);
				const c = indices.get(i + 2);
				const row = index(rows.get(a));
				const feature = features[row];
				if (!feature || rows.get(b) !== row || rows.get(c) !== row) throw new Error("Invalid bridge feature ID");
				const position = (v: number): Vec3 =>
					frame.position([
						center[0] + positions.get(v),
						-center[2] - positions.get(v, 2),
						center[1] + positions.get(v, 1),
					]);
				const normal = (v: number): Vec3 => frame.direction([normals.get(v), -normals.get(v, 2), normals.get(v, 1)]);
				const triangle: Triangle = [position(a), position(b), position(c)];
				feature.triangles.push({ positions: triangle, normals: [normal(a), normal(b), normal(c)], texture: null });
			}
		}
	}
	return features.filter(({ triangles }) => triangles.length > 0);
}

export async function loadBridges(frame: ReturnType<typeof enuFrame>) {
	const config: unknown = JSON.parse(
		await readFile(new URL("../../prototypes/shibuya/art/decks.json", import.meta.url), "utf8"),
	);
	const walkable = new Set(array(object(config)["walkable"]));
	const deepest = new Map<string, ReturnType<typeof decodeBridges>[number] & { depth: number; walkable: boolean }>();
	for await (const { depth, bytes } of bridgeTiles()) {
		for (const bridge of decodeBridges(bytes, frame)) {
			const previous = deepest.get(bridge.id);
			if (previous && previous.depth >= depth) continue;
			deepest.set(bridge.id, { ...bridge, depth, walkable: walkable.has(bridge.id) });
		}
	}
	for (const id of walkable) {
		if (typeof id !== "string" || !deepest.has(id)) throw new Error(`Walkable bridge was not found: ${String(id)}`);
	}
	return [...deepest.values()];
}

function bottom([x, y, z]: Vec3): Vec3 {
	return [x, y, z - 0.25];
}

export function stairTriangles(grid: GridSpec, { top, dx, dz, high, low, length }: DeckStair): DecodedTriangle[] {
	const east = grid.minEast + (top % grid.width) + 0.5;
	const north = grid.maxNorth - Math.floor(top / grid.width) - 0.5;
	const point = (step: number, side: number, y: number): Vec3 => [
		east + step * dx + side * dz,
		north - step * dz + side * dx,
		y,
	];
	const triangles: DecodedTriangle[] = [];
	const add = (positions: Triangle) => {
		const [a, b, c] = positions;
		const normal = normalize(cross(subtract(b, a), subtract(c, a)));
		triangles.push({ positions, normals: [normal, normal, normal], texture: null });
	};
	for (let i = 0; i < length; i++) {
		const upper = high + (low - high) * (i / length);
		const lower = high + (low - high) * ((i + 1) / length);
		const a = point(i, -1.5, upper);
		const b = point(i + 1, -1.5, lower);
		const c = point(i + 1, 1.5, lower);
		const d = point(i, 1.5, upper);
		add([a, b, c]);
		add([a, c, d]);
		add([b, a, bottom(a)]);
		add([b, bottom(a), bottom(b)]);
		add([d, c, bottom(c)]);
		add([d, bottom(c), bottom(d)]);
		add([bottom(a), bottom(c), bottom(b)]);
		add([bottom(a), bottom(d), bottom(c)]);
	}
	return triangles;
}

export const BRIDGE_SHEET = { width: 24, height: 8 };

export function bridgePixels(): Uint8Array {
	const { width, height } = BRIDGE_SHEET;
	const pixels = new Uint8Array(width * height * 3);
	const bases = [
		[116, 121, 124],
		[69, 73, 78],
		[121, 128, 131],
	];
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const tile = Math.floor(x / 8);
			const shade = (tile === 2 && (y === 1 || y === 4 || y === 7) ? -35 : 0) + ((x * 13 + y * 17) % 7) - 3;
			pixels.set(
				(bases[tile] ?? []).map((channel) => channel + shade),
				(y * width + x) * 3,
			);
		}
	}
	return pixels;
}
