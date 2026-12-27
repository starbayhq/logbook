# Working on Starbay Logbook

## Commit messages

Write every commit as `type(scope): summary`.

- **Type:** `feat`, `fix`, `docs`, `test`, `perf`, `refactor` or `chore`, for the main purpose of the change.
- **Scope:** the subject the change is about, in lowercase and usually one word. Common ones here are `web`, `server`, `mcp`, `vault`, `desktop`, `cli` and `website`. Reuse one before adding another. Don't use file names or issue numbers. `web` is the notebook app in `web/`, and `website` is the public homepage in `website/`.
- Leave the scope out only when the change covers the whole repo or no single subject fits.
- **Summary:** start with a lowercase imperative verb, such as `add`, `fix` or `remove`. Be specific and concise. Keep the case of names and acronyms, and don't end with a period.
- When the reason isn't obvious, explain it in a body after a blank line.

Examples:

- `fix(web): keep the caret in place while an agent writes`
- `feat(server): let agents delete only the version they know`
- `fix(desktop): change only the Quick Log lines in the settings`
- `docs(website): explain how to organize notes`
