import { expect, it } from "vitest";
import { parseB3dm, parseGlb } from "../../prototypes/shibuya/src/shared/b3dm.ts";

function encodeAscii(value: string): Uint8Array {
	return Uint8Array.from(value.padEnd(Math.ceil(value.length / 4) * 4), (character) => character.codePointAt(0) ?? 0);
}

it("extracts both tables, the GLB JSON and its binary chunk from a sliced buffer", () => {
	const json = encodeAscii('{"asset":{"version":"2.0"}}');
	const glb = new Uint8Array(32 + json.length);
	const glbHeader = new DataView(glb.buffer);
	for (const [i, field] of [0x46546c67, 2, glb.length, json.length, 0x4e4f534a].entries()) {
		glbHeader.setUint32(i * 4, field, true);
	}
	glb.set(json, 20);
	glbHeader.setUint32(20 + json.length, 4, true);
	glbHeader.setUint32(24 + json.length, 0x004e4942, true);
	glb.set([0, 1, 2, 0], 28 + json.length);

	const feature = encodeAscii('{"BATCH_LENGTH":1}');
	const batch = encodeAscii('{"gml_id":["one"]}');
	const b3dm = new Uint8Array(5 + 28 + feature.length + 2 + batch.length + 1 + glb.length).subarray(5);
	const header = new DataView(b3dm.buffer, b3dm.byteOffset, b3dm.length);
	for (const [i, field] of [0x6d643362, 1, b3dm.length, feature.length, 2, batch.length, 1].entries()) {
		header.setUint32(i * 4, field, true);
	}
	let offset = 28;
	for (const part of [feature, [8, 9], batch, [10], glb]) {
		b3dm.set(part, offset);
		offset += part.length;
	}

	const parsed = parseB3dm(b3dm);
	expect(parsed.featureTable).toEqual({ BATCH_LENGTH: 1 });
	expect(parsed.featureBinary).toEqual(Uint8Array.of(8, 9));
	expect(parsed.batchTable).toEqual({ gml_id: ["one"] });
	expect(parsed.batchBinary).toEqual(Uint8Array.of(10));
	expect(parseGlb(parsed.glb)).toEqual({ json: { asset: { version: "2.0" } }, bin: Uint8Array.of(0, 1, 2, 0) });
	expect(() => parseB3dm(b3dm.subarray(0, -1))).toThrow("Invalid b3dm header");
});
