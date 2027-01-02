package vault

import (
	"cmp"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"
)

// said is the whole history of a note, the newest first: who wrote each text, and the text.
func said(t *testing.T, v *Vault, p string) (all []string) {
	t.Helper()
	versions, err := v.History(p)
	if err != nil {
		t.Fatal(err)
	}
	for _, one := range versions {
		text := "now"
		if one.ID != "" {
			if text, err = v.Said(p, one.ID, ""); err != nil {
				t.Fatal(err)
			}
		}
		who := one.Agent
		if one.Owner {
			who = "owner"
		}
		all = append(all, who+": "+text)
	}
	return all
}

// later makes the last version of a note look as if it was kept that long ago.
func later(t *testing.T, v *Vault, p string, by time.Duration) {
	t.Helper()
	ids, err := v.versions(p)
	if err != nil || len(ids) == 0 {
		t.Fatal(ids, err)
	}
	at := time.Now().Add(-by)
	if err := os.Chtimes(filepath.Join(v.past.Dir(), p, ids[len(ids)-1]), at, at); err != nil {
		t.Fatal(err)
	}
}

func TestHistory(t *testing.T) {
	v, dir := open(t, map[string]string{"P/a.md": "from another app\n"})
	text := "from another app\n"
	save := func(by, next string) {
		t.Helper()
		var err error
		if by == "owner" {
			_, err = v.Save("P/a.md", hashOf([]byte(text)), next)
		} else {
			_, err = v.SaveBy(Writer{Agent: by}, "P/a.md", hashOf([]byte(text)), next)
		}
		if err != nil {
			t.Fatal(err)
		}
		text = next
	}
	want := func(all ...string) {
		t.Helper()
		if got := said(t, v, "P/a.md"); !slices.Equal(got, all) {
			t.Fatalf("got  %q\nwant %q", got, all)
		}
	}
	want(": now")
	save("owner", "one\n")
	first := ": from another app\n"
	want("owner: now", first)
	save("owner", "one, two\n") // they only go on
	want("owner: now", first)
	long := "one, two, and a long line that is gone soon\n"
	save("owner", long)
	want("owner: now", first)
	save("owner", "one, two\n") // more than a few words are gone
	want("owner: now", "owner: "+long, first)
	save("owner", "one, two, three\n")
	want("owner: now", "owner: "+long, first)
	later(t, v, "P/a.md", 11*time.Minute)
	save("owner", "one, two, three, four\n")
	want("owner: now", "owner: one, two, three\n", "owner: "+long, first)
	save("owner", "one, two, three\n")
	want("owner: now", "owner: "+long, first)
	later(t, v, "P/a.md", -time.Hour) // the clock was wrong
	save("owner", "one, two, three, four\n")
	want("owner: now", "owner: one, two, three\n", "owner: "+long, first)

	// Every change by an agent counts, and the first one after it.
	save("pilot", "one, two, three, four, five\n")
	save("claude", "one, two, three, four, five, six\n")
	save("pilot", "seven\n")
	save("owner", "seven!\n")
	save("owner", "seven!!\n")
	agents := []string{"pilot: seven\n", "claude: one, two, three, four, five, six\n", "pilot: one, two, three, four, five\n", "owner: one, two, three, four\n"}
	rest := []string{"owner: one, two, three\n", "owner: " + long, first}
	want(slices.Concat([]string{"owner: now"}, agents, rest)...)
	most = 2 // and however many the agents make, what the owner wrote stays within reach
	want(slices.Concat([]string{"owner: now"}, agents[:2], agents[3:], rest)...)
	most = 500

	// A log keeps only what an agent replaces.
	log := "Logs/2026-12-27-101530.md"
	for i, by := range []Writer{{Owner: true}, {Owner: true}, {Agent: "pilot"}, {Owner: true}, {Owner: true}} {
		before := map[bool]string{false: hashOf(fmt.Append(nil, "log ", i-1))}[i == 0]
		if _, err := v.save(log, before, fmt.Sprint("log ", i), by, false); err != nil {
			t.Fatal(err)
		}
	}
	if got := said(t, v, log); !slices.Equal(got, []string{": now", ": log 1"}) {
		t.Fatalf("%q", got)
	}

	// What the owner wrote stays too when a version comes back, however little it is.
	versions, err := v.History("P/a.md")
	if err != nil {
		t.Fatal(err)
	}
	var conflict *Conflict
	if _, err := v.Said("P/a.md", versions[1].ID, versions[1].Hash); !errors.As(err, &conflict) || get(t, dir, "P/a.md") != text { // it says something else now
		t.Fatal(err)
	}
	if text, err = v.Said("P/a.md", versions[1].ID, versions[0].Hash); err != nil || get(t, dir, "P/a.md") != text {
		t.Fatal(err)
	}
	agents = append([]string{"owner: seven!!\n"}, agents...)
	want(slices.Concat([]string{"owner: now"}, agents, rest)...)

	// It goes along with a note, with a folder, to the trash and back.
	for _, move := range []func() error{
		func() error { return v.Move("P/a.md", "P/b.md") },
		func() error { return v.Move("P", "Q/R") },
		func() error { _, err := v.Trash("Q/R/b.md", hashOf([]byte(text))); return err },
		func() error { _, err := v.Restore("trash/Q/R/b.md", "P/a.md"); return err },
	} {
		if err := move(); err != nil {
			t.Fatal(err)
		}
	}
	want(slices.Concat([]string{"owner: now"}, agents, rest)...)
	if _, err := v.Save("P/b.md", "", "another one"); err != nil { // the name is free, and has no history
		t.Fatal(err)
	}
	if got := said(t, v, "P/b.md"); !slices.Equal(got, []string{"owner: now"}) {
		t.Fatalf("%q", got)
	}
	time.Sleep(time.Millisecond) // or the next version can have the same name as the one of P/b.md

	put(t, dir, "P/a.md", "by an editor\n")
	text = "by an editor\n"
	save("pilot", "eight\n")
	if got := said(t, v, "P/a.md"); got[0] != "pilot: now" || got[1] != "owner: by an editor\n" {
		t.Fatalf("%q", got)
	}
	put(t, dir, "P/a.md", "by an editor again\n") // nobody may take that for the agent's
	if got := said(t, v, "P/a.md"); got[0] != ": now" {
		t.Fatalf("%q", got)
	}

	text = "\ufeff\r\n"
	put(t, dir, "P/a.md", text)
	save("owner", "nine\n") // nobody needs a blank page back
	versions, err = v.History("P/a.md")
	if err != nil || versions[1].Hash != hashOf([]byte("by an editor\n")) {
		t.Fatal(versions, err)
	}
	last := versions[1].ID
	_, err = v.Said("P/b.md", last, hashOf([]byte("another one")))
	if !errors.As(err, &conflict) || !errors.As(v.Forget("P/b.md", last), &conflict) { // the owner looked at the history of another note
		t.Fatal(err)
	}
	save("pilot", "ten\n")
	if err := v.Forget("P/a.md", last); err != nil {
		t.Fatal(err)
	}
	want("pilot: now", "owner: nine\n")
	versions, _ = v.History("P/a.md")
	if err := v.Forget("P/a.md", versions[1].ID); err != nil {
		t.Fatal(err)
	}
	want(": now")
	for _, p := range files(t, v.past.Dir()) {
		if strings.HasPrefix(p, "P/a.md") {
			t.Fatal(p, "is still there")
		}
	}
	if _, err := v.Said("P/a.md", "../b.md", ""); !errors.Is(err, ErrPath) {
		t.Fatal(err)
	}
}

func TestNewestVersion(t *testing.T) {
	v, _ := open(t, nil)
	n, err := v.SaveBy(Writer{Agent: "pilot"}, "P/Map.md", "", "north")
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(v.past.Dir(), n.Path)
	put(t, dir, "notes.txt", "unrelated")
	if err := os.Mkdir(filepath.Join(dir, "2999-01-01 00.00.00.000.gz"), 0o700); err != nil {
		t.Fatal(err)
	}
	if got := v.WrittenBy(n.Path, n.Hash); got.Agent != "pilot" {
		t.Fatalf("a name that comes later hid the writer: %+v", got)
	}
	// A damaged header on the newest file leaves the writer unknown.
	put(t, dir, "2998-01-01 00.00.00.000.gz", "damaged")
	if got := v.WrittenBy(n.Path, n.Hash); got != (Writer{}) {
		t.Fatalf("used an older version: %+v", got)
	}
}

// What cannot be kept is not replaced, and a move that stops in the middle is finished later.
func TestTheHistoryIsNeverLeftBehind(t *testing.T) {
	v, dir := open(t, map[string]string{"P/a.md": "mine"})
	before := link
	t.Cleanup(func() { link = before })
	full := func(p string) {
		link = func(root *os.Root, from, to string) error {
			if root == v.past.root && strings.Contains(to, p) {
				return syscall.ENOSPC
			}
			return before(root, from, to)
		}
	}
	full(".gz")
	if _, err := v.Save("P/a.md", hashOf([]byte("mine")), "other"); !errors.Is(err, syscall.ENOSPC) || get(t, dir, "P/a.md") != "mine" {
		t.Fatal(err)
	}
	link = before
	// If only the note finds no room, trying it again leaves no more copies of it.
	swapped := swap
	swap = func(*os.File, string, string) error { return syscall.ENOSPC }
	long := strings.Repeat("long ", 20)
	put(t, dir, "P/long.md", long)
	for i := range 3 {
		_, err := v.SaveBy(Writer{Agent: "pilot"}, "P/a.md", hashOf([]byte("mine")), "other")
		_, bad := v.Save("P/long.md", hashOf([]byte(long)), fmt.Sprint(i)) // the owner goes on typing
		if !errors.Is(err, syscall.ENOSPC) || !errors.Is(bad, syscall.ENOSPC) {
			t.Fatal(err, bad)
		}
	}
	swap = swapped
	for _, p := range []string{"P/a.md", "P/long.md"} {
		if ids, _ := v.versions(p); len(ids) != 1 {
			t.Fatal(p, ids)
		}
	}
	full(onItsWay)
	if _, err := v.Save("P/a.md", hashOf([]byte("mine")), "other"); err != nil {
		t.Fatal(err)
	}
	if err := v.Move("P/a.md", "P/b.md"); !errors.Is(err, syscall.ENOSPC) || get(t, dir, "P/a.md") != "other" {
		t.Fatal(err)
	}
	link = before

	// The server stops right after the note has moved, and its history has not. The second time it goes on.
	for i, step := range [][3]string{{"P/a.md", "Q/b.md", "Q/b.md"}, {"Q", "R/S", "R/S/b.md"}} {
		if err := v.depart(step[0], step[1]); err != nil {
			t.Fatal(err)
		}
		os.MkdirAll(filepath.Dir(filepath.Join(dir, step[1])), 0o755)
		if err := os.Rename(filepath.Join(dir, step[0]), filepath.Join(dir, step[1])); err != nil {
			t.Fatal(err)
		}
		if i == 0 { // it starts again, also while the history cannot be written
			os.Chmod(filepath.Join(v.past.Dir(), "P"), 0o500)
			var err error
			if v, err = Open(dir, "Logs", v.past.Dir()); err != nil {
				t.Fatal(err)
			}
			os.Chmod(filepath.Join(v.past.Dir(), "P"), 0o700)
		}
		if got := said(t, v, step[2]); !slices.Equal(got, []string{"owner: now", ": mine"}) {
			t.Fatalf("%q", got)
		}
	}
	// Or before it has, or while it has both names. Then it moves again.
	os.MkdirAll(filepath.Join(dir, "trash/R/S"), 0o755)
	if err := cmp.Or(v.depart("R", "T"), v.depart("R/S/b.md", "trash/R/S/b.md"), os.Link(filepath.Join(dir, "R/S/b.md"), filepath.Join(dir, "trash/R/S/b.md"))); err != nil {
		t.Fatal(err)
	}
	if _, err := v.Trash("R/S/b.md", hashOf([]byte("other"))); err != nil {
		t.Fatal(err)
	}
	if got := said(t, v, "trash/R/S/b.md"); len(got) != 2 {
		t.Fatalf("%q", got)
	}
	// Or it goes on, and the history could not follow yet.
	put(t, dir, "P/a.md", "one")
	if _, err := v.SaveBy(Writer{Agent: "pilot"}, "P/a.md", hashOf([]byte("one")), "two"); err != nil {
		t.Fatal(err)
	}
	if err := v.depart("P/a.md", "P/b.md"); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(filepath.Join(dir, "P/a.md"), filepath.Join(dir, "P/b.md")); err != nil {
		t.Fatal(err)
	}
	put(t, dir, "P/a.md", "another one, by an editor")
	if _, err := v.SaveBy(Writer{Agent: "pilot"}, "P/b.md", hashOf([]byte("two")), "three"); err != nil {
		t.Fatal(err)
	}
	if got := said(t, v, "P/b.md"); !slices.Equal(got, []string{"pilot: now", "pilot: two", ": one"}) {
		t.Fatalf("%q", got)
	}
	// A note without a history does not get that of another one that had its name, and a new note neither.
	put(t, dir, "P/new.md", "new")
	os.Remove(filepath.Join(dir, "P/b.md"))
	if err := v.Move("P/new.md", "P/b.md"); err != nil {
		t.Fatal(err)
	}
	if got := said(t, v, "P/b.md"); !slices.Equal(got, []string{": now"}) {
		t.Fatalf("%q", got)
	}
	if _, err := v.SaveBy(Writer{Agent: "pilot"}, "P/b.md", hashOf([]byte("new")), "newer"); err != nil {
		t.Fatal(err)
	}
	os.Remove(filepath.Join(dir, "P/b.md"))
	if _, err := v.Save("P/b.md", "", "a new one"); err != nil {
		t.Fatal(err)
	}
	if got := said(t, v, "P/b.md"); !slices.Equal(got, []string{"owner: now"}) {
		t.Fatalf("%q", got)
	}
	// One with the same words has the old name now. What the other one said does not come back there.
	if _, err := v.SaveBy(Writer{Agent: "pilot"}, "P/b.md", hashOf([]byte("a new one")), "newer"); err != nil {
		t.Fatal(err)
	}
	ids, _ := v.versions("P/b.md")
	if err := v.depart("P/b.md", "P/c.md"); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(filepath.Join(dir, "P/b.md"), filepath.Join(dir, "P/c.md")); err != nil {
		t.Fatal(err)
	}
	put(t, dir, "P/b.md", "newer")
	if _, err := v.Said("P/b.md", ids[len(ids)-1], hashOf([]byte("newer"))); err == nil || get(t, dir, "P/b.md") != "newer" {
		t.Fatal(err)
	}
}

func TestSweep(t *testing.T) {
	v, dir := open(t, map[string]string{"P/a.md": "text"})
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.Local)
	written := []struct {
		hours int
		by    string
	}{{24*70 + 4, ""}, {24*70 + 3, ""}, {24*70 + 2, "pilot"}, {24*70 + 1, ""}, {24 * 70, "pilot"}, {24*31 + 1, "pilot"}, {24 * 31, "pilot"}, {24*8 + 2, "claude"}, {24*8 + 1, "pilot"}, {24 * 8, "pilot"}, {3, "pilot"}, {2, "pilot"}, {1, "pilot"},
		{24*100 + 1, "pilot"}, {0, "pilot"}, {24 * 100, "pilot"}, {0, "pilot"}} // what another program puts there can have an old date
	kept := written[0].hours
	for i, next := range written[1:] {
		hours := fmt.Sprint(written[i].hours)
		at := now.Add(-time.Duration(written[i].hours) * time.Hour).UnixMilli()
		if err := v.remember("P/a.md", &Content{Note: Note{Hash: hours, Modified: at}, Text: hours}, fmt.Sprint(next.hours), "", Writer{Agent: next.by, Links: i%2 == 0}, false); err != nil {
			t.Fatal(err)
		}
		kept = min(kept, next.hours)
		later(t, v, "P/a.md", time.Since(now.Add(-time.Duration(kept)*time.Hour)))
	}
	hours := func(p string) (all []string) {
		ids, _ := v.versions(p)
		for _, id := range ids {
			text, _ := v.Said(p, id, "")
			all = append(all, text)
		}
		return all
	}
	// The end of one is missing, so another one of that month has to stay.
	ids, _ := v.versions("P/a.md")
	damaged := filepath.Join(v.past.Dir(), "P/a.md", ids[slices.Index(hours("P/a.md"), "744")])
	info, err := os.Stat(damaged)
	if err := cmp.Or(err, os.Truncate(damaged, info.Size()-8), os.Chtimes(damaged, info.ModTime(), info.ModTime())); err != nil {
		t.Fatal(err)
	}
	if err := v.Sweep(now); err != nil {
		t.Fatal(err)
	}
	// What an agent replaced stays for good, if no agent wrote it.
	if got := hours("P/a.md"); !slices.Equal(got, []string{"1683", "1681", "1680", "745", "744", "194", "192", "3", "2", "1", "2401", "0", "2400"}) {
		t.Fatalf("%q", got)
	}
	// Another program removes the note. It is back in time, then for a moment, and then it is gone for good.
	for _, step := range []struct {
		there, written bool
		days           time.Duration
		left           int
	}{{false, false, 0, 13}, {true, false, 40, 1}, {false, false, 0, 1}, {false, false, 29, 1}, {false, true, 31, 1}, {false, false, 31, 0}, {false, false, 31, 0}} {
		if step.written {
			put(t, dir, "P/a.md", "text")
			if _, err := v.SaveBy(Writer{Agent: "pilot"}, "P/a.md", hashOf([]byte("text")), "other"); err != nil {
				t.Fatal(err)
			}
		}
		os.Remove(filepath.Join(dir, "P/a.md"))
		if step.there {
			put(t, dir, "P/a.md", "text")
		}
		if err := v.Sweep(time.Now().Add(step.days * day)); err != nil {
			t.Fatal(err)
		}
		if got := hours("P/a.md"); len(got) < step.left || step.left == 0 && len(got) > 0 {
			t.Fatalf("%v: %q", step, got)
		}
	}
	if left, _ := os.ReadDir(v.past.Dir()); len(left) > 0 {
		t.Fatal(left, "is left")
	}
}
