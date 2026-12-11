import { describe, expect, it } from "vitest";
import { enuFrame, enuToGame, fromEcef, toEcef } from "../../prototypes/shibuya/src/shared/geo.ts";

describe("WGS84", () => {
	it("matches the equator and round-trips a point in Tokyo", () => {
		expect(toEcef({ latitude: 0, longitude: 0, height: 100 })).toEqual([6378237, 0, 0]);
		const origin = { latitude: 35.6595, longitude: 139.7005, height: 51.8 };
		const ecef = toEcef(origin);
		const roundTrip = fromEcef(ecef);
		expect(roundTrip.latitude).toBeCloseTo(origin.latitude, 10);
		expect(roundTrip.longitude).toBeCloseTo(origin.longitude, 10);
		expect(roundTrip.height).toBeCloseTo(origin.height, 6);
		expect(Math.hypot(...enuFrame(origin).position(ecef))).toBe(0);
	});

	it("points east, north and up locally and turns north into negative game z", () => {
		const frame = enuFrame({ latitude: 0, longitude: 0, height: 0 });
		expect(frame.position([6378137, 2, 0])).toEqual([2, 0, 0]);
		expect(frame.position([6378137, 0, 4])).toEqual([0, 4, 0]);
		expect(frame.position([6378143, 0, 0])).toEqual([0, 0, 6]);
		expect(enuToGame([2, 4, 6])).toEqual([0.5, 1.5, -1]);
	});
});
