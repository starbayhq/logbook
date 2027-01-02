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

## Tests

Keep only tests that matter. Add one when a mistake could lose, leak or duplicate notes, write into the wrong one, or break something people do every day. Add none for looks or rare timing, and extend a test that is there before you write another. A test that fails now and then gets its cause fixed, or goes. Never hide it with a retry.

## Documentation

After a major rewrite or feature, check the README, guides and roadmap against the app.
Update the parts that changed. Review the website copy, sample log, pictures and
`llms.txt` too. Prepare any website changes separately and follow
[the website instructions](website/AGENTS.md). A push under `website/` publishes it, and so does one that changes the app files its sample log uses.

## Releases

Make a release only when the owner asks for it. It is a tag such as `v0.2.0` on a commit of `main`, and a page on GitHub with the same text. In the commit before the tag, change `Release` in `internal/server/server.go`. About shows it with the commit, also between releases.

- **Number:** semantic versions. During `0.x`, fixes raise the last number. New features, and changes that need something from whoever runs a server, raise the middle one.
- **Before:** `./check.sh` and CI pass on that commit. Try the update from the last release with notes in it, and the way back.
- **Text:** what is new for a person, in plain words, then what to know before the update and how to do it. Check every sentence against the code.
- **Page:** the tag builds a draft of the page with the program for Linux. Put the text in and publish it: `gh release edit v0.2.0 --notes-file FILE --draft=false`.
