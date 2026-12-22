# Initiative A · Local Codex acceptance

**Complete for isolated Codex use.** The archive is a skills-only ZIP. No daily profile was changed and no public distribution or other harness compatibility is claimed.

## What was tested

- Source snapshot four has manifest SHA-256 `39d2d21a18c8ff95c98678e560af523809e8d3b17e432c71c9047a523562d5f5`. The [builder](../../../../scripts/pack-engineering.py) maps review to orchard-review and updates its handoffs in the packaged copy. All other names stay short.
- Run `mise exec -- uv run --no-project scripts/pack-engineering.py` from the root. The tested ZIP at `dist/orchard-engineering.zip` has SHA-256 `4eaf79bed43afac640e873f6492b9cec5b0290bd6c620f361cb7485ff2db9c9f`. The normal repository check rebuilds in a temporary directory without installing it.
- Extract the ZIP into an empty disposable project's `.agents/` directory to reproduce the layout. Do not extract over existing skills. The ZIP contains 14 standalone skill files without the reviewer key, workflow notes, hooks or prompts.
- Codex CLI 0.179.0, requested GPT-6.3 Astra with low reasoning effort, ChatGPT sign-in. One trial per [prompt](../../routing.json), 28 fresh ephemeral sessions. Separate temporary HOME and project directory, normal Codex sign-in, user configuration ignored, apps, plugins and subagents disabled, read-only sandbox. No MCP tool was used. The harness preview exposed names and paths without trigger descriptions. Selection here measures the packaged names and this harness configuration together.
- Every prompt was preceded by the same constraint to perform only routing, read relevant skill files, stop before task execution and return names or none. No expected skill was supplied. A successful file read was counted from its command output, including multiple files read at once. A stated answer without a read would not count.

## Results and limitations

[Per-case traces](codex-routing.tsv) show 14 of 14 positive cases opened their intended file and 14 of 14 near misses avoided the excluded file. Six sessions opened multiple files, 35 file reads in total. A navigation choice opened design and council before returning design alone. This was unnecessary context. No council ran. The exclusion for that case was plan. Keep the extra read visible when comparing future revisions.

The 28 sessions reported 609,162 input tokens including 536,101 cached and 1,896 output tokens. Cash charges and subscription quota impact were unavailable. The results are for a constrained routing exercise. They cannot establish unprompted use or an improvement in task quality over a different pack.

A separate lifecycle check used fresh Codex prompt previews and copies of 11 existing user skill manifests alongside four system skills. The partial install added 13 names. The update added verify and matched all 14 packaged files byte for byte. Both review names were visible. Removing the test copy restored the original 15 names. This proves catalog coexistence and removal. No comparative model trial ran in the mixed profile.

The [earlier behavioral checks](follow-up.md) include a failing and repaired executable fixture, eight fresh scenarios and the Opus review. Repeat adoption checks for each additional harness before enabling it. The next repository scope is [Initiative B](../../../../docs/repository-quality.md).
