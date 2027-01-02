package server

import (
	"encoding/json"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

// uses says what an agent has added.
func (c *client) uses() int64 {
	c.inner.mu.Lock()
	defer c.inner.mu.Unlock()
	return c.inner.spent[digest(c.key)].size
}

// left makes the agent one that may add only so much more.
func (c *client) left(size int64) {
	c.inner.mu.Lock()
	defer c.inner.mu.Unlock()
	c.inner.spent[digest(c.key)] = spent{most - size, c.inner.now()}
}

func TestWhatCountsForAnAgent(t *testing.T) {
	t.Parallel()
	c := start(t, map[string]string{"a.md": "one\n", "b.md": "two\n"}).agent(Agent{})
	now := time.Now()
	c.inner.now = func() time.Time { return now }
	long := strings.Repeat(strings.Repeat("x", 99)+"\n", 999) + strings.Repeat("x", 100)
	for _, one := range []struct {
		what string
		run  func()
		want int64
	}{
		{"a note in a folder", func() { c.do("write", m{"path": "New/c.md", "text": "c"}) }, 2*least + 1},
		{"a long one", func() { c.do("write", m{"path": "d.md", "text": long}) }, least + 100_000},
		{"a letter more in it", func() { c.do("edit", m{"path": "d.md", "append": "y"}) }, least + 100_000 + 4},
		{"a folder", func() { c.do("folder", m{"path": "New/Er"}) }, 2 * least},
		{"a move", func() { c.do("move", m{"from": "a.md", "to": "Far/Away/a.md"}) }, 3 * least},
		{"the trash", func() { c.trash("Far/Away/a.md") }, 3 * least},
		{"coming back from there", func() { c.do("restore", m{"path": "trash/Far/Away/a.md"}) }, 3 * least},
		{"looking", func() {
			c.do("search", m{})
			c.do("read", m{"paths": []string{"b.md"}})
		}, 0},
		{"what is like this already", func() { c.do("write", m{"path": "d.md", "text": long + "\n\ny\n", "version": c.version("d.md")}) }, 0},
		{"a name that is taken", func() { c.refused("already", "write", m{"path": "d.md", "text": long}) }, 0},
		{"a text that is too long", func() { c.refused("longer than 2 MB", "write", m{"path": "e.md", "text": strings.Repeat(long, 30)}) }, 0},
		{"a path that is far too deep", func() { c.refused("cannot go there", "folder", m{"path": "x" + strings.Repeat("/x", 1000)}) }, (1 + deepest) * least},
		{"a command that nobody runs", func() { c.added("a.png", 200_000) }, 0},
		{"a file", func() {
			if status, text := c.carry("PUT", c.added("a.png", 200_000), strings.NewReader(strings.Repeat("a", 200_000))); status != 200 {
				t.Fatal(status, text)
			}
		}, 2*least + 200_000},
		{"a file that is larger than was said", func() {
			if status, text := c.carry("PUT", c.added("a.png", 5), strings.NewReader("123456")); status != 413 {
				t.Fatal(status, text)
			}
		}, 0},
	} {
		before := c.uses()
		one.run()
		if got := c.uses() - before; got != one.want {
			t.Errorf("%s counts %d, not %d", one.what, got, one.want)
		}
	}
}

// version reads a note up to its end, where an agent learns the version.
func (c *client) version(p string) string {
	c.t.Helper()
	line := "1"
	for {
		text := c.do("read", m{"paths": []string{p}, "line": json.Number(line)})
		if found := regexp.MustCompile(`=== .*\(version (\w+)`).FindStringSubmatch(text); found != nil {
			return found[1]
		}
		next := regexp.MustCompile(`=== To read on, use line (\d+)\.\n$`).FindStringSubmatch(text)
		if next == nil {
			c.t.Fatalf("%s ends without a version: %q", p, text[:min(len(text), 200)])
		}
		line = next[1]
	}
}

// trash moves the note that the agent has just read.
func (c *client) trash(p string) string {
	c.t.Helper()
	return c.do("trash", m{"path": p, "version": c.version(p)})
}

// refusedAll tries everything that changes something, and then what still has to work.
func (c *client) refusedAll(why string) {
	c.t.Helper()
	before := c.uses()
	c.refused(why, "write", m{"text": "an entry"})
	c.refused(why, "write", m{"path": "New/c.md", "text": "c"})
	c.refused(why, "edit", m{"path": "a.md", "append": "more"})
	c.refused(why, "move", m{"from": "a.md", "to": "Far/a.md"})
	c.refused(why, "folder", m{"path": "New"})
	c.refused(why, "add", m{"name": "a.png", "size": 1})
	c.refused(why, "trash", m{"path": "a.md"})
	c.refused(why, "restore", m{"path": "trash/b.md"})
	if used := c.uses(); used != before {
		c.t.Errorf("what was refused counts %d", used-before)
	}
	c.file("a.md", "one\n")
	if found := c.do("search", m{}); !strings.HasPrefix(found, "1 note.") {
		c.t.Error(found)
	}
	c.do("read", m{"paths": []string{"a.md"}})
}

func TestAnAgentAddsOnlySoMuch(t *testing.T) {
	t.Parallel()
	f := start(t, map[string]string{"a.md": "one\n", "trash/b.md": "two\n"})
	c, other := f.agent(Agent{}), f.agent(Agent{Name: "other"})
	now := time.Now()
	f.inner.now = func() time.Time { return now }
	c.left(least - 1)
	c.refusedAll("You used up the room that one agent has")
	if !strings.Contains(f.logs.String(), "an agent has added as much as it may for now") {
		t.Error("the owner's log says nothing")
	}

	// Nobody else is held up.
	other.do("write", m{"path": "other.md", "text": "x"})
	f.signIn()
	if status, out, _ := f.do("POST", "/api/save", m{"path": "owner.md", "base": "", "text": "x"}); status != 200 {
		t.Fatal(status, out)
	}

	// The answer says when to come back, and that is true.
	c.left(0)
	big := m{"path": "big.md", "text": strings.Repeat("x", 1<<20-least)}
	c.refused("enough for this in 2 min.", "write", big)
	now = now.Add(time.Minute)
	c.refused("enough for this in 1 min.", "write", big)
	now = now.Add(time.Minute)
	c.do("write", big)

	// After a day all of it is back, and never more. A clock that goes back takes nothing.
	now = now.Add(100 * 24 * time.Hour)
	c.do("folder", m{"path": "New"})
	if used := c.uses(); used != least {
		t.Fatal(used)
	}
	now = now.Add(-50 * 24 * time.Hour)
	c.do("folder", m{"path": "Newer"})
	if used := c.uses(); used != 2*least {
		t.Fatal(used)
	}
}

func TestAgentsLeaveRoomOnTheDisk(t *testing.T) {
	f := start(t, map[string]string{"a.md": "one\n", "trash/b.md": "two\n"})
	c := f.agent(Agent{})
	secret := c.added("a.png", 5)
	f.inner.free = func() float64 { return reserve + maxFile - 1 }
	c.refusedAll("The server's disk is nearly full.")
	if status, text := c.carry("PUT", secret, strings.NewReader("12345")); status != 507 || !strings.Contains(text, "nearly full") {
		t.Fatal(status, text)
	}
	f.signIn()
	if status, out, _ := f.do("POST", "/api/save", m{"path": "owner.md", "base": "", "text": "x"}); status != 200 {
		t.Fatal(status, out)
	}
	f.inner.free = func() float64 { return math.Inf(1) }
	c.do("write", m{"text": "an entry"})
}

// Every command fits when it is given, but not all of them together.
func TestFilesAtOnceDoNotGoOverTheLimit(t *testing.T) {
	c := start(t, nil).agent(Agent{})
	now := time.Now() // room comes back with time, in a slow test too
	c.inner.now = func() time.Time { return now }
	const size = 100_000
	c.left(2*(size+2*least) + size)
	var secrets []string
	for range maxCarried {
		secrets = append(secrets, c.added("a.png", size))
	}
	var together sync.WaitGroup
	var mu sync.Mutex
	statuses := map[int]int{}
	begin := make(chan struct{})
	for _, secret := range secrets {
		together.Go(func() {
			from, to := io.Pipe()
			go func() {
				<-begin
				io.WriteString(to, strings.Repeat("a", size))
				to.Close()
			}()
			status, _ := c.carry("PUT", secret, from)
			mu.Lock()
			statuses[status]++
			mu.Unlock()
		})
	}
	close(begin)
	together.Wait()
	if statuses[200] != 2 || statuses[507] != 2 {
		t.Fatal(statuses)
	}
}

// An agent can make folders in many ways. None of them is much cheaper than another.
func TestNoLoopMakesFoldersForNothing(t *testing.T) {
	t.Parallel()
	deep := strings.Repeat("/d", deepest-2)
	for name, round := range map[string]func(c *client, i int){
		"trash all and restore one": func(c *client, i int) {
			gone := c.do("trash", m{"path": "a", "notes": 1})
			where := regexp.MustCompile(`trash/a \([^)]*\)`).FindString(gone)
			c.do("restore", m{"path": where + deep + "/n.md"})
		},
		"rename the top and trash one": func(c *client, i int) {
			next := fmt.Sprint("a", i)
			c.do("move", m{"from": "a", "to": next})
			c.trash(next + deep + "/n.md")
			c.do("move", m{"from": next, "to": "a"})
			c.do("write", m{"path": "a" + deep + "/n.md", "text": "x"})
		},
		"move one to and fro": func(c *client, i int) {
			next := fmt.Sprint("b", i)
			c.do("move", m{"from": "a" + deep + "/n.md", "to": next + deep + "/n.md"})
			c.do("move", m{"from": next + deep + "/n.md", "to": "a" + deep + "/n.md"})
		},
		"be refused": func(c *client, i int) {
			c.refused("", "move", m{"from": "no.md", "to": fmt.Sprint("b", i) + deep + "/n.md"})
			c.refused("", "write", m{"path": fmt.Sprint("c", i) + deep + "/n.md", "text": "x", "version": "0123456789"})
			c.refused("", "write", m{"path": fmt.Sprint("d", i) + deep + "/" + strings.Repeat("n", 300) + ".md", "text": "x"})
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			c := start(t, nil).agent(Agent{})
			now := time.Now()
			c.inner.now = func() time.Time { return now }
			c.do("write", m{"path": "a" + deep + "/n.md", "text": "x"})
			used, there := c.uses(), c.count()
			for i := range 10 {
				round(c, i)
			}
			used, there = c.uses()-used, c.count()-there
			if there*least > used {
				t.Errorf("%d new files and folders count only %d, not %d for each", there, used, least)
			}
		})
	}
}

// count is how many files and folders are on the disk.
func (c *client) count() (all int64) {
	filepath.WalkDir(c.dir, func(string, os.DirEntry, error) error { all++; return nil })
	return all
}

func TestAnErrorOfTheSystemStillCounts(t *testing.T) {
	c := start(t, nil).agent(Agent{})
	d := &desk{Server: c.inner, agent: Agent{Name: "pilot", Hash: digest(c.key)}}
	for _, one := range []struct {
		why  error
		want int64
	}{{nil, 0}, {errBroken, 0}, {fmt.Errorf("sync: %w", syscall.EIO), least + 5}} {
		back, err := d.charge("a.md", 5)
		if err != nil {
			t.Fatal(err)
		}
		back(one.why)
		if used := c.uses(); used != one.want {
			t.Errorf("%v: %d", one.why, used)
		}
	}
}
