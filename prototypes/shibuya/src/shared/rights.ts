export type RightsStatus = "reviewed" | "licensed";

interface RightsEntry {
	status: RightsStatus;
	note: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return (
		typeof value === "object" &&
		value !== null &&
		(Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
	);
}

export function parseRights(value: unknown): ReadonlyMap<string, RightsEntry> {
	if (!isRecord(value)) throw new Error("Expected a rights ledger object");
	const entries = new Map<string, RightsEntry>();
	for (const [id, entry] of Object.entries(value)) {
		if (
			!/^[\w.-]+$/u.test(id) ||
			!isRecord(entry) ||
			(entry["status"] !== "reviewed" && entry["status"] !== "licensed") ||
			typeof entry["note"] !== "string" ||
			Object.keys(entry).length !== 2
		) {
			throw new Error(`Invalid rights entry for ${id}`);
		}
		entries.set(id, { status: entry["status"], note: entry["note"] });
	}
	return entries;
}
