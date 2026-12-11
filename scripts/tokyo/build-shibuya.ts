import {
	cellCenter,
	cellStep,
	reachableLayers,
	walkLayers,
	writeDeck,
} from "../../prototypes/shibuya/src/shared/deck.ts";
import {
	addDeckStairs,
	entranceGroups,
	pruneDeck,
	rasterDeck,
	surfaceUp,
} from "../../prototypes/shibuya/src/shared/deckBuild.ts";
import { BRIDGE_SHEET, loadBridges, stairTriangles } from "./bridges.ts";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import {
	BUILDINGS_LAYOUT,
	chunkLocations,
	extendSkirt,
	vertexBounds,
	writeBuildings,
	writeGround,
} from "../../prototypes/shibuya/src/shared/chunkFormat.ts";
import type {
	BuildingInfo,
	BuildingVertex,
	Chunk,
	ChunkLocation,
	World,
} from "../../prototypes/shibuya/src/shared/chunkFormat.ts";
import { METERS_PER_UNIT, enuFrame, enuToGame } from "../../prototypes/shibuya/src/shared/geo.ts";
import type { Geodetic, Vec3 } from "../../prototypes/shibuya/src/shared/geo.ts";
import {
	buildGround,
	footprintMinHeight,
	markCliffs,
	median,
	neighbors,
	sampleTriangle,
} from "../../prototypes/shibuya/src/shared/grid.ts";
import type { Ground, RoadTriangle } from "../../prototypes/shibuya/src/shared/grid.ts";
import { AtlasOverflow, packAtlas } from "../../prototypes/shibuya/src/shared/pack.ts";
import { RASTER_PADDING } from "../../prototypes/shibuya/src/shared/raster.ts";
import { cross, dot, groupPlanes, normalize, subtract } from "../../prototypes/shibuya/src/shared/planes.ts";
import { parseRights } from "../../prototypes/shibuya/src/shared/rights.ts";
import { column, decodedTiles } from "./decode.ts";
import type { DecodedTriangle } from "./decode.ts";
import { PLAYER_RADIUS, reachableCells } from "../../prototypes/shibuya/src/shared/walk.ts";
import { CENTER, DATASETS, RADIUS, loadDem, tiles } from "./fetch.ts";
import { GROUND_PIXELS_PER_METER, groundPng, layoutBuilding, writeBuildingAtlas } from "./images.ts";

const OUT = new URL("../../prototypes/shibuya/public/chunk/", import.meta.url);
const PUBLIC_OUT = new URL("../../prototypes/shibuya/public/chunk-public/", import.meta.url);
const RIGHTS = new URL("../../prototypes/shibuya/art/rights.json", import.meta.url);
const PIXELS_PER_METER = 4;
const ROOF_PIXELS_PER_METER = 2;
const GRID = { minEast: -RADIUS, maxNorth: RADIUS, width: RADIUS * 2, height: RADIUS * 2 };
const CHUNKS = chunkLocations(GRID);
const ELEVATION_CREDIT =
	"標高: 国土地理院 標高タイル(DEM5A)を加工して使用。https://maps.gsi.go.jp/development/ichiran.html";
const ROAD_KINDS = new Map<unknown, number>([
	["車道部", 1],
	["車道交差部", 2],
	["歩道部", 3],
	["島", 4],
]);

function nearestRoadHeight(roads: readonly RoadTriangle[]): number {
	let distance = Infinity;
	let up = NaN;
	const consider = (candidateDistance: number, candidateUp: number) => {
		if (candidateDistance < distance || (candidateDistance === distance && candidateUp > up)) {
			distance = candidateDistance;
			up = candidateUp;
		}
	};
	for (const { positions: triangle } of roads) {
		const atOrigin = sampleTriangle(triangle, 0, 0);
		if (atOrigin !== undefined) {
			consider(0, atOrigin);
			continue;
		}
		const [a, b, c] = triangle;
		for (const [start, end] of [
			[a, b],
			[b, c],
			[c, a],
		] as const) {
			const [x, y, z] = subtract(end, start);
			const length = x * x + y * y;
			const mix = length === 0 ? 0 : Math.max(0, Math.min(1, -(start[0] * x + start[1] * y) / length));
			consider(Math.hypot(start[0] + mix * x, start[1] + mix * y), start[2] + mix * z);
		}
	}
	if (!Number.isFinite(up)) throw new Error("No road surface near chunk origin");
	return up;
}

function modelChunk(triangles: readonly DecodedTriangle[]): string | undefined {
	let minEast = Infinity;
	let maxEast = -Infinity;
	let minNorth = Infinity;
	let maxNorth = -Infinity;
	for (const { positions } of triangles) {
		for (const [east, north] of positions) {
			minEast = Math.min(minEast, east);
			maxEast = Math.max(maxEast, east);
			minNorth = Math.min(minNorth, north);
			maxNorth = Math.max(maxNorth, north);
		}
	}
	return chunkAt((minEast + maxEast) / 2, (minNorth + maxNorth) / 2);
}

function chunkAt(east: number, north: number): string | undefined {
	return CHUNKS.find(
		({ minEast: west, maxNorth: top, size }) =>
			east >= west && east < west + size && north <= top && north > top - size,
	)?.id;
}

type BuildingTags = Pick<BuildingInfo, "id" | "kind" | "name" | "usage" | "height" | "storeys">;

async function loadBuildings(origin: Geodetic, dataset: "bldg_lod2" | "frn_lod3", kind: BuildingInfo["kind"]) {
	const buildings = new Map<string, { tags: BuildingTags; triangles: DecodedTriangle[]; chunkId: string }>();
	for await (const { features, batch, binary } of decodedTiles(tiles(dataset), enuFrame(origin))) {
		for (const [row, triangles] of features) {
			const attr = (key: string) => column(batch, binary, key, row);
			const id = attr("gml_id");
			if (typeof id !== "string" || id.length === 0) throw new Error("Missing building gml_id");
			if (buildings.has(id)) continue;
			const chunkId = modelChunk(triangles);
			if (chunkId === undefined) continue;
			const text = (key: string) => {
				const value = attr(key);
				return typeof value === "string" ? value : null;
			};
			const positive = (key: string) => {
				const value = attr(key);
				return typeof value === "number" && Number.isFinite(value) && value > 0 && value !== 9999 ? value : null;
			};
			buildings.set(id, {
				tags: {
					id,
					kind,
					name: text("gml:name"),
					usage: text("bldg:usage"),
					height: positive("bldg:measuredHeight"),
					storeys: positive("bldg:storeysAboveGround"),
				},
				triangles,
				chunkId,
			});
		}
	}
	return buildings;
}

function attribution(): string {
	return `# 出典

国土交通省 Project PLATEAU「3D 都市モデル（東京都渋谷区）2025 年度」を加工して作成。

- [建築物モデル（渋谷区）LOD2・テクスチャ付き 3D Tiles](${DATASETS.bldg_lod2}tileset.json)
- [道路モデル（渋谷区）LOD3 3D Tiles](${DATASETS.tran_lod3}tileset.json)
- [都市設備モデル（渋谷区）LOD3 3D Tiles](${DATASETS.frn_lod3}tileset.json)
- [橋梁モデル（渋谷区）LOD2 3D Tiles](${DATASETS.brid_lod2}tileset.json)

元データは PLATEAU のデータ目録([https://api.plateauview.mlit.go.jp/datacatalog/plateau-datasets](https://api.plateauview.mlit.go.jp/datacatalog/plateau-datasets))の \`13113_bldg_lod2\`、\`13113_tran_lod3\`、\`13113_frn_lod3\`、\`13113_brid_lod2\` です。ライセンスと利用条件は [PLATEAU の案内](https://www.mlit.go.jp/plateau/start-guide/)と各データの配布ページに従います。

${ELEVATION_CREDIT}
`;
}

function atlasLayout(
	buildings: readonly {
		tags: BuildingTags;
		planes: ReturnType<typeof groupPlanes<DecodedTriangle>>;
		generic: boolean;
	}[],
	density: number,
	roofDensity: number,
	bridges: boolean,
) {
	const sourceLayouts = buildings.map(({ tags, planes }) => layoutBuilding(planes, density, roofDensity, tags.kind));
	const layouts = buildings.map(({ tags, planes, generic }, index) => {
		const source = sourceLayouts[index];
		if (!source) throw new Error("Missing source sheet layout");
		return generic && tags.kind === "building" ? layoutBuilding(planes, density, roofDensity, tags.kind, true) : source;
	});
	return { sourceLayouts, layouts, ...packAtlas(bridges ? [...layouts, BRIDGE_SHEET] : layouts) };
}

function chunkJson(chunk: Chunk): string {
	// Keep the three-number bounds vectors on one line, as the project formatter does.
	return (
		JSON.stringify(chunk, null, "\t").replaceAll(
			/\[\n\t+(-?[\d.e+-]+),\n\t+(-?[\d.e+-]+),\n\t+(-?[\d.e+-]+)\n\t+\]/gu,
			"[$1, $2, $3]",
		) + "\n"
	);
}

type Model = {
	tags: BuildingTags;
	planes: ReturnType<typeof groupPlanes<DecodedTriangle>>;
	generic: boolean;
	groundMinMeters: number;
};

function reachable(cells: Uint8Array): number {
	return cells.reduce((sum, cell) => sum + cell, 0);
}

async function build(density: number, roofDensity: number, publicBuild: boolean): Promise<void> {
	const ledger: unknown = JSON.parse(await readFile(RIGHTS, "utf8"));
	const rights = parseRights(ledger);
	const rightsCounts = { reviewed: 0, licensed: 0, unreviewed: 0 };
	const roads: RoadTriangle[] = [];
	for await (const { features, batch, binary } of decodedTiles(tiles("tran_lod3"), enuFrame(CENTER))) {
		for (const [row, triangles] of features) {
			const kind = ROAD_KINDS.get(column(batch, binary, "tran:function", row)) ?? 0;
			for (const { positions } of triangles) roads.push({ positions, kind });
		}
	}
	const origin = { ...CENTER, height: nearestRoadHeight(roads) };
	const buildings = await loadBuildings(origin, "bldg_lod2", "building");
	const furniture = await loadBuildings(origin, "frn_lod3", "furniture");
	const models = [...buildings.values(), ...furniture.values()];
	const collision = [...buildings.values()].flatMap(({ triangles }) => triangles.map(({ positions }) => positions));
	const shift = ([east, north, up]: Vec3): Vec3 => [east, north, up - origin.height];
	const { ground, terrain, roadHeights, underpassCells } = buildGround(
		GRID,
		roads.map(({ positions: [a, b, c], kind }) => ({ positions: [shift(a), shift(b), shift(c)], kind })),
		collision,
		await loadDem(GRID),
	);
	console.log(`Road underpasses: ${underpassCells} cells opened`);
	const walkMap = { grid: GRID, ground, metersPerUnit: METERS_PER_UNIT };
	const start = { x: 0, z: 0 };
	const before = reachableCells(walkMap, start, PLAYER_RADIUS);
	const cliffs = markCliffs(GRID, ground, roadHeights);
	const after = reachableCells(walkMap, start, PLAYER_RADIUS);
	const roadCount = (cells: Uint8Array) =>
		cells.reduce((sum, cell, index) => sum + (Number.isFinite(roadHeights[index]) ? cell : 0), 0);
	const roadsBefore = roadCount(before);
	const roadsAfter = roadCount(after);
	console.log(
		`Cliffs: ${cliffs} cells. Reachable from origin: ${reachable(before)} → ${reachable(after)} cells, ${roadsBefore} → ${roadsAfter} road cells`,
	);
	if (roadsAfter < roadsBefore * 0.95 || reachable(after) < reachable(before) * 0.95) {
		for (const { id, minEast, maxNorth, size } of CHUNKS) {
			let lost = 0;
			let roadsLost = 0;
			for (let row = GRID.maxNorth - maxNorth; row < GRID.maxNorth - maxNorth + size; row++) {
				for (let col = minEast - GRID.minEast; col < minEast - GRID.minEast + size; col++) {
					const index = row * GRID.width + col;
					if (before[index] === 0 || after[index] !== 0) continue;
					lost++;
					if (Number.isFinite(roadHeights[index])) roadsLost++;
				}
			}
			if (lost > 0) console.log(`${id}: lost ${lost} reachable cells (${roadsLost} road)`);
		}
	}
	const bridges = (await loadBridges(enuFrame(origin))).filter(({ triangles }) => modelChunk(triangles) !== undefined);
	const walkableBridges = bridges.filter(({ walkable }) => walkable);
	const deck = rasterDeck(
		GRID,
		ground,
		walkableBridges.map(({ triangles }) => triangles.map(({ positions }) => positions)),
	);
	const overhead = rasterDeck(
		GRID,
		ground,
		bridges.filter(({ walkable }) => !walkable).map(({ triangles }) => triangles.map(({ positions }) => positions)),
	).heights;
	const deckMap = { ...walkMap, deck };
	const dataLandings = deck.flags.reduce((count, flag) => count + flag, 0);
	const groundLandings = deck.flags.reduce((count, flag, cell) => count + (after[cell] === 1 ? flag : 0), 0);
	console.log(`Data landings on connected ground: ${groundLandings}/${dataLandings} cells`);
	const generatedStairs = addDeckStairs(GRID, ground, deck, after, overhead).flatMap(({ stairs }) => stairs);
	const { kept, removed } = pruneDeck(GRID, deck, reachableLayers(deckMap, start));
	const visited = reachableLayers(deckMap, start);
	const bridgeChunks = new Map<string, BridgePart[]>();
	for (const { id, name, triangles } of bridges) splitBridge(bridgeChunks, id, name, triangles);
	const coordinate = (cell: number) => {
		const { x, z } = cellCenter(deckMap, cell);
		return `(${x.toFixed(3)}, ${z.toFixed(3)})`;
	};
	const approach = (cell: number) => {
		const destination = cellCenter(deckMap, cell);
		return neighbors(cell, GRID.width).find((from) => {
			if (visited[from] !== 1 || cellStep(deckMap, from, cell, 0) !== 1) return false;
			const point = cellCenter(deckMap, from);
			return (
				walkLayers(
					deckMap,
					{ ...point, level: 0 },
					{
						x: destination.x - point.x,
						z: destination.z - point.z,
					},
				).level === 1
			);
		});
	};
	for (const [index, cells] of kept.entries()) {
		const member = new Set(cells);
		const heights = cells.map((cell) => deck.heights[cell] ?? NaN);
		const original = entranceGroups(
			GRID,
			deck,
			cells.filter((cell) => (deck.owners[cell] ?? -1) >= 0),
		);
		const added = generatedStairs.filter(({ top }) => member.has(top));
		const owners = new Set(cells.map((cell) => walkableBridges[deck.owners[cell] ?? -1]?.id.slice(-8)).filter(Boolean));
		console.log(
			`Deck ${index + 1} [${[...owners].join(", ")}]: ${cells.length} cells, ${Math.min(...heights).toFixed(2)}–${Math.max(...heights).toFixed(2)} m, entrances ${original.length} data / ${added.length} added`,
		);
		for (const group of original) {
			const connections = group.filter((cell) => (deck.owners[cell] ?? -1) >= 0);
			const entry = connections.find((cell) => approach(cell) !== undefined) ?? connections[0];
			if (entry === undefined) continue;
			const from = approach(entry);
			const suffix = walkableBridges[deck.owners[entry] ?? -1]?.id.slice(-8) ?? "";
			console.log(`  data [${suffix}] ${coordinate(entry)}${from === undefined ? "" : ` from ${coordinate(from)}`}`);
		}
		for (const [i, stair] of added.entries()) {
			const { top, dx, dz, length } = stair;
			const direction = dx > 0 ? "west" : dx < 0 ? "east" : dz > 0 ? "north" : "south";
			const offset = dx + dz * GRID.width;
			console.log(`  stair ${coordinate(top + offset * length)} up ${direction}, ${length} m long`);
			splitBridge(bridgeChunks, `stair-${index + 1}-${i + 1}`, "試作用の階段", stairTriangles(GRID, stair), true);
		}
		if (original.length + added.length < 2) {
			console.log(`  no remaining straight 3 m wide stair to reachable clear ground`);
		}
	}
	const reachableLandings = deck.flags.reduce(
		(count, flag, cell) =>
			count + (flag !== 0 && (deck.owners[cell] ?? -1) >= 0 && approach(cell) !== undefined ? 1 : 0),
		0,
	);
	console.log(
		`Bridges: ${bridges.length} drawn / ${walkableBridges.length} walkable; ${deck.heights.filter(Number.isFinite).length} deck cells in ${kept.length} components. Removed ${removed} unreachable components.`,
	);
	console.log(
		`Layered reach from origin: ${reachable(visited.subarray(0, deck.heights.length))} ground cells, ${reachable(visited.subarray(deck.heights.length))} deck cells; ${reachableLandings} data landing cells with a direct approach`,
	);
	const out = publicBuild ? PUBLIC_OUT : OUT;
	const chunks = await Promise.all(
		CHUNKS.map((location) => {
			const grouped = models
				.filter(({ chunkId }) => chunkId === location.id)
				.map(({ tags, triangles }) => {
					const status = rights.get(tags.id)?.status ?? "unreviewed";
					if (tags.kind === "building") rightsCounts[status]++;
					// Keep untextured furniture out of the textured palette so its fallback color stays exact.
					const planes =
						tags.kind === "building"
							? groupPlanes(triangles)
							: [
									...groupPlanes(triangles.filter(({ texture }) => texture !== null)),
									...groupPlanes(triangles.filter(({ texture }) => texture === null)),
								];
					const groundMinMeters =
						tags.kind === "building"
							? footprintMinHeight(
									GRID,
									ground.heights,
									triangles.map(({ positions }) => positions),
								)
							: Infinity;
					return { tags, planes, groundMinMeters, generic: publicBuild && status === "unreviewed" };
				});
			return buildChunk(
				location,
				grouped,
				bridgeChunks.get(location.id) ?? [],
				ground,
				new URL(location.dir + "/", out),
				density,
				roofDensity,
				publicBuild,
			);
		}),
	);
	const lowered = chunks.flat();
	const world: World = {
		version: 4,
		center: origin,
		metersPerUnit: METERS_PER_UNIT,
		grid: { ...GRID, cellMeters: 1, pixelsPerMeter: GROUND_PIXELS_PER_METER },
		ground: "ground.bin",
		deck: "deck.bin",
		terrain,
		chunks: CHUNKS,
		attribution: `国土交通省 Project PLATEAU「3D 都市モデル（東京都渋谷区）2025 年度」を加工して作成。
${ELEVATION_CREDIT}`,
	};
	console.log(
		`Building rights: ${rightsCounts.reviewed} reviewed, ${rightsCounts.licensed} licensed, ${rightsCounts.unreviewed} unreviewed`,
	);
	console.log(
		`Terrain: ${terrain.minHeight.toFixed(3)} to ${terrain.maxHeight.toFixed(3)} m, offset ${terrain.offset.toFixed(3)} m, ${terrain.elevatedCells} cells with rejected road heights`,
	);
	console.log(
		`Building skirts: ${lowered.length} extended, median ${(lowered.length > 0 ? median(lowered) : 0).toFixed(3)} m, max ${Math.max(0, ...lowered).toFixed(3)} m`,
	);
	await Promise.all([
		writeFile(new URL("world.json", out), JSON.stringify(world, null, "\t") + "\n"),
		writeFile(new URL(world.ground, out), writeGround(ground)),
		writeFile(new URL(world.deck, out), writeDeck(deck)),
		writeFile(new URL("ATTRIBUTION.md", out), attribution()),
		...["chunk.json", "buildings.bin", "atlas.png", "ground.png"].map(async (name) => {
			try {
				await unlink(new URL(name, out));
			} catch (error) {
				if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
			}
		}),
	]);
}

type BridgePart = { tags: BuildingTags; triangles: DecodedTriangle[]; stairs: boolean };

function splitBridge(
	chunks: Map<string, BridgePart[]>,
	id: string,
	name: string,
	triangles: readonly DecodedTriangle[],
	stairs = false,
) {
	const parts = new Map<string, BridgePart>();
	for (const triangle of triangles) {
		const [a, b, c] = triangle.positions;
		const chunk = chunkAt((a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3);
		if (chunk === undefined) continue;
		const existing = parts.get(chunk);
		if (existing) existing.triangles.push(triangle);
		else
			parts.set(chunk, {
				tags: { id, name, kind: "bridge", usage: null, height: null, storeys: null },
				triangles: [triangle],
				stairs,
			});
	}
	for (const [chunk, part] of parts) {
		const group = chunks.get(chunk);
		if (group) group.push(part);
		else chunks.set(chunk, [part]);
	}
}

async function buildChunk(
	location: ChunkLocation,
	grouped: readonly Model[],
	bridges: readonly BridgePart[],
	ground: Ground,
	out: URL,
	density: number,
	roofDensity: number,
	publicBuild: boolean,
): Promise<number[]> {
	if (grouped.length + bridges.length > 65535) throw new Error(`Too many models in ${location.id}`);
	const {
		sourceLayouts,
		layouts,
		placements,
		width: atlasWidth,
		height: atlasHeight,
	} = atlasLayout(grouped, density, roofDensity, bridges.length > 0);
	const atlasSize = { width: atlasWidth, height: atlasHeight };
	const sheets = grouped.map(({ tags, planes, generic, groundMinMeters }, index) => {
		const layout = layouts[index];
		const sourceLayout = sourceLayouts[index];
		const rect = placements[index];
		if (!layout || !sourceLayout || !rect) throw new Error(`Missing atlas placement for ${tags.id}`);
		return { tags, id: tags.id, kind: tags.kind, planes, layout, sourceLayout, rect, generic, groundMinMeters };
	});
	const vertices: BuildingVertex[] = [];
	const infos: BuildingInfo[] = [];
	const lowered: number[] = [];
	const errors = [];
	const extentErrors = [];
	const triangleCounts = { building: 0, furniture: 0, bridge: 0 };
	for (const { tags, planes: buildingPlanes, layout, rect, groundMinMeters } of sheets) {
		if (buildingPlanes.length === 0) throw new Error(`Building has no faces: ${tags.id}`);
		const firstVertex = vertices.length;
		let roofArea = 0;
		let roofIntegral = 0;
		for (const [index, plane] of buildingPlanes.entries()) {
			const face = layout.faces[index];
			if (!face) throw new Error("Missing atlas face placement");
			triangleCounts[tags.kind] += plane.triangles.length;
			for (const { positions, normals } of plane.triangles) {
				const [a, b, c] = positions;
				const projectedArea = cross(subtract(b, a), subtract(c, a))[2] / 2;
				if (projectedArea > 0) {
					roofArea += projectedArea;
					roofIntegral += (projectedArea * (a[2] + b[2] + c[2])) / 3;
				}
				for (const i of [0, 1, 2] as const) {
					const point = positions[i];
					const u = (dot(point, plane.u) - plane.minU) / (plane.maxU - plane.minU || 1);
					const v = (plane.maxV - dot(point, plane.v)) / (plane.maxV - plane.minV || 1);
					const [x, y, z] = enuToGame(point);
					vertices.push({
						position: [Math.fround(x), Math.fround(y), Math.fround(z)],
						normal: enuToGame(normalize(normals[i]), 1),
						uv: [
							(rect.x + face.x + RASTER_PADDING + u * (face.width - 2 * RASTER_PADDING)) / atlasWidth,
							(rect.y + face.y + RASTER_PADDING + v * (face.height - 2 * RASTER_PADDING)) / atlasHeight,
						],
						building: infos.length,
					});
				}
			}
		}
		const box = vertexBounds(vertices, firstVertex);
		if (tags.height !== null) {
			const base = box.min[1] * METERS_PER_UNIT;
			// Compare the reported height with the mean level of the upward-facing surfaces.
			// Keep full extents separate so rooftop structures still contribute to the bounds.
			const roof = roofArea > 0 ? roofIntegral / roofArea : box.max[1] * METERS_PER_UNIT;
			errors.push(Math.abs(roof - base - tags.height));
			extentErrors.push(Math.abs(box.max[1] * METERS_PER_UNIT - base - tags.height));
		}
		const extension = extendSkirt(vertices, firstVertex, box.min[1], groundMinMeters, METERS_PER_UNIT);
		if (extension > 0) lowered.push(extension);
		infos.push({
			...tags,
			firstVertex,
			vertexCount: vertices.length - firstVertex,
			bounds: vertexBounds(vertices, firstVertex),
		});
	}
	if (errors.length > 0) {
		const error = median(errors);
		console.log(
			`${location.id} roof height error median: ${error.toFixed(3)} m, full extent error median: ${median(extentErrors).toFixed(3)} m`,
		);
		if (error > 2) throw new Error(`Shibuya geometry failed acceptance limits in ${location.id}`);
	}
	const bridgeSheet = placements[grouped.length];
	if (bridgeSheet) {
		for (const { tags, triangles, stairs } of bridges) {
			const firstVertex = vertices.length;
			for (const { positions, normals } of triangles) {
				triangleCounts.bridge++;
				const up = surfaceUp(positions);
				const rise = Math.max(...positions.map((p) => p[2])) - Math.min(...positions.map((p) => p[2]));
				const tile = up < 0.5 ? 1 : stairs || (up < 0.95 && rise > 0.2) ? 2 : 0;
				const minY = Math.min(...positions.map((p) => p[2]));
				for (const [i, point] of positions.entries()) {
					const u = i === 1 ? 7 : 1;
					const v = tile === 2 && rise > 0 ? 1 + (6 * (point[2] - minY)) / rise : i === 2 ? 7 : 1;
					vertices.push({
						position: enuToGame(point),
						normal: enuToGame(normalize(normals[i] ?? normals[0]), 1),
						uv: [(bridgeSheet.x + tile * 8 + u) / atlasWidth, (bridgeSheet.y + v) / atlasHeight],
						building: infos.length,
					});
				}
			}
			infos.push({
				...tags,
				firstVertex,
				vertexCount: vertices.length - firstVertex,
				bounds: vertexBounds(vertices, firstVertex),
			});
		}
	}
	const quantization = vertexBounds(vertices);
	const chunk: Chunk = {
		quantization,
		atlas: { file: "atlas.png", ...atlasSize },
		buildings: infos,
		binaries: { buildings: BUILDINGS_LAYOUT },
	};
	console.log(
		`${location.id}: ${vertices.length / 3} triangles (${triangleCounts.building} building, ${triangleCounts.furniture} furniture, ${triangleCounts.bridge} bridge), atlas ${atlasWidth} × ${atlasHeight}`,
	);
	const { atlas } = await writeBuildingAtlas(atlasSize, publicBuild, sheets, bridgeSheet);
	const files = {
		"chunk.json": chunkJson(chunk),
		"buildings.bin": writeBuildings(vertices, quantization),
		"atlas.png": atlas,
		"ground.png": await groundPng(GRID, ground, location),
	};
	await mkdir(out, { recursive: true });
	await Promise.all(Object.entries(files).map(([name, bytes]) => writeFile(new URL(name, out), bytes)));
	return lowered;
}

const { values } = parseArgs({
	options: { density: { type: "string" }, "roof-density": { type: "string" }, public: { type: "boolean" } },
});
const density = values.density === undefined ? PIXELS_PER_METER : Number(values.density);
if (!Number.isFinite(density) || density <= 0) throw new Error("--density must be a positive number");
const roofDensity = values["roof-density"] === undefined ? ROOF_PIXELS_PER_METER : Number(values["roof-density"]);
if (!Number.isFinite(roofDensity) || roofDensity <= 0) throw new Error("--roof-density must be a positive number");
try {
	await build(density, roofDensity, values.public ?? false);
} catch (cause) {
	if (!(cause instanceof AtlasOverflow)) throw cause;
	throw new Error(
		`Cannot pack Shibuya models at ${density} wall and ${roofDensity} roof px/m into a 4096 × 4096 atlas. Lower --density or --roof-density.`,
		{
			cause,
		},
	);
}
