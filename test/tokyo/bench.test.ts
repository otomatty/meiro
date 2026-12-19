/// <reference types="vite/client" />
import { describe, expect, it } from "vite-plus/test";
import world from "../../prototypes/shibuya/public/chunk-public/world.json";
import groundUrl from "../../prototypes/shibuya/public/chunk-public/ground.bin?url&inline";
import {
	BENCH_SECONDS,
	benchFailureMessage,
	benchPose,
	benchProgress,
	benchStartFailure,
	benchStats,
} from "../../prototypes/shibuya/src/shared/bench.ts";
import { readGround, readWorld } from "../../prototypes/shibuya/src/shared/chunkFormat.ts";
import { canStand, nearestWalkable, PLAYER_RADIUS, type WalkGrid } from "../../prototypes/shibuya/src/shared/walk.ts";

function shippedWalkGrid(): WalkGrid {
	const { grid, metersPerUnit } = readWorld(world);
	const bytes = Uint8Array.from(atob(groundUrl.slice(groundUrl.indexOf(",") + 1)), (char) => char.codePointAt(0) ?? 0);
	return { grid, metersPerUnit, ground: readGround(bytes, grid) };
}

describe("Shibuya benchmark", () => {
	it("leaves the origin and returns after 30 seconds", () => {
		expect(benchPose(0).position).toEqual({ x: 0, z: 0 });
		expect(benchPose(15).position).toEqual({ x: -16.8, z: -11.5 });
		expect(benchPose(BENCH_SECONDS)).toMatchObject({ position: { x: 0, z: 0 }, moving: false });
		expect(benchPose(12).yaw).toBeCloseTo(2 * Math.PI);
	});

	it("depends only on the given time", () => {
		const first = benchPose(6.123);
		benchPose(22.5);
		expect(benchPose(6.123)).toEqual(first);
		expect(Math.cos(benchPose(6).heading)).toBeLessThan(0);
	});

	it("stays clear of blocked cells in the shipped Shibuya grid", () => {
		const map = shippedWalkGrid();
		const step = 0.01;
		// The extra clearance covers the distance travelled between samples.
		for (let tick = 0; tick <= BENCH_SECONDS / step; tick++) {
			const { position } = benchPose(tick * step);
			expect(canStand(map, position, PLAYER_RADIUS + 0.02), JSON.stringify(position)).toBe(true);
		}
	});

	it("fits the player at the default start and snaps the wall-side start to a nearby clear cell", () => {
		const map = shippedWalkGrid();
		const origin = { x: 0, z: 0 };
		const wallSide = { x: -16.6, z: -10 };
		expect(PLAYER_RADIUS).toBe(0.42);
		expect(nearestWalkable(map, origin, PLAYER_RADIUS)).toEqual(origin);
		expect(nearestWalkable(map, wallSide, PLAYER_RADIUS)).toEqual({ x: -16.875, z: -10.625 });
	});

	it("uses the mean time of the slowest 1% of frames for the 1% low", () => {
		const stats = benchStats([...Array.from({ length: 198 }, () => 10), 50, 100]);
		expect(stats.averageFps).toBeCloseTo(200_000 / 2130);
		expect(stats.onePercentLowFps).toBeCloseTo(1000 / 75);
		expect(stats.worstFrameMs).toBe(100);
	});

	it("refuses to start when a route chunk could not be read and asks for a rerun", () => {
		expect(benchStartFailure([])).toBeUndefined();
		const failure = benchStartFailure(["c2_1"]);
		expect(failure).toEqual({ kind: "missing-chunks", chunks: ["c2_1"] });
		const message = benchFailureMessage(failure ?? { kind: "hidden" });
		expect(message).toContain("c2_1");
		expect(message).toContain("測り直して");
	});

	it("drops the run when the tab was hidden, even if the time is up", () => {
		expect(benchProgress(5, false)).toBe("running");
		expect(benchProgress(BENCH_SECONDS, false)).toBe("finished");
		expect(benchProgress(5, true)).toBe("interrupted");
		expect(benchProgress(35, true)).toBe("interrupted");
		expect(benchFailureMessage({ kind: "hidden" })).toContain("測り直して");
	});
});
