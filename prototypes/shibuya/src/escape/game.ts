import type { PerspectiveCamera } from "three";
import type { loadScene } from "../scene.ts";
import { CATCH_RADIUS, EscapePath, isPursuerWatched, Pursuer } from "../shared/escape/path.ts";
import { escapePlaces } from "../shared/escape/places.ts";
import {
	canTakeShadowKey,
	distanceBetween,
	EscapeRun,
	HUNT_START,
	inSafety,
	keyAngle,
	MARK_RADIUS,
	REACH,
	visibleDistance,
	type Fear,
	type Key,
	type LoopReason,
} from "../shared/escape/rules.ts";
import type { LayerPoint, Level } from "../shared/deck.ts";
import type { Point } from "../shared/orbit.ts";
import { EscapeAudio } from "./audio.ts";
import { CONTENT } from "./content.ts";
import { createEscapeUi } from "./ui.ts";
import { createEscapeView } from "./view.ts";

const DEGREES = 180 / Math.PI;
const TARGETS = ["board", "clock", "pillar", "shadowTip", "note", "gate"] as const;

type Frame = {
	seconds: number;
	player: LayerPoint;
	fogEnd: number;
	groundY: number;
	yaw: number;
	pitch: number;
	distance: number;
	camera: PerspectiveCamera;
};

export function createEscapeGame(city: NonNullable<Awaited<ReturnType<typeof loadScene>>>, query: URLSearchParams) {
	const places = escapePlaces(city.walkMap);
	const view = createEscapeView(city, places);
	const audio = new EscapeAudio();
	const hunt = query.get("hunt") !== "0";
	const pursuer = hunt ? new Pursuer(new EscapePath(city.walkMap, places.lamps)) : undefined;
	const initialTime = Number(query.get("t"));
	const requestedKeys = query.get("keys")?.split(",") ?? [];
	const keys: Key[] = ([1, 2, 3] as const).filter((key) => requestedKeys.includes(String(key)));
	const run = new EscapeRun(Number.isFinite(initialTime) ? initialTime : 0, keys);
	let fear: Fear = query.get("fear") === "low" ? "low" : "normal";
	let reason: LoopReason = "dawn";
	let huntAnnounced = false;
	let safetyAnnounced = false;
	let startled = false;
	let unseenClose = false;
	let inspect = false;
	let previousClock: number | undefined;
	let elapsed = 0;
	let wasAligned = false;
	let previousYaw: number | undefined;
	let previousPitch: number | undefined;
	const ui = createEscapeUi(fear, (selected) => {
		if (run.phase !== "title") return;
		fear = selected;
		run.start();
		audio.enable();
		ui.read(CONTENT.intro);
	});

	if (query.get("skip") === "1") {
		run.start();
		ui.notify(CONTENT.intro, run.seconds);
	}
	ui.update(run, "", Infinity, false);

	window.addEventListener("pointerdown", () => {
		if (run.phase === "play") audio.enable();
	});
	window.addEventListener("keydown", (event) => {
		if (run.phase === "play" && !event.repeat) audio.enable();
		if (event.code === "KeyM" && !event.repeat) audio.toggleMute();
		if (event.code === "Space") {
			if (run.phase === "title" && document.activeElement?.matches("input, button, select, textarea") === true) return;
			event.preventDefault();
			if (event.repeat) return;
			if (run.phase === "title") ui.start();
			else if (run.phase === "play" && ui.reading) ui.close();
			else if (run.phase === "play") inspect = true;
		} else if (event.code === "Escape" && run.phase === "play") {
			ui.close();
		}
	});

	function keyFound(): void {
		audio.key();
		const message = CONTENT.key(3 - run.keys.size);
		ui.notify(run.gateOpen ? `${message} ${CONTENT.gateOpen}` : message, run.seconds);
	}

	function loop(cause: LoopReason): void {
		reason = cause;
		run.loop();
		inspect = false;
		ui.close();
		if (cause === "caught") audio.caught();
	}

	return {
		spawn: places.start,
		get sight() {
			return visibleDistance(run.minutes);
		},
		get canMove() {
			return run.phase === "play" && !ui.reading;
		},
		advanceClock(now: number): Point | undefined {
			elapsed = previousClock === undefined ? 0 : Math.max(0, now - previousClock) / 1000;
			previousClock = run.phase === "title" ? undefined : now;
			const { dawn, reset, resumed } = run.tick(elapsed);
			if (dawn) loop("dawn");
			if (resumed) ui.read(CONTENT[reason]);
			if (!reset) return undefined;
			pursuer?.reset();
			huntAnnounced = false;
			startled = false;
			unseenClose = false;
			wasAligned = false;
			return places.start;
		},
		update({ seconds, player, groundY, yaw, pitch, distance, camera, fogEnd }: Frame): void {
			const sight = visibleDistance(run.minutes);
			const yawDegrees = yaw * DEGREES;
			const pitchDegrees = pitch * DEGREES;
			const aligned =
				player.level === 0 && distanceBetween(player, places.alignment) <= 4 && keyAngle(yawDegrees, pitchDegrees);
			const watched = (point: Point & { level?: Level }) =>
				isPursuerWatched(view.watched(point, player, sight, camera), ui.reading);
			let target: (typeof TARGETS)[number] | undefined;
			let hunterDistance = Infinity;
			let isWatched = false;
			let hunterMoving = false;
			if (run.phase === "play") {
				const safe = inSafety(player, places.lamps);
				if (safe && !safetyAnnounced) {
					ui.notify(CONTENT.safety, run.seconds);
					safetyAnnounced = true;
				}
				if (pursuer && run.minutes >= HUNT_START) {
					if (!huntAnnounced) {
						ui.notify(CONTENT.hunt, run.seconds);
						huntAnnounced = true;
					}
					const before = pursuer.position;
					pursuer.update(seconds, run.minutes, fear, player, watched, elapsed);
					const after = pursuer.position;
					if (after) {
						hunterDistance = distanceBetween(after, player);
						isWatched = watched(after);
						hunterMoving = !!before && before !== after && !isWatched;
						const rotated =
							(previousYaw !== undefined && Math.abs(Math.sin((yaw - previousYaw) / 2)) > 0.00001) ||
							(previousPitch !== undefined && pitch !== previousPitch);
						if (
							fear === "normal" &&
							!startled &&
							unseenClose &&
							hunterDistance <= 6 &&
							isWatched &&
							rotated &&
							watched(before ?? after)
						) {
							audio.reveal();
							startled = true;
						}
						unseenClose = hunterDistance <= 6 && !isWatched;
						if (!safe && (after.level ?? 0) === player.level && hunterDistance <= CATCH_RADIUS) loop("caught");
					}
				}
				if (run.phase === "play" && player.level === 0) {
					if (run.tryAlignment(wasAligned ? elapsed : 0, player, places.alignment, yawDegrees, pitchDegrees))
						keyFound();
					if (run.stepMark(places.marks.findIndex((point) => distanceBetween(player, point) <= MARK_RADIUS)))
						keyFound();
					let nearest = Infinity;
					for (const candidate of TARGETS) {
						if (candidate === "shadowTip" && run.keys.has(2)) continue;
						const reach = distanceBetween(player, places[candidate]);
						if (reach > REACH || reach >= nearest) continue;
						target = candidate;
						nearest = reach;
					}
					if (inspect && target && !ui.reading) {
						if (target === "shadowTip" && canTakeShadowKey(run.minutes, player, places.shadowTip)) {
							if (run.takeKey(2)) keyFound();
						} else {
							ui.read(target === "gate" && run.gateOpen ? CONTENT.gateOpen : CONTENT[target], target === "note");
						}
					}
					if (run.tryGate(player, places.gate)) ui.close();
				}
			}
			inspect = false;
			previousYaw = yaw;
			previousPitch = pitch;
			audio.update(run.minutes, run.phase === "play", hunterDistance, hunterMoving);
			if (player.level === 1) {
				run.tryAlignment(0, player, places.alignment, yawDegrees, pitchDegrees);
				run.stepMark(-1);
			}
			wasAligned = run.phase === "play" && aligned;
			view.update(
				player,
				groundY,
				run.minutes,
				distance,
				yaw,
				pursuer?.position,
				aligned,
				run.marks,
				run.gateOpen,
				fogEnd,
			);
			ui.update(run, target ? CONTENT.targets[target] : "", hunterDistance, isPursuerWatched(isWatched, ui.reading));
		},
	};
}
