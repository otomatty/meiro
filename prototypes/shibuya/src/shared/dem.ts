export const DEM_ZOOM = 15;
export const DEM_TILE_SIZE = 256;

export function parseDemTile(text: string): Float32Array {
	const rows = text.trim().split(/\r?\n/u);
	if (rows.length !== DEM_TILE_SIZE) throw new Error("Invalid DEM tile height");
	const heights = new Float32Array(DEM_TILE_SIZE ** 2);
	for (const [y, row] of rows.entries()) {
		const values = row.split(",");
		if (values.length !== DEM_TILE_SIZE) throw new Error("Invalid DEM tile width");
		for (const [x, value] of values.entries()) {
			const height = value === "e" ? NaN : Number(value);
			if (value !== "e" && (value.trim() === "" || !Number.isFinite(height))) throw new Error("Invalid DEM height");
			heights[y * DEM_TILE_SIZE + x] = height;
		}
	}
	return heights;
}

export function demPixel(latitude: number, longitude: number) {
	const size = DEM_TILE_SIZE * 2 ** DEM_ZOOM;
	const radians = (latitude * Math.PI) / 180;
	// Integer sample coordinates refer to pixel centers, including across tile boundaries.
	return {
		x: (size * (longitude + 180)) / 360 - 0.5,
		y: (size * (1 - Math.asinh(Math.tan(radians)) / Math.PI)) / 2 - 0.5,
	};
}

export function demTileKey(x: number, y: number): string {
	return `${x}/${y}`;
}

export function demSampler(tiles: ReadonlyMap<string, Float32Array>, maxSearch: number) {
	const read = (x: number, y: number) =>
		tiles.get(demTileKey(Math.floor(x / DEM_TILE_SIZE), Math.floor(y / DEM_TILE_SIZE)))?.[
			(y % DEM_TILE_SIZE) * DEM_TILE_SIZE + (x % DEM_TILE_SIZE)
		] ?? NaN;
	const filled = new Map<string, number>();
	const sample = (x: number, y: number): number => {
		const height = read(x, y);
		if (Number.isFinite(height)) return height;
		const key = demTileKey(x, y);
		const cached = filled.get(key);
		if (cached !== undefined) return cached;
		let closest = Infinity;
		let nearest = NaN;
		const consider = (dx: number, dy: number) => {
			const distance = dx * dx + dy * dy;
			if (distance >= closest) return;
			const candidate = read(x + dx, y + dy);
			if (!Number.isFinite(candidate)) return;
			closest = distance;
			nearest = candidate;
		};
		for (let r = 1; r <= maxSearch && r * r < closest; r++) {
			for (let i = -r; i <= r; i++) {
				consider(i, -r);
				consider(i, r);
				consider(-r, i);
				consider(r, i);
			}
		}
		if (!Number.isFinite(nearest)) throw new Error("No valid DEM samples nearby");
		filled.set(key, nearest);
		return nearest;
	};
	return (x: number, y: number): number => {
		const left = Math.floor(x);
		const top = Math.floor(y);
		const dx = x - left;
		const dy = y - top;
		const row = (rowY: number) => {
			const west = sample(left, rowY);
			return dx === 0 ? west : west * (1 - dx) + sample(left + 1, rowY) * dx;
		};
		const north = row(top);
		return dy === 0 ? north : north * (1 - dy) + row(top + 1) * dy;
	};
}
