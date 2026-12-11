import type { ChunkLocation } from "./chunkFormat.ts";
import type { Point } from "./orbit.ts";
import type { Quality } from "./quality.ts";

export const DEFAULT_DISTANCE = 26;
export const FOG_NEAR_FACTOR = 1.6;
export const FOG_FAR_FACTOR = 5;
export const MAX_CHUNK_LOADS = 2;
export const CAMERA_FOV = 22;
const LOW_LOAD_LIMIT = 60;
const HALF_FOV = (CAMERA_FOV * Math.PI) / 360;

export type StreamingView = { pitch: number; height: number; aspect: number };

const DISTANCES = {
	low: { load: 28, unload: 40 },
	mid: { load: 36, unload: 50 },
	high: { load: 48, unload: 64 },
};
const ZOOM_LOAD_FACTOR = 1.5;

export function streamingRange(
	quality: Quality,
	cameraDistance: number,
	fogEnd = cameraDistance * FOG_FAR_FACTOR,
	view?: StreamingView,
) {
	const extra = Math.max(0, cameraDistance - DEFAULT_DISTANCE) * ZOOM_LOAD_FACTOR;
	const topAngle = (view?.pitch ?? 0) - HALF_FOV;
	const reach = view ? (topAngle > 0 ? view.height / Math.tan(topAngle) : fogEnd) : 0;
	const minimum = DISTANCES[quality].load + extra;
	const load = Math.min(fogEnd, quality === "low" ? Math.min(LOW_LOAD_LIMIT, minimum) : Math.max(minimum, reach));
	const unload = Math.min(fogEnd, Math.max(load, DISTANCES[quality].unload + extra));
	if (quality !== "low") return { load, unload, fogEnd };
	if (!view) return { load, unload, fogEnd: load };
	// Fog uses camera depth, while chunks are selected around the player.
	// Reserve room inside the loaded radius for the far plane's screen corners.
	const along = Math.cos(view.pitch);
	const spread = Math.tan(HALF_FOV) * Math.hypot(view.aspect, Math.sin(view.pitch));
	const loadedDepth = (load + cameraDistance * along) / (along + spread);
	return { load, unload, fogEnd: Math.min(fogEnd, loadedDepth) };
}

export function chunkSelection(
	chunks: readonly ChunkLocation[],
	metersPerUnit: number,
	player: Point,
	quality: Quality,
	cameraDistance: number,
	fogEnd = cameraDistance * FOG_FAR_FACTOR,
	view?: StreamingView,
) {
	const { load: loadDistance, unload: unloadDistance } = streamingRange(quality, cameraDistance, fogEnd, view);
	const load: { chunk: ChunkLocation; distance: number }[] = [];
	const unload = new Set<string>();
	for (const chunk of chunks) {
		const west = chunk.minEast / metersPerUnit;
		const north = -chunk.maxNorth / metersPerUnit;
		const size = chunk.size / metersPerUnit;
		const distance = Math.hypot(
			Math.max(west - player.x, 0, player.x - west - size),
			Math.max(north - player.z, 0, player.z - north - size),
		);
		if (distance <= loadDistance) load.push({ chunk, distance });
		if (distance > unloadDistance) unload.add(chunk.id);
	}
	load.sort((a, b) => a.distance - b.distance);
	return { load: load.map(({ chunk }) => chunk), unload };
}
