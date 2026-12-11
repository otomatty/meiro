import { bridgePixels } from "./bridges.ts";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { createRandom } from "../../prototypes/shibuya/src/shared/random.ts";
import type { BuildingInfo, ChunkLocation } from "../../prototypes/shibuya/src/shared/chunkFormat.ts";
import type { Vec3 } from "../../prototypes/shibuya/src/shared/geo.ts";
import type { GridSpec, Ground } from "../../prototypes/shibuya/src/shared/grid.ts";
import { packSheet } from "../../prototypes/shibuya/src/shared/pack.ts";
import type { Placement, Rectangle } from "../../prototypes/shibuya/src/shared/pack.ts";
import { quantizeBuilding } from "../../prototypes/shibuya/src/shared/palette.ts";
import { cross, dot, faceDensity, isRoof, subtract } from "../../prototypes/shibuya/src/shared/planes.ts";
import type { Plane } from "../../prototypes/shibuya/src/shared/planes.ts";
import {
	RASTER_PADDING,
	flatFace,
	genericWall,
	maskFace,
	rasterSize,
	rasterize,
} from "../../prototypes/shibuya/src/shared/raster.ts";
import type { RasterTriangle } from "../../prototypes/shibuya/src/shared/raster.ts";
import type { DecodedTriangle, Texture } from "./decode.ts";
import { TOKYO_CACHE_DIR } from "./fetch.ts";

export const GROUND_PIXELS_PER_METER = 4;
const ART = new URL("../../prototypes/shibuya/art/", import.meta.url);
const BARE_FACE_SIZE = 1 + 2 * RASTER_PADDING;
const BARE: Vec3 = [0x8a, 0x8f, 0x98];
const FURNITURE_BARE: Vec3 = [0x6f, 0x74, 0x7c];
export const FURNITURE_DENSITY = 8;
const GROUND_COLORS: readonly Vec3[] = [
	[111, 112, 113],
	[64, 65, 69],
	[65, 66, 70],
	[154, 155, 154],
	[112, 124, 112],
];

function sampleTexture(image: Texture, u: number, v: number): Vec3 {
	const x = Math.min(image.width - 1, Math.max(0, Math.floor(u * image.width)));
	const y = Math.min(image.height - 1, Math.max(0, Math.floor(v * image.height)));
	const i = (y * image.width + x) * 3;
	return [image.data[i] ?? 0, image.data[i + 1] ?? 0, image.data[i + 2] ?? 0];
}

export function sourceDensity(plane: Plane<DecodedTriangle>): number | null {
	let surface = 0;
	let pixels = 0;
	for (const {
		positions: [a, b, c],
		texture,
	} of plane.triangles) {
		if (!texture) continue;
		const {
			image,
			uv: [ta, tb, tc],
		} = texture;
		const uvArea = Math.abs((tb[0] - ta[0]) * (tc[1] - ta[1]) - (tb[1] - ta[1]) * (tc[0] - ta[0])) / 2;
		pixels += uvArea * image.width * image.height;
		surface += Math.hypot(...cross(subtract(b, a), subtract(c, a))) / 2;
	}
	return pixels > 0 && surface > 0 ? Math.sqrt(pixels / surface) : null;
}

interface Face extends Placement {
	textured: boolean;
	density: number;
}

export interface BuildingLayout extends Rectangle {
	faces: Face[];
}

export function layoutBuilding(
	planes: readonly Plane<DecodedTriangle>[],
	wallDensity: number,
	roofDensity: number,
	kind: BuildingInfo["kind"],
	generic = false,
): BuildingLayout {
	const faces = planes.map((plane) => {
		const textured = plane.triangles.some(({ texture }) => texture !== null);
		const density = kind === "furniture" ? FURNITURE_DENSITY : faceDensity(plane, wallDensity, roofDensity);
		const size =
			textured || (generic && kind === "building" && !isRoof(plane))
				? rasterSize(plane, density)
				: { width: BARE_FACE_SIZE, height: BARE_FACE_SIZE };
		return { width: size.width, height: size.height, textured, density };
	});
	const { width, height, placements } = packSheet(faces);
	const placed = faces.map(({ textured, density }, index) => {
		const rect = placements[index];
		if (!rect) throw new Error("Missing building face placement");
		return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, textured, density };
	});
	return { width, height, faces: placed };
}

function png(data: Uint8Array, width: number, height: number) {
	return sharp(data, { raw: { width, height, channels: 3 } })
		.png()
		.toBuffer();
}

function copyRect(target: Uint8Array, stride: number, rect: Placement, source: Uint8Array): void {
	for (let y = 0; y < rect.height; y++) {
		const start = y * rect.width * 3;
		const offset = ((rect.y + y) * stride + rect.x) * 3;
		target.set(source.subarray(start, start + rect.width * 3), offset);
	}
}

function facePixels(plane: Plane<DecodedTriangle>, face: Face, bare: Vec3): Uint8Array {
	if (!face.textured) return flatFace(face, bare);
	const point = (vertex: Vec3): readonly [number, number] => [dot(vertex, plane.u), dot(vertex, plane.v)];
	const triangles = plane.triangles.map(({ positions: [a, b, c], texture }): RasterTriangle => ({
		points: [point(a), point(b), point(c)],
		uv: texture?.uv ?? [
			[0, 0],
			[0, 0],
			[0, 0],
		],
		sample: texture ? (u, v) => sampleTexture(texture.image, u, v) : () => bare,
	}));
	return rasterize(plane, face.density, triangles, bare);
}

async function artPng(folder: "buildings" | "masks", id: string, { width, height }: Rectangle) {
	let file: Uint8Array;
	try {
		file = await readFile(new URL(`${folder}/${id}.png`, ART));
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
		throw error;
	}
	const image = sharp(file);
	const info = await image.metadata();
	if (info.format !== "png" || info.width !== width || info.height !== height) {
		throw new Error(
			`${folder}/${id}.png must be a ${width} × ${height} PNG (got ${info.width} × ${info.height} ${info.format})`,
		);
	}
	return image.toColourspace("srgb");
}

function extractRect(source: Uint8Array, stride: number, rect: Placement, channels: number): Uint8Array {
	const result = new Uint8Array(rect.width * rect.height * channels);
	for (let y = 0; y < rect.height; y++) {
		const offset = ((rect.y + y) * stride + rect.x) * channels;
		result.set(source.subarray(offset, offset + rect.width * channels), y * rect.width * channels);
	}
	return result;
}

function meanColor(images: readonly Uint8Array[], faces: readonly Face[], fallback: Vec3): Vec3 {
	let r = 0;
	let g = 0;
	let b = 0;
	let count = 0;
	for (const [index, face] of faces.entries()) {
		const image = images[index];
		if (!image || !face.textured) continue;
		for (let y = RASTER_PADDING; y < face.height - RASTER_PADDING; y++) {
			for (let x = RASTER_PADDING; x < face.width - RASTER_PADDING; x++) {
				const i = (y * face.width + x) * 3;
				r += image[i] ?? 0;
				g += image[i + 1] ?? 0;
				b += image[i + 2] ?? 0;
				count++;
			}
		}
	}
	return count > 0 ? [Math.round(r / count), Math.round(g / count), Math.round(b / count)] : fallback;
}

export async function writeBuildingAtlas(
	atlasSize: Rectangle,
	publicBuild: boolean,
	buildings: readonly {
		id: string;
		kind: BuildingInfo["kind"];
		planes: readonly Plane<DecodedTriangle>[];
		layout: BuildingLayout;
		sourceLayout: BuildingLayout;
		rect: Placement;
		generic: boolean;
	}[],
	bridgeSheet?: Placement,
) {
	const dir = join(TOKYO_CACHE_DIR, "out", "buildings");
	if (!publicBuild) await mkdir(dir, { recursive: true });
	const atlas = new Uint8Array(atlasSize.width * atlasSize.height * 3);
	const render = async ({ id, kind, planes, layout, sourceLayout, rect, generic }: (typeof buildings)[number]) => {
		if (!/^[\w.-]+$/u.test(id)) throw new Error(`Invalid building filename: ${id}`);
		const { width, height, faces } = sourceLayout;
		const bare = kind === "furniture" ? FURNITURE_BARE : BARE;
		const [mask, override] = await Promise.all([
			artPng("masks", id, sourceLayout).then((image) => image?.ensureAlpha().extractChannel(3).raw().toBuffer()),
			generic
				? undefined
				: artPng("buildings", id, sourceLayout).then((image) => image?.removeAlpha().raw().toBuffer()),
		]);
		const faceMasks = faces.map((face) => mask && extractRect(mask, width, face, 1));
		const images = faces.map((face, index) => {
			const plane = planes[index];
			if (!plane) throw new Error("Missing building plane");
			const image = facePixels(plane, face, bare);
			const faceMask = faceMasks[index];
			if (faceMask) maskFace(image, faceMask, face, bare);
			return image;
		});
		if (generic) {
			const color = meanColor(images, faces, bare);
			let base = Infinity;
			for (const plane of planes) {
				if (!isRoof(plane)) base = Math.min(base, plane.minV);
			}
			const sheet = new Uint8Array(layout.width * layout.height * 3);
			for (const [index, face] of layout.faces.entries()) {
				const plane = planes[index];
				if (!plane) throw new Error("Missing generic face plane");
				const image =
					kind === "building" && !isRoof(plane)
						? genericWall(plane, face, color, base)
						: flatFace(face, kind === "furniture" && !face.textured ? bare : color);
				copyRect(sheet, layout.width, face, image);
			}
			copyRect(atlas, atlasSize.width, rect, sheet);
			return 0;
		}
		quantizeBuilding(
			images.filter((_, index) => faces[index]?.textured === true),
			faces.some(({ textured }) => !textured),
		);
		const sheet = new Uint8Array(width * height * 3);
		for (const [index, face] of faces.entries()) {
			const image = images[index];
			if (!image) throw new Error("Missing building face image");
			copyRect(sheet, width, face, image);
		}
		let generatedBytes = 0;
		if (!publicBuild) {
			const generated = await png(sheet, width, height);
			generatedBytes = generated.length;
			const metadata = { id, width, height, padding: RASTER_PADDING, faces };
			await Promise.all([
				writeFile(join(dir, id + ".png"), generated),
				writeFile(join(dir, id + ".json"), JSON.stringify(metadata, null, "\t") + "\n"),
			]);
		}
		if (override) {
			for (const [index, face] of faces.entries()) {
				const faceMask = faceMasks[index];
				if (!faceMask) continue;
				const pixels = extractRect(override, width, face, 3);
				maskFace(pixels, faceMask, face, bare);
				copyRect(override, width, face, pixels);
			}
		}
		copyRect(atlas, atlasSize.width, rect, override ?? sheet);
		return generatedBytes;
	};
	if (bridgeSheet) copyRect(atlas, atlasSize.width, bridgeSheet, bridgePixels());
	const buildingBytes = await Promise.all(buildings.map((building) => render(building)));
	return { atlas: await png(atlas, atlasSize.width, atlasSize.height), buildingBytes };
}

export function groundPng(grid: GridSpec, ground: Ground, chunk: ChunkLocation) {
	const density = GROUND_PIXELS_PER_METER;
	const width = chunk.size * density;
	const height = chunk.size * density;
	const left = chunk.minEast - grid.minEast;
	const top = grid.maxNorth - chunk.maxNorth;
	const pixels = new Uint8Array(width * height * 3);
	const random = createRandom(top * grid.width + left);
	const kindAt = (x: number, y: number) =>
		x < 0 || y < 0 || x >= grid.width || y >= grid.height ? 0 : ground.kinds[y * grid.width + x];
	const roadAt = (x: number, y: number) => kindAt(x, y) === 1 || kindAt(x, y) === 2;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const row = top + Math.floor(y / density);
			const col = left + Math.floor(x / density);
			const kind = kindAt(col, row) ?? 0;
			const px = x % density;
			const py = y % density;
			const curb =
				kind === 3 &&
				((px === 0 && roadAt(col - 1, row)) ||
					(px === density - 1 && roadAt(col + 1, row)) ||
					(py === 0 && roadAt(col, row - 1)) ||
					(py === density - 1 && roadAt(col, row + 1)));
			const joint = kind === 3 && (px === 0 || py === 0);
			const base = GROUND_COLORS[kind] ?? [111, 112, 113];
			const noise = Math.floor(random() * 9) - 4;
			const delta = noise + (curb ? 35 : joint ? -18 : 0);
			pixels.set(
				base.map((value) => value + delta),
				(y * width + x) * 3,
			);
		}
	}
	return png(pixels, width, height);
}
