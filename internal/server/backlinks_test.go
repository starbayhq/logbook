package server

import (
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"strings"
	"testing"
)

// The app has to find the same links, so its tests read these examples too: a note, another one, the note with
// a link, its text, and the line that leads to the first one. 0 is for none.
func TestLinkedFrom(t *testing.T) {
	var examples [][5]any
	if data, err := os.ReadFile("testdata/backlinks.json"); err != nil || json.Unmarshal(data, &examples) != nil {
		t.Fatal(err)
	}
	found := regexp.MustCompile(`(?m)^\w+ === (.+)  \(.*\n(\d+): `)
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
		if strings.Count(got, "=== Work/Other/Crew.md  (") != 2 || strings.Count(got, "=== "+target+"  (") != 3 {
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

func TestLinkedFromInParts(t *testing.T) {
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
		for _, one := range regexp.MustCompile(` === (pages/\d+)`).FindAllStringSubmatch(got, -1) {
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
