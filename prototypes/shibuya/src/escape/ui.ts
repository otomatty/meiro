import { MARK_ORDER, type Fear } from "../shared/escape/rules.ts";
import type { EscapeRun } from "../shared/escape/rules.ts";
import { CONTENT } from "./content.ts";
import "./style.css";

function child<K extends keyof HTMLElementTagNameMap>(
	parent: HTMLElement,
	tag: K,
	text?: string,
): HTMLElementTagNameMap[K] {
	const element = document.createElement(tag);
	if (text !== undefined) element.textContent = text;
	parent.append(element);
	return element;
}

function drawOrder(canvas: HTMLCanvasElement): void {
	canvas.width = 180;
	canvas.height = 160;
	const context = canvas.getContext("2d");
	if (!context) return;
	const marks = MARK_ORDER.map((mark) => {
		const angle = (mark * 2 * Math.PI) / MARK_ORDER.length;
		return { x: 90 + Math.sin(angle) * 57, y: 76 - Math.cos(angle) * 57 };
	});
	context.strokeStyle = "#a1bfd0";
	context.lineWidth = 2;
	context.beginPath();
	for (const [index, { x, y }] of marks.entries()) {
		if (index === 0) context.moveTo(x, y);
		else context.lineTo(x, y);
	}
	context.stroke();
	for (const [index, { x, y }] of marks.entries()) {
		context.fillStyle = "#243444";
		context.beginPath();
		context.arc(x, y, 11, 0, Math.PI * 2);
		context.fill();
		context.fillStyle = "#f0f5f9";
		context.font = "bold 12px system-ui";
		context.textAlign = "center";
		context.textBaseline = "middle";
		context.fillText(String(index + 1), x, y);
	}
}

function timeLabel(totalMinutes: number): string {
	const minutes = Math.floor(totalMinutes);
	return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

export function createEscapeUi(fear: Fear, start: (selected: Fear) => void) {
	const root = child(document.body, "section");
	root.id = "escape";
	const hud = child(root, "div");
	hud.className = "escape-hud";
	const clock = child(hud, "strong");
	const keys = child(hud, "span");
	const loops = child(hud, "span");
	const prompt = child(root, "p");
	prompt.className = "escape-prompt";
	const notice = child(root, "p");
	notice.className = "escape-notice";
	notice.setAttribute("role", "status");

	const reading = child(root, "section");
	reading.className = "escape-reading";
	reading.setAttribute("aria-label", "調べた内容");
	reading.hidden = true;
	const words = child(reading, "p");
	const drawing = child(reading, "canvas");
	drawing.setAttribute("aria-label", "一番北から星形に、1 → 3 → 5 → 2 → 4");
	drawOrder(drawing);
	const close = child(reading, "button", CONTENT.close);
	close.addEventListener("click", () => {
		reading.hidden = true;
	});

	const fade = child(root, "div");
	fade.className = "escape-fade";
	const title = child(root, "div");
	title.className = "escape-screen";
	const titleCard = child(title, "section");
	child(titleCard, "h1", CONTENT.title);
	const options = child(titleCard, "fieldset");
	let selected = fear;
	child(options, "legend", CONTENT.fear);
	for (const option of ["low", "normal"] as const) {
		const label = child(options, "label");
		const radio = child(label, "input");
		radio.type = "radio";
		radio.name = "escape-fear";
		radio.value = option;
		radio.checked = fear === option;

		label.append(CONTENT[option]);
	}
	child(titleCard, "p", CONTENT.warning);
	options.addEventListener("change", (event) => {
		if (event.target instanceof HTMLInputElement) selected = event.target.value === "low" ? "low" : "normal";
	});
	const startSelected = () => {
		start(selected);
	};
	child(titleCard, "button", CONTENT.start).addEventListener("click", startSelected);
	title.addEventListener("click", (event) => {
		if (event.target instanceof Element && !event.target.closest("fieldset, button")) startSelected();
	});
	const end = child(root, "div");
	end.className = "escape-screen";
	end.hidden = true;
	const endCard = child(end, "section");
	child(endCard, "h1", CONTENT.escaped);
	const result = child(endCard, "p");
	document.title = CONTENT.title;
	const controls = document.querySelector("#controls");
	controls?.append(document.createElement("br"), CONTENT.controls);

	let noticeUntil = 0;
	return {
		start: startSelected,
		get reading() {
			return reading.hidden === false;
		},
		read(text: string, diagram = false) {
			words.textContent = text;
			drawing.hidden = !diagram;
			reading.hidden = false;
		},
		close() {
			reading.hidden = true;
		},
		notify(text: string, seconds: number) {
			notice.textContent = text;
			noticeUntil = seconds + 6;
		},
		update(run: EscapeRun, target: string, distance: number, watched: boolean) {
			title.hidden = run.phase !== "title";
			hud.hidden = run.phase === "title" || run.phase === "escaped";
			clock.textContent = timeLabel(run.minutes);
			keys.textContent = `鍵 ${([1, 2, 3] as const).map((key) => (run.keys.has(key) ? "●" : "○")).join(" ")}`;
			loops.textContent = `ループ ${run.loops} 回`;
			prompt.textContent = target ? `Space · ${target}` : "";
			prompt.hidden = !target || reading.hidden === false || run.phase !== "play";
			notice.hidden = run.seconds >= noticeUntil || run.phase !== "play";
			fade.style.opacity = String(run.fade);
			if (run.phase === "escaped" && end.hidden === true) {
				result.textContent = `実時間 ${Math.floor(run.seconds / 60)} 分 ${Math.floor(run.seconds % 60)} 秒　ループ ${run.loops} 回`;
				end.hidden = false;
			}
			const { dataset } = document.body;
			dataset["escapePhase"] = run.phase;
			dataset["escapeTime"] = run.minutes.toFixed(3);
			dataset["escapeKeys"] = ([1, 2, 3] as const).filter((key) => run.keys.has(key)).join(",");
			dataset["escapeLoops"] = String(run.loops);
			dataset["pursuerDistance"] = Number.isFinite(distance) ? distance.toFixed(3) : "";
			dataset["pursuerWatched"] = String(watched);
		},
	};
}
