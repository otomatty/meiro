@AGENTS.md

# Claude Code での作業

- コミット前に `bun run check` と `bun run test` を通す。整形の指摘は `bun run format` で直す。
- `main` に直接コミットせず、作業ブランチで作業する。プルリクエストは頼まれたときだけ作る。
- 秘密の値（API キー、トークン、パスワード）はコード・コミット・issue に書かない。
- `.env*` と `.dev.vars*` は読んだり書き換えたりしない。
