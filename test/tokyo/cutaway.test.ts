import { describe, expect, it } from "vite-plus/test";
import {
	advanceCutaway,
	CLEAR_FRACTION,
	cutawayHeight,
	ditherRadius,
	shouldCutBuilding,
} from "../../prototypes/shibuya/src/shared/cutaway.ts";
import type { BuildingInfo } from "../../prototypes/shibuya/src/shared/chunkFormat.ts";

const FEET = { x: 0, y: 2, z: 0 };
const CAMERA = { x: 0, y: 13, z: 20 };
const CHEST_HEIGHT = 1;
const TALL: BuildingInfo["bounds"] = { min: [2, 0, 8], max: [4, 15, 10] };

describe("Shibuya building cutaways", () => {
	it("fits the projected body plus a full body width of clearance in the solid opening", () => {
		expect(CLEAR_FRACTION).toBe(0.6);
		expect(ditherRadius(50, 80) * CLEAR_FRACTION).toBeCloseTo(130);
	});

	it("cuts a tall building within the corridor between the player and camera", () => {
		expect(shouldCutBuilding(CAMERA, FEET, CHEST_HEIGHT, TALL)).toBe(true);
	});

	it("keeps a building behind the player even when its expanded bounds reach the player", () => {
		expect(shouldCutBuilding(CAMERA, FEET, CHEST_HEIGHT, { min: [0, 0, -4], max: [2, 15, -1] })).toBe(false);
	});

	it("keeps buildings outside the corridor or beyond the camera", () => {
		expect(shouldCutBuilding(CAMERA, FEET, CHEST_HEIGHT, { min: [3, 0, 8], max: [4, 15, 10] })).toBe(false);
		expect(shouldCutBuilding(CAMERA, FEET, CHEST_HEIGHT, { min: [0, 0, 23], max: [2, 15, 25] })).toBe(false);
	});

	it("requires the two ground axes to overlap at the same point on a diagonal sightline", () => {
		const camera = { x: -20, y: CAMERA.y, z: CAMERA.z };
		expect(shouldCutBuilding(camera, FEET, CHEST_HEIGHT, { min: [-10, 0, 8], max: [-8, 15, 10] })).toBe(true);
		expect(shouldCutBuilding(camera, FEET, CHEST_HEIGHT, { min: [-4, 0, 12], max: [-2, 15, 15] })).toBe(false);
	});

	it("tests the lowest sightline height over the intersection", () => {
		expect(shouldCutBuilding(CAMERA, FEET, CHEST_HEIGHT, { ...TALL, max: [4, 5.25, 10] })).toBe(false);
		expect(shouldCutBuilding(CAMERA, FEET, CHEST_HEIGHT, { ...TALL, max: [4, 5.5, 10] })).toBe(true);
	});

	it("smoothly lowers the cut from the roof to the player's feet plus 1.5 units and restores it", () => {
		const roof = 15;
		const initial = cutawayHeight(roof, FEET.y, 0);
		const first = advanceCutaway(0, true, 0.0625);
		const middle = advanceCutaway(first, true, 0.0625);
		const fullyCut = advanceCutaway(middle, true, 0.125);
		expect(initial).toBe(roof);
		expect(cutawayHeight(roof, FEET.y, first)).toBeGreaterThan(roof + (3.5 - roof) * 0.25);
		expect(cutawayHeight(roof, FEET.y, middle)).toBe((roof + 3.5) / 2);
		expect(cutawayHeight(roof, FEET.y, fullyCut)).toBe(3.5);
		const restoring = advanceCutaway(fullyCut, false, 0.125);
		expect(cutawayHeight(roof, FEET.y, restoring)).toBe((roof + 3.5) / 2);
		expect(cutawayHeight(roof, FEET.y, advanceCutaway(restoring, false, 0.125))).toBe(roof);
	});
});
