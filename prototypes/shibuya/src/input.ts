import { turnTarget } from "./shared/orbit.ts";
import type { QualityMode } from "./shared/quality.ts";

const MOVE_KEYS = new Set(["KeyW", "KeyS", "KeyA", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
const RAD = Math.PI / 180;

function axis(positive: boolean, negative: boolean): number {
	return Number(positive) - Number(negative);
}

function clampPitch(pitch: number): number {
	return Math.max(15 * RAD, Math.min(60 * RAD, pitch));
}

function clampDistance(distance: number): number {
	return Math.max(8, Math.min(60, distance));
}

export function createInput(
	canvas: HTMLCanvasElement,
	yaw: number,
	qualityMode: QualityMode,
	pitch: number,
	distance: number,
	enabled: boolean,
) {
	const state = { targetYaw: yaw, pitch: clampPitch(pitch * RAD), distance: clampDistance(distance), qualityMode };
	const held = new Set<string>();
	const directions = () => ({
		right: axis(held.has("KeyD") || held.has("ArrowRight"), held.has("KeyA") || held.has("ArrowLeft")),
		down: axis(held.has("KeyS") || held.has("ArrowDown"), held.has("KeyW") || held.has("ArrowUp")),
	});
	if (!enabled) return { state, directions };
	let drag: number | undefined;
	window.addEventListener("keydown", (event) => {
		const { code, repeat } = event;
		if (MOVE_KEYS.has(code)) {
			event.preventDefault();
			held.add(code);
		}
		if (code === "KeyR" || code === "KeyF") {
			state.pitch = clampPitch(state.pitch + (code === "KeyR" ? RAD : -RAD));
		}
		if (repeat) return;
		if (code === "KeyQ" || code === "KeyE") state.targetYaw = turnTarget(state.targetYaw, code === "KeyQ" ? -1 : 1);
		if (code === "Digit0") state.qualityMode = "auto";
		if (code === "Digit1") state.qualityMode = "low";
		if (code === "Digit2") state.qualityMode = "mid";
		if (code === "Digit3") state.qualityMode = "high";
	});
	window.addEventListener("keyup", (event) => {
		held.delete(event.code);
	});
	window.addEventListener("blur", () => {
		held.clear();
	});
	canvas.addEventListener("pointerdown", (event) => {
		if (event.button !== 0 || drag !== undefined) return;
		drag = event.pointerId;
		canvas.setPointerCapture(drag);
	});
	canvas.addEventListener("pointermove", (event) => {
		if (event.pointerId === drag) state.targetYaw -= event.movementX * 0.008;
	});
	canvas.addEventListener("lostpointercapture", () => {
		drag = undefined;
	});
	canvas.addEventListener(
		"wheel",
		(event) => {
			event.preventDefault();
			const units = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
			state.distance = clampDistance(state.distance * Math.exp(event.deltaY * units * 0.001));
		},
		{ passive: false },
	);
	return { state, directions };
}
