import type { Vec3 } from "./geo.ts";
import type { Rectangle } from "./pack.ts";

type Point = readonly [number, number];

export interface RasterTriangle {
	points: readonly [Point, Point, Point];
	uv: readonly [Point, Point, Point];
	sample: (u: number, v: number) => Vec3;
}

export interface RasterBounds {
	minU: number;
	maxU: number;
	minV: number;
	maxV: number;
}

export const RASTER_PADDING = 1;

export function rasterSize(bounds: RasterBounds, pixelsPerMeter: number): Rectangle {
	return {
		width: Math.max(1, Math.ceil((bounds.maxU - bounds.minU) * pixelsPerMeter)) + 2 * RASTER_PADDING,
		height: Math.max(1, Math.ceil((bounds.maxV - bounds.minV) * pixelsPerMeter)) + 2 * RASTER_PADDING,
	};
}

export function flatFace({ width, height }: Rectangle, color: Vec3): Uint8Array {
	const pixels = new Uint8Array(width * height * 3);
	for (let i = 0; i < pixels.length; i += 3) pixels.set(color, i);
	return pixels;
}

export function maskFace(pixels: Uint8Array, mask: Uint8Array, size: Rectangle, fallback: Vec3): void {
	const { width, height } = size;
	if (mask.length !== width * height || pixels.length !== mask.length * 3) {
		throw new Error("Face and mask dimensions differ");
	}
	if (!mask.some((alpha) => alpha === 255)) return;
	const channels = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
	let count = 0;
	for (let y = RASTER_PADDING; y < height - RASTER_PADDING; y++) {
		for (let x = RASTER_PADDING; x < width - RASTER_PADDING; x++) {
			const i = y * width + x;
			if (mask[i] === 255) continue;
			for (const [channel, histogram] of channels.entries()) {
				const value = pixels[i * 3 + channel] ?? 0;
				histogram[value] = (histogram[value] ?? 0) + 1;
			}
			count++;
		}
	}
	const median = channels.map((histogram) => {
		const low = Math.floor((count - 1) / 2);
		const high = Math.floor(count / 2);
		let seen = 0;
		let lower = 0;
		for (const [value, frequency] of histogram.entries()) {
			if (seen <= low) lower = value;
			seen += frequency;
			if (seen > high) return Math.round((lower + value) / 2);
		}
		return 0;
	});
	const color = count === 0 ? fallback : median;
	for (const [i, alpha] of mask.entries()) {
		const x = Math.max(RASTER_PADDING, Math.min(width - 1 - RASTER_PADDING, i % width));
		const y = Math.max(RASTER_PADDING, Math.min(height - 1 - RASTER_PADDING, Math.floor(i / width)));
		// Cover both the marked pixels and any padding copied from a marked edge.
		if (alpha === 255 || mask[y * width + x] === 255) pixels.set(color, i * 3);
	}
}

const WINDOW_SPACING = 2.5;
const FLOOR_HEIGHT = 3.5;

export function genericWall(bounds: RasterBounds, size: Rectangle, color: Vec3, baseHeight: number): Uint8Array {
	const pixels = flatFace(size, color);
	const width = size.width - 2 * RASTER_PADDING;
	const height = size.height - 2 * RASTER_PADDING;
	const dark = color.map((value) => Math.round(value * 0.45));
	for (let y = 0; y < size.height; y++) {
		const row = Math.max(0, Math.min(height - 1, y - RASTER_PADDING));
		const v = bounds.maxV - ((row + 0.5) * (bounds.maxV - bounds.minV)) / height;
		const floor = (v - baseHeight) % FLOOR_HEIGHT;
		if (floor < 0.9 || floor >= 2.6) continue;
		for (let x = 0; x < size.width; x++) {
			const col = Math.max(0, Math.min(width - 1, x - RASTER_PADDING));
			const u = ((col + 0.5) * (bounds.maxU - bounds.minU)) / width;
			const bay = u % WINDOW_SPACING;
			if (bay >= 0.65 && bay < 1.85) pixels.set(dark, (y * size.width + x) * 3);
		}
	}
	return pixels;
}

function prepareTriangle({ points: [a, b, c], uv: [ta, tb, tc], sample }: RasterTriangle) {
	const abx = b[0] - a[0];
	const aby = b[1] - a[1];
	const acx = c[0] - a[0];
	const acy = c[1] - a[1];
	const det = abx * acy - aby * acx;
	if (det === 0) return null;
	return {
		left: Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5),
		right: Math.floor(Math.max(a[0], b[0], c[0]) - 0.5),
		top: Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5),
		bottom: Math.floor(Math.max(a[1], b[1], c[1]) - 0.5),
		color(x: number, y: number): Vec3 | undefined {
			const dx = x - a[0];
			const dy = y - a[1];
			const wb = (dx * acy - dy * acx) / det;
			const wc = (abx * dy - aby * dx) / det;
			const wa = 1 - wb - wc;
			if (Math.min(wa, wb, wc) < -1e-9) return undefined;
			return sample(wa * ta[0] + wb * tb[0] + wc * tc[0], wa * ta[1] + wb * tb[1] + wc * tc[1]);
		},
	};
}

function fillHoles(pixels: Uint8Array, painted: Uint8Array, width: number, height: number): void {
	// Find each row's closest source, preferring the leftmost source on a tie.
	const nearest = new Int32Array(painted.length).fill(-1);
	for (let row = 0; row < painted.length; row += width) {
		let left = -1;
		for (let i = row; i < row + width; i++) {
			if ((painted[i] ?? 0) !== 0) left = i;
			nearest[i] = left;
		}
		let right = -1;
		for (let i = row + width - 1; i >= row; i--) {
			if ((painted[i] ?? 0) !== 0) right = i;
			const previous = nearest[i] ?? -1;
			if (right >= 0 && (previous < 0 || right - i < i - previous)) nearest[i] = right;
		}
	}

	// Each source row contributes a parabola of squared distances down this column.
	// Keep its first winning row on the lower envelope, preferring earlier rows on ties.
	const sources: { y: number; offset: number; start: number; horizontal: number }[] = [];
	for (let x = 0; x < width; x++) {
		sources.length = 0;
		for (let y = 0; y < height; y++) {
			const index = y * width + x;
			const offset = nearest[index] ?? -1;
			if (offset < 0) continue;
			const horizontal = (index - offset) ** 2;
			let start = 0;
			for (let previous = sources.at(-1); previous; previous = sources.at(-1)) {
				const crossing =
					(horizontal - previous.horizontal + (y - previous.y) * (y + previous.y)) / (2 * (y - previous.y));
				start = Math.floor(crossing) + 1;
				if (start > previous.start) break;
				sources.pop();
				start = 0;
			}
			if (start < height) sources.push({ y, offset, start, horizontal });
		}
		let source = 0;
		for (let y = 0; y < height; y++) {
			if (sources[source + 1]?.start === y) source++;
			const index = y * width + x;
			const offset = sources[source]?.offset;
			if ((painted[index] ?? 0) === 0 && offset !== undefined) pixels.copyWithin(index * 3, offset * 3, offset * 3 + 3);
		}
	}
}

export function rasterize(
	bounds: RasterBounds,
	pixelsPerMeter: number,
	triangles: readonly RasterTriangle[],
	fallback: Vec3,
): Uint8Array {
	const size = rasterSize(bounds, pixelsPerMeter);
	const width = size.width - 2 * RASTER_PADDING;
	const height = size.height - 2 * RASTER_PADDING;
	const project = ([u, v]: Point): Point => [
		((u - bounds.minU) * width) / (bounds.maxU - bounds.minU || 1),
		((bounds.maxV - v) * height) / (bounds.maxV - bounds.minV || 1),
	];
	const projected = triangles
		.map(({ points: [a, b, c], ...triangle }) =>
			prepareTriangle({ ...triangle, points: [project(a), project(b), project(c)] }),
		)
		.filter((triangle) => triangle !== null);
	const pixels = new Uint8Array(width * height * 3);
	const painted = new Uint8Array(width * height);
	let count = 0;
	for (const triangle of projected) {
		for (let y = Math.max(0, triangle.top); y <= Math.min(height - 1, triangle.bottom); y++) {
			for (let x = Math.max(0, triangle.left); x <= Math.min(width - 1, triangle.right); x++) {
				const index = y * width + x;
				if ((painted[index] ?? 0) !== 0) continue;
				const center = triangle.color(x + 0.5, y + 0.5);
				if (!center) continue;
				let [r, g, b] = center;
				let samples = 1;
				for (const dy of [-1 / 3, 0, 1 / 3]) {
					for (const dx of [-1 / 3, 0, 1 / 3]) {
						if (dx === 0 && dy === 0) continue;
						const sx = x + 0.5 + dx;
						const sy = y + 0.5 + dy;
						let color = triangle.color(sx, sy);
						for (const other of projected) {
							if (color) break;
							if (other !== triangle) color = other.color(sx, sy);
						}
						if (!color) continue;
						r += color[0];
						g += color[1];
						b += color[2];
						samples++;
					}
				}
				pixels.set([Math.round(r / samples), Math.round(g / samples), Math.round(b / samples)], index * 3);
				painted[index] = 1;
				count++;
			}
		}
	}
	if (count === 0) {
		// A subpixel face may have no covered centers. Its centroid still provides a source color.
		const first = triangles[0];
		let color = fallback;
		if (first !== undefined) {
			const [a, b, c] = first.uv;
			color = first.sample((a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3);
		}
		for (let i = 0; i < pixels.length; i += 3) pixels.set(color, i);
	} else if (count < painted.length) {
		fillHoles(pixels, painted, width, height);
	}
	const padded = new Uint8Array(size.width * size.height * 3);
	for (let y = 0; y < size.height; y++) {
		const row = Math.max(0, Math.min(height - 1, y - RASTER_PADDING)) * width * 3;
		const start = y * size.width * 3;
		padded.set(pixels.subarray(row, row + 3), start);
		padded.set(pixels.subarray(row, row + width * 3), start + 3);
		padded.set(pixels.subarray(row + (width - 1) * 3, row + width * 3), start + (size.width - 1) * 3);
	}
	return padded;
}
