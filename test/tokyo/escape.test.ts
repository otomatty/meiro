/// <reference types="vite/client" />
import { describe, expect, it } from "vite-plus/test";
import world from "../../prototypes/shibuya/public/chunk-public/world.json";
import groundUrl from "../../prototypes/shibuya/public/chunk-public/ground.bin?url&inline";
import { CONTENT } from "../../prototypes/shibuya/src/escape/content.ts";
import { gridIndex } from "../../prototypes/shibuya/src/shared/grid.ts";
import { readGround, readWorld } from "../../prototypes/shibuya/src/shared/chunkFormat.ts";
import {
	CATCH_RADIUS,
	EscapePath,
	isPursuerWatched,
	Pursuer,
} from "../../prototypes/shibuya/src/shared/escape/path.ts";
import { escapePlaces, shadowEnd } from "../../prototypes/shibuya/src/shared/escape/places.ts";
import {
	canTakeShadowKey,
	distanceBetween,
	EscapeRun,
	inSafety,
	keyAngle,
	visibleDistance,
} from "../../prototypes/shibuya/src/shared/escape/rules.ts";
import { canStand, PLAYER_RADIUS, reachableCells, type WalkGrid } from "../../prototypes/shibuya/src/shared/walk.ts";

const origin = { x: 0, z: 0 };

function shippedWalkGrid(): WalkGrid {
	const { grid, metersPerUnit } = readWorld(world);
	const bytes = Uint8Array.from(atob(groundUrl.slice(groundUrl.indexOf(",") + 1)), (char) => char.codePointAt(0) ?? 0);
	return { grid, metersPerUnit, ground: readGround(bytes, grid) };
}

function testGrid(width = 36, height = 10, metersPerUnit = 1): WalkGrid {
	const size = width * height;
	const blocked = new Uint8Array(size);
	if (width === 36) for (let row = 0; row < height - 1; row++) blocked[row * width + 12] = 2;
	return {
		grid: { width, height, minEast: 0, maxNorth: 0 },
		metersPerUnit,
		ground: { heights: new Float32Array(size), kinds: new Uint8Array(size), blocked },
	};
}

const neverWatched = () => false;
const hiddenAtFarEdge = (point: { x: number; z: number }) => point.x < 35;

describe("Shibuya escape text", () => {
	it("shows the collected keys and loop count", () => {
		expect(CONTENT.keyStatus(new Set([1, 3]))).toBe("鍵 ● ○ ●");
		expect(CONTENT.loopCount(2)).toBe("ループ 2 回");
	});

	it("shows the Space prompt only when there is a target", () => {
		expect(CONTENT.inspectPrompt(CONTENT.targets.note)).toBe("Space · メモ");
		expect(CONTENT.inspectPrompt("")).toBe("");
	});

	it("shows whole minutes and seconds in the escape result", () => {
		expect(CONTENT.result(125, 1)).toBe("実時間 2 分 5 秒　ループ 1 回");
		expect(CONTENT.result(125.9, 1)).toBe("実時間 2 分 5 秒　ループ 1 回");
	});

	it("preserves the reading labels and the stopped clock face", () => {
		expect(CONTENT.readingLabel).toBe("調べた内容");
		expect(CONTENT.diagramLabel).toBe("一番北から星形に、1 → 3 → 5 → 2 → 4");
		expect(CONTENT.stoppedClock).toBe("0:00");
	});
});

describe("Shibuya escape run", () => {
	it("takes 30 real minutes to reach dawn and resets the clock and partial marks while keeping keys", () => {
		const run = new EscapeRun(0, [1]);
		run.tick(90);
		expect(run.minutes).toBe(0);
		run.start();
		run.stepMark(0);
		run.stepMark(2);
		expect(run.tick(1799).dawn).toBe(false);
		expect(run.tick(1).dawn).toBe(true);
		expect(run.minutes).toBe(300);
		expect(run.seconds).toBe(1800);
		run.loop();
		expect(run.fade).toBe(0);
		expect(run.tick(0.3).reset).toBe(false);
		expect(run.fade).toBeCloseTo(0.5);
		expect(run.tick(0.3).reset).toBe(true);
		expect(run.fade).toBe(1);
		expect(run.minutes).toBe(0);
		expect(run.loops).toBe(1);
		expect([...run.keys]).toEqual([1]);
		expect(run.marks).toEqual([]);
		expect(run.tick(0.6).resumed).toBe(true);
		expect(run.phase).toBe("play");
		expect(run.fade).toBe(0);
		expect(visibleDistance(0)).toBe(40);
		expect(visibleDistance(300)).toBe(14);
	});

	it("accepts exact angle boundaries and requires one uninterrupted second within four units", () => {
		expect(keyAngle(127, 34)).toBe(true);
		expect(keyAngle(143, 46)).toBe(true);
		expect(keyAngle(-225, 40)).toBe(true);
		expect(keyAngle(126.99, 40)).toBe(false);
		expect(keyAngle(143.01, 40)).toBe(false);
		expect(keyAngle(135, 33.99)).toBe(false);
		expect(keyAngle(135, 46.01)).toBe(false);
		const run = new EscapeRun(0, []);
		const edge = { x: 4, z: 0 };
		expect(run.tryAlignment(0.75, edge, origin, 135, 40)).toBe(false);
		expect(run.tryAlignment(0.5, { x: 4.01, z: 0 }, origin, 135, 40)).toBe(false);
		expect(run.tryAlignment(0.75, edge, origin, 135, 40)).toBe(false);
		expect(run.tryAlignment(0.25, edge, origin, 135, 40)).toBe(true);
	});

	it("requires the shadow tip and the inclusive 2:30–2:50 window", () => {
		const tip = { x: 2, z: 5 };
		expect(canTakeShadowKey(150, { x: 3.5, z: 5 }, tip)).toBe(true);
		expect(canTakeShadowKey(170, tip, tip)).toBe(true);
		expect(canTakeShadowKey(149.99, tip, tip)).toBe(false);
		expect(canTakeShadowKey(170.01, tip, tip)).toBe(false);
		expect(canTakeShadowKey(160, { x: 3.51, z: 5 }, tip)).toBe(false);
	});

	it("follows the star sequence, ignores a held mark, and resets on a wrong mark", () => {
		const run = new EscapeRun(0, []);
		run.stepMark(0);
		run.stepMark(0);
		expect(run.marks).toEqual([0]);
		run.stepMark(2);
		run.stepMark(1);
		expect(run.marks).toEqual([]);
		for (const mark of [0, 2, 4, 1]) expect(run.stepMark(mark)).toBe(false);
		expect(run.stepMark(3)).toBe(true);
		expect(run.keys.has(3)).toBe(true);
	});

	it("opens the gate on the third key and escapes only when close enough", () => {
		const run = new EscapeRun(0, [1, 3]);
		run.start();
		expect(run.gateOpen).toBe(false);
		expect(run.tryGate(origin, origin)).toBe(false);
		run.takeKey(2);
		expect(run.gateOpen).toBe(true);
		expect(run.tryGate({ x: 1.01, z: 0 }, origin)).toBe(false);
		expect(run.tryGate({ x: 1, z: 0 }, origin)).toBe(true);
		expect(run.phase).toBe("escaped");
	});
});

describe("Shibuya escape paths", () => {
	it("puts every location in the starting component of the shipped public grid", () => {
		const map = shippedWalkGrid();
		const places = escapePlaces(map);
		const cells = reachableCells(map, places.start, PLAYER_RADIUS);
		for (const point of Object.values(places).flat()) {
			expect(canStand(map, point, PLAYER_RADIUS)).toBe(true);
			const index = gridIndex(map.grid, point.x * map.metersPerUnit, -point.z * map.metersPerUnit);
			expect(cells[index], JSON.stringify(point)).toBe(1);
		}
		expect(shadowEnd(places, 160)).toEqual(places.shadowTip);
		expect(shadowEnd(places, 0)).not.toEqual(places.shadowTip);
	});

	const player = { x: 2.5, z: 1.5 };

	it("spawns at the farthest standable unseen cell at least 25 units away", () => {
		const map = testGrid();
		const path = new EscapePath(map, []);
		path.field(player);
		const point = path.point(path.spawn(player, hiddenAtFarEdge));
		expect(point).toEqual({ x: 35.5, z: 9.5 });
		if (!point) throw new Error("Missing spawn");
		expect(distanceBetween(player, point)).toBeGreaterThanOrEqual(25);
		expect(canStand(map, point, PLAYER_RADIUS)).toBe(true);
		expect(hiddenAtFarEdge(point)).toBe(false);
		expect(path.spawn(player, () => true)).toBe(-1);
		expect(path.spawn(player, (p) => distanceBetween(player, p) >= 25)).toBe(-1);
	});

	it("spawns within 45 units on a 600 m map when there is an eligible cell", () => {
		const map = testGrid(600, 600, 4);
		const start = { x: 75.125, z: 75.125 };
		const path = new EscapePath(map, [{ x: 120.125, z: 75.125 }]);
		path.field(start);
		const point = path.point(path.spawn(start, neverWatched));
		if (!point) throw new Error("Missing spawn");
		expect(distanceBetween(start, point)).toBeCloseTo(45, 1);
		expect(distanceBetween(start, point)).toBeLessThanOrEqual(45);
		expect(inSafety(point, [{ x: 120.125, z: 75.125 }])).toBe(false);
	});

	it("falls back to the nearest unseen reachable cell when the spawn band is watched", () => {
		const path = new EscapePath(testGrid(90, 1), []);
		const playerOnLine = { x: 2.5, z: 0.5 };
		path.field(playerOnLine);
		const watched = (point: { x: number }) => point.x - playerOnLine.x <= 45;
		expect(path.point(path.spawn(playerOnLine, watched))).toEqual({ x: 48.5, z: 0.5 });
	});

	it("clears stale distances and does not chase from outside the 64-unit search", () => {
		const path = new EscapePath(testGrid(150, 5), []);
		const pursuer = new Pursuer(path);
		pursuer.update(0, 60, "normal", player, neverWatched);
		const start = pursuer.position;
		if (!start) throw new Error("Missing spawn");
		const cell = path.cell(start);
		const field = path.field(player);
		expect(field[cell]).toBeGreaterThan(0);
		const edge = path.cell({ x: 66.5, z: 1.5 });
		const outside = path.cell({ x: 67.5, z: 1.5 });
		expect(field[edge]).toBe(64);
		expect(field[outside]).toBe(-1);
		expect(path.next(outside, field)).toBe(outside);
		const farPlayer = { x: 130.5, z: 1.5 };
		expect(path.field(farPlayer)).toBe(field);
		expect(field[cell]).toBe(-1);
		expect(path.next(cell, field)).toBe(cell);
		pursuer.update(3, 60, "normal", farPlayer, neverWatched);
		expect(pursuer.position).toEqual(start);
	});

	it("follows the shortest grid path around a wall", () => {
		const path = new EscapePath(testGrid(), []);
		const pursuer = new Pursuer(path);
		pursuer.update(0, 60, "normal", player, neverWatched);
		const start = pursuer.position;
		if (!start) throw new Error("Missing spawn");
		const field = path.field(player);
		const startCell = path.cell(start);
		expect(field[startCell]).toBe(41);
		pursuer.update(40 / 2.4, 60, "normal", player, neverWatched);
		expect(field[path.cell(pursuer.position ?? origin)]).toBe(1);
		pursuer.update(2, 60, "normal", player, neverWatched);
		expect(pursuer.position).toEqual(player);
	});

	it.each([
		{ fear: "normal" as const, speed: 2.4 },
		{ fear: "low" as const, speed: 2.4 * 0.8 },
	])("moves at 15% of the $fear speed while watched", ({ fear, speed }) => {
		const pursuer = new Pursuer(new EscapePath(testGrid(), []));
		pursuer.update(0, 60, fear, player, neverWatched);
		const start = pursuer.position;
		if (!start) throw new Error("Missing spawn");
		pursuer.update(0.25, 60, fear, player, () => isPursuerWatched(true, false));
		expect(distanceBetween(start, pursuer.position ?? start)).toBeCloseTo(0.25 * speed * 0.15);
	});

	it("moves at full speed while a clue panel is open even if the pursuer is on screen", () => {
		const pursuer = new Pursuer(new EscapePath(testGrid(), []));
		pursuer.update(0, 60, "normal", player, neverWatched);
		const start = pursuer.position;
		if (!start) throw new Error("Missing spawn");
		const onScreen = true;
		const reading = true;
		pursuer.update(0.25, 60, "normal", player, () => isPursuerWatched(onScreen, reading));
		expect(distanceBetween(start, pursuer.position ?? start)).toBeCloseTo(0.25 * 2.4);
	});

	it("reaches catch range of a stationary player who keeps watching even on low fear", () => {
		const pursuer = new Pursuer(new EscapePath(testGrid(), []));
		pursuer.update(34 / 2.4, 60, "normal", player, neverWatched);
		expect(distanceBetween(pursuer.position ?? origin, player)).toBeGreaterThan(CATCH_RADIUS);
		for (let step = 0; step < 300; step++) {
			pursuer.update(0.1, 60, "low", player, () => true);
		}
		expect(distanceBetween(pursuer.position ?? origin, player)).toBeLessThanOrEqual(CATCH_RADIUS);
	});

	it("stays at the edge of a streetlight and can resume the chase outside", () => {
		const lamps = [player];
		const path = new EscapePath(testGrid(), lamps);
		const pursuer = new Pursuer(path);
		for (let step = 0; step < 300; step++) {
			pursuer.update(0.1, 60, "low", player, neverWatched);
			expect(inSafety(pursuer.position ?? player, lamps)).toBe(false);
		}
		expect(distanceBetween(pursuer.position ?? origin, player)).toBeLessThan(4.5);
		const outside = { x: 8.5, z: 2.5 };
		pursuer.update(12, 60, "normal", outside, neverWatched);
		expect(pursuer.position).toEqual(outside);
	});
});
