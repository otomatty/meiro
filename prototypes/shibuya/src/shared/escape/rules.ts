import type { Level } from "../deck.ts";
import type { Point } from "../orbit.ts";

export const DAWN = 300;
export const HUNT_START = 60;
export const FADE_SECONDS = 0.6;
export const SHADOW_TIME = 160;
export const SAFETY_RADIUS = 3.5;
export const REACH = 1.5;
export const MARK_RADIUS = 0.8;
export const KEY_YAW = 135;
export const KEY_PITCH = 40;
export const KEY_DISTANCE = 26;
export const MARK_ORDER = [0, 2, 4, 1, 3] as const;

export type Key = 1 | 2 | 3;
export type Fear = "low" | "normal";
export type Phase = "title" | "play" | "caught" | "escaped";
export type LoopReason = "caught" | "dawn";

export function distanceBetween(a: Point, b: Point): number {
	return Math.hypot(a.x - b.x, a.z - b.z);
}

export function visibleDistance(minutes: number): number {
	return 40 - (26 * minutes) / DAWN;
}

export function keyAngle(yaw: number, pitch: number): boolean {
	const difference = ((((yaw - KEY_YAW + 180) % 360) + 360) % 360) - 180;
	return Math.abs(difference) <= 8 && Math.abs(pitch - KEY_PITCH) <= 6;
}

export function canTakeShadowKey(minutes: number, player: Point, tip: Point): boolean {
	return minutes >= 150 && minutes <= 170 && distanceBetween(player, tip) <= REACH;
}

export function inSafety(player: Point & { level?: Level }, lamps: readonly Point[]): boolean {
	return player.level !== 1 && lamps.some((lamp) => distanceBetween(lamp, player) <= SAFETY_RADIUS);
}

export class EscapeRun {
	phase: Phase = "title";
	minutes: number;
	seconds = 0;
	loops = 0;
	readonly keys: Set<Key>;
	readonly marks: number[] = [];
	private heldMark = -1;
	private alignedSeconds = 0;
	private fadeSeconds = 0;

	constructor(minutes: number, keys: readonly Key[]) {
		this.minutes = Math.min(DAWN, Math.max(0, minutes));
		this.keys = new Set(keys);
	}

	get gateOpen(): boolean {
		return this.keys.size === 3;
	}

	get fade(): number {
		return this.phase === "caught" ? 1 - Math.abs(this.fadeSeconds / FADE_SECONDS - 1) : 0;
	}

	start(): void {
		if (this.phase === "title") this.phase = "play";
	}

	tick(seconds: number): { dawn: boolean; reset: boolean; resumed: boolean } {
		this.seconds += this.phase === "play" || this.phase === "caught" ? seconds : 0;
		if (this.phase === "play") {
			this.minutes = Math.min(DAWN, this.minutes + seconds / 6);
			return { dawn: this.minutes >= DAWN, reset: false, resumed: false };
		}
		if (this.phase === "caught") {
			const previous = this.fadeSeconds;
			this.fadeSeconds += seconds;
			const reset = previous < FADE_SECONDS && this.fadeSeconds >= FADE_SECONDS;
			if (reset) {
				this.minutes = 0;
				this.loops++;
				this.marks.length = 0;
				this.heldMark = -1;
				this.alignedSeconds = 0;
			}
			const resumed = this.fadeSeconds >= FADE_SECONDS * 2;
			if (resumed) this.phase = "play";
			return { dawn: false, reset, resumed };
		}
		return { dawn: false, reset: false, resumed: false };
	}

	loop(): void {
		this.phase = "caught";
		this.fadeSeconds = 0;
	}

	tryAlignment(seconds: number, player: Point & { level?: Level }, place: Point, yaw: number, pitch: number): boolean {
		if (this.keys.has(1)) return false;
		if (player.level === 1 || distanceBetween(player, place) > 4 || !keyAngle(yaw, pitch)) {
			this.alignedSeconds = 0;
			return false;
		}
		this.alignedSeconds += seconds;
		return this.alignedSeconds >= 1 && this.takeKey(1);
	}

	stepMark(mark: number): boolean {
		if (mark === this.heldMark || this.keys.has(3)) return false;
		this.heldMark = mark;
		if (mark < 0) return false;
		if (mark !== MARK_ORDER[this.marks.length]) this.marks.length = 0;
		if (mark === MARK_ORDER[this.marks.length]) this.marks.push(mark);
		return this.marks.length === MARK_ORDER.length && this.takeKey(3);
	}

	takeKey(key: Key): boolean {
		if (this.keys.has(key)) return false;
		this.keys.add(key);
		return true;
	}

	tryGate(player: Point, gate: Point): boolean {
		if (this.phase !== "play" || !this.gateOpen || distanceBetween(player, gate) > 1) return false;
		this.phase = "escaped";
		return true;
	}
}
