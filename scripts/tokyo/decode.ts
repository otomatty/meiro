import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import sharp from "sharp";
import { parseB3dm, parseGlb } from "../../prototypes/shibuya/src/shared/b3dm.ts";
import type { Triangle, Vec3, enuFrame } from "../../prototypes/shibuya/src/shared/geo.ts";
import { array, index, number, object } from "./fetch.ts";

interface DracoArray {
	GetValue(index: number): number;
}
interface DracoMesh {
	num_faces(): number;
	num_points(): number;
}
interface DracoDecoder {
	DecodeArrayToMesh(bytes: Int8Array, length: number, mesh: DracoMesh): { ok(): boolean; error_msg(): string };
	GetFaceFromMesh(mesh: DracoMesh, index: number, values: DracoArray): boolean;
	GetAttributeByUniqueId(mesh: DracoMesh, index: number): object | null;
	GetAttributeFloatForAllPoints(mesh: DracoMesh, attribute: object, values: DracoArray): boolean;
}
interface DracoModule {
	Decoder: new () => DracoDecoder;
	Mesh: new () => DracoMesh;
	DracoInt32Array: new () => DracoArray;
	DracoFloat32Array: new () => DracoArray;
	destroy(value: object): void;
}

function isDracoModule(value: unknown): value is DracoModule {
	return (
		typeof value === "object" &&
		value !== null &&
		"Decoder" in value &&
		typeof value.Decoder === "function" &&
		"Mesh" in value &&
		typeof value.Mesh === "function" &&
		"DracoInt32Array" in value &&
		typeof value.DracoInt32Array === "function" &&
		"DracoFloat32Array" in value &&
		typeof value.DracoFloat32Array === "function" &&
		"destroy" in value &&
		typeof value.destroy === "function"
	);
}

async function loadDraco(): Promise<DracoModule> {
	// Three ships the glTF decoder as a classic script. Only the bundled decoder runs in this context.
	const filename = fileURLToPath(import.meta.resolve("three/examples/jsm/libs/draco/gltf/draco_decoder.js"));
	const source = await readFile(filename, "utf8");
	const result: unknown = await runInNewContext(
		source + "\nDracoDecoderModule({});",
		{ console, TextDecoder, TextEncoder },
		{ filename },
	);
	if (!isDracoModule(result)) throw new Error("Could not initialize Draco decoder");
	return result;
}

export interface Texture {
	data: Uint8Array;
	width: number;
	height: number;
}
type Uv = readonly [number, number];
export interface DecodedTriangle {
	positions: Triangle;
	normals: Triangle;
	texture: { image: Texture; uv: readonly [Uv, Uv, Uv] } | null;
}

function vector(values: readonly unknown[]): Vec3 {
	return [number(values[0]), number(values[1]), number(values[2])];
}

export function bufferView(json: Record<string, unknown>, bin: Uint8Array, id: unknown): Uint8Array {
	const view = object(array(json["bufferViews"])[index(id)]);
	if (view["buffer"] !== 0) throw new Error("Expected embedded GLB buffer");
	const start = index(view["byteOffset"] ?? 0);
	const end = start + index(view["byteLength"]);
	if (end > bin.length) throw new Error("GLB buffer view out of bounds");
	return bin.subarray(start, end);
}

async function readTexture(
	json: Record<string, unknown>,
	bin: Uint8Array,
	materialId: unknown,
): Promise<Texture | null> {
	if (materialId === undefined) return null;
	const material = object(array(json["materials"])[index(materialId)]);
	const pbr = material["pbrMetallicRoughness"];
	if (pbr === undefined) return null;
	const baseColor = object(pbr)["baseColorTexture"];
	if (baseColor === undefined) return null;
	const texture = object(array(json["textures"])[index(object(baseColor)["index"])]);
	const webp = object(object(texture["extensions"])["EXT_texture_webp"]);
	const image = object(array(json["images"])[index(webp["source"])]);
	if (image["mimeType"] !== "image/webp") throw new Error("Expected WebP texture");
	const { data, info } = await sharp(bufferView(json, bin, image["bufferView"]))
		.toColourspace("srgb")
		.removeAlpha()
		.raw()
		.toBuffer({ resolveWithObject: true });
	if (info.channels !== 3) throw new Error("Expected RGB texture");
	return { data, width: info.width, height: info.height };
}

export async function* decodedTiles(tiles: AsyncIterable<Uint8Array>, frame: ReturnType<typeof enuFrame>) {
	const draco = await loadDraco();
	const decodeTile = async (bytes: Uint8Array) => {
		const b3dm = parseB3dm(bytes);
		const batch = object(b3dm.batchTable);
		const batchCount = index(object(b3dm.featureTable)["BATCH_LENGTH"]);
		const { json: glbJson, bin } = parseGlb(b3dm.glb);
		const json = object(glbJson);
		const center = vector(array(object(object(json["extensions"])["CESIUM_RTC"])["center"]));
		const meshes = array(json["meshes"]);
		if (meshes.length !== 1) throw new Error("Expected a single glTF mesh");
		const features = new Map<number, DecodedTriangle[]>();
		const primitives = array(object(meshes[0])["primitives"]).map((value) => object(value));
		const textures = await Promise.all(primitives.map((primitive) => readTexture(json, bin, primitive["material"])));
		for (const [primitiveIndex, primitive] of primitives.entries()) {
			if ((primitive["mode"] ?? 4) !== 4) throw new Error("Expected glTF triangles");
			const compression = object(object(primitive["extensions"])["KHR_draco_mesh_compression"]);
			const encoded = bufferView(json, bin, compression["bufferView"]);
			const attributes = object(compression["attributes"]);
			const image = textures[primitiveIndex] ?? null;
			const decoder = new draco.Decoder();
			const mesh = new draco.Mesh();
			const indices = new draco.DracoInt32Array();
			try {
				const input = new Int8Array(encoded.buffer, encoded.byteOffset, encoded.byteLength);
				const status = decoder.DecodeArrayToMesh(input, input.length, mesh);
				if (!status.ok()) throw new Error(`Draco decode failed: ${status.error_msg()}`);
				const attribute = (name: string, components: number): Float32Array => {
					const handle = decoder.GetAttributeByUniqueId(mesh, index(attributes[name]));
					if (!handle) throw new Error(`Missing Draco attribute ${name}`);
					const values = new draco.DracoFloat32Array();
					try {
						if (!decoder.GetAttributeFloatForAllPoints(mesh, handle, values)) {
							throw new Error(`Could not read Draco attribute ${name}`);
						}
						return Float32Array.from({ length: mesh.num_points() * components }, (_, i) => values.GetValue(i));
					} finally {
						draco.destroy(values);
					}
				};
				const p = attribute("POSITION", 3);
				const n = attribute("NORMAL", 3);
				const ids = attribute("_BATCHID", 1);
				const uv = image ? attribute("TEXCOORD_0", 2) : new Float32Array(0);
				const positions: Vec3[] = [];
				const normals: Vec3[] = [];
				for (let i = 0; i < mesh.num_points() * 3; i += 3) {
					const x = number(p[i]);
					const y = number(p[i + 1]);
					const z = number(p[i + 2]);
					positions.push(frame.position([center[0] + x, center[1] - z, center[2] + y]));
					normals.push(frame.direction([number(n[i]), -number(n[i + 2]), number(n[i + 1])]));
				}
				for (let face = 0; face < mesh.num_faces(); face++) {
					if (!decoder.GetFaceFromMesh(mesh, face, indices)) throw new Error("Could not read Draco face");
					const a = indices.GetValue(0);
					const b = indices.GetValue(1);
					const c = indices.GetValue(2);
					const id = index(ids[a]);
					if (id >= batchCount || ids[b] !== id || ids[c] !== id) throw new Error("Invalid Draco batch ID");
					const triangle = (values: Vec3[]): Triangle => {
						const first = values[a];
						const second = values[b];
						const third = values[c];
						if (!first || !second || !third) throw new Error("Draco face index out of bounds");
						return [first, second, third];
					};
					const texcoord = (i: number): Uv => [number(uv[i * 2]), number(uv[i * 2 + 1])];
					const decoded: DecodedTriangle = {
						positions: triangle(positions),
						normals: triangle(normals),
						texture: image ? { image, uv: [texcoord(a), texcoord(b), texcoord(c)] } : null,
					};
					const feature = features.get(id);
					if (feature) feature.push(decoded);
					else features.set(id, [decoded]);
				}
			} finally {
				for (const handle of [indices, mesh, decoder]) draco.destroy(handle);
			}
		}
		return { features, batch, binary: b3dm.batchBinary };
	};
	for await (const bytes of tiles) yield decodeTile(bytes);
}

export function column(batch: Record<string, unknown>, binary: Uint8Array, key: string, row: number): unknown {
	const value = batch[key];
	if (value === undefined) return null;
	if (Array.isArray(value)) return array(value)[row];
	const descriptor = object(value);
	if (descriptor["type"] !== "SCALAR" || descriptor["componentType"] !== "DOUBLE") {
		throw new Error(`Unsupported binary batch column: ${key}`);
	}
	const view = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
	return view.getFloat64(index(descriptor["byteOffset"]) + row * 8, true);
}
