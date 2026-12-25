# Changelog

All notable changes to `acm-cli` are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/), and the project uses [Semantic Versioning](https://semver.org/). The ACM specification version (1.2.0) is versioned separately from the CLI.

## [1.3.0] - 2026-12-25

### Added
- `acm-cli init`: interactive wizard that builds and writes a valid ACM v1.2 manifest, with options `-o/--output`, `--force`, `--stdout` and `--version-tag`.
- `acm-cli validate --interactive`: offers the wizard when the ACM block is missing (TTY only; never for malformed or duplicate delimiters).
- `src/wizard.ts` with unit-testable `collectAnswers`, `buildManifestMarkdown` and `computeRiskFloor`.

### Changed
- `postbuild` uses a Node one-liner instead of `chmod`, so `npm run build` works on Windows.

### Notes
- `init` exits `1` with guidance in non-TTY environments instead of waiting for input.

## [1.2.0]

- Validator and parser for ACM v1.2 (`validate --file`, `--pr-body`, `--fallback-file`).
