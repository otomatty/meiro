import type { Key } from "../shared/escape/rules.ts";

const KEYS: readonly Key[] = [1, 2, 3];

export const CONTENT = {
	title: "夜明けまでの区画",
	fear: "怖さ",
	low: "弱",
	normal: "標準",
	warning: "音が出ます。点滅する演出はありません",
	start: "クリックまたは Space で始める",
	intro: "終電は行ってしまった。気づくと、通りの先は白い霧でふさがれている。交差点の時計は 0:00 のまま動かない。",
	board:
		"『正しい場所から見た者にだけ、鍵の形が見える』——路地の掲示板の落書き。(Q / E・ドラッグで回す、R / F で見下ろす)",
	clock: "止まった時計の裏に、針で刻んだ文字がある。『2:40 柱の影の先』",
	pillar: "古い案内柱。月の光で、長い影が伸びている。",
	shadowTip: "何もない。……時刻が違うのかもしれない。",
	note: "『五つの丸を、この順に踏め』",
	key: (remaining: number) => `鍵を手に入れた。(残り ${remaining})`,
	gate: "霧の門。鍵穴が三つある。",
	gateOpen: "三つの鍵が回り、霧が開いた。",
	hunt: "どこかで、自分のものではない足音がした。",
	safety: "街灯の光の下では、足音が止まる。",
	caught: "背中に冷たい手が触れた——。気づくと、交差点の時計は 0:00 を指していた。",
	dawn: "空は白まない。時計がまた 0:00 に戻った。",
	escaped: "脱出した",
	close: "閉じる · Space / Esc",
	controls: "Space で調べる　M で消音",
	readingLabel: "調べた内容",
	diagramLabel: "一番北から星形に、1 → 3 → 5 → 2 → 4",
	stoppedClock: "0:00",
	keyStatus: (keys: ReadonlySet<Key>) => `鍵 ${KEYS.map((key) => (keys.has(key) ? "●" : "○")).join(" ")}`,
	loopCount: (loops: number) => `ループ ${loops} 回`,
	inspectPrompt: (target: string) => (target ? `Space · ${target}` : ""),
	result: (seconds: number, loops: number) =>
		`実時間 ${Math.floor(seconds / 60)} 分 ${Math.floor(seconds % 60)} 秒　ループ ${loops} 回`,
	targets: {
		board: "掲示板",
		clock: "止まった時計",
		pillar: "案内柱",
		shadowTip: "足元",
		note: "メモ",
		gate: "霧の門",
	},
};
