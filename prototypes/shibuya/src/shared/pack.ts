export interface Rectangle {
	width: number;
	height: number;
}

export interface Placement extends Rectangle {
	x: number;
	y: number;
}

const MAX_ATLAS_SIZE = 4096;
const ATLAS_DIMENSIONS = Array.from({ length: Math.log2(MAX_ATLAS_SIZE) + 1 }, (_, exponent) => 2 ** exponent);

export class AtlasOverflow extends Error {
	constructor() {
		super("Atlas rectangles do not fit in 4096 × 4096");
	}
}

function sortRectangles(rectangles: readonly Rectangle[]) {
	const sorted = rectangles.map((rectangle, index) => {
		if (rectangle.width > MAX_ATLAS_SIZE || rectangle.height > MAX_ATLAS_SIZE) throw new AtlasOverflow();
		if (
			!Number.isSafeInteger(rectangle.width) ||
			!Number.isSafeInteger(rectangle.height) ||
			rectangle.width < 1 ||
			rectangle.height < 1
		)
			throw new Error("Invalid atlas rectangle");
		return { ...rectangle, index };
	});
	sorted.sort((a, b) => b.height - a.height || b.width - a.width || a.index - b.index);
	return sorted;
}

function packShelves(sorted: ReturnType<typeof sortRectangles>, maxWidth: number, maxHeight: number) {
	const shelves: { y: number; height: number; used: number }[] = [];
	const placements: Placement[] = [];
	let bottom = 0;
	let right = 0;
	for (const { width, height, index } of sorted) {
		if (width > maxWidth) return null;
		let shelf = shelves.find(({ used }) => used + width <= maxWidth);
		if (!shelf) {
			if (bottom + height > maxHeight) return null;
			shelf = { y: bottom, height, used: 0 };
			shelves.push(shelf);
			bottom += shelf.height;
		}
		placements[index] = { x: shelf.used, y: shelf.y, width, height };
		shelf.used += width;
		right = Math.max(right, shelf.used);
	}
	return { width: Math.max(1, right), height: Math.max(1, bottom), placements };
}

function contains(outer: Placement, inner: Placement): boolean {
	return (
		outer.x <= inner.x &&
		outer.y <= inner.y &&
		outer.x + outer.width >= inner.x + inner.width &&
		outer.y + outer.height >= inner.y + inner.height
	);
}

function splitSpace(space: Placement, used: Placement): Placement[] {
	const right = space.x + space.width;
	const bottom = space.y + space.height;
	const usedRight = used.x + used.width;
	const usedBottom = used.y + used.height;
	if (used.x >= right || usedRight <= space.x || used.y >= bottom || usedBottom <= space.y) return [space];
	const spaces = [];
	if (used.x > space.x) spaces.push({ ...space, width: used.x - space.x });
	if (usedRight < right) spaces.push({ ...space, x: usedRight, width: right - usedRight });
	if (used.y > space.y) spaces.push({ ...space, height: used.y - space.y });
	if (usedBottom < bottom) spaces.push({ ...space, y: usedBottom, height: bottom - usedBottom });
	return spaces;
}

function packFreeSpace(sorted: ReturnType<typeof sortRectangles>, width: number, height: number) {
	let free: Placement[] = [{ x: 0, y: 0, width, height }];
	const placements: Placement[] = [];
	for (const rect of sorted) {
		let best: Placement | undefined;
		let short = Infinity;
		let long = Infinity;
		for (const space of free) {
			const dx = space.width - rect.width;
			const dy = space.height - rect.height;
			if (dx < 0 || dy < 0) continue;
			const smaller = Math.min(dx, dy);
			const larger = Math.max(dx, dy);
			if (smaller < short || (smaller === short && larger < long)) {
				best = space;
				short = smaller;
				long = larger;
			}
		}
		if (!best) return null;
		const used = { x: best.x, y: best.y, width: rect.width, height: rect.height };
		placements[rect.index] = used;
		// Keep maximal empty rectangles so smaller sheets can fill gaps between larger ones.
		const spaces = free.flatMap((space) => splitSpace(space, used));
		free = spaces.filter(
			(space, i) => !spaces.some((other, j) => i !== j && contains(other, space) && (j < i || !contains(space, other))),
		);
	}
	return placements;
}

export function packAtlas(rectangles: readonly Rectangle[]): Rectangle & { placements: Placement[] } {
	const sorted = sortRectangles(rectangles);
	const area = sorted.reduce((sum, rect) => sum + rect.width * rect.height, 0);
	const candidates = ATLAS_DIMENSIONS.flatMap((width) => ATLAS_DIMENSIONS.map((height) => ({ width, height })));
	candidates.sort((a, b) => a.width * a.height - b.width * b.height || b.width - a.width);
	for (const { width, height } of candidates) {
		if (area > width * height || sorted.some((rect) => rect.width > width || rect.height > height)) continue;
		const placements = packShelves(sorted, width, height)?.placements ?? packFreeSpace(sorted, width, height);
		if (placements) return { width, height, placements };
	}
	throw new AtlasOverflow();
}

export function packSheet(rectangles: readonly Rectangle[]) {
	const sorted = sortRectangles(rectangles);
	const widest = sorted.reduce((max, { width }) => Math.max(max, width), 1);
	let best: ReturnType<typeof packShelves> = null;
	// A sheet is cropped to its contents. Try several shelf widths to reduce the gaps.
	for (let width = widest; ; width = Math.min(MAX_ATLAS_SIZE, Math.ceil(width * 1.5))) {
		const packed = packShelves(sorted, width, MAX_ATLAS_SIZE);
		if (packed && (!best || packed.width * packed.height < best.width * best.height)) best = packed;
		if (width === MAX_ATLAS_SIZE) break;
	}
	if (!best) throw new AtlasOverflow();
	return best;
}
