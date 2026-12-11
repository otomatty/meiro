// Browser and Node.js globals used by the existing shared code and test fixtures.
declare class TextDecoder {
	constructor(label?: string, options?: { fatal?: boolean; ignoreBOM?: boolean });
	decode(input: Uint8Array): string;
}

declare class URLSearchParams {
	constructor(search?: string);
	get(name: string): string | null;
}

declare function atob(data: string): string;
