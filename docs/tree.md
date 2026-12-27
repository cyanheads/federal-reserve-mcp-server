# federal-reserve-mcp-server - Directory Structure

Generated on: 2026-12-27 16:10:00

```text
federal-reserve-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   ├── 0.2.x/
│   ├── 0.3.x/
│   ├── 0.4.x/
│   ├── 0.5.x/
│   ├── 0.6.x/
│   └── template.md
├── docs/
│   ├── design.md
│   └── idea.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   └── tool-defs-analysis/
│       └── SKILL.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── release-github.ts
│   ├── split-changelog.ts
│   └── tree.ts
├── skills/
│   └── federal-reserve-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   └── server-config.ts
│   ├── mcp-server/
│   │   ├── prompts/
│   │   │   └── definitions/
│   │   ├── resources/
│   │   │   └── definitions/
│   │   └── tools/
│   │       ├── definitions/
│   │       │   ├── fedreserve-browse-categories.tool.ts
│   │       │   ├── fedreserve-dataframe-describe.tool.ts
│   │       │   ├── fedreserve-dataframe-drop.tool.ts
│   │       │   ├── fedreserve-dataframe-query.tool.ts
│   │       │   ├── fedreserve-get-fomc.tool.ts
│   │       │   ├── fedreserve-get-observations.tool.ts
│   │       │   ├── fedreserve-get-regional-data.tool.ts
│   │       │   ├── fedreserve-get-release-table.tool.ts
│   │       │   ├── fedreserve-get-release.tool.ts
│   │       │   ├── fedreserve-get-series.tool.ts
│   │       │   ├── fedreserve-list-release-dates.tool.ts
│   │       │   └── fedreserve-search-series.tool.ts
│   │       ├── observation-metadata.ts
│   │       ├── optional-iso-date.ts
│   │       ├── prepare-series-batch.ts
│   │       └── series-batch-failure.ts
│   ├── services/
│   │   ├── board/
│   │   │   ├── board-page.ts
│   │   │   ├── fomc-calendar.ts
│   │   │   └── fomc-document.ts
│   │   ├── canvas-bridge/
│   │   │   └── canvas-bridge.ts
│   │   └── fred/
│   │       ├── fred-error.ts
│   │       ├── fred-service.ts
│   │       ├── regional-data.ts
│   │       ├── release-table.ts
│   │       └── types.ts
│   └── index.ts
├── tests/
│   ├── config/
│   │   └── server-config.test.ts
│   ├── prompts/
│   ├── resources/
│   ├── services/
│   │   ├── canvas-bridge/
│   │   │   ├── canvas-runtime.test.ts
│   │   │   └── sql-gate-extras.test.ts
│   │   └── fred/
│   │       └── fred-service.test.ts
│   └── tools/
│       ├── fedreserve-browse-categories.tool.test.ts
│       ├── fedreserve-dataframe-describe.tool.test.ts
│       ├── fedreserve-dataframe-drop.tool.test.ts
│       ├── fedreserve-dataframe-query.tool.test.ts
│       ├── fedreserve-get-fomc.tool.test.ts
│       ├── fedreserve-get-observations.tool.test.ts
│       ├── fedreserve-get-regional-data.tool.test.ts
│       ├── fedreserve-get-release-table.tool.test.ts
│       ├── fedreserve-get-release.tool.test.ts
│       ├── fedreserve-get-series.tool.test.ts
│       ├── fedreserve-list-release-dates.tool.test.ts
│       ├── fedreserve-search-series.tool.test.ts
│       ├── fred-data-fixtures.ts
│       └── verified-id-lookups.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CITATION.cff
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
