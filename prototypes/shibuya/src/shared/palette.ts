import type { Vec3 } from "./geo.ts";

const LOW_PERCENTILE = 0.02;
const HIGH_PERCENTILE = 0.98;
// Remove most of the aerial haze's color cast while retaining some of the source tint.
const CAST_CORRECTION = 0.7;
// Restore color separation in low-contrast aerial photos after white balance.
const SATURATION = 1.35;
export const MAX_BUILDING_COLORS = 24;
const CHANNELS = [0, 1, 2] as const;
type Channel = (typeof CHANNELS)[number];

const brightness = ([r, g, b]: Vec3) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const keyOf = (r: number, g: number, b: number) => (r << 16) | (g << 8) | b;
const rgb = (key: number): Vec3 => [key >> 16, (key >> 8) & 255, key & 255];
const byte = (value: number) => Math.round(Math.max(0, Math.min(255, value)));

function percentile(entries: readonly { light: number; count: number }[], rank: number): number {
	for (const { light, count } of entries) {
		if (rank < count) return light;
		rank -= count;
	}
	throw new Error("Brightness percentile is outside the pixel sample");
}

interface Color {
	key: number;
	rgb: Vec3;
	count: number;
}

function colorBox(colors: Color[]) {
	const low = [255, 255, 255];
	const high = [0, 0, 0];
	const sum: [number, number, number] = [0, 0, 0];
	let count = 0;
	for (const color of colors) {
		for (const channel of CHANNELS) {
			const value = color.rgb[channel];
			low[channel] = Math.min(low[channel] ?? 255, value);
			high[channel] = Math.max(high[channel] ?? 0, value);
			sum[channel] += value * color.count;
		}
		count += color.count;
	}
	let axis: Channel = 0;
	let range = 0;
	for (const channel of CHANNELS) {
		const spread = (high[channel] ?? 0) - (low[channel] ?? 255);
		if (spread > range) {
			axis = channel;
			range = spread;
		}
	}
	const mean: Vec3 = [byte(sum[0] / count), byte(sum[1] / count), byte(sum[2] / count)];
	return { colors, axis, range, count, mean };
}

function medianCut(histogram: ReadonlyMap<number, number>, maxColors: number): Vec3[] {
	const entries = Array.from(histogram, ([key, count]) => ({ key, count, rgb: rgb(key) }));
	if (entries.length <= maxColors) return entries.map((entry) => entry.rgb);
	const boxes = [colorBox(entries)];
	while (boxes.length < maxColors) {
		let split = 0;
		let widest = 0;
		for (const [index, box] of boxes.entries()) {
			if (box.range > widest) {
				split = index;
				widest = box.range;
			}
		}
		const box = boxes[split];
		if (box === undefined || widest === 0) break;
		const { colors, axis, count } = box;
		colors.sort((a, b) => a.rgb[axis] - b.rgb[axis] || a.key - b.key);
		let middle = 0;
		let cumulative = 0;
		for (const color of colors) {
			cumulative += color.count;
			middle++;
			if (cumulative * 2 >= count) break;
		}
		middle = Math.min(middle, colors.length - 1);
		boxes.splice(split, 1, colorBox(colors.slice(0, middle)), colorBox(colors.slice(middle)));
	}
	return boxes.map(({ mean }) => mean);
}

function nearest([r, g, b]: Vec3, palette: readonly Vec3[]): Vec3 {
	let best: Vec3 = [r, g, b];
	let distance = Infinity;
	for (const color of palette) {
		const candidate = (r - color[0]) ** 2 + (g - color[1]) ** 2 + (b - color[2]) ** 2;
		if (candidate < distance) {
			distance = candidate;
			best = color;
		}
	}
	return best;
}

export function quantizeBuilding(faces: readonly Uint8Array[], reserveBare = false): void {
	const histogram = new Map<number, number>();
	const sums: [number, number, number] = [0, 0, 0];
	let total = 0;
	for (const face of faces) {
		for (let i = 0; i < face.length; i += 3) {
			const r = face[i] ?? 0;
			const g = face[i + 1] ?? 0;
			const b = face[i + 2] ?? 0;
			sums[0] += r;
			sums[1] += g;
			sums[2] += b;
			const key = keyOf(r, g, b);
			histogram.set(key, (histogram.get(key) ?? 0) + 1);
			total++;
		}
	}
	if (total === 0) return;
	const neutral = (sums[0] + sums[1] + sums[2]) / 3;
	const gains = sums.map((sum) => (sum === 0 ? 1 : 1 + CAST_CORRECTION * (neutral / sum - 1)));
	const entries = Array.from(histogram, ([key, count]) => {
		const [r, g, b] = rgb(key);
		const corrected: Vec3 = [r * (gains[0] ?? 1), g * (gains[1] ?? 1), b * (gains[2] ?? 1)];
		return { key, count, corrected, light: brightness(corrected) };
	});
	entries.sort((a, b) => a.light - b.light || a.key - b.key);
	const low = percentile(entries, Math.floor((total - 1) * LOW_PERCENTILE));
	const high = percentile(entries, Math.ceil((total - 1) * HIGH_PERCENTILE));
	const adjusted = new Map<number, number>();
	const adjustedHistogram = new Map<number, number>();
	for (const {
		key,
		count,
		light,
		corrected: [r, g, b],
	} of entries) {
		const target = high === low ? light : Math.max(0, Math.min(255, ((light - low) * 255) / (high - low)));
		const stretched = keyOf(
			byte(target + (r - light) * SATURATION),
			byte(target + (g - light) * SATURATION),
			byte(target + (b - light) * SATURATION),
		);
		adjusted.set(key, stretched);
		adjustedHistogram.set(stretched, (adjustedHistogram.get(stretched) ?? 0) + count);
	}
	const palette = medianCut(adjustedHistogram, MAX_BUILDING_COLORS - Number(reserveBare));
	const remapped = new Map(Array.from(adjustedHistogram.keys(), (key) => [key, nearest(rgb(key), palette)]));
	for (const face of faces) {
		for (let i = 0; i < face.length; i += 3) {
			const key = keyOf(face[i] ?? 0, face[i + 1] ?? 0, face[i + 2] ?? 0);
			const stretched = adjusted.get(key);
			const color = stretched === undefined ? undefined : remapped.get(stretched);
			if (color) face.set(color, i);
		}
	}
}
