export function readDataSource(query: URLSearchParams) {
	return query.get("data") === "full"
		? ({ directory: "chunk/", label: "手元専用(実物の外観)" } as const)
		: ({ directory: "chunk-public/", label: "公開用" } as const);
}

export type ChunkDirectory = ReturnType<typeof readDataSource>["directory"];

export const WORLD_FILE = "world.json";

export function isMissingWorld(directory: ChunkDirectory, status: number, contentType: string | null): boolean {
	// A static server may serve its HTML entry point in place of a missing manifest.
	return (
		directory === "chunk/" &&
		(status === 404 ||
			(status >= 200 && status < 300 && contentType?.split(";", 1)[0]?.trim().toLowerCase() === "text/html"))
	);
}
