import { VignetteEffect } from "postprocessing";
import { PerspectiveCamera, Vector3, WebGLRenderer } from "three";
import { createPostProcessing, type PostProcessing } from "./engine/post.ts";
import { createEscapeGame } from "./escape/game.ts";
import { createHud, showBenchFailure, showBenchResult } from "./hud.ts";
import { createInput } from "./input.ts";
import { loadScene } from "./scene.ts";
import { BENCH_ROUTE, BENCH_SECONDS, benchPose, benchProgress, benchStartFailure } from "./shared/bench.ts";
import { CAMERA_FOV, DEFAULT_DISTANCE, FOG_FAR_FACTOR, streamingRange } from "./shared/chunkStreaming.ts";
import { readDataSource } from "./shared/dataSource.ts";
import { approachYaw, facingColumn, movement } from "./shared/orbit.ts";
import { adjustQuality, QUALITY, QUALITY_WINDOW_MS, readQuality, type Quality } from "./shared/quality.ts";
import { layerHeight, nearestDeck, walkLayers, type LayerPoint } from "./shared/deck.ts";
import { groundHeight, nearestWalkable, PLAYER_RADIUS } from "./shared/walk.ts";

const PLAYER_SPEED = 3.4;
const DEFAULT_PITCH = 30;
const MAX_VIGNETTE_OPACITY = 0.25;

function readNumber(query: URLSearchParams, key: string, fallback = 0): number {
	const raw = query.get(key)?.trim();
	if (raw === undefined || raw === "") return fallback;
	const value = Number(raw);
	return Number.isFinite(value) ? value : fallback;
}

function limitPostVignette({ composer }: PostProcessing): void {
	for (const pass of composer.passes) {
		// The shared composer owns the effects and EffectPass exposes no public effect getter.
		if (!("effects" in pass) || !Array.isArray(pass.effects)) continue;
		const effects: readonly unknown[] = pass.effects;
		for (const effect of effects) {
			if (effect instanceof VignetteEffect) effect.blendMode.opacity.value = MAX_VIGNETTE_OPACITY;
		}
	}
}

async function start(canvas: HTMLCanvasElement, hud: HTMLElement, status: HTMLElement) {
	const query = new URLSearchParams(location.search);
	const bench = query.get("bench") === "1";
	const escapeMode = !bench && query.get("mode") !== "walk";
	const { directory, label: dataLabel } = readDataSource(escapeMode ? new URLSearchParams() : query);
	const loaded = await loadScene(directory);
	if (!loaded) {
		status.textContent = "手元専用のデータがありません。`bun run tokyo:build` で作ってください";
		return;
	}
	const { scene, hero, bodyHeight, sun, walkMap, updateOcclusion, updateAtmosphere } = loaded;
	const escape = escapeMode ? createEscapeGame(loaded, query) : undefined;
	let yaw = bench ? 0 : ((readNumber(query, "yaw") % 360) * Math.PI) / 180;
	const input = createInput(
		canvas,
		yaw,
		readQuality(query),
		bench ? DEFAULT_PITCH : readNumber(query, "pitch", DEFAULT_PITCH),
		bench ? DEFAULT_DISTANCE : readNumber(query, "dist", DEFAULT_DISTANCE),
		!bench,
	);
	const { state } = input;
	const requested = { x: readNumber(query, "x"), z: readNumber(query, "z") };
	const deckSpawn = !bench && query.get("level") === "1" ? nearestDeck(walkMap, requested) : undefined;
	const spawn = bench
		? benchPose(0).position
		: (deckSpawn ?? escape?.spawn ?? nearestWalkable(walkMap, requested, PLAYER_RADIUS));
	if (!spawn) throw new Error("地図に歩ける場所がありません");
	let player: LayerPoint = deckSpawn ?? { ...spawn, level: 0 };
	let heading = yaw;
	const renderer = new WebGLRenderer({ canvas, antialias: false });
	renderer.info.autoReset = false;
	const camera = new PerspectiveCamera(CAMERA_FOV, 1, 0.1, 350);
	const focus = new Vector3();
	const updateHud = createHud(hud, dataLabel);
	let post: PostProcessing | undefined;
	let appliedQuality: Quality | undefined;
	let qualityMode = state.qualityMode;
	let activeQuality: Quality = qualityMode === "auto" ? "mid" : qualityMode;
	const view = () => ({
		pitch: state.pitch,
		height:
			state.distance * Math.sin(state.pitch) +
			bodyHeight / 2 +
			(player.level === 1 ? layerHeight(walkMap, player) - groundHeight(walkMap, player) : 0),
		aspect: Math.max(1, canvas.clientWidth) / Math.max(1, canvas.clientHeight),
	});
	const fogDistance = () => (escape ? state.distance + escape.sight : state.distance * FOG_FAR_FACTOR);
	loaded.updateChunks(player, activeQuality, state.distance, fogDistance(), view(), bench ? BENCH_ROUTE : undefined);
	if (bench) {
		// The benchmark needs the whole route, so wait for retries to finish before timing.
		const startFailure = benchStartFailure(await loaded.waitForChunks());
		if (startFailure) {
			showBenchFailure(status, startFailure);
			return;
		}
	} else {
		// Normal play starts with the chunks it has while failed chunks retry in the background.
		await loaded.waitForFirstLoads();
	}
	let fastMs = 0;
	const recentFrames: number[] = [];
	const benchFrames: number[] = [];
	const benchConfigurations = new Set<string>();
	let width = 0;
	let height = 0;
	let previous: number | undefined;
	let started: number | undefined;
	let benchHidden = false;

	const frame = (now: number) => {
		const firstFrame = previous === undefined;
		started ??= now;
		const elapsedMs = now - (previous ?? now);
		const elapsed = elapsedMs / 1000;
		const seconds = Math.min(elapsed, escape ? 0.15 : 0.05);
		const benchTime = (now - started) / 1000;
		if (bench && elapsedMs > 0) benchFrames.push(elapsedMs);
		previous = now;
		if (state.qualityMode !== qualityMode) {
			qualityMode = state.qualityMode;
			activeQuality = qualityMode === "auto" ? "mid" : qualityMode;
			recentFrames.length = 0;
			fastMs = 0;
		}
		if (qualityMode === "auto") {
			recentFrames.push(now);
			const cutoff = now - QUALITY_WINDOW_MS;
			while ((recentFrames[1] ?? Infinity) <= cutoff) recentFrames.shift();
			const first = recentFrames[0] ?? now;
			const second = recentFrames[1] ?? first;
			const sampledMs = now - Math.max(first, cutoff);
			const partialFrame = first < cutoff ? (second - cutoff) / (second - first) : 1;
			const count = recentFrames.length - 2 + partialFrame;
			const fps = sampledMs > 0 ? (1000 * count) / sampledMs : 0;
			const adjusted = adjustQuality(qualityMode, activeQuality, fps, sampledMs, elapsedMs, fastMs);
			if (activeQuality !== adjusted.quality) {
				recentFrames.length = 0;
				recentFrames.push(now);
			}
			activeQuality = adjusted.quality;
			fastMs = adjusted.fastMs;
		}
		const quality = QUALITY[activeQuality];
		const label = qualityMode === "auto" ? `自動(${quality.label})` : quality.label;
		const nextWidth = Math.max(1, Math.round(canvas.clientWidth * quality.scale));
		const nextHeight = Math.max(1, Math.round(canvas.clientHeight * quality.scale));
		if (appliedQuality !== activeQuality || width !== nextWidth || height !== nextHeight) {
			appliedQuality = activeQuality;
			width = nextWidth;
			height = nextHeight;
			renderer.shadowMap.enabled = quality.shadows;
			sun.castShadow = quality.shadows;
			document.body.dataset["vignette"] = quality.cssVignette ? "1" : "0";
			if (quality.postProcessing) {
				if (!post) {
					post = createPostProcessing(renderer, scene, camera);
					limitPostVignette(post);
					if (escape) post.setNight(1);
				}
				post.composer.setSize(width, height, false);
			} else {
				post?.composer.dispose();
				post = undefined;
				// EffectComposer turns automatic clearing off when it takes over the renderer.
				renderer.autoClear = true;
				renderer.setSize(width, height, false);
			}
			camera.aspect = Math.max(1, canvas.clientWidth) / Math.max(1, canvas.clientHeight);
			camera.updateProjectionMatrix();
		}

		const reset = escape?.advanceClock(now);
		if (reset) player = { ...reset, level: 0 };
		let moving: boolean;
		if (bench) {
			const pose = benchPose(benchTime);
			({ heading, yaw, moving } = pose);
			player = { ...pose.position, level: 0 };
		} else {
			yaw = approachYaw(yaw, state.targetYaw, seconds);
			const { right, down } = escape && !escape.canMove ? { right: 0, down: 0 } : input.directions();
			const direction = movement(right, down, yaw);
			if (right !== 0 || down !== 0) heading = Math.atan2(direction.x, direction.z);
			const distance = seconds * PLAYER_SPEED;
			const next = walkLayers(walkMap, player, { x: direction.x * distance, z: direction.z * distance });
			moving = next.x !== player.x || next.z !== player.z;
			player = next;
		}

		const frameView = view();
		const fogLimit = fogDistance();
		if (bench) loaded.setChunkQuality(activeQuality);
		else loaded.updateChunks(player, activeQuality, state.distance, fogLimit, frameView);
		const fogEnd = streamingRange(activeQuality, state.distance, fogLimit, frameView).fogEnd;
		const groundY = layerHeight(walkMap, player);
		hero.setPosition(player.x, player.z, groundY);
		hero.object.rotation.y = yaw;
		hero.facing = facingColumn(heading, yaw);
		hero.update(bench ? elapsed : seconds, moving);

		focus.set(player.x, groundY + bodyHeight / 2, player.z);
		const horizontal = state.distance * Math.cos(state.pitch);
		camera.position.set(
			focus.x + horizontal * Math.sin(yaw),
			focus.y + state.distance * Math.sin(state.pitch),
			focus.z + horizontal * Math.cos(yaw),
		);
		camera.lookAt(focus);
		camera.updateMatrixWorld();
		updateOcclusion(camera, focus, groundY, width, height, elapsed);
		updateAtmosphere(state.distance, player.x, groundY, player.z, quality.shadows, fogEnd, player.level === 1);
		escape?.update({ seconds, player, groundY, yaw, pitch: state.pitch, distance: state.distance, camera, fogEnd });

		renderer.info.reset();
		if (post) {
			post.focus.copy(focus);
			post.composer.render(elapsed);
		} else {
			renderer.render(scene, camera);
		}
		updateHud(
			now,
			renderer,
			bench ? `${label} · 計測 ${Math.min(benchTime, BENCH_SECONDS).toFixed(1)} / ${BENCH_SECONDS} 秒` : label,
			player,
			groundY * walkMap.metersPerUnit,
			loaded.chunkCount,
			loaded.totalChunks,
		);
		if (firstFrame) {
			status.hidden = true;
			hud.hidden = false;
			document.body.dataset["ready"] = "1";
		}
		if (bench) {
			benchConfigurations.add(`${label} · ${width} × ${height}`);
			const progress = benchProgress(benchTime, benchHidden);
			if (progress === "interrupted") {
				hud.hidden = true;
				showBenchFailure(status, { kind: "hidden" });
				return;
			}
			if (progress === "finished") {
				showBenchResult(renderer, label, benchFrames, benchConfigurations);
				return;
			}
		}
		requestAnimationFrame(frame);
	};
	if (bench) {
		document.body.dataset["benchmark"] = "1";
		// Hidden tabs stop rendering, so one frame would cover the hidden time and skip most of the route.
		document.addEventListener("visibilitychange", () => {
			if (document.hidden && started !== undefined) benchHidden = true;
		});
	}
	requestAnimationFrame(frame);
}

const canvas = document.querySelector("canvas");
const hud = document.querySelector<HTMLElement>("#hud");
const status = document.querySelector<HTMLElement>("#status");
if (canvas && hud && status) {
	try {
		await start(canvas, hud, status);
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		status.textContent = `渋谷を表示できませんでした。 ${reason}`;
	}
}
