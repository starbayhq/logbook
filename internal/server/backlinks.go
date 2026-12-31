package server

import (
	"cmp"
	"crypto/rand"
	"errors"
	"fmt"
	"iter"
	"net/url"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/starbayhq/logbook/internal/vault"
)

// linkedFrom is the app's "Linked from", on request. Resolve among all the
// agent's notes, even when only links from one folder are wanted.
func (d *desk) linkedFrom(target, folder string, limit, offset int, since int64) (string, error) {
	notes, _, _, _, err := d.vault.List()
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
	i := offset - 1
	for note, err := range d.vault.Contents(notes[min(offset, len(notes)):]) {
		i++
		if err != nil {
			return "", err
		}
		if note == nil {
			continue
		}
		if looked += len(note.Text); looked > maxLooked {
			return more(i)
		}
		if !strings.Contains(note.Text, "[") {
			continue
		}
		// A Markdown address can spell even a whole name in percent escapes, or have a \ before each sign.
		if !strings.Contains(note.Text, "%") && !strings.Contains(note.Text, `\`) && !strings.Contains(small(note.Text), name) {
			continue
		}
		goal := linked(note.Path)
		for one := range links(note.Text) {
			if goal(one.name) != target {
				continue
			}
			row := fmt.Sprintf("%s%s  (%s)\n%d: %s\n", mark, strconv.QuoteToGraphic(note.Path), d.when(note.Note, since), 1+strings.Count(note.Text[:one.start], "\n"), clip(one.line, one.at))
			if shown == limit || out.Len()+len(row)+64 > maxAnswer {
				return more(i)
			}
			out.WriteString(row)
			shown++
			break
		}
	}
	if shown == 0 {
		return "No notes found.", nil
	}
	return out.String(), nil
}

// leads is noteLinks among what this agent may see, for one answer. It also counts how many have the same name.
func (d *desk) leads() (func(from string) func(name string) string, error) {
	if d.lead == nil {
		notes, files, _, err := d.vault.All()
		if err != nil {
			return nil, err
		}
		for _, file := range files {
			notes = append(notes, vault.Note{Path: file.Path})
		}
		notes = slices.DeleteFunc(notes, func(n vault.Note) bool { return !d.may(n.Path) && n.Path != forAgents })
		d.lead, d.named = noteLinks(notes, ""), map[string]int{}
		for _, note := range notes {
			d.named[bareName(path.Base(note.Path))]++
		}
	}
	return d.lead, nil
}

// apart says which one a link in the text of the note at p means, if several notes or files have the name. A whole path is clear.
func (d *desk) apart(p, text string) (string, error) {
	var all []string
	var here func(name string) string
	for one := range links(text) {
		if here == nil { // a note without links needs no list
			lead, err := d.leads()
			if err != nil {
				return "", err
			}
			here = lead(p)
		}
		to := here(one.name)
		whole := strings.Contains(one.name, "/") && strings.HasPrefix(to, one.name)
		if d.named[bareName(path.Base(to))] > 1 && !whole {
			all = append(all, inQuotes(one.name)+" is "+inQuotes(to))
		}
	}
	slices.Sort(all)
	all = slices.Compact(all)
	return strings.Join(all[:min(len(all), 20)], ", "), nil
}

// maxLinking is how long a move looks for links. Thousands of notes take less than a second.
const maxLinking = 10 * time.Second

// relink is for a move by an agent. Every link leads where it did, as after one by the owner in the app. The
// answer says which notes took a change, and how many. It is only about what the agent may see, as it was
// before the move, and changes only what the agent may change.
func (d *desk) relink(from, to string, notes []vault.Note, files []vault.File) (said string, count int) {
	old := slices.DeleteFunc(notes, func(n vault.Note) bool { return !d.may(n.Path) })
	all := len(old)
	for _, file := range files {
		if d.may(file.Path) {
			old = append(old, vault.Note{Path: file.Path})
		}
	}
	moved := func(p string) string {
		if within(p, from) {
			return to + p[len(from):]
		}
		return p
	}
	now := slices.Clone(old)
	for i := range now {
		now[i].Path = moved(now[i].Path)
	}
	before, after := noteLinks(old, ""), noteLinks(now, "")
	correct := func(i int, text string) string {
		return relinked(text, old[i].Path, now[i].Path, before(old[i].Path), after(now[i].Path), moved, len(d.agent.Only) > 0)
	}
	start := time.Now()
	wrong := make([]bool, all)
	err := d.vault.Scan(now[:all], func(i int, text []byte) {
		wrong[i] = time.Since(start) < maxLinking && correct(i, string(text)) != string(text)
	})
	if err != nil || time.Since(start) >= maxLinking {
		said = " Not every note could be looked at, so search for links to the old place."
	}
	var done, left []string
	for i, one := range now[:all] {
		for try := 1; wrong[i]; try++ {
			note, bad := d.open(one.Path)
			if bad == nil {
				_, bad = d.save(one.Path, note.Hash, correct(i, note.Text), true)
			}
			_, again := errors.AsType[*vault.Conflict](bad) // someone saved in between
			wrong[i] = again && try < 5
			if bad == nil {
				done = append(done, one.Path)
			} else if !wrong[i] {
				left, err = append(left, one.Path), bad
			}
		}
	}
	if len(done) > 0 {
		said += " Links were updated in " + inQuotes(strings.Join(done, ", ")) + "."
	}
	if len(left) > 0 {
		said += " Links in " + inQuotes(strings.Join(left, ", ")) + " still lead to the old place. " + d.explain(err)
	}
	return said, len(done)
}

// relinked is a text with links that lead where they did before a move, see relinker in
// web/src/lib/rename.ts. Its note was at was and is at here. With whole, a new [[link]] has the whole path,
// because the agent cannot know which other notes have the name.
func relinked(text, was, here string, before, after func(string) string, moved func(string) string, whole bool) string {
	var out strings.Builder
	done := 0
	left, dir := folderOf(was), folderOf(here)
	for one := range links(text) {
		goal := before(one.name)
		if goal == "" || one.from < done { // [a]: [[b]].md
			continue
		}
		// The way to a file beside it, which every app can follow, stays one.
		beside := (one.plain || whole) && under(left, one.name) == goal
		goal = moved(goal)
		if after(one.name) == goal && (!beside || under(dir, one.name) == goal) {
			continue
		}
		if out.Len() > vault.MaxNote { // no note can have that much, and the agent hears it
			break
		}
		way, _ := filepath.Rel(path.Dir(here), goal)
		end := noteEnd.FindString(path.Base(goal))
		bare := strings.TrimSuffix(goal, end)
		// In Trip#2/North/Plan the # would begin a heading, and North/Plan can be enough.
		tail := bare[len(unsaid.FindString(bare)):]
		names := []string{path.Base(bare), path.Base(goal), bare, goal, tail, tail + end, strings.TrimSuffix(way, end), way}
		if one.plain {
			names = names[7:]
		} else if whole || strings.EqualFold(here, "Pinned.md") {
			names = names[2:]
		}
		for _, name := range names {
			if after(name) != goal || !one.plain && strings.ContainsAny(name, "|[]#") || one.property && strings.ContainsAny(name, `"\`) {
				continue
			}
			if one.plain {
				name = inAddress.ReplaceAllStringFunc(name, func(s string) string { return strings.ReplaceAll(url.QueryEscape(s), "+", "%20") })
			}
			out.WriteString(text[done:one.from] + name)
			done = one.to
			break
		}
	}
	return out.String() + text[done:]
}

// small is for comparing. Greek has two small letters for one capital, and the app knows which one is meant.
func small(s string) string { return strings.ReplaceAll(strings.ToLower(s), "ς", "σ") }

func bareName(p string) string { return withoutNoteEnd(small(p)) }

// withoutNoteEnd takes a name that is already in lowercase.
func withoutNoteEnd(p string) string {
	if end := path.Ext(p); end == ".md" || end == ".markdown" {
		return strings.TrimSuffix(p, end)
	}
	return p
}

// folderOf is path.Dir for under, with nothing for the top.
func folderOf(p string) string { return p[:max(0, strings.LastIndexByte(p, '/'))] }

// under is path.Join for a folder that is clean. A folder can be so deep that path.Join takes far too long
// for each of the many links in a note.
func under(dir, name string) string {
	name = path.Clean(strings.TrimLeft(name, "/"))
	for dir != "" && strings.HasPrefix(name, "../") {
		dir, name = folderOf(dir), name[3:]
	}
	return strings.TrimPrefix(dir+"/"+name, "/")
}

// noteLinks follows resolve in web/src/lib/rename.ts, for the links of one note after the other. Remember the
// shortest path for each name, so every [[Index]] need not look at all the notes again.
// For backlinks only notes with the target's name can matter. If there are other
// files among the notes, a link leads to them as Find in internal/vault does.
func noteLinks(notes []vault.Note, target string) func(from string) func(name string) string {
	// The app compares both lengths and letters as UTF-16. Of files, Find in vault.go takes the one with the
	// fewest bytes, and of these the first on its way through the folders.
	units := func(p string) int {
		n := 0
		for _, r := range p {
			n += utf16.RuneLen(r)
		}
		return n
	}
	earlier := func(a, b string, file bool) bool {
		if !file {
			return cmp.Or(cmp.Compare(units(a), units(b)), vault.CompareNames(a, b)) < 0
		}
		if len(a) != len(b) {
			return len(a) < len(b)
		}
		for {
			left, rest, more := strings.Cut(a, "/")
			right, next, _ := strings.Cut(b, "/")
			if left != right || !more {
				return left < right
			}
			a, b = rest, next
		}
	}
	goal := bareName(path.Base(target))
	exact, short := map[string]string{}, map[string]string{}
	for _, note := range notes {
		if target != "" && bareName(path.Base(note.Path)) != goal {
			continue
		}
		name := small(note.Path)
		if exact[name] == "" {
			exact[name] = note.Path
		}
		file := withoutNoteEnd(name) == name
		if file {
			exact[note.Path] = note.Path // Map.png and map.png are two files
		}
		for key, more := name, true; more; _, key, more = strings.Cut(key, "/") {
			if old := short[key]; old == "" || earlier(note.Path, old, file) {
				short[key] = note.Path
			}
		}
	}
	return func(from string) func(string) string {
		dir := folderOf(from)
		low := small(dir)
		file := func(name string) string {
			way := path.Clean("/" + name)[1:]
			for _, p := range []string{under(dir, name), way, path.Join("assets", way)} {
				if exact[p] == p {
					return p
				}
			}
			return short[small(way)]
		}
		return func(name string) string {
			name = strings.TrimFunc(name, linkSpace)
			if fileLink.MatchString(name) {
				return file(name)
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
			full := func(p string) bool { return p != "" && strings.HasSuffix("/"+small(p), "/"+want+end) }
			if explicit || strings.HasPrefix(name, ".") {
				if p := exact[under(low, bareName(name)+end)]; full(p) {
					return p
				}
			}
			if p := exact[want+end]; p != "" {
				return p
			}
			if p := exact[under(low, path.Base(want)+end)]; full(p) && folderOf(p) == dir {
				return p
			}
			if p := short[want+end]; p != "" {
				return p
			}
			return file(name)
		}
	}
}

// The same three forms as changeLinks in web/src/lib/rename.ts. A reference
// definition counts on the line that gives its address. A footnote doesn't.
var (
	quoteMark  = regexp.MustCompile(`^ {0,3}>[ \t]?`)
	blockStart = linkPattern("^[\\s]*(?:([-*+]|\\d{1,9}[.)])([\\s]+[^\\s]|[\\s]*$)|(\\[\\^[^\\]\\s]+\\]:)|\\[(?:\\\\.|[^\\]\\\\])+\\]:|```|~~~|(#{1,6}(?:[\\s]|$)|\\|))")
	listMarks  = linkPattern(`^(?:[\s]|[-*+][\s]|\d{1,9}[.)][\s])*`)
	definition = linkPattern(`^(?:[\s>]|[-*+] |\d{1,9}[.)] )*\[((?:\\.|[^\[\]\\])+)\]:[ \t]*(<[^<>]+>|[^\s<][^\s]*)(?:[\s]*$|[\s]+["'(])`)
	unsaid     = regexp.MustCompile(`^.*[#|\[\]][^/]*/`) // folders that a [[link]] cannot have
	inlineLink = linkPattern("(?s)\\\\.|`+" + `|\[\[([^\[\]|\n]+)(?:\|(?:(?:\[?[^\[\]\n])+\[?|\[))?\]\]|\]\([ \t]*(<[^<>\n]+>|` + addressPattern(4) + `)(?:[^\S\n]|\)|\r?\n[ \t>]*["'()])|[\[\]]`)
	escape     = regexp.MustCompile("\\\\([!-/:-@\\[-`{-~])")
	pathLink   = regexp.MustCompile(`(?i)^(?:[^:]+\.(?:md|markdown)|[^:?]+\.\w+)$`)
	fileLink   = regexp.MustCompile(`(?i)\.(?:png|jpe?g|gif|webp|avif|svg|pdf)$`) // the app always takes these for files
	noteEnd    = regexp.MustCompile(`(?i)\.(?:md|markdown)$`)
	inAddress  = linkPattern(`[\s%#:?()<>|\\]`) // what an address says with a %
)

// addressPattern is for an address with brackets in brackets. Nobody has more of them in a name.
func addressPattern(deep int) string {
	inner := `(?:\\[^\s]|[^\s()\\])`
	for range deep - 1 {
		inner = `(?:\\[^\s]|[^\s()\\]|\(` + inner + `*\))`
	}
	return `(?:\\[^\s]|\(` + inner + `*\)|[^\s()\\])+`
}

func linkSpace(r rune) bool {
	return r == '\ufeff' || r != '\u0085' && unicode.IsSpace(r)
}

// In these character classes `\s` includes the same spaces as in JavaScript.
func linkPattern(pattern string) *regexp.Regexp {
	pattern = strings.ReplaceAll(pattern, `[^\S\n]`, `[\t\v\f\pZ\x{feff}]`)
	return regexp.MustCompile(strings.ReplaceAll(pattern, `\s`, `\s\v\pZ\x{feff}`))
}

// prose gives the paragraphs that are not in the front matter or code, with the place where each begins. Code in
// backticks can go on in the next line. An item, a heading, a row of a table and a [name]: address have their own.
func prose(text string, afterFrontMatter int) iter.Seq2[int, string] {
	return func(yield func(int, string) bool) {
		next := afterFrontMatter
		if next == 0 && strings.HasPrefix(text, "\ufeff") {
			next = len("\ufeff")
			next += len(frontMatter(text[next:]))
		}
		open, quoted, depth := "", 0, 0
		blank, code, part := true, false, -1
		// Where the text of each item around this line begins, in the quote and outside it.
		var items, outer []int
		top := func() int {
			if len(items) == 0 {
				return 0
			}
			return items[len(items)-1]
		}
		flush := func(end int) bool {
			from := part
			part = -1
			return from < 0 || yield(from, strings.TrimRight(text[from:end], "\r\n"))
		}
		for start := next; start <= len(text); start = next {
			line, _, _ := strings.Cut(text[start:], "\n")
			next += len(line) + 1
			line = strings.TrimSuffix(line, "\r")
			// A fence in a quote ends with the quote. Extra > signs inside the fence are code.
			body, deep := line, 0
			for (open == "" || deep < quoted) && strings.Contains(body, ">") {
				mark := quoteMark.FindString(body)
				if mark == "" {
					break
				}
				body = body[len(mark):]
				deep++
			}
			empty := strings.TrimFunc(body, linkSpace) == ""
			indent := body[:len(body)-len(strings.TrimLeft(body, " \t"))]
			wide := len(indent) + 3*strings.Count(indent, "\t")
			if deep < quoted || !empty && wide < top() { // it ends with its item too
				open = ""
			}
			before := open
			var starts []string
			other := deep != depth
			if before == "" && other {
				if depth == 0 {
					outer = slices.DeleteFunc(items, func(at int) bool { return at > len(line)-len(strings.TrimLeft(line, " ")) })
				}
				items = nil
				if deep == 0 {
					items = outer
				}
				blank = blank || deep > depth
				depth = deep
			}
			if before == "" && !empty {
				if strings.IndexAny(body, "-*+0123456789[`~#|") == strings.IndexFunc(body, func(r rune) bool { return !linkSpace(r) }) { // the pattern is slow
					starts = blockStart.FindStringSubmatch(body)
				}
				for (blank || code || starts != nil) && top() > wide {
					items = items[:len(items)-1]
				}
				// Four more spaces are code too, but not in the middle of a paragraph.
				code = (blank || code) && wide >= top()+4
				if starts != nil && !code {
					if mark, space := starts[1], utf8.RuneCountInString(starts[2]); mark != "" {
						if space < 2 || space > 5 {
							space = 2
						}
						items = append(items, wide+len(mark)+space-1)
					} else if starts[3] != "" {
						items = append(items, wide+4)
					}
				}
			}
			if wide-top() <= 3 {
				if before != "" {
					if mark := strings.TrimFunc(body, linkSpace); strings.HasPrefix(mark, before) && strings.Trim(mark, before[:1]) == "" {
						open = ""
					}
				} else if !strings.Contains(body, "```") && !strings.Contains(body, "~~~") {
					// The pattern is slow too.
				} else if mark := fence.FindStringSubmatch(body[len(listMarks.FindString(body)):]); mark != nil && (mark[1][0] == '~' || !strings.Contains(mark[2], "`")) {
					open = mark[1]
				}
			}
			quoted = 0
			if open != "" {
				quoted = depth
			}
			alone := starts != nil && starts[4] != ""
			blank = empty || before != "" || open != "" || alone
			if (starts != nil || other || blank || code) && !flush(start) {
				return
			}
			if before != "" || open != "" || code || empty {
				continue
			}
			alone = alone || strings.Contains(line, "]:") && definition.MatchString(line)
			if part < 0 {
				part = start
			}
			if alone && !flush(start+len(line)) {
				return
			}
		}
		flush(len(text))
	}
}

// link is one link in a text. Its name is as the app understands it, without the place in the note.
type link struct {
	name, line string
	plain      bool // [a](b.md) or [a]: b.md, and not [[b]]
	property   bool // quoted in the front matter
	start, at  int  // where the line begins in the text, and the link in the line
	from, to   int  // where the text has the name
}

// links gives each link to a note or another file.
func links(text string) iter.Seq[link] {
	return func(yield func(link) bool) {
		if !strings.Contains(text, "[[") && !strings.Contains(text, "](") && !strings.Contains(text, "]:") {
			return
		}
		start, line := 0, ""
		front := frontMatter(text)
		// Only quoted links count in front matter. Parse them as we go, since
		// a whole list can be on one line and the caller can stop at any link.
		for next := 0; next < len(front); {
			startLink := strings.Index(front[next:], `"[[`)
			if startLink < 0 {
				break
			}
			at := next + startLink
			from := at + 3
			next = from
			size := strings.IndexAny(front[from:], "[]\"\n")
			if size <= 0 || !strings.HasPrefix(front[from+size:], `]]"`) {
				continue
			}
			name, alias, named := strings.Cut(front[from:from+size], "|")
			if name == "" || named && alias == "" {
				continue
			}
			next = from + size + 3
			if at >= start+len(line) {
				start = strings.LastIndexByte(text[:at], '\n') + 1
				line, _, _ = strings.Cut(text[start:], "\n")
				line = strings.TrimSuffix(line, "\r")
			}
			name, _, _ = strings.Cut(name, "#")
			if !yield(link{name, line, false, true, start, at - start, from, from + len(name)}) {
				return
			}
		}
		for start, part := range prose(text, len(front)) {
			if !strings.Contains(part, "]") {
				continue
			}
			line, first, end := "", 0, -1 // the one that has the link
			said := func(name string, isPlain bool, at, from, to int) bool {
				if at > end {
					first = strings.LastIndexByte(part[:at], '\n') + 1
					line, _, _ = strings.Cut(part[first:], "\n")
					end = first + len(line)
					line = strings.TrimSuffix(line, "\r")
				}
				return yield(link{name, line, isPlain, false, start + first, at - first, start + from, start + to})
			}
			plain := func(from, to, at int) bool {
				if part[from] == '<' {
					from, to = from+1, to-1
				}
				address := part[from:to]
				// Split before decoding so %23 stays part of the path.
				address, _, more := strings.Cut(address, "#")
				if more {
					address = strings.TrimSuffix(address, `\`) // \# is the same
				}
				written := escape.ReplaceAllString(address, "$1")
				if strings.HasPrefix(written, "//") || !pathLink.MatchString(written) {
					return true
				}
				name, err := url.PathUnescape(written)
				if err != nil || !utf8.ValidString(name) {
					name = written
				}
				return said(name, true, at, from, from+len(address))
			}
			if pos := definition.FindStringSubmatchIndex(part); pos != nil && !strings.Contains(part, "\n") {
				key := part[pos[2]:pos[3]]
				if !strings.HasPrefix(key, "^") && strings.TrimRightFunc(key, linkSpace) == key && !plain(pos[4], pos[5], pos[4]) {
					return
				}
			}
			brackets := 0
			for at := 0; at < len(part); {
				skip := strings.IndexAny(part[at:], "\\`[]") // the pattern is slow
				if skip < 0 {
					break
				}
				at += skip
				pos := inlineLink.FindStringSubmatchIndex(part[at:])
				if pos == nil {
					break
				}
				to := at + pos[1]
				closes := part[at] == ']' && brackets > 0
				if closes {
					brackets--
				}
				switch {
				case pos[2] >= 0:
					from := at + pos[2]
					name, _, _ := strings.Cut(strings.TrimSuffix(part[from:at+pos[3]], "\\"), "#")
					if !said(name, false, at, from, from+len(name)) {
						return
					}
				case pos[4] >= 0:
					if closes && !plain(at+pos[4], at+pos[5], at) {
						return
					}
				case part[at] == '[':
					brackets++
				case part[at] == '`':
					// Inline code closes with as many backticks as it opened with.
					to += codeSpan(part[to:], to-at)
				}
				at = to
			}
		}
	}
}

func codeSpan(rest string, ticks int) int {
	for i, units := 0, 0; i < len(rest) && units <= 5000; {
		if rest[i] != '`' {
			r, n := utf8.DecodeRuneInString(rest[i:])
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
