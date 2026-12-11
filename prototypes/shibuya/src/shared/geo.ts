export type Vec3 = readonly [number, number, number];
export type Triangle = readonly [Vec3, Vec3, Vec3];

export interface Geodetic {
	latitude: number;
	longitude: number;
	height: number;
}

export const METERS_PER_UNIT = 4;
const A = 6378137;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
const RAD = Math.PI / 180;

export function toEcef({ latitude, longitude, height }: Geodetic): Vec3 {
	const lat = latitude * RAD;
	const lon = longitude * RAD;
	const sin = Math.sin(lat);
	const n = A / Math.sqrt(1 - E2 * sin ** 2);
	const horizontal = (n + height) * Math.cos(lat);
	return [horizontal * Math.cos(lon), horizontal * Math.sin(lon), (n * (1 - E2) + height) * sin];
}

export function fromEcef([x, y, z]: Vec3): Geodetic {
	const horizontal = Math.hypot(x, y);
	const longitude = Math.atan2(y, x) / RAD;
	if (horizontal < 1e-8) {
		return { longitude, latitude: z < 0 ? -90 : 90, height: Math.abs(z) - A * (1 - F) };
	}
	let lat = Math.atan2(z, horizontal * (1 - E2));
	for (let i = 0; i < 8; i++) {
		const sin = Math.sin(lat);
		const n = A / Math.sqrt(1 - E2 * sin ** 2);
		lat = Math.atan2(z + E2 * n * sin, horizontal);
	}
	const sin = Math.sin(lat);
	const cos = Math.cos(lat);
	const height = horizontal * cos + z * sin - A * Math.sqrt(1 - E2 * sin ** 2);
	return { longitude, latitude: lat / RAD, height };
}

export function enuFrame(origin: Geodetic) {
	const lat = origin.latitude * RAD;
	const lon = origin.longitude * RAD;
	const sinLat = Math.sin(lat);
	const cosLat = Math.cos(lat);
	const sinLon = Math.sin(lon);
	const cosLon = Math.cos(lon);
	const center = toEcef(origin);
	const direction = ([x, y, z]: Vec3): Vec3 => {
		const alongLongitude = cosLon * x + sinLon * y;
		return [-sinLon * x + cosLon * y, -sinLat * alongLongitude + cosLat * z, cosLat * alongLongitude + sinLat * z];
	};
	return {
		direction,
		geodetic(this: void, east: number, north: number): Geodetic {
			const northward = -sinLat * north;
			return fromEcef([
				center[0] - sinLon * east + cosLon * northward,
				center[1] + cosLon * east + sinLon * northward,
				center[2] + cosLat * north,
			]);
		},
		position([x, y, z]: Vec3): Vec3 {
			return direction([x - center[0], y - center[1], z - center[2]]);
		},
	};
}

export function enuToGame([east, north, up]: Vec3, scale = METERS_PER_UNIT): Vec3 {
	return [east / scale, up / scale, -north / scale];
}
