import { describe, expect, it } from "vitest";
import { cachedDownload, type CacheStore } from "../../prototypes/shibuya/src/shared/downloadCache.ts";
import { DEM_TILE_SIZE, parseDemTile } from "../../prototypes/shibuya/src/shared/dem.ts";

// The DEM text is ASCII, so each character is one byte.
const ascii = (text: string) => Uint8Array.from(text, (char) => char.codePointAt(0) ?? 0);
const goodTile = ascii(
	Array.from({ length: DEM_TILE_SIZE }, () => Array.from({ length: DEM_TILE_SIZE }, () => "12.5").join(",")).join("\n"),
);
const truncatedTile = goodTile.slice(0, 100);
const decoder = new TextDecoder();
const parse = (bytes: Uint8Array) => parseDemTile(decoder.decode(bytes));

function memoryStore(initial: Uint8Array | null) {
	const writes: Uint8Array[] = [];
	let removed = 0;
	let stored: Uint8Array | null = initial;
	const store: CacheStore = {
		read: () => Promise.resolve(stored),
		write: (bytes) => {
			writes.push(bytes);
			stored = bytes;
			return Promise.resolve();
		},
		remove: () => {
			removed += 1;
			stored = null;
			return Promise.resolve();
		},
	};
	return { store, writes, removed: () => removed, stored: () => stored };
}

describe("download cache", () => {
	it("discards a broken cached tile, downloads it again and builds", async () => {
		const cache = memoryStore(truncatedTile);
		let downloads = 0;
		const tile = await cachedDownload(
			cache.store,
			() => {
				downloads += 1;
				return Promise.resolve(goodTile);
			},
			parse,
		);
		expect(tile[0]).toBeCloseTo(12.5);
		expect(downloads).toBe(1);
		expect(cache.removed()).toBe(1);
		expect(cache.stored()).toBe(goodTile);
	});

	it("uses a readable cached tile without downloading", async () => {
		const cache = memoryStore(goodTile);
		const tile = await cachedDownload(cache.store, () => Promise.reject(new Error("should not download")), parse);
		expect(tile).toHaveLength(DEM_TILE_SIZE * DEM_TILE_SIZE);
		expect(cache.writes).toHaveLength(0);
	});

	it("stops with an error and saves nothing when the new download is broken too", async () => {
		const cache = memoryStore(truncatedTile);
		await expect(cachedDownload(cache.store, () => Promise.resolve(truncatedTile), parse)).rejects.toThrow(
			"Invalid DEM tile",
		);
		expect(cache.writes).toHaveLength(0);
		expect(cache.stored()).toBeNull();
	});
});
