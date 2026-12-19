import { describe, expect, it } from "vitest";
import type { ChunkLocation } from "../../prototypes/shibuya/src/shared/chunkFormat.ts";
import {
	CHUNK_RETRY_DELAYS_MS,
	createChunkLoader,
	MAX_CHUNK_ATTEMPTS,
} from "../../prototypes/shibuya/src/shared/chunkLoader.ts";

function location(id: string): ChunkLocation {
	return { id, dir: id, minEast: 0, maxNorth: 0, size: 64 };
}

async function flush(times = 20): Promise<void> {
	if (times === 0) return;
	await Promise.resolve();
	return flush(times - 1);
}

function harness(failures: Record<string, number>) {
	const attempts = new Map<string, number>();
	const loaded = new Set<string>();
	const timers: { at: number; callback: () => void }[] = [];
	let now = 0;
	const loader = createChunkLoader<string>({
		maxConcurrent: 2,
		isLoaded: (id) => loaded.has(id),
		load: async ({ id }) => {
			const count = (attempts.get(id) ?? 0) + 1;
			attempts.set(id, count);
			await Promise.resolve();
			if (count <= (failures[id] ?? 0)) throw new Error(`HTTP 503 ${id}`);
			return id;
		},
		onLoad: ({ id }) => {
			loaded.add(id);
		},
		schedule: (callback, ms) => {
			timers.push({ at: now + ms, callback });
		},
	});
	// Fire due timers in order, moving the clock to each one so new timers start from it.
	const fireUntil = async (end: number): Promise<void> => {
		timers.sort((a, b) => a.at - b.at);
		const next = timers[0];
		if (!next || next.at > end) return;
		timers.shift();
		now = next.at;
		next.callback();
		await flush();
		return fireUntil(end);
	};
	const advance = async (ms: number) => {
		const end = now + ms;
		await flush();
		await fireUntil(end);
		now = end;
	};
	return { loader, attempts, loaded, timers, advance };
}

describe("chunk loader", () => {
	it("retries a chunk that failed once and then shows it", async () => {
		const { loader, attempts, loaded, advance } = harness({ c1_1: 1 });
		loader.setWanted([location("c1_1")]);
		await flush();
		expect(loaded.has("c1_1")).toBe(false);
		await advance(CHUNK_RETRY_DELAYS_MS[0] ?? 0);
		expect(loaded.has("c1_1")).toBe(true);
		expect(attempts.get("c1_1")).toBe(2);
	});

	it("stops after the attempt limit and never fetches the same chunk twice at once", async () => {
		const { loader, attempts, loaded, timers, advance } = harness({ c1_1: Infinity });
		const wanted = [location("c1_1")];
		loader.setWanted(wanted);
		loader.setWanted(wanted);
		await flush();
		expect(attempts.get("c1_1")).toBe(1);
		await advance(60_000);
		expect(attempts.get("c1_1")).toBe(MAX_CHUNK_ATTEMPTS);
		expect(timers).toHaveLength(0);
		loader.setWanted(wanted);
		await advance(60_000);
		expect(attempts.get("c1_1")).toBe(MAX_CHUNK_ATTEMPTS);
		expect(loaded.has("c1_1")).toBe(false);
	});

	it("retries only while the chunk is still wanted", async () => {
		const { loader, attempts, advance } = harness({ c1_1: 1 });
		loader.setWanted([location("c1_1")]);
		await flush();
		loader.setWanted([]);
		await advance(60_000);
		expect(attempts.get("c1_1")).toBe(1);
		loader.setWanted([location("c1_1")]);
		await flush();
		expect(attempts.get("c1_1")).toBe(2);
	});

	it("does not reload loaded chunks", async () => {
		const { loader, attempts } = harness({});
		loader.setWanted([location("c1_1")]);
		await flush();
		loader.setWanted([location("c1_1")]);
		await flush();
		expect(attempts.get("c1_1")).toBe(1);
	});

	it("settles after retries and reports only the chunks that could not be read", async () => {
		const { loader, advance } = harness({ c1_1: 1, c2_1: Infinity });
		loader.setWanted([location("c1_1"), location("c2_1"), location("c1_2")]);
		let missing: readonly string[] | undefined;
		void loader.settled().then((ids) => {
			missing = ids;
			return ids;
		});
		await advance(0);
		expect(missing).toBeUndefined();
		await advance(60_000);
		expect(missing).toEqual(["c2_1"]);
	});

	it("finishes the first loads without waiting for scheduled retries", async () => {
		const { loader, attempts, advance } = harness({ c1_1: 1 });
		loader.setWanted([location("c1_1")]);
		let idle = false;
		void loader.idle().then(() => {
			idle = true;
			return idle;
		});
		await advance(0);
		expect(idle).toBe(true);
		expect(attempts.get("c1_1")).toBe(1);
	});

	it("starts at most the allowed number of loads and starts the next when one finishes", async () => {
		const started: string[] = [];
		const finish = new Map<string, () => void>();
		const loaded = new Set<string>();
		const loader = createChunkLoader<string>({
			maxConcurrent: 2,
			isLoaded: (id) => loaded.has(id),
			load: ({ id }) => {
				started.push(id);
				return new Promise<string>((resolve) => {
					finish.set(id, () => {
						resolve(id);
					});
				});
			},
			onLoad: ({ id }) => {
				loaded.add(id);
			},
			schedule: () => {},
		});
		loader.setWanted([location("c1_1"), location("c2_1"), location("c1_2")]);
		await flush();
		expect(started).toEqual(["c1_1", "c2_1"]);
		finish.get("c1_1")?.();
		await flush();
		expect(started).toEqual(["c1_1", "c2_1", "c1_2"]);
	});
});
