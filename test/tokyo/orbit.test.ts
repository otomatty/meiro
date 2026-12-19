import { describe, expect, it } from "vite-plus/test";
import {
	approachYaw,
	facingColumn,
	movement,
	turnTarget,
	WHEEL_DELTA,
	wheelPixels,
	zoomDistance,
} from "../../prototypes/shibuya/src/shared/orbit.ts";

describe("Shibuya camera orbit", () => {
	it("steps the target 45 degrees in either direction across the seam", () => {
		expect(turnTarget(0, 1)).toBeCloseTo(Math.PI / 4);
		expect(turnTarget(0, -1)).toBeCloseTo(-Math.PI / 4);
		expect(turnTarget((3 * Math.PI) / 4, 1)).toBeCloseTo(-Math.PI);
		expect(turnTarget(-Math.PI, -1)).toBeCloseTo((3 * Math.PI) / 4);
	});

	it("eases across the nearest seam and settles on the target", () => {
		const yaw = Math.PI - 0.1;
		const target = -Math.PI + 0.1;
		const next = approachYaw(yaw, target, 0.02);
		expect(next).toBeGreaterThan(yaw);
		expect(next).toBeLessThan(Math.PI);
		expect(approachYaw(approachYaw(yaw, target, 1), target, 1)).toBe(target);
	});

	it("moves up away from the camera and right across the screen", () => {
		expect(movement(0, -1, 0)).toEqual({ x: 0, z: -1 });
		expect(movement(1, 0, 0)).toEqual({ x: 1, z: 0 });
		const up = movement(0, -1, Math.PI / 2);
		const right = movement(1, 0, Math.PI / 2);
		expect(up.x).toBeCloseTo(-1);
		expect(up.z).toBeCloseTo(0);
		expect(right.x).toBeCloseTo(0);
		expect(right.z).toBeCloseTo(-1);
		const diagonal = movement(1, -1, -Math.PI / 4);
		expect(Math.hypot(diagonal.x, diagonal.z)).toBeCloseTo(1);
	});

	it("chooses the sheet column from the same heading at successive quarter turns", () => {
		expect([0, Math.PI / 2, Math.PI, -Math.PI / 2].map((yaw) => facingColumn(0, yaw))).toEqual([
			"down",
			"left",
			"up",
			"right",
		]);
	});
});

describe("wheel zoom", () => {
	const PAGE_HEIGHT = 720;

	it("turns one page of wheel movement into one screen of pixels", () => {
		const byPage = zoomDistance(26, wheelPixels(1, WHEEL_DELTA.page, PAGE_HEIGHT));
		const byPixels = zoomDistance(26, wheelPixels(PAGE_HEIGHT, WHEEL_DELTA.pixel, PAGE_HEIGHT));
		expect(byPage).toBeCloseTo(byPixels);
		expect(byPage - 26).toBeGreaterThan(1);
	});

	it("keeps pixel and line deltas as they were", () => {
		expect(wheelPixels(100, WHEEL_DELTA.pixel, PAGE_HEIGHT)).toBe(100);
		expect(wheelPixels(3, WHEEL_DELTA.line, PAGE_HEIGHT)).toBe(48);
		expect(zoomDistance(26, 100)).toBeCloseTo(26 * Math.exp(0.1));
		expect(zoomDistance(26, 100_000)).toBe(60);
		expect(zoomDistance(26, -100_000)).toBe(8);
	});
});
