function dataView(bytes: Uint8Array): DataView {
	return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function readJson(bytes: Uint8Array): unknown {
	return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
}

export function parseB3dm(bytes: Uint8Array) {
	const view = dataView(bytes);
	if (
		bytes.length < 28 ||
		view.getUint32(0, true) !== 0x6d643362 ||
		view.getUint32(4, true) !== 1 ||
		view.getUint32(8, true) !== bytes.length
	) {
		throw new Error("Invalid b3dm header");
	}
	let offset = 28;
	const part = (length: number) => {
		const start = offset;
		offset += length;
		if (offset > bytes.length) throw new Error("Truncated b3dm section");
		return bytes.subarray(start, offset);
	};
	const featureJson = part(view.getUint32(12, true));
	const featureBinary = part(view.getUint32(16, true));
	const batchJson = part(view.getUint32(20, true));
	const batchBinary = part(view.getUint32(24, true));
	return {
		featureTable: featureJson.length === 0 ? {} : readJson(featureJson),
		featureBinary,
		batchTable: batchJson.length === 0 ? {} : readJson(batchJson),
		batchBinary,
		glb: bytes.subarray(offset),
	};
}

export function parseGlb(bytes: Uint8Array) {
	const view = dataView(bytes);
	if (
		bytes.length < 20 ||
		view.getUint32(0, true) !== 0x46546c67 ||
		view.getUint32(4, true) !== 2 ||
		view.getUint32(8, true) !== bytes.length ||
		view.getUint32(16, true) !== 0x4e4f534a
	) {
		throw new Error("Invalid glb header");
	}
	const end = 20 + view.getUint32(12, true);
	if (end > bytes.length || end % 4 !== 0) throw new Error("Invalid glb JSON length");
	const json = readJson(bytes.subarray(20, end));
	let bin = new Uint8Array(0);
	for (let offset = end; offset < bytes.length;) {
		if (offset + 8 > bytes.length) throw new Error("Truncated glb chunk header");
		const length = view.getUint32(offset, true);
		const type = view.getUint32(offset + 4, true);
		offset += 8;
		if (length % 4 !== 0 || offset + length > bytes.length) throw new Error("Invalid glb chunk length");
		if (type === 0x004e4942) {
			bin = bytes.slice(offset, offset + length);
		}
		offset += length;
	}
	return { json, bin };
}
