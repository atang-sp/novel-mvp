# Project Guidelines & Autonomous Execution

- **Autonomous Execution**: Always proceed directly with implementing solutions, running required build/test/inspection commands, and editing files without pausing for intermediate approval or manual confirmation unless destructive.
- **Non-Interactive Execution**: Always pass non-interactive flags to commands (e.g. `npm install -y`, `CI=true`).

# Encoding & Language Guidelines

- **UTF-8 Everywhere**: All files, code comments, and documentation must be written and read using strict `UTF-8` encoding.
- **Chinese Character Preservation**: When reading or writing Chinese text, ensure standard UTF-8 encoding (e.g. Python `open(..., encoding='utf-8')` and `PYTHONIOENCODING=utf-8`). Never decode or encode Chinese in GBK, Latin-1, or Windows-1252.
