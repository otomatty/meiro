import { expect, it } from "vitest";
import { chunkLocations } from "../../prototypes/shibuya/src/shared/chunkFormat.ts";
import { BENCH_ROUTE, BENCH_SECONDS, benchPose } from "../../prototypes/shibuya/src/shared/bench.ts";
import {
	chunkSelection,
	DEFAULT_DISTANCE,
	streamingRange,
} from "../../prototypes/shibuya/src/shared/chunkStreaming.ts";
import type { Quality } from "../../prototypes/shibuya/src/shared/quality.ts";

const chunks = chunkLocations({ minEast: -300, maxNorth: 300, width: 600, height: 600 });
const origin = { x: 0, z: 0 };
const select = (position: { x: number; z: number }, quality: Quality, distance = DEFAULT_DISTANCE) =>
	chunkSelection(chunks, 4, position, quality, distance);

it("loads only the closest four chunks from the origin at default quality, with a retention margin", () => {
	const { load, unload } = select(origin, "mid");
	expect(load.map(({ id }) => id)).toEqual(["c1_1", "c2_1", "c1_2", "c2_2"]);
	expect(unload.has("c3_2")).toBe(false);
	expect(unload.has("c3_3")).toBe(true);
	expect(select(origin, "high").load.length).toBeGreaterThan(load.length);
});

it("uses distance to the rectangle and prioritizes the player's chunk", () => {
	const { load, unload } = select({ x: 72, z: 72 }, "low");
	expect(load.map(({ id }) => id)).toEqual(["c3_3"]);
	expect(unload.has("c2_3")).toBe(false);
	expect(unload.has("c2_2")).toBe(true);
});

it("extends the load radius when zooming out and caps it at the fog end when zooming in", () => {
	expect(select(origin, "low", 60).load.length).toBeGreaterThan(select(origin, "low").load.length);
	expect(select(origin, "high", 8).load.some(({ id }) => id === "c0_0")).toBe(false);
	expect(select(origin, "high", 8).unload.has("c0_0")).toBe(true);
	expect(chunkSelection(chunks, 4, origin, "high", DEFAULT_DISTANCE, 30).load).toHaveLength(4);
});

it.each(["low", "mid", "high"] as const)("can preload the whole benchmark route on %s", (quality) => {
	const preloaded = new Set(BENCH_ROUTE.flatMap((point) => select(point, quality).load));
	for (let time = 0; time <= BENCH_SECONDS; time += 0.1) {
		for (const chunk of select(benchPose(time).position, quality).load) expect(preloaded.has(chunk)).toBe(true);
	}
});

it("streams out to the top ray of a shallow camera on medium and high quality", () => {
	const view = { pitch: Math.PI / 12, height: 7, aspect: 16 / 9 };
	const reach = 7 / Math.tan((4 * Math.PI) / 180);
	expect(streamingRange("mid", 26, 130, view).load).toBeCloseTo(reach);
	expect(streamingRange("high", 26, 80, view).load).toBe(80);
	expect(streamingRange("mid", 26, 130, { ...view, pitch: 0 }).load).toBe(130);
});

it("keeps the low-quality load radius at most 60 and fogs to the loading radius", () => {
	const range = streamingRange("low", 60, 300, { pitch: Math.PI / 12, height: 15, aspect: 16 / 9 });
	expect(range.load).toBe(60);
	expect(range.fogEnd).toBeGreaterThan(60);
	expect(range.fogEnd).toBeLessThan(120);
	expect(streamingRange("low", 60, 300, { pitch: Math.PI / 12, height: 15, aspect: 2 }).fogEnd).toBeLessThan(
		range.fogEnd,
	);
	expect(streamingRange("low", 26, 20).fogEnd).toBe(20);
});
