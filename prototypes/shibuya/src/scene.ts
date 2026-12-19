/// <reference types="vite/client" />
import {
	BufferAttribute,
	BufferGeometry,
	CanvasTexture,
	DirectionalLight,
	DoubleSide,
	IntType,
	Fog,
	HemisphereLight,
	LinearFilter,
	LinearMipmapLinearFilter,
	Mesh,
	MeshLambertMaterial,
	NearestFilter,
	PlaneGeometry,
	Scene,
	SRGBColorSpace,
	Texture,
	Vector2,
	Vector3,
} from "three";
import { Actor } from "./engine/Actor.ts";
import { KIT_PIXELS_PER_UNIT } from "./engine/scale.ts";
import knightUrl from "./assets/knight.png";
import { buildingOcclusion } from "./occlusion.ts";
import { readBuildings, readGround, readWorld } from "./shared/chunkFormat.ts";
import type { BuildingInfo, ChunkLocation } from "./shared/chunkFormat.ts";
import {
	chunkSelection,
	FOG_FAR_FACTOR,
	FOG_NEAR_FACTOR,
	MAX_CHUNK_LOADS,
	type StreamingView,
} from "./shared/chunkStreaming.ts";
import { createChunkLoader } from "./shared/chunkLoader.ts";
import { readDeck } from "./shared/deck.ts";
import type { Point } from "./shared/orbit.ts";
import type { Quality } from "./shared/quality.ts";
import { isMissingWorld, WORLD_FILE, type ChunkDirectory } from "./shared/dataSource.ts";
import type { Vec3 } from "./shared/geo.ts";
import { groundHeight, type WalkGrid } from "./shared/walk.ts";

const SKY_TOP = "#659cce";
const HORIZON = "#e4edf2";
const SKY_ROWS = 64;
// Raise diffuse daylight while leaving headroom for the lightest sidewalk texels.
const HEMISPHERE = { sky: 0xe5f0ff, ground: 0xdad1c4, intensity: 2.6 };
const SUN = { color: 0xfff5e8, intensity: 3.5, offset: new Vector3(-32, 27, 24) };
const CONTACT_SHADOW = { radius: 0.68, inner: 0.18, opacity: 0.42 };

function skyTexture(): Texture {
	const image = document.createElement("canvas");
	image.width = 1;
	image.height = SKY_ROWS;
	const context = image.getContext("2d");
	if (!context) throw new Error("空のグラデーションを作れません");
	const gradient = context.createLinearGradient(0, 0, 0, SKY_ROWS);
	gradient.addColorStop(0, SKY_TOP);
	gradient.addColorStop(1, HORIZON);
	context.fillStyle = gradient;
	context.fillRect(0, 0, image.width, image.height);
	const map = new CanvasTexture(image);
	map.colorSpace = SRGBColorSpace;
	map.generateMipmaps = false;
	map.minFilter = LinearFilter;
	return map;
}

function contactShadow(material: MeshLambertMaterial) {
	const center = new Vector2();
	const strength = { value: 0 };
	material.onBeforeCompile = (shader) => {
		shader.uniforms["contactCenter"] = { value: center };
		shader.uniforms["contactStrength"] = strength;
		shader.vertexShader = shader.vertexShader
			.replace("#include <common>", "#include <common>\nvarying vec2 vGroundPoint;")
			.replace("#include <project_vertex>", "#include <project_vertex>\nvGroundPoint = transformed.xz;");
		shader.fragmentShader = shader.fragmentShader
			.replace(
				"#include <common>",
				`#include <common>
				varying vec2 vGroundPoint;
				uniform vec2 contactCenter;
				uniform float contactStrength;`,
			)
			.replace(
				"#include <opaque_fragment>",
				`float contactDistance = length(vGroundPoint - contactCenter);
				float contact = 1.0 - smoothstep(${CONTACT_SHADOW.inner}, ${CONTACT_SHADOW.radius}, contactDistance);
				outgoingLight *= 1.0 - contact * contactStrength;
				#include <opaque_fragment>`,
			);
	};
	return (x: number, z: number, enabled: boolean) => {
		center.set(x, z);
		strength.value = enabled ? CONTACT_SHADOW.opacity : 0;
	};
}

async function fetchAsset(url: string): Promise<Response> {
	const response = await fetch(url);
	if (!response.ok) throw new Error(`${url} (HTTP ${response.status})`);
	return response;
}

async function loadImage(url: string): Promise<HTMLImageElement> {
	const image = new Image();
	image.crossOrigin = "anonymous";
	image.src = url;
	try {
		await image.decode();
	} catch (error) {
		throw new Error(`${url} の画像を読み込めません`, { cause: error });
	}
	return image;
}

function isVec3(value: unknown): value is Vec3 {
	return Array.isArray(value) && value.length === 3 && value.every((component) => Number.isFinite(component));
}

function readBounds(box: unknown): BuildingInfo["bounds"] {
	if (typeof box === "object" && box !== null && "min" in box && "max" in box) {
		const { min, max } = box;
		if (isVec3(min) && isVec3(max) && min[0] <= max[0] && min[1] <= max[1] && min[2] <= max[2]) {
			return { min, max };
		}
	}
	throw new Error("chunk.json の外接箱が不正です");
}

async function loadWorld(directory: ChunkDirectory) {
	const url = directory + WORLD_FILE;
	const response = await fetch(url);
	if (isMissingWorld(directory, response.status, response.headers.get("content-type"))) return null;
	if (!response.ok) throw new Error(`${url} (HTTP ${response.status})`);
	const data: unknown = await response.json();
	return readWorld(data);
}

async function loadChunkMetadata(directory: string) {
	const response = await fetchAsset(directory + "chunk.json");
	const data: unknown = await response.json();
	if (
		typeof data !== "object" ||
		data === null ||
		!("quantization" in data) ||
		!("buildings" in data) ||
		!Array.isArray(data.buildings)
	) {
		throw new Error("chunk.json の建物一覧が不正です");
	}
	return {
		quantization: readBounds(data.quantization),
		models: data.buildings.map((entry: unknown) => {
			if (typeof entry !== "object" || entry === null || !("bounds" in entry)) {
				throw new Error("chunk.json の外接箱が不正です");
			}
			return { bounds: readBounds(entry.bounds), bridge: "kind" in entry && entry.kind === "bridge" };
		}),
	};
}

function texture(image: HTMLImageElement | HTMLCanvasElement, mipmaps: boolean): Texture {
	const map = new Texture(image);
	map.colorSpace = SRGBColorSpace;
	// Both source textures use UVs measured from the top left.
	map.flipY = false;
	map.magFilter = NearestFilter;
	map.minFilter = mipmaps ? LinearMipmapLinearFilter : NearestFilter;
	map.generateMipmaps = mipmaps;
	map.needsUpdate = true;
	return map;
}

function halfAtlas(atlas: HTMLImageElement): HTMLCanvasElement {
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.floor(atlas.width / 2));
	canvas.height = Math.max(1, Math.floor(atlas.height / 2));
	const context = canvas.getContext("2d");
	if (!context) throw new Error("アトラスを縮小できません");
	context.imageSmoothingQuality = "high";
	context.drawImage(atlas, 0, 0, canvas.width, canvas.height);
	return canvas;
}

function buildingGeometry(
	bytes: ArrayBuffer,
	quantization: BuildingInfo["bounds"],
	buildingCount: number,
): BufferGeometry {
	const { positions, normals, uvs, ids } = readBuildings(new Uint8Array(bytes), quantization);
	if (ids.length % 3 !== 0) throw new Error("buildings.bin の三角形が不正です");
	if (ids.some((id) => id >= buildingCount)) throw new Error("buildings.bin の建物番号が不正です");
	const geometry = new BufferGeometry();
	geometry.setAttribute("position", new BufferAttribute(positions, 3));
	geometry.setAttribute("normal", new BufferAttribute(normals, 3, true));
	geometry.setAttribute("uv", new BufferAttribute(uvs, 2, true));
	const buildingIds = new BufferAttribute(ids, 1);
	buildingIds.gpuType = IntType;
	geometry.setAttribute("buildingId", buildingIds);
	geometry.computeBoundingSphere();
	return geometry;
}

function groundGeometry(map: WalkGrid, { minEast, maxNorth, size }: ChunkLocation): PlaneGeometry {
	const { metersPerUnit } = map;
	const side = size / metersPerUnit;
	const step = 2 / metersPerUnit;
	const geometry = new PlaneGeometry(side, side, size / 2, size / 2);
	geometry.rotateX(-Math.PI / 2);
	geometry.translate(minEast / metersPerUnit + side / 2, 0, -maxNorth / metersPerUnit + side / 2);
	const position = geometry.getAttribute("position");
	const normal = geometry.getAttribute("normal");
	const uv = geometry.getAttribute("uv");
	const slope = new Vector3();
	for (let i = 0; i < position.count; i++) {
		const x = position.getX(i);
		const z = position.getZ(i);
		position.setY(i, groundHeight(map, { x, z }));
		// Sample both sides of each seam on the same world grid for consistent lighting.
		slope
			.set(
				groundHeight(map, { x: x - step, z }) - groundHeight(map, { x: x + step, z }),
				step * 2,
				groundHeight(map, { x, z: z - step }) - groundHeight(map, { x, z: z + step }),
			)
			.normalize();
		normal.setXYZ(i, slope.x, slope.y, slope.z);
		uv.setY(i, 1 - uv.getY(i));
	}
	geometry.computeBoundingSphere();
	return geometry;
}

async function loadChunk(
	directory: string,
	location: ChunkLocation,
	map: WalkGrid,
	body: { width: number; height: number },
	isLow: () => boolean,
) {
	const assets = [
		loadChunkMetadata(directory),
		fetchAsset(directory + "buildings.bin").then((response) => response.arrayBuffer()),
		loadImage(directory + "atlas.png"),
		loadImage(directory + "ground.png"),
	] as const;
	const [metadata, bytes, atlas, groundImage] = await Promise.all(assets).catch(async (error: unknown) => {
		await Promise.allSettled(assets);
		throw error;
	});
	let low = isLow();
	const atlasMap = low ? texture(halfAtlas(atlas), true) : texture(atlas, true);
	const { models, quantization } = metadata;
	const geometry = buildingGeometry(bytes, quantization, models.length);
	const walls = new MeshLambertMaterial({ map: atlasMap, side: DoubleSide });
	const occlusion = buildingOcclusion(walls, models, body, quantization.max[1]);
	const buildings = new Mesh(geometry, walls);
	buildings.castShadow = true;
	buildings.receiveShadow = true;
	const groundMap = texture(groundImage, false);
	const groundMaterial = new MeshLambertMaterial({ map: groundMap });
	const updateContactShadow = contactShadow(groundMaterial);
	const ground = new Mesh(groundGeometry(map, location), groundMaterial);
	ground.receiveShadow = true;
	return {
		buildings,
		ground,
		updateOcclusion: occlusion.update,
		updateDeckShadow: occlusion.setContactShadow,
		updateContactShadow,
		setLow(next: boolean) {
			if (low === next) return;
			// Delete the old allocation before uploading the replacement at a different size.
			atlasMap.dispose();
			atlasMap.image = next ? halfAtlas(atlas) : atlas;
			atlasMap.needsUpdate = true;
			low = next;
		},
		dispose() {
			buildings.geometry.dispose();
			ground.geometry.dispose();
			atlasMap.dispose();
			groundMap.dispose();
			occlusion.dispose();
			walls.dispose();
			groundMaterial.dispose();
		},
	};
}

export async function loadScene(directory: ChunkDirectory) {
	const world = await loadWorld(directory);
	if (!world) return null;
	const [groundBytes, deckBytes, knight] = await Promise.all([
		fetchAsset(directory + world.ground).then((response) => response.arrayBuffer()),
		fetchAsset(directory + world.deck).then((response) => response.arrayBuffer()),
		loadImage(knightUrl),
	]);
	const { grid, metersPerUnit } = world;
	const walkMap = {
		grid,
		metersPerUnit,
		ground: readGround(new Uint8Array(groundBytes), grid),
		deck: readDeck(new Uint8Array(deckBytes), grid),
	};
	const body = { width: knight.width / (4 * KIT_PIXELS_PER_UNIT), height: knight.height / (4 * KIT_PIXELS_PER_UNIT) };
	const scene = new Scene();
	// The background and fog share an sRGB horizon. Three converts both to linear for the post buffer.
	scene.background = skyTexture();
	const fog = new Fog(HORIZON);
	scene.fog = fog;
	const hero = new Actor(knight);
	const chunks = new Map<string, Awaited<ReturnType<typeof loadChunk>>>();
	const worldChunks = world.chunks;
	let desired: ReturnType<typeof chunkSelection> = { load: [], unload: new Set() };
	let low = false;
	const loader = createChunkLoader({
		maxConcurrent: MAX_CHUNK_LOADS,
		isLoaded: (id) => chunks.has(id),
		load: (location) => loadChunk(`${directory}${location.dir}/`, location, walkMap, body, () => low),
		onLoad: ({ id }, chunk) => {
			if (desired.unload.has(id)) {
				chunk.dispose();
				return;
			}
			chunk.setLow(low);
			scene.add(chunk.ground, chunk.buildings);
			chunks.set(id, chunk);
		},
		schedule: (callback, ms) => {
			setTimeout(callback, ms);
		},
		onError: (id, error, willRetry) => {
			console.warn(`区画 ${id} を読み込めませんでした${willRetry ? "。あとで読み直します" : ""}`, error);
		},
	});

	/** Wait for the wanted chunks, including retries, then return the IDs that could not be read. */
	function waitForChunks(): Promise<string[]> {
		return loader.settled();
	}

	/** Wait for the fetches in flight only. Failed chunks keep retrying in the background. */
	function waitForFirstLoads(): Promise<void> {
		return loader.idle();
	}

	function setChunkQuality(quality: Quality): void {
		const next = quality === "low";
		if (low === next) return;
		low = next;
		for (const chunk of chunks.values()) chunk.setLow(low);
	}

	function updateChunks(
		player: Point,
		quality: Quality,
		distance: number,
		fogEnd?: number,
		view?: StreamingView,
		benchRoute?: readonly Point[],
	): void {
		desired = chunkSelection(worldChunks, metersPerUnit, player, quality, distance, fogEnd, view);
		// Preload the benchmark route before timing its first frame.
		if (benchRoute) {
			const route = benchRoute.flatMap(
				(position) => chunkSelection(worldChunks, metersPerUnit, position, quality, distance, fogEnd, view).load,
			);
			desired = { load: [...new Set([...desired.load, ...route])], unload: new Set() };
		}
		for (const [id, chunk] of chunks) {
			if (!desired.unload.has(id)) continue;
			scene.remove(chunk.ground, chunk.buildings);
			chunk.dispose();
			chunks.delete(id);
		}
		setChunkQuality(quality);
		loader.setWanted(desired.load);
	}
	const updateOcclusion = (...args: Parameters<ReturnType<typeof buildingOcclusion>["update"]>) => {
		for (const chunk of chunks.values()) chunk.updateOcclusion(...args);
	};

	const sky = new HemisphereLight(HEMISPHERE.sky, HEMISPHERE.ground, HEMISPHERE.intensity);
	const sun = new DirectionalLight(SUN.color, SUN.intensity);
	sun.position.copy(SUN.offset);
	sun.shadow.mapSize.set(1024, 1024);
	Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22, near: 1, far: 105 });
	sun.shadow.camera.updateProjectionMatrix();
	sun.shadow.bias = -0.00025;
	sun.shadow.normalBias = 0.05;
	scene.add(hero.object, sky, sun, sun.target);

	const updateAtmosphere = (
		distance: number,
		x: number,
		y: number,
		z: number,
		shadows: boolean,
		fogEnd = distance * FOG_FAR_FACTOR,
		onDeck = false,
	) => {
		fog.near = Math.min(distance * FOG_NEAR_FACTOR, fogEnd * 0.75);
		fog.far = fogEnd;
		for (const chunk of chunks.values()) {
			chunk.updateContactShadow(x, z, !shadows && !onDeck);
			chunk.updateDeckShadow(!shadows && onDeck ? CONTACT_SHADOW.opacity : 0);
		}
		if (shadows) {
			sun.target.position.set(x, y, z);
			sun.position.copy(sun.target.position).add(SUN.offset);
		}
	};
	return {
		scene,
		hero,
		bodyHeight: body.height,
		sun,
		sky,
		walkMap,
		updateOcclusion,
		updateAtmosphere,
		updateChunks,
		setChunkQuality,
		get chunkCount() {
			return chunks.size;
		},
		totalChunks: worldChunks.length,
		waitForChunks,
		waitForFirstLoads,
	};
}
