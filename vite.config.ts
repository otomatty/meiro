import { defineConfig } from "vite-plus";

export default defineConfig({
	fmt: { useTabs: true, printWidth: 120 },
	staged: {
		"*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}": ["vp fmt", "vp lint --deny-warnings"],
		"*.{css,html,json,jsonc,md,yaml,yml}": "vp fmt",
	},
	lint: {
		plugins: ["typescript", "unicorn", "oxc", "import", "promise", "vitest"],
		categories: { correctness: "error", suspicious: "error", perf: "error", pedantic: "error" },
		options: {
			typeAware: true,
			typeCheck: true,
			denyWarnings: true,
			reportUnusedDisableDirectives: "error",
		},
		rules: {
			"typescript/no-explicit-any": "error",
			"typescript/no-unsafe-assignment": "error",
			"typescript/no-unsafe-member-access": "error",
			"typescript/no-unsafe-call": "error",
			"typescript/no-unsafe-return": "error",
			"typescript/no-unsafe-argument": "error",
			"typescript/no-non-null-assertion": "error",
			"typescript/no-unsafe-type-assertion": "error",
			"typescript/ban-ts-comment": ["error", { "ts-ignore": true, "ts-expect-error": "allow-with-description" }],
			"typescript/no-floating-promises": "error",
			"typescript/no-misused-promises": "error",
			"typescript/switch-exhaustiveness-check": "error",
			"typescript/prefer-readonly-parameter-types": "off", // Some functions mutate arguments such as three.js objects.
			"eslint/max-lines": "off", // The file length limit will be decided in a separate issue.
			"eslint/max-lines-per-function": "off", // The function length limit will be decided in a separate issue.
			"eslint/max-depth": "off", // The nesting depth limit will be decided in a separate issue.
			"eslint/max-classes-per-file": "off", // The class count limit will be decided in a separate issue.
			"import/max-dependencies": "off", // The dependency count limit will be decided in a separate issue.
			"eslint/no-inline-comments": "off", // Inline explanations make rendering constants easier to read.
			"vitest/no-conditional-in-test": "off", // Tests branch when searching terrain or checking fixture assumptions.
			"vitest/valid-expect": ["error", { maxArgs: 2 }], // Vitest accepts a failure message as the second argument.
			"import/no-unassigned-import": ["error", { allow: ["**/*.css"] }], // Importing CSS applies it.
		},
	},
});
