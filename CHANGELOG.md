# Changelog

All notable changes to this project are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [semantic versioning](https://semver.org/). The report format has its own version (`schemaVersion`), described in [docs/report-format.md](./docs/report-format.md).

## [Unreleased]

### Added

- **`report-retention-days` input:** sets how many days the report artifact is kept, a whole number from 1 to 400. Left empty, the repository's retention setting applies, as before.

### Fixed

- **`report-path` and symlinks:** a `report-path` that did not exist yet was not checked through symlinks, so a symlinked folder in the workspace could send the report outside it. The path is now resolved through its nearest existing folder and refused when it leaves the workspace.

### Changed

- **Documentation:** the README table that maps the report to ISO/IEC 42001 and ISO/IEC 27001 controls is marked as an unverified mapping, not yet checked against the standards text. The README also notes that a report needed for longer than the artifact retention should be exported to storage your team controls.

## [1.0.0] - 2026-11-09

First release.

### Added

- **Detection:** commits declared as AI-assisted through trailers (for example `Co-authored-by: Claude …` or `Co-authored-by: GitHub Copilot …`) or a PR label, mapped to the files and lines they added.
- **Policy gates:** a mutation score from a Stryker report on the AI-touched files, a required label, and approvals from someone other than the author, each in `enforce` or `warn` mode.
- **Policy from the base branch:** `.github/ai-provenance.yml` is always read from the PR's base commit, with built-in defaults when it is missing.
- **Audit report:** a versioned JSON report (`schemaVersion` 1.0.0) uploaded as the artifact `ai-provenance-<pr>-<run_attempt>`, a job summary, and an optional sticky PR comment that updates itself.
- **Outputs:** `ai_tagged`, `ai_files`, `report_path` and `verdict`.
- **Fork PRs:** the check works with the read-only token; only the PR comment is skipped, with a notice.
- **Documentation:** configuration and report reference, a threat model with every threat tied to its tests, and end-to-end scenarios recorded on real pull requests.
