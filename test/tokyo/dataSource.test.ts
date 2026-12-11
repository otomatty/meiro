import { describe, expect, it } from "vite-plus/test";
import { isMissingWorld, readDataSource } from "../../prototypes/shibuya/src/shared/dataSource.ts";

describe("Shibuya data source", () => {
	it.each(["", "?data=public", "?data=unknown"])("uses public data for %j", (search) => {
		expect(readDataSource(new URLSearchParams(search))).toEqual({ directory: "chunk-public/", label: "公開用" });
	});

	it("opts into the local data with data=full", () => {
		expect(readDataSource(new URLSearchParams("?data=full"))).toEqual({
			directory: "chunk/",
			label: "手元専用(実物の外観)",
		});
	});
});

it("recognizes a missing local world manifest and the HTML fallback", () => {
	expect(isMissingWorld("chunk/", 404, null)).toBe(true);
	expect(isMissingWorld("chunk/", 200, "text/html; charset=utf-8")).toBe(true);
	expect(isMissingWorld("chunk/", 200, "application/json")).toBe(false);
	expect(isMissingWorld("chunk-public/", 404, null)).toBe(false);
	expect(isMissingWorld("chunk-public/", 200, "Text/HTML; charset=UTF-8")).toBe(false);
});

it.each([
	["Text/HTML; charset=UTF-8", true],
	["text/html ; charset=utf-8", true],
	["text/html-extra; charset=utf-8", false],
])("checks whether %s is the HTML fallback media type", (contentType, missing) => {
	expect(isMissingWorld("chunk/", 200, contentType)).toBe(missing);
});
