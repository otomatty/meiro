import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseSync } from "vite";

const args = process.argv.slice(2);
const staged = args.length === 1 && args[0] === "--staged";
if (args.length > 0 && !staged) {
	console.error("使い方: bun run lint:comments [--staged]");
	process.exit(2);
}

const root = resolve(import.meta.dirname, "..");
const scope = ["*.ts", "prototypes/**/*.ts", "scripts/**/*.ts", "test/**/*.ts"];
const selection = staged ? ["--cached"] : ["--cached", "--others", "--exclude-standard"];
const files = execFileSync("git", ["ls-files", "-z", ...selection, "--", ...scope], {
	cwd: root,
	encoding: "utf8",
}).split("\0");
const directive = /^\s*(?:oxlint|eslint)-disable(?<scope>-next-line|-line)?(?=\s|$)/u;
const reason = /\s--\s+\S/u;

for (const file of files) {
	if (!file.endsWith(".ts") || (file.includes("/") && !/^(?:prototypes|scripts|test)\//u.test(file))) continue;
	const path = resolve(root, file);
	if (!staged && !existsSync(path)) continue;

	const source = staged
		? execFileSync("git", ["show", `:${file}`], { cwd: root, encoding: "utf8" })
		: readFileSync(path, "utf8");
	for (const comment of parseSync(file, source).comments) {
		const match = directive.exec(comment.value);
		if (match === null) continue;

		const line = source.slice(0, comment.start).split(/\r\n|[\r\n\u2028\u2029]/u).length;
		const [rules = ""] = comment.value.slice(match[0].length).split(/\s+--(?=\s|$)/u, 1);
		if (match.groups?.["scope"] === undefined) {
			console.error(`${file}:${line} ファイルや範囲の無効化は、理由付きの行ごとの無効化に直してください。`);
			process.exitCode = 1;
		} else if (!rules.split(",").some((rule) => rule.trim() !== "")) {
			console.error(`${file}:${line} 無効化するルール名を書いてください。`);
			process.exitCode = 1;
		} else if (!reason.test(comment.value)) {
			console.error(`${file}:${line} 無効化するルール名の後ろに「 -- 理由」を書いてください。`);
			process.exitCode = 1;
		}
	}
}
