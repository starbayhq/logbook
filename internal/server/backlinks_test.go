package server

import (
	"encoding/json"
	"fmt"
	"maps"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/starbayhq/logbook/internal/vault"
)

// The app has to find the same links, so its tests read these examples too: a note, another one, the note with
// a link, its text, and the line that leads to the first one. 0 is for none.
func TestLinkedFrom(t *testing.T) {
	t.Parallel()
	var examples [][5]any
	if data, err := os.ReadFile("testdata/backlinks.json"); err != nil || json.Unmarshal(data, &examples) != nil {
		t.Fatal(err)
	}
	found := regexp.MustCompile(`(?m)^\w+ === "(.+)"  \(.*\n(\d+): `)
	for _, one := range examples {
		target, from, text := one[0].(string), one[2].(string), one[3].(string)
		c := start(t, map[string]string{target: "", one[1].(string): "", from: text}).agent(Agent{ReadOnly: true})
		got := c.do("search", m{"linksTo": target})
		all := found.FindAllStringSubmatch(got, -1)
		if line := one[4].(float64); line == 0 && got != "No notes found." || line > 0 && (len(all) != 1 || all[0][1] != from || all[0][2] != fmt.Sprint(line)) {
			t.Errorf("%s in %s: %s", text, from, got)
		}
	}
}

func TestHashInMarkdownLinks(t *testing.T) {
	const from, to = "Trip#2/Plan#3.md", "Archive#4/Plan#3.md"
	const keep = "- [[Plan#3]] [local](Plan%233.md) [file](../Trip%232/Plan%233.pdf)\n" +
		"- `[code](../Trip%232/Plan%233.md)` [web](https://example.org/Plan%233.md) [site](//example.org/Plan%233.md)\n"
	c := start(t, map[string]string{
		from: "", "Archive#4/Here.md": "", "Logs/Plan#3.md": "", "Plan.md": "", "Trip#2/Plan#3.pdf": "",
		"example.org/Plan#3.md": "",
		"Logs/Home.md":          keep + "- [plan](../Trip%232/Plan%233.md#Deck)\n\n[ref]: <../Trip%232/Plan%233.md#Deck> \"Plan\"\n",
	}).agent(Agent{})
	if got := c.do("search", m{"linksTo": "example.org/Plan#3.md"}); got != "No notes found." {
		t.Error(got)
	}
	if got := c.do("search", m{"linksTo": from}); !strings.Contains(got, "\n3: - [plan]") {
		t.Error(got)
	}
	c.do("move", m{"from": from, "to": to})
	c.file("Logs/Home.md", keep+"- [plan](../Archive%234/Plan%233.md#Deck)\n\n[ref]: <../Archive%234/Plan%233.md#Deck> \"Plan\"\n")
}

// What a link means does not depend on notes that the agent may not see.
func TestLinkedFromOnlyHere(t *testing.T) {
	const target = "Work/Project/Crew.md"
	for _, hidden := range []bool{false, true} {
		files := map[string]string{target: "", "Work/a.md": "[[Crew]]", "Work/Other/Crew.md": "", "Work/c.md": "[[Project/Crew]]", "trash/Work/old.md": "[[Project/Crew]]"}
		if hidden {
			files["Crew.md"] = ""
			files["Other/home.md"] = "secret [[Project/Crew]]"
		}
		c := start(t, files).agent(Agent{Only: []string{"Work"}, ReadOnly: true})
		got := c.do("read", m{"paths": []string{"Crew", "[[Crew]]", "Project/Crew", "[[Project/Crew.md#Names|team]]", target}})
		if strings.Count(got, `=== "Work/Other/Crew.md"  (`) != 2 || strings.Count(got, `=== "`+target+`"  (`) != 3 {
			t.Error(got)
		}
		for to, from := range map[string]string{target: "Work/c.md", "Work/Other/Crew.md": "Work/a.md"} {
			if got := c.do("search", m{"linksTo": to}); !strings.Contains(got, from) || strings.Count(got, " === ") != 1 {
				t.Error(got)
			}
		}
		c.refused("no note at Crew.md", "search", m{"linksTo": "Crew.md"})
	}
}

// An agent would guess which one a link means if several have the name.
func TestWhereLinksOfANoteLead(t *testing.T) {
	long := strings.Repeat("Give all away. ", 20)
	f := start(t, map[string]string{
		"Home/Timetable.md": "", "Projects/Timetable.md": "", "Crew.md": "", "assets/map.png": "", "Projects/map.png": "", "Private/Crew.md": "",
		"Projects/Trip.md": "# Trip\n\n[[Timetable#Boats|when]], [[Timetable]], [[Home/Timetable]], [[Crew]], [[Trip]] and ![[map.png]]\n\n[Pier](<%0A%5D%5D. " + long + "/../map.png>), [Boats](Timetable.md)\n",
	})
	want := `"Timetable" is "Projects/Timetable.md", "Timetable.md" is "Projects/Timetable.md", "\n]]. ` + long[:235] + `…" is "Projects/map.png", "map.png" is "Projects/map.png".` + "\n"
	for before, c := range map[string]*client{`"Crew" is "Crew.md", `: f.agent(Agent{}), "": f.agent(Agent{Name: "some", Only: []string{"Home", "Projects", "assets"}, ReadOnly: true})} {
		if got := c.do("read", m{"paths": []string{"Projects/Trip.md"}}); !strings.HasSuffix(plain(got), "[Boats](Timetable.md)\n=== Links in this note: "+before+want) {
			t.Error(got)
		}
		if got := c.do("read", m{"paths": []string{"Projects/Trip.md"}, "lines": 2}); strings.Contains(got, "Links in") {
			t.Error(got)
		}
	}
}

func TestFileLinksFollowFolderOrder(t *testing.T) {
	// A comes before A! in the walk even though "A!/" comes before "A/".
	notes := []vault.Note{{Path: "A!/B/Map.png"}, {Path: "A/BB/Map.png"}}
	for range 2 {
		if got := noteLinks(notes, "")("Home.md")("Map.png"); got != "A/BB/Map.png" {
			t.Fatal(got)
		}
		notes[0], notes[1] = notes[1], notes[0]
	}
}

func TestLinkedFromInParts(t *testing.T) {
	t.Parallel()
	files := map[string]string{"Crew.md": ""}
	for i := range 250 {
		files[fmt.Sprintf("pages/%03d.md", i)] = strings.Repeat("x", 45_000) + " [[Crew]]" // more than one call looks at
	}
	c := start(t, files).agent(Agent{})
	seen := map[string]bool{}
	for next := []string{"", "0"}; next != nil; {
		got := c.do("search", m{"linksTo": "Crew.md", "limit": 500, "offset": json.Number(next[1])})
		if len(got) > maxAnswer {
			t.Fatal(len(got))
		}
		for _, one := range regexp.MustCompile(` === "(pages/\d+)`).FindAllStringSubmatch(got, -1) {
			if seen[one[1]] {
				t.Fatal(one[1], "came twice")
			}
			seen[one[1]] = true
		}
		next = regexp.MustCompile(`offset (\d+)`).FindStringSubmatch(got)
	}
	if len(seen) != 250 {
		t.Fatal(len(seen))
	}
}

// The app does the same for the owner, see web/test/rename.test.ts.
func TestLinksAfterAMoveByAnAgent(t *testing.T) {
	c := start(t, map[string]string{
		"Pinned.md": "- [[Boat/Crew]]\n- [[Plan]]\n", "Plan.md": "", "Far/Rig.md": "", "Boat/a.md": "[[Rig]] ![[pier.png]]", forAgents: "Ask [[Crew]] first.",
		"Home.md":      "\ufeff---\r\nwith: \"[[Crew]]\"\r\n---\r\n[[Crew]], [[Boat/Crew#Names\\|us]] and [them](Boat/Crew.md#Names).\r\n`[[Crew]]` [a](Crew.txt)\r\n",
		"Boat/Crew.md": "![](map.png) ![[map.png|300]] [plan](<the plan.pdf> \"x\") [me](Crew.md#Top) [home](../Home.md) [[Plan]] [[a%20b.png]]\n\n[site]: map.png \"Map\"\n[^1]: map.png\n",
		"Boat/map.png": "", "map.png": "", "C#/go.md": "", "Boat/the plan.pdf": "", "Ship/the plan.pdf": "", "Boat/a%20b.png": "", "Boat/a b.png": "",
		"Rio/cafes/pier.png": "", "Rio café/pier.png": "",
	}).agent(Agent{})
	for _, to := range []string{"Boat/Crew #2.md", "Boat #1/Crew.md"} {
		c.refused("No link can lead to", "move", m{"from": "Boat/Crew.md", "to": to})
	}
	for _, one := range []struct {
		from, to, said string
		want           map[string]string
	}{
		{"Boat/Crew.md", "Ship/9\u202fAM: team (2).md", " Links were updated in \"Ship/9\u202fAM: team (2).md, Home.md, Pinned.md\". Links in \"For my agents.md\" still lead to the old place. " + string(onlyOwner), map[string]string{
			"Pinned.md": "- [[Ship/9\u202fAM: team (2)]]\n- [[Plan]]\n", forAgents: "Ask [[Crew]] first.",
			"Home.md":                     "\ufeff---\r\nwith: \"[[9\u202fAM: team (2)]]\"\r\n---\r\n[[9\u202fAM: team (2)]], [[9\u202fAM: team (2)#Names\\|us]] and [them](Ship/9%E2%80%AFAM%3A%20team%20%282%29.md#Names).\r\n`[[Crew]]` [a](Crew.txt)\r\n",
			"Ship/9\u202fAM: team (2).md": "![](../Boat/map.png) ![[Boat/map.png|300]] [plan](<../Boat/the%20plan.pdf> \"x\") [me](9%E2%80%AFAM%3A%20team%20%282%29.md#Top) [home](../Home.md) [[Plan]] [[a%20b.png]]\n\n[site]: ../Boat/map.png \"Map\"\n[^1]: map.png\n",
		}},
		{"Boat", "Old/Boat", " Links were updated in \"Ship/9\u202fAM: team (2).md\".", map[string]string{
			"Ship/9\u202fAM: team (2).md": "![](../Old/Boat/map.png) ![[Boat/map.png|300]] [plan](<../Old/Boat/the%20plan.pdf> \"x\") [me](9%E2%80%AFAM%3A%20team%20%282%29.md#Top) [home](../Home.md) [[Plan]] [[a%20b.png]]\n\n[site]: ../Old/Boat/map.png \"Map\"\n[^1]: map.png\n",
		}},
		{"Rio café", "Café", ` Links were updated in "Old/Boat/a.md".`, map[string]string{
			"Old/Boat/a.md": "[[Rig]] ![[Rio/cafes/pier.png]]", // both had as many bytes, and this folder came first
		}},
		{"Old/Boat/a.md", "C#/a.md", "", nil}, // the owner has this folder
		{"Plan.md", "Rig.md", " Links were updated in \"C#/a.md, Pinned.md, Ship/9\u202fAM: team (2).md\".", map[string]string{
			"C#/a.md": "[[Far/Rig]] ![[Rio/cafes/pier.png]]", "Pinned.md": "- [[Ship/9\u202fAM: team (2)]]\n- [[Rig]]\n", // the name led to another one
		}},
		{"Ship/9\u202fAM: team (2).md", `Ship/W\e.md`, ` Links were updated in "Home.md, Pinned.md, Ship/W\\e.md".`, map[string]string{
			"Home.md": "\ufeff---\r\nwith: \"[[9\u202fAM: team (2)]]\"\r\n---\r\n[[W\\e]], [[W\\e#Names\\|us]] and [them](Ship/W%5Ce.md#Names).\r\n`[[Crew]]` [a](Crew.txt)\r\n", // in a property it would be a sign of YAML
		}},
	} {
		got, _, linked := strings.Cut(c.do("move", m{"from": one.from, "to": one.to}), "\n")
		if got != "Moved to "+one.to+"."+one.said || linked != noteEnd.MatchString(one.to) {
			t.Error(got)
		}
		for p, text := range one.want {
			c.file(p, text)
		}
	}
	if last := c.changedBy()[0]; last.From != "Ship/9\u202fAM: team (2).md" || last.Links != 3 {
		t.Error(last)
	}
}

// The app reads the same two files in web/test/rename.test.ts.
func TestExamplesOfLinksStayAsTheyAre(t *testing.T) {
	page := func(name string) string {
		text, err := os.ReadFile("../../web/test/fixtures/" + name + ".md")
		if err != nil {
			t.Fatal(err)
		}
		return string(text)
	}
	for _, end := range []string{"\n", "\r\n"} {
		before, after := strings.ReplaceAll(page("links"), "\n", end), strings.ReplaceAll(page("links-moved"), "\n", end)
		c := start(t, map[string]string{"Home.md": before, "Projects/Harbor.md": "", "Projects/pier.png": "", "A/Plan (old (v1)).md": "", "A/my_note.md": "", "Log.md": `[a](A/Plan%20\(old%20\(v1\)\).md) [b](A/Plan%20(old%20(v1)).md) [c](A/my\_note.md#so\_it)`}).agent(Agent{})
		c.do("move", m{"from": "Projects/Harbor.md", "to": "Garden/Pier.md"})
		c.file("Home.md", after)
		if got := c.do("search", m{"linksTo": "Garden/Pier.md"}); !strings.Contains(got, "\n3: up: ") && !strings.Contains(got, "\n2: up: ") {
			t.Error(got)
		}
		if got := c.do("search", m{"linksTo": "A/my_note.md"}); !strings.Contains(got, "Log.md") {
			t.Error(got)
		}
		c.do("move", m{"from": "A", "to": "C"})
		c.file("Log.md", `[a](C/Plan%20%28old%20%28v1%29%29.md) [b](C/Plan%20%28old%20%28v1%29%29.md) [c](C/my_note.md#so\_it)`)
	}
}

// In [[Trip#2/map.png]] the # would begin a heading.
func TestLinksInAFolderThatNoneCanSay(t *testing.T) {
	c := start(t, map[string]string{
		"Trip#2/Plan.md": "", "Trip#2/map.png": "", "Trip#2/North/Plan.md": "", "Trip#2/North/map.png": "", "Other/Plan.md": "", "Other/map.png": "",
		"Trip#2/North/Route.md": `![[map.png|300]] ![[Plan#^lamp|the plan]] ![a](map.png) [p](Plan.md\#Pier)`, "Trip#2/Go.md": "![[map.png]] [[Plan]]",
	}).agent(Agent{})
	c.do("move", m{"from": "Trip#2/North/Route.md", "to": "Other/Route.md"})
	c.file("Other/Route.md", `![[North/map.png|300]] ![[North/Plan#^lamp|the plan]] ![a](../Trip%232/North/map.png) [p](../Trip%232/North/Plan.md\#Pier)`)
	c.do("move", m{"from": "Trip#2/Go.md", "to": "Trip#2/North/Go.md"})
	c.file("Trip#2/North/Go.md", "![[../map.png]] [[../Plan]]")
}

// A new link leaves a note where it is in the list. The history has the day on which it changed.
func TestTheTimeOfANoteWithANewLink(t *testing.T) {
	c := start(t, map[string]string{"Crew.md": "Sam", "Home.md": "[[Crew]]"}).agent(Agent{})
	file, old, before := c.dir+"/Home.md", time.Unix(100, 0), time.Now().Add(-time.Second).UnixMilli()
	if err := os.Chtimes(file, old, old); err != nil {
		t.Fatal(err)
	}
	c.do("move", m{"from": "Crew.md", "to": "Team.md"})
	c.file("Home.md", "[[Team]]")
	if info, err := os.Stat(file); err != nil || !info.ModTime().Equal(old.Add(time.Second)) {
		t.Fatal(info, err)
	}
	if got := c.do("search", m{"linksTo": "Team.md", "since": "1970-01-02"}); got != "No notes found." {
		t.Error(got)
	}
	c.do("move", m{"from": "Team.md", "to": "Crew.md"})
	all, err := c.notes.History("Home.md")
	if err != nil || len(all) != 3 || min(all[0].Modified, all[1].Modified) < before || all[2].Modified != old.UnixMilli() {
		t.Fatal(all, err)
	}
}

// Others are to an agent with some folders as if they were not there. It neither hears of them nor changes them, and
// what it writes means the same to the owner.
func TestLinksAfterAMoveOnlyHere(t *testing.T) {
	files := map[string]string{
		"Work/A/a.md": "![[map.png]] ![[near.png]] [[hidden]] ![](../../Private/x.png) ![](../x.png)\n", "Work/A/map.png": "x", "Work/B/near.png": "x", "Work/x.png": "x", "Work/b.md": "[[a]]",
	}
	hidden := map[string]string{"map.png": "x", "assets/map.png": "x", "near.png": "x", "Private/x.png": "x", "hidden.md": "[[Work/A/a]]", "Do this.md": "", "C#/go.md": ""}
	for _, more := range []map[string]string{nil, hidden} {
		all := maps.Clone(files)
		maps.Copy(all, more)
		c := start(t, all).agent(Agent{Only: []string{"Work", "C#/Mine"}})
		c.refused("No link can lead to", "move", m{"from": "Work/b.md", "to": "C#/Mine/b.md"})
		if got := c.do("move", m{"from": "Work/A/a.md", "to": "Work/B/Do this.md"}); got != `Moved to Work/B/Do this.md. Links were updated in "Work/B/Do this.md, Work/b.md".`+"\n"+c.url+"/note/Work/B/Do%20this.md" {
			t.Error(got)
		}
		c.file("Work/B/Do this.md", "![[Work/A/map.png]] ![[near.png]] [[hidden]] ![](../../Private/x.png) ![](../x.png)\n")
		c.file("Work/b.md", "[[Work/B/Do this]]")
		if more != nil {
			c.file("hidden.md", more["hidden.md"])
		}
	}
}

func TestLinksInProperties(t *testing.T) {
	const front = "\ufeff--- \r\n" + `up: ["[[A#here|one]]", [[B]], "[[C|]]", "[[D|a|b]]"]` + "\r\n--- more\n...\t\r\n"
	const text = front + "[[E]]\n"
	if frontMatter(text) != front || string(frontMatter([]byte(text))) != front || frontMatter("---\nno end\n--- more") != "" {
		t.Fatal("wrong end of front matter")
	}
	var names []string
	for one := range links(text) {
		if text[one.from:one.to] != one.name || one.property != (one.from < len(front)) {
			t.Fatal(one)
		}
		names = append(names, one.name)
	}
	if strings.Join(names, ",") != "A,D,E" {
		t.Fatal(names)
	}
}

// An agent could stop the server with a name like this, or with many links to a note that gets a long one.
func TestLinksThatAreTooMuch(t *testing.T) {
	c := start(t, map[string]string{"A/Crew.md": "", "A/[[A/Crew]].md": "", "b.md": "[x]: A/[[A/Crew]].md"}).agent(Agent{})
	c.do("move", m{"from": "A", "to": "B"})
	c.file("b.md", "[x]: B/[[A/Crew]].md")
	leads := func(name string) string { return name + ".md" }
	long := func(string) string { return strings.Repeat("d/", 1000) + "Crew.md" }
	if got := relinked(strings.Repeat("[[A]]", 100_000), "b.md", "b.md", leads, leads, long, true); len(got) > 2*vault.MaxNote {
		t.Error(len(got))
	}
	count := 0
	took := cost(func() {
		for range links("---\nup: " + strings.Repeat(`"[[A]]"`, 60_000) + "\n---\n") {
			count++
		}
	})
	if count != 60_000 || took > 3*time.Second {
		t.Error(count, took)
	}
}

// Another one moves the note on as soon as it is there.
func TestLinksAfterTwoMovesAtOnce(t *testing.T) {
	t.Parallel()
	files := map[string]string{"A.md": "", "Pinned.md": "- [[A]]\n"}
	for i := range 60 {
		files[fmt.Sprint(i, ".md")] = "[[A]]"
	}
	c := start(t, files).agent(Agent{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		for end := time.Now().Add(5 * time.Second); ; {
			text, failed := c.try("move", m{"from": "B.md", "to": "C.md"})
			if !failed {
				return
			}
			if !strings.Contains(text, "no note or folder at B.md.") || time.Now().After(end) {
				t.Error(text)
				return
			}
		}
	}()
	c.do("move", m{"from": "A.md", "to": "B.md"})
	<-done
	delete(files, "A.md")
	for p, text := range files {
		c.file(p, strings.ReplaceAll(text, "A", "C"))
	}
}
