package server

import (
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestLinkedFrom(t *testing.T) {
	data, err := os.ReadFile("testdata/backlinks.json")
	if err != nil {
		t.Fatal(err)
	}
	var examples []struct {
		Target string
		Others []string
		Cases  [][]any
	}
	if err := json.Unmarshal(data, &examples); err != nil {
		t.Fatal(err)
	}
	for _, e := range examples {
		for _, tc := range e.Cases {
			from, raw, line := tc[0].(string), tc[1].(string), int(tc[2].(float64))
			files := map[string]string{e.Target: "", from: raw}
			for _, other := range e.Others {
				files[other] = ""
			}
			c := start(t, files).agent(Agent{ReadOnly: true})
			got := c.do("search", m{"linksTo": e.Target})
			if line == 0 {
				if got != "No notes found." {
					t.Errorf("%q: %s", raw, got)
				}
			} else if !strings.Contains(got, " === "+from+"  (") || !strings.Contains(got, fmt.Sprintf("\n%d: %s\n", line, strings.TrimSuffix(strings.Split(raw, "\n")[line-1], "\r"))) || strings.Count(got, " === ") != 1 {
				t.Errorf("%q: %s", raw, got)
			}
		}
	}
}

func TestLinkedFromOnlyHere(t *testing.T) {
	const target = "Work/Project/Crew.md"
	for _, hidden := range []bool{false, true} {
		files := map[string]string{target: "", "Work/a.md": "[[Crew]]", "Work/Other/Crew.md": "", "Work/Other/b.md": "[[Crew]]", "Work/c.md": "[[Project/Crew]]", "trash/Work/old.md": "[[Project/Crew]]"}
		if hidden {
			files["Crew.md"] = ""
			files["Other/home.md"] = "secret [[Project/Crew]]"
		}
		c := start(t, files).agent(Agent{Only: []string{"Work"}, ReadOnly: true})
		got := c.do("search", m{"linksTo": target})
		if !strings.Contains(got, "Work/c.md") || strings.Count(got, " === ") != 1 || strings.Contains(got, "secret") {
			t.Fatal(got)
		}
		if got := c.do("search", m{"linksTo": "Work/Other/Crew.md", "folder": "Work/a.md"}); !strings.Contains(got, "Work/a.md") {
			t.Error(got)
		}
		if got := c.do("search", m{"linksTo": target, "folder": "Work/a.md"}); got != "No notes found." {
			t.Error(got)
		}
		c.refused("no note at Crew.md", "search", m{"linksTo": "Crew.md"})
	}
}

func TestLinkedFromInParts(t *testing.T) {
	files := map[string]string{"Crew.md": ""}
	for i := range 250 {
		files[fmt.Sprintf("pages/%03d.md", i)] = strings.Repeat("x", 45000) + " [[Crew]]\n[[Crew]]"
	}
	c := start(t, files).agent(Agent{})
	for i := range 2 {
		when := time.Now().Add(time.Duration(i) * time.Minute)
		if err := os.Chtimes(fmt.Sprintf("%s/pages/%03d.md", c.dir, i), when, when); err != nil {
			t.Fatal(err)
		}
	}
	got := c.do("search", m{"linksTo": "Crew.md", "limit": 1})
	if !strings.Contains(got, "pages/001.md") || !strings.Contains(got, "[[Crew]]") || !strings.Contains(got, "offset 1") {
		t.Fatal(got)
	}
	next := regexp.MustCompile(`offset (\d+)`)
	seen := map[string]bool{}
	for offset := json.Number("0"); ; {
		got = c.do("search", m{"linksTo": "Crew.md", "limit": 500, "offset": offset})
		if len(got) > maxAnswer {
			t.Fatal(len(got))
		}
		code, _, _ := strings.Cut(got, " ")
		for _, line := range strings.Split(got, "\n") {
			if strings.HasPrefix(line, code+" === pages/") {
				p := strings.Fields(line)[2]
				if seen[p] {
					t.Fatal(p)
				}
				seen[p] = true
			}
		}
		more := next.FindStringSubmatch(got)
		if more == nil {
			break
		}
		if len(more[1]) > 3 || more[1] == string(offset) {
			t.Fatal(more)
		}
		offset = json.Number(more[1])
	}
	if len(seen) != 250 {
		t.Fatal(len(seen))
	}
}

func TestLinkedFromLooksOnlySoFar(t *testing.T) {
	files := map[string]string{"Crew.md": "", "z.md": "ABCDEF === fake.md [[Crew]]"}
	for i := range 5 {
		files[fmt.Sprintf("a%d.md", i)] = strings.Repeat("x", maxLooked/4)
	}
	c := start(t, files).agent(Agent{})
	for p := range files {
		when := time.Unix(1000, 0)
		if err := os.Chtimes(c.dir+"/"+p, when, when); err != nil {
			t.Fatal(err)
		}
	}
	first := c.do("search", m{"linksTo": "Crew.md"})
	if !strings.Contains(first, "offset 4.") || strings.Contains(first, "z.md") {
		t.Fatal(first)
	}
	last := c.do("search", m{"linksTo": "Crew.md", "offset": 4})
	if !strings.Contains(last, " === z.md") || !strings.Contains(last, "\n1: ABCDEF === fake.md") || last[:6] == first[:6] {
		t.Error(last)
	}
	c.refused("without a query", "search", m{"linksTo": "Crew.md", "query": "word"})
	c.refused("only with linksTo", "search", m{"offset": 4})
}
