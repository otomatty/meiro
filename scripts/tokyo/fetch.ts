import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
	DEM_TILE_SIZE,
	DEM_ZOOM,
	demPixel,
	demSampler,
	demTileKey,
	parseDemTile,
} from "../../prototypes/shibuya/src/shared/dem.ts";
import { enuFrame } from "../../prototypes/shibuya/src/shared/geo.ts";
import type { GridSpec } from "../../prototypes/shibuya/src/shared/grid.ts";

export const CENTER = { latitude: 35.6595, longitude: 139.7005, height: 0 };
export const RADIUS = 300;
export const TOKYO_CACHE_DIR = process.env["TOKYO_CACHE_DIR"] ?? ".cache/tokyo";
export const DATASETS = {
	brid_lod2:
		"https://assets.cms.plateau.reearth.io/assets/37/acee1e-84d2-457d-a6a6-486d52cdb1a1/13113_shibuya-ku_pref_2025_citygml_1_op_brid_3dtiles_lod2/",
	bldg_lod2:
		"https://assets.cms.plateau.reearth.io/assets/16/b016d3-42ef-4428-ad99-d229310b39fd/13113_shibuya-ku_pref_2025_citygml_1_op_bldg_3dtiles_13113_shibuya-ku_lod2/",
	tran_lod3:
		"https://assets.cms.plateau.reearth.io/assets/ba/3b3ca7-270b-4fd9-b355-27b1ea7d7df5/13113_shibuya-ku_pref_2025_citygml_1_op_tran_3dtiles_lod3/",
	frn_lod3:
		"https://assets.cms.plateau.reearth.io/assets/ec/00bf52-fdbf-4c0c-8ed8-3a9e1f5ea146/13113_shibuya-ku_pref_2025_citygml_1_op_frn_3dtiles_lod3/",
};

export function object(value: unknown): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Expected JSON object");
	return Object.fromEntries(Object.entries(value));
}

export function array(value: unknown): unknown[] {
	if (!Array.isArray(value)) throw new Error("Expected JSON array");
	return value;
}

export function number(value: unknown): number {
	if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Expected finite number");
	return value;
}

export function index(value: unknown): number {
	const result = number(value);
	if (!Number.isSafeInteger(result) || result < 0) throw new Error("Expected nonnegative integer");
	return result;
}

function cached(dataset: keyof typeof DATASETS, path: string): Promise<Uint8Array> {
	const pattern = dataset === "brid_lod2" ? /^\d+\/\d+\/\d+_brid_Bridge\.glb$/u : /^data\/data\d+\.b3dm$/u;
	if (path !== "tileset.json" && !pattern.test(path)) throw new Error(`Invalid tile URI: ${path}`);
	return cachedFile(join(dataset, path), new URL(path, DATASETS[dataset]));
}

async function cachedFile(path: string, url: URL): Promise<Uint8Array> {
	const filename = join(TOKYO_CACHE_DIR, path);
	try {
		return await readFile(filename);
	} catch (error) {
		if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
	}
	const response = await fetch(url);
	if (!response.ok) throw new Error(`Could not download ${url.href}: ${response.status}`);
	const bytes = new Uint8Array(await response.arrayBuffer());
	await mkdir(dirname(filename), { recursive: true });
	await writeFile(filename, bytes);
	return bytes;
}

function chunkRegion() {
	const { geodetic } = enuFrame(CENTER);
	const corners = [-RADIUS, RADIUS].flatMap((east) => [-RADIUS, RADIUS].map((north) => geodetic(east, north)));
	const longitude = corners.map((corner) => (corner.longitude * Math.PI) / 180);
	const latitude = corners.map((corner) => (corner.latitude * Math.PI) / 180);
	return {
		west: Math.min(...longitude),
		east: Math.max(...longitude),
		south: Math.min(...latitude),
		north: Math.max(...latitude),
	};
}

async function* tileUris(dataset: keyof typeof DATASETS): AsyncGenerator<string> {
	const json: unknown = JSON.parse(new TextDecoder().decode(await cached(dataset, "tileset.json")));
	const { west, south, east, north } = chunkRegion();
	function overlaps(volume: unknown): boolean {
		const [w, s, e, n] = array(object(volume)["region"]).map((coordinate) => number(coordinate));
		if (w === undefined || s === undefined || e === undefined || n === undefined)
			throw new Error("Invalid tile region");
		return w <= east && e >= west && s <= north && n >= south;
	}
	function* walk(value: unknown): Generator<string> {
		const node = object(value);
		if (!overlaps(node["boundingVolume"])) return;
		const children = array(node["children"] ?? []);
		for (const child of children) yield* walk(child);
		if ((children.length === 0 || dataset === "brid_lod2") && node["content"] !== undefined) {
			const content = object(node["content"]);
			if (content["boundingVolume"] !== undefined && !overlaps(content["boundingVolume"])) return;
			const uri = content["uri"];
			if (typeof uri !== "string") throw new Error("Missing tile URI");
			yield uri;
		}
	}
	yield* walk(object(json)["root"]);
}

export async function* tiles(dataset: Exclude<keyof typeof DATASETS, "brid_lod2">): AsyncGenerator<Uint8Array> {
	for await (const uri of tileUris(dataset)) yield cached(dataset, uri);
}

export async function* bridgeTiles() {
	for await (const uri of tileUris("brid_lod2")) {
		yield { depth: index(Number(uri.split("/")[0])), bytes: await cached("brid_lod2", uri) };
	}
}

export async function loadDem(grid: GridSpec): Promise<Float32Array> {
	const { geodetic } = enuFrame(CENTER);
	const pixel = (east: number, north: number) => {
		const { latitude, longitude } = geodetic(east, north);
		return demPixel(latitude, longitude);
	};
	const corners = [grid.minEast, grid.minEast + grid.width].flatMap((east) =>
		[grid.maxNorth, grid.maxNorth - grid.height].map((north) => pixel(east, north)),
	);
	const minX = Math.floor(Math.min(...corners.map(({ x }) => x)) / DEM_TILE_SIZE);
	const maxX = Math.floor((Math.floor(Math.max(...corners.map(({ x }) => x))) + 1) / DEM_TILE_SIZE);
	const minY = Math.floor(Math.min(...corners.map(({ y }) => y)) / DEM_TILE_SIZE);
	const maxY = Math.floor((Math.floor(Math.max(...corners.map(({ y }) => y))) + 1) / DEM_TILE_SIZE);
	const loads: Promise<readonly [string, Float32Array]>[] = [];
	for (let y = minY; y <= maxY; y++) {
		for (let x = minX; x <= maxX; x++) {
			const key = demTileKey(x, y);
			const path = `dem5a/${DEM_ZOOM}/${key}.txt`;
			const url = new URL(path, "https://cyberjapandata.gsi.go.jp/xyz/");
			loads.push(cachedFile(path, url).then((bytes) => [key, parseDemTile(new TextDecoder().decode(bytes))]));
		}
	}
	const demTiles = new Map(await Promise.all(loads));
	const sample = demSampler(demTiles, DEM_TILE_SIZE * Math.max(maxX - minX + 1, maxY - minY + 1));
	const dem = new Float32Array(grid.width * grid.height);
	for (let row = 0; row < grid.height; row++) {
		for (let col = 0; col < grid.width; col++) {
			const { x, y } = pixel(grid.minEast + col + 0.5, grid.maxNorth - row - 0.5);
			dem[row * grid.width + col] = sample(x, y);
		}
	}
	return dem;
}
