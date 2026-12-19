import type { ChunkLocation } from "./chunkFormat.ts";

/** Wait this long before each retry. The array length sets how many retries a chunk gets. */
export const CHUNK_RETRY_DELAYS_MS = [1000, 3000, 9000] as const;
export const MAX_CHUNK_ATTEMPTS = CHUNK_RETRY_DELAYS_MS.length + 1;

export type ChunkLoaderOptions<T> = {
	maxConcurrent: number;
	isLoaded: (id: string) => boolean;
	load: (location: ChunkLocation) => Promise<T>;
	onLoad: (location: ChunkLocation, value: T) => void;
	schedule: (callback: () => void, ms: number) => void;
	onError?: (id: string, error: unknown, willRetry: boolean) => void;
};

type Failure = { attempts: number; waiting: boolean };

/**
 * Loads the wanted chunks a few at a time.
 * A failed chunk is retried after a delay while it stays wanted, up to MAX_CHUNK_ATTEMPTS attempts.
 */
export function createChunkLoader<T>(options: ChunkLoaderOptions<T>) {
	const { maxConcurrent, isLoaded, load, onLoad, schedule, onError } = options;
	const pending = new Map<string, Promise<void>>();
	const failures = new Map<string, Failure>();
	const waiters: (() => void)[] = [];
	let wanted: readonly ChunkLocation[] = [];

	const gaveUp = (id: string) => (failures.get(id)?.attempts ?? 0) >= MAX_CHUNK_ATTEMPTS;

	function notify(): void {
		for (const resolve of waiters.splice(0)) resolve();
	}

	async function start(location: ChunkLocation): Promise<void> {
		const { id } = location;
		try {
			const value = await load(location);
			failures.delete(id);
			onLoad(location, value);
		} catch (error) {
			const failure = failures.get(id) ?? { attempts: 0, waiting: false };
			failure.attempts += 1;
			failures.set(id, failure);
			const delay = CHUNK_RETRY_DELAYS_MS[failure.attempts - 1];
			onError?.(id, error, delay !== undefined);
			if (delay !== undefined) {
				failure.waiting = true;
				schedule(() => {
					failure.waiting = false;
					pump();
					notify();
				}, delay);
			}
		} finally {
			pending.delete(id);
			pump();
			notify();
		}
	}

	function pump(): void {
		for (const location of wanted) {
			if (pending.size >= maxConcurrent) break;
			const { id } = location;
			if (isLoaded(id) || pending.has(id) || gaveUp(id) || failures.get(id)?.waiting === true) continue;
			pending.set(id, start(location));
		}
	}

	function busy(): boolean {
		return pending.size > 0 || wanted.some(({ id }) => failures.get(id)?.waiting === true);
	}

	/** Resolves once nothing is loading or waiting to retry, with the wanted chunks that could not be read. */
	async function settled(): Promise<string[]> {
		if (!busy()) return wanted.filter(({ id }) => !isLoaded(id)).map(({ id }) => id);
		await new Promise<void>((resolve) => {
			waiters.push(resolve);
		});
		return settled();
	}

	/** Resolves once no fetch is in flight, without waiting for scheduled retries. */
	async function idle(): Promise<void> {
		if (pending.size === 0) return;
		await new Promise<void>((resolve) => {
			waiters.push(resolve);
		});
		return idle();
	}

	return {
		setWanted(next: readonly ChunkLocation[]): void {
			wanted = next;
			pump();
		},
		settled,
		idle,
	};
}
