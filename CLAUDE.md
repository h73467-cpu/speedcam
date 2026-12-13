# 夜梟 NightOwl（speedcam）

- 回覆請都使用繁體中文
- 若需要 Python，使用 uv 管理環境
- 完整規劃與 2026-12-03 討論結論見 [PLAN.md](PLAN.md)；開工前先讀它
- 目前規格見 `NightOwl_SPEC.docx`、使用說明見 `NightOwl_README.docx`（Word，版面比照 MeloWalk）；功能改了要更新 `scripts/docs/` 的內容並執行 `scripts/docs/make-docs.ps1` 重新產生（文件與 scripts/docs/ 只存本機，已列在 .gitignore，不 commit）
- 部署：GitHub repo `h73467-cpu/speedcam` → GitHub Pages `https://h73467-cpu.github.io/speedcam/`
- 測速資料：雲端每天更新，但部分縣市網站擋國外主機，靠本機每週排程補抓；換電腦要重跑 `scripts/install-schedule.ps1`（見 PLAN.md 第 12 節）
