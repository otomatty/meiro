import type { WebGLRenderer } from "three";
import { benchFailureMessage, benchStats, type BenchFailure } from "./shared/bench.ts";
import type { LayerPoint } from "./shared/deck.ts";

export function createHud(element: HTMLElement, dataLabel: string) {
	const frames: { at: number; ms: number }[] = [];
	let previous: number | undefined;
	const { dataset } = document.body;
	return (
		at: number,
		renderer: WebGLRenderer,
		quality: string,
		{ x, z, level }: LayerPoint,
		heightMeters: number,
		chunkCount: number,
		totalChunks: number,
	) => {
		if (previous !== undefined) frames.push({ at, ms: at - previous });
		previous = at;
		while ((frames[0]?.at ?? Infinity) < at - 1000) frames.shift();
		let sum = 0;
		let worst = 0;
		for (const { ms } of frames) {
			sum += ms;
			worst = Math.max(worst, ms);
		}
		const average = frames.length === 0 ? 0 : sum / frames.length;
		const fps = average > 0 ? 1000 / average : 0;
		const { calls, triangles } = renderer.info.render;
		const { textures } = renderer.info.memory;
		const { width, height } = renderer.domElement;
		dataset["fps"] = fps.toFixed(1);
		dataset["frameMs"] = average.toFixed(2);
		dataset["drawCalls"] = String(calls);
		dataset["triangles"] = String(triangles);
		dataset["chunks"] = String(chunkCount);
		dataset["playerX"] = x.toFixed(4);
		dataset["playerZ"] = z.toFixed(4);
		dataset["playerY"] = heightMeters.toFixed(4);
		dataset["level"] = String(level);

		element.textContent = [
			`${fps.toFixed(1)} FPS · ${average.toFixed(1)} ms 平均 / ${worst.toFixed(1)} ms 最悪`,
			`描画 ${calls} 回 / ${triangles.toLocaleString("ja-JP")} 三角形 / テクスチャ ${textures}`,
			`画質 ${quality} · ${width} × ${height}`,
			`データ: ${dataLabel}`,
			`区画 読み込み済み ${chunkCount} / ${totalChunks}`,
			`層 ${level === 0 ? "地上" : "橋の上"}`,
			`位置 x ${x.toFixed(2)} / z ${z.toFixed(2)} / 高さ ${heightMeters.toFixed(2)} m`,
		].join("\n");
	};
}

export function showBenchResult(
	renderer: WebGLRenderer,
	quality: string,
	frameMs: readonly number[],
	configurations: ReadonlySet<string>,
) {
	const { width, height } = renderer.domElement;
	const gl = renderer.getContext();
	const debug = gl.getExtension("WEBGL_debug_renderer_info");
	const gpu: unknown = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : undefined;
	const result = {
		...benchStats(frameMs),
		frameCount: frameMs.length,
		quality,
		resolution: { width, height },
		configurations: [...configurations],
		capabilities: renderer.capabilities,
		gpu: typeof gpu === "string" && gpu.length > 0 ? gpu : undefined,
	};
	const json = JSON.stringify(result);
	document.body.dataset["bench"] = json;
	const panel = document.querySelector<HTMLElement>("#bench-result");
	const output = panel?.querySelector("textarea");
	const copy = panel?.querySelector("button");
	const status = panel?.querySelector<HTMLElement>("[role=status]");
	if (!panel || !output || !copy || !status) return;
	output.value = [
		`平均 FPS　${result.averageFps.toFixed(2)}`,
		`下位 1% FPS　${result.onePercentLowFps.toFixed(2)}`,
		`最悪のフレーム　${result.worstFrameMs.toFixed(2)} ms`,
		`画質 / 解像度　${result.configurations.join(" → ")}`,
		...(result.gpu === undefined ? [] : [`GPU　${result.gpu}`]),
		`WebGL　${JSON.stringify(result.capabilities)}`,
	].join("\n");
	const copyResult = async () => {
		try {
			await navigator.clipboard.writeText(output.value);
			status.textContent = "コピーしました";
		} catch {
			output.select();
			status.textContent = "結果を選択しました。手動でコピーできます。";
		}
	};
	copy.addEventListener("click", () => {
		void copyResult();
	});
	panel.hidden = false;
}

/** Show why the benchmark gave no result, with how to measure again. */
export function showBenchFailure(status: HTMLElement, failure: BenchFailure) {
	document.body.dataset["benchError"] = failure.kind;
	status.textContent = benchFailureMessage(failure);
	status.hidden = false;
}
