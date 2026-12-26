package server

import (
	"cmp"
	"crypto/rand"
	"fmt"
	"iter"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/starbayhq/logbook/internal/vault"
)

// linkedFrom is the app's "Linked from", on request. Resolve among all the
// agent's notes, even when only links from one folder are wanted.
func (d *desk) linkedFrom(target, folder string, limit, offset int, since int64) (string, error) {
	notes, _, _, err := d.vault.List()
	if err != nil {
		return "", err
	}
	notes = slices.DeleteFunc(notes, func(n vault.Note) bool { return !d.may(n.Path) })
	if !slices.ContainsFunc(notes, func(n vault.Note) bool { return n.Path == target }) {
		return "", advice("There is no note at " + target + ". Use search to find its path.")
	}
	linked := noteLinks(notes, target)
	name := bareName(path.Base(target))
	folder = strings.Trim(folder, "/")
	notes = slices.DeleteFunc(notes, func(n vault.Note) bool { return n.Path == target || n.Modified < since || !within(n.Path, folder) })
	slices.SortStableFunc(notes, func(a, b vault.Note) int { return cmp.Compare(b.Modified, a.Modified) })

	mark := rand.Text()[:6] + " === "
	var out strings.Builder
	more := func(i int) (string, error) {
		fmt.Fprintf(&out, "%sTo go on, use offset %d.\n", mark, i)
		return out.String(), nil
	}
	looked, shown := 0, 0
	for i := max(offset, 0); i < len(notes); i++ {
		// One at a time, so a full page needs no more reads and a save need not wait.
		found, _, err := d.vault.Read([]string{notes[i].Path})
		if err != nil {
			return "", err
		}
		if len(found) == 0 {
			continue
		}
		note := found[0]
		if looked += len(note.Text); looked > maxLooked {
			return more(i)
		}
		// A Markdown address can spell even a whole name in percent escapes.
		if !strings.Contains(note.Text, "%") && !strings.Contains(small(note.Text), name) {
			continue
		}
		line, text := firstLink(note.Text, func(to, _ string, _, _ int) bool { return linked(to, note.Path) == target })
		if line == 0 {
			continue
		}
		row := fmt.Sprintf("%s%s  (%s)\n%d: %s\n", mark, note.Path, day(note.Note), line, text)
		if shown == limit || out.Len()+len(row)+64 > maxAnswer {
			return more(i)
		}
		out.WriteString(row)
		shown++
	}
	if shown == 0 {
		return "No notes found.", nil
	}
	return out.String(), nil
}

// small is for comparing. Greek has two small letters for one capital, and the app knows which one is meant.
func small(s string) string { return strings.ReplaceAll(strings.ToLower(s), "ς", "σ") }

func bareName(p string) string {
	p = small(p)
	if end := path.Ext(p); end == ".md" || end == ".markdown" {
		return strings.TrimSuffix(p, end)
	}
	return p
}

// noteLinks follows linked in web/src/lib/text.ts. Remember the shortest path
// for each name, so every [[Index]] need not look at all the notes again.
// For backlinks only notes with the target's name can matter.
func noteLinks(notes []vault.Note, target string) func(string, string) string {
	// The app compares both lengths and letters as UTF-16.
	earlier := func(a, b string) bool {
		left, right := utf16.Encode([]rune(a)), utf16.Encode([]rune(b))
		return cmp.Or(cmp.Compare(len(left), len(right)), slices.Compare(left, right)) < 0
	}
	goal := bareName(path.Base(target))
	exact, short := map[string]string{}, map[string]string{}
	for _, note := range notes {
		name := small(note.Path)
		if target != "" && bareName(path.Base(name)) != goal {
			continue
		}
		if exact[name] == "" {
			exact[name] = note.Path
		}
		for key, more := name, true; more; _, key, more = strings.Cut(key, "/") {
			if old := short[key]; old == "" || earlier(note.Path, old) {
				short[key] = note.Path
			}
		}
	}
	return func(name, from string) string {
		name = strings.TrimFunc(name, linkSpace)
		if fileLink.MatchString(name) {
			return ""
		}
		want := bareName(name)
		for strings.HasPrefix(want, "/") || strings.HasPrefix(want, "./") || strings.HasPrefix(want, "../") {
			_, want, _ = strings.Cut(want, "/")
		}
		if want == "" {
			return ""
		}
		end := strings.ToLower(path.Ext(name))
		explicit := end == ".md" || end == ".markdown"
		if !explicit {
			end = ".md"
			if short[want+end] == "" {
				end = ".markdown"
			}
		}
		dir := path.Dir(from)
		if explicit || strings.HasPrefix(name, ".") {
			way := bareName(strings.TrimPrefix(path.Join("/", dir, name), "/"))
			if p := exact[way+end]; p != "" && strings.HasSuffix("/"+way, "/"+want) {
				return p
			}
		}
		if p := exact[want+end]; p != "" {
			return p
		}
		near := small(path.Join(dir, path.Base(want)))
		if p := exact[near+end]; p != "" && path.Dir(p) == dir && strings.HasSuffix("/"+near, "/"+want) {
			return p
		}
		return short[want+end]
	}
}

// The same three forms as changeLinks in web/src/lib/rename.ts. A reference
// definition counts on the line that gives its address. A footnote doesn't.
var (
	listLine   = linkPattern(`^ {0,3}(?:[-*+]|\d{1,9}[.)])[\s]`)
	definition = linkPattern(`^(?:[\s>]|[-*+] |\d{1,9}[.)] )*\[((?:\\.|[^\[\]\\])+)\]:[ \t]*(<[^<>]+>|[^\s<][^\s]*)(?:[\s]*$|[\s]+["'(])`)
	inlineLink = linkPattern("`+" + `|\[\[([^\[\]|]+)(?:\|(?:(?:\[?[^\[\]])+\[?|\[))?\]\]|\]\([ \t]*(<[^<>]+>|(?:[^\s()<>]|\([^\s()<>]*\))+)(?:[\s]|\))`)
	noteLink   = regexp.MustCompile(`(?i)^[^:]+\.(?:md|markdown)(?:#.*)?$`)
	fileLink   = regexp.MustCompile(`(?i)\.(?:png|jpe?g|gif|webp|avif|svg|pdf)$`) // the app always takes these for files
)

func linkSpace(r rune) bool {
	return r == '\ufeff' || r != '\u0085' && unicode.IsSpace(r)
}

// In these character classes `\s` includes the same spaces as in JavaScript.
func linkPattern(pattern string) *regexp.Regexp {
	return regexp.MustCompile(strings.ReplaceAll(pattern, `\s`, `\s\v\pZ\x{feff}`))
}

// prose gives the lines that are not in the front matter or a block of code, with their numbers.
func prose(text string) iter.Seq2[int, string] {
	return func(yield func(int, string) bool) {
		text := strings.TrimPrefix(text, "\ufeff")
		if strings.Contains(text, "\r") {
			text = strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n")
		}
		number := 0
		if top := atTop.FindStringIndex(text); top != nil {
			number = strings.Count(text[:top[1]], "\n")
			text = text[top[1]:]
		}
		open := ""
		blank, code, list := true, false, false
		for line := range strings.SplitSeq(text, "\n") {
			number++
			trim := strings.TrimFunc(line, linkSpace)
			before := open
			if strings.HasPrefix(trim, "```") || strings.HasPrefix(trim, "~~~") {
				part := fence.FindStringSubmatch(trim)
				if open == "" && (part[1][0] == '~' || !strings.Contains(part[2], "`")) {
					open = part[1]
				} else if open != "" && strings.HasPrefix(part[1], open) && part[2] == "" {
					open = ""
				}
			}
			indented := strings.HasPrefix(line, "    ") || strings.HasPrefix(line, "\t")
			code = before == "" && indented && (blank || code) && !list
			if !indented && trim != "" {
				list = listLine.MatchString(line) || list && !blank
			}
			blank = trim == ""
			if before == "" && open == "" && !code && !yield(number, line) {
				return
			}
		}
	}
}

// firstLink visits each link with its line, line number and place in the line.
// Stop at the first one wanted and return the words around it.
func firstLink(text string, leads func(name, line string, number, at int) bool) (int, string) {
	if !strings.Contains(text, "[[") && !strings.Contains(text, "](") && !strings.Contains(text, "]:") {
		return 0, ""
	}
	plain := func(s, line string, number, at int) bool {
		if strings.HasPrefix(s, "<") {
			s = s[1 : len(s)-1]
		}
		if !noteLink.MatchString(s) {
			return false
		}
		name, _, _ := strings.Cut(s, "#")
		if decoded, err := url.PathUnescape(name); err == nil && utf8.ValidString(decoded) {
			name = decoded
		}
		return !strings.Contains(name, "#") && leads(name, line, number, at)
	}
	for number, line := range prose(text) {
		if !strings.Contains(line, "]") {
			continue
		}
		if pos := definition.FindStringSubmatchIndex(line); pos != nil {
			key := line[pos[2]:pos[3]]
			if !strings.HasPrefix(key, "^") && strings.TrimRightFunc(key, linkSpace) == key && plain(line[pos[4]:pos[5]], line, number, pos[4]) {
				return number, clip(line, pos[4])
			}
		}
		for at := 0; at < len(line); {
			pos := inlineLink.FindStringSubmatchIndex(line[at:])
			if pos == nil {
				break
			}
			start := at + pos[0]
			switch {
			case pos[2] >= 0:
				name, _, _ := strings.Cut(strings.TrimSuffix(line[at+pos[2]:at+pos[3]], "\\"), "#")
				if leads(name, line, number, start) {
					return number, clip(line, start)
				}
			case pos[4] >= 0:
				if plain(line[at+pos[4]:at+pos[5]], line, number, start) {
					return number, clip(line, start)
				}
			default:
				// Inline code closes with as many backticks as it opened with.
				pos[1] += codeSpan(line[at+pos[1]:], pos[1]-pos[0])
			}
			at += pos[1]
		}
	}
	return 0, ""
}

func codeSpan(rest string, ticks int) int {
	for i, units := 0, 0; i < len(rest) && units <= 5000; {
		if rest[i] != '`' {
			r, n := utf8.DecodeRuneInString(rest[i:])
			if r == '\u2028' || r == '\u2029' { // a line end in JavaScript
				return 0
			}
			i += n
			units += utf16.RuneLen(r)
			continue
		}
		size := len(rest[i:]) - len(strings.TrimLeft(rest[i:], "`"))
		if size == ticks {
			return i + size
		}
		i += size
		units += size
	}
	return 0
}
