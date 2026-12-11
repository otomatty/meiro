import type { Triangle, Vec3 } from "./geo.ts";

export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
];
export function normalize(vector: Vec3): Vec3 {
	const length = Math.hypot(...vector);
	return length === 0 ? vector : [vector[0] / length, vector[1] / length, vector[2] / length];
}

export interface Plane<T> {
	triangles: T[];
	normal: Vec3;
	origin: Vec3;
	u: Vec3;
	v: Vec3;
	minU: number;
	maxU: number;
	minV: number;
	maxV: number;
}

const NORMAL_LIMIT = Math.cos((2 * Math.PI) / 180);
const ROOF_LIMIT = Math.cos(Math.PI / 4);

export function isRoof({ normal }: Pick<Plane<unknown>, "normal">): boolean {
	return Math.abs(normal[2]) >= ROOF_LIMIT;
}

export function faceDensity(plane: Pick<Plane<unknown>, "normal">, wallDensity: number, roofDensity: number): number {
	return isRoof(plane) ? roofDensity : wallDensity;
}

export function groupPlanes<T extends { positions: Triangle }>(triangles: readonly T[]): Plane<T>[] {
	const planes: Plane<T>[] = [];
	for (const triangle of triangles) {
		const [a, b, c] = triangle.positions;
		const normal = normalize(cross(subtract(b, a), subtract(c, a)));
		if (dot(normal, normal) === 0) continue;
		let plane = planes.find(
			(candidate) =>
				dot(candidate.normal, normal) >= NORMAL_LIMIT &&
				triangle.positions.every((point) => Math.abs(dot(candidate.normal, subtract(point, candidate.origin))) <= 0.1),
		);
		if (!plane) {
			const roof = isRoof({ normal });
			plane = {
				triangles: [],
				normal,
				origin: a,
				u: roof ? [1, 0, 0] : normalize([-normal[1], normal[0], 0]),
				v: roof ? [0, 1, 0] : [0, 0, 1],
				minU: Infinity,
				maxU: -Infinity,
				minV: Infinity,
				maxV: -Infinity,
			};
			planes.push(plane);
		}
		plane.triangles.push(triangle);
		for (const point of triangle.positions) {
			const u = dot(point, plane.u);
			const v = dot(point, plane.v);
			plane.minU = Math.min(plane.minU, u);
			plane.maxU = Math.max(plane.maxU, u);
			plane.minV = Math.min(plane.minV, v);
			plane.maxV = Math.max(plane.maxV, v);
		}
	}
	return planes;
}
