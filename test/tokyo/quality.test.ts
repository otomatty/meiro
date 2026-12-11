import { describe, expect, it } from "vite-plus/test";
import { adjustQuality, QUALITY, readQuality } from "../../prototypes/shibuya/src/shared/quality.ts";

describe("Shibuya quality", () => {
	it.each(["low", "mid", "high"])("reads q=%s from the URL", (quality) => {
		expect(readQuality(new URLSearchParams(`?q=${quality}&yaw=45`))).toBe(quality);
	});

	it.each(["", "?q=", "?q=ultra", "?q=HIGH"])("defaults to automatic for %s", (query) => {
		expect(readQuality(new URLSearchParams(query))).toBe("auto");
	});

	it("runs the post-processing chain only in high quality", () => {
		expect(QUALITY.low).toMatchObject({ scale: 0.5, shadows: false, postProcessing: false, cssVignette: false });
		expect(QUALITY.mid).toMatchObject({ scale: 0.75, shadows: false, postProcessing: false, cssVignette: true });
		expect(QUALITY.high).toMatchObject({ scale: 1, shadows: true, postProcessing: true, cssVignette: false });
	});

	it("drops to low after a full two-second sample below 30 FPS", () => {
		expect(adjustQuality("auto", "mid", 29, 1999, 34, 0).quality).toBe("mid");
		expect(adjustQuality("auto", "mid", 30, 2000, 34, 0).quality).toBe("mid");
		expect(adjustQuality("auto", "mid", 29, 2000, 34, 0).quality).toBe("low");
	});

	it("returns to mid after five continuous seconds above 55 FPS and never goes to high", () => {
		const quick = adjustQuality("auto", "low", 56, 2000, 16, 4968);
		expect(quick).toEqual({ quality: "low", fastMs: 4984 });
		expect(adjustQuality("auto", "low", 55, 2000, 16, quick.fastMs)).toEqual({ quality: "low", fastMs: 0 });
		expect(adjustQuality("auto", "low", 56, 2000, 16, quick.fastMs)).toEqual({ quality: "mid", fastMs: 0 });
		expect(adjustQuality("auto", "mid", 120, 2000, 8, 9000).quality).toBe("mid");
	});

	it("clears the automatic streak and keeps the selected quality in manual mode", () => {
		expect(adjustQuality("low", "low", 60, 2000, 16, 4999)).toEqual({ quality: "low", fastMs: 0 });
		expect(adjustQuality("mid", "mid", 20, 2000, 50, 0).quality).toBe("mid");
		expect(adjustQuality("high", "low", 20, 2000, 50, 0).quality).toBe("high");
	});
});
