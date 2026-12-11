import { expect, it } from "vitest";
import { parseRights } from "../../prototypes/shibuya/src/shared/rights.ts";

it("recognizes reviewed and licensed entries and leaves missing ids unreviewed", () => {
	const entries = parseRights({
		bldg_1: { status: "reviewed", note: "Masked sign" },
		bldg_2: { status: "licensed", note: "Permission on record" },
	});
	expect(entries.get("bldg_1")).toEqual({ status: "reviewed", note: "Masked sign" });
	expect(entries.get("bldg_2")?.status).toBe("licensed");
	expect(entries.get("toString")).toBeUndefined();
	expect(parseRights({}).size).toBe(0);
});

it.each([
	null,
	[],
	{ bldg_1: null },
	{ bldg_1: { status: "unknown", note: "" } },
	{ bldg_1: { status: "reviewed" } },
	{ bldg_1: { status: "reviewed", note: 42 } },
	{ bldg_1: { status: "licensed", note: "", extra: true } },
	{ "../bldg_1": { status: "reviewed", note: "" } },
])("rejects invalid ledger %j", (ledger) => {
	expect(() => parseRights(ledger)).toThrow(/rights/iu);
});
