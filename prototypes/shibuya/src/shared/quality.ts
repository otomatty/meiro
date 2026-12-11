export const QUALITY = {
	low: { label: "低", scale: 0.5, shadows: false, postProcessing: false, cssVignette: false },
	mid: { label: "中", scale: 0.75, shadows: false, postProcessing: false, cssVignette: true },
	high: { label: "高", scale: 1, shadows: true, postProcessing: true, cssVignette: false },
};

export type Quality = keyof typeof QUALITY;
export type QualityMode = Quality | "auto";

export const QUALITY_WINDOW_MS = 2000;
const DOWNGRADE_FPS = 30;
const UPGRADE_FPS = 55;
const UPGRADE_MS = 5000;

export function readQuality(query: URLSearchParams): QualityMode {
	const value = query.get("q");
	return value === "low" || value === "mid" || value === "high" ? value : "auto";
}

export function adjustQuality(
	mode: QualityMode,
	current: Quality,
	fps: number,
	sampledMs: number,
	elapsedMs: number,
	fastMs: number,
): { quality: Quality; fastMs: number } {
	if (mode !== "auto") return { quality: mode, fastMs: 0 };
	if (current !== "low") {
		const slow = sampledMs >= QUALITY_WINDOW_MS && fps < DOWNGRADE_FPS;
		const quality = slow ? "low" : "mid";
		return { quality, fastMs: 0 };
	}
	const sustained = fps > UPGRADE_FPS ? fastMs + elapsedMs : 0;
	if (sustained >= UPGRADE_MS) return { quality: "mid", fastMs: 0 };
	return { quality: "low", fastMs: sustained };
}
