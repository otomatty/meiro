import type { Point } from "./orbit.ts";

export const BENCH_SECONDS = 30;
const ORBIT_SECONDS = 12;
const ORIGIN: Point = { x: 0, z: 0 };
const CROSSING: Point = { x: -17.5, z: -3 };
const ALLEY_START: Point = { x: -17.5, z: -5.4 };
const ALLEY_BEND_SOUTH: Point = { x: -17.45, z: -6.4 };
const ALLEY_BEND_MIDDLE: Point = { x: -17.3, z: -7.15 };
const ALLEY_BEND_NORTH: Point = { x: -17.2, z: -8.35 };
const ALLEY_END: Point = { x: -16.8, z: -11.5 };

const OUTBOUND = [
	{ from: ORIGIN, to: CROSSING, start: 0, end: 10 },
	{ from: CROSSING, to: ALLEY_START, start: 10, end: 11.5 },
	{ from: ALLEY_START, to: ALLEY_BEND_SOUTH, start: 11.5, end: 12.05 },
	{ from: ALLEY_BEND_SOUTH, to: ALLEY_BEND_MIDDLE, start: 12.05, end: 12.5 },
	{ from: ALLEY_BEND_MIDDLE, to: ALLEY_BEND_NORTH, start: 12.5, end: 13.2 },
	{ from: ALLEY_BEND_NORTH, to: ALLEY_END, start: 13.2, end: 15 },
];
export const BENCH_ROUTE = [ORIGIN, ...OUTBOUND.map(({ to }) => to)];

export function benchPose(seconds: number) {
	const time = Math.min(BENCH_SECONDS, Math.max(0, seconds));
	const yaw = (time / ORBIT_SECONDS) * 2 * Math.PI;
	const returning = time >= BENCH_SECONDS / 2;
	const routeTime = returning ? BENCH_SECONDS - time : time;
	const segment = OUTBOUND.find(({ end }) => (returning ? routeTime <= end : routeTime < end));
	if (!segment || time === BENCH_SECONDS) return { position: { ...ORIGIN }, heading: 0, yaw, moving: false };
	const { from, to, start, end } = segment;
	const t = (routeTime - start) / (end - start);
	const dx = to.x - from.x;
	const dz = to.z - from.z;
	return {
		position: { x: from.x + dx * t, z: from.z + dz * t },
		heading: returning ? Math.atan2(-dx, -dz) : Math.atan2(dx, dz),
		yaw,
		moving: true,
	};
}

export function benchStats(frameMs: readonly number[]) {
	const worstFirst = [...frameMs];
	worstFirst.sort((a, b) => b - a);
	const slowest = worstFirst.slice(0, Math.ceil(worstFirst.length / 100));
	const totalMs = frameMs.reduce((sum, ms) => sum + ms, 0);
	const slowestMs = slowest.reduce((sum, ms) => sum + ms, 0);
	return {
		averageFps: totalMs > 0 ? (1000 * frameMs.length) / totalMs : 0,
		onePercentLowFps: slowestMs > 0 ? (1000 * slowest.length) / slowestMs : 0,
		worstFrameMs: worstFirst[0] ?? 0,
	};
}

export type BenchFailure = { kind: "missing-chunks"; chunks: readonly string[] } | { kind: "hidden" };

/** The benchmark only starts when every chunk on its route was read. */
export function benchStartFailure(missingChunks: readonly string[]): BenchFailure | undefined {
	return missingChunks.length > 0 ? { kind: "missing-chunks", chunks: [...missingChunks] } : undefined;
}

/** A hidden tab stops rendering, so a run that was hidden at any point cannot give a result. */
export function benchProgress(seconds: number, hidden: boolean): "running" | "finished" | "interrupted" {
	if (hidden) return "interrupted";
	return seconds >= BENCH_SECONDS ? "finished" : "running";
}

export function benchFailureMessage(failure: BenchFailure): string {
	const rerun = "ページを再読み込みして測り直してください。";
	if (failure.kind === "hidden")
		return `計測中にタブが隠れたため、結果を出しませんでした。タブを表示したまま、${rerun}`;
	return `区画 ${failure.chunks.join("、")} を読み込めなかったため、計測を始めませんでした。通信を確かめてから、${rerun}`;
}
