/** A single cache entry. `write` must replace the entry only once all bytes are stored. */
export type CacheStore = {
	read: () => Promise<Uint8Array | null>;
	write: (bytes: Uint8Array) => Promise<void>;
	remove: () => Promise<void>;
};

/**
 * Return the parsed cache entry, downloading it when it is missing or unreadable.
 * Only a download that parses is stored, so a truncated response never stays in the cache.
 */
export async function cachedDownload<T>(
	store: CacheStore,
	download: () => Promise<Uint8Array>,
	parse: (bytes: Uint8Array) => T,
	onDiscard?: (error: unknown) => void,
): Promise<T> {
	const cached = await store.read();
	if (cached !== null) {
		try {
			return parse(cached);
		} catch (error) {
			onDiscard?.(error);
			await store.remove();
		}
	}
	const bytes = await download();
	const value = parse(bytes);
	await store.write(bytes);
	return value;
}
