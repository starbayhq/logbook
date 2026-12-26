package server

import (
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

const list = `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`

// changed asks for the record as the owner does.
func (f *fixture) changed() []string {
	f.t.Helper()
	status, out, _ := f.do("GET", "/api/agents", nil)
	if status != 200 {
		f.t.Fatal(status, out)
	}
	all := []string{}
	for _, one := range out["changes"].([]any) {
		all = append(all, fmt.Sprint(one.(m)["agent"], " ", one.(m)["did"], " ", one.(m)["path"]))
	}
	return all
}

func TestAgentsInTheApp(t *testing.T) {
	f := start(t, map[string]string{"Projects/a.md": "a\n", "Private/b.md": "b\n"})
	f.signIn()
	status, out, _ := f.do("POST", "/api/agents", m{"key": f.key, "name": "pilot", "readOnly": true, "only": []string{"Projects"}})
	if status != 200 {
		t.Fatal(status, out)
	}
	c := &client{f, out["key"].(string)}
	c.do("read", m{"paths": []string{"Projects/a.md"}})
	c.refused("no note", "read", m{"paths": []string{"Private/b.md"}})

	// The command line shows the same, and what it adds shows up here.
	other, _ := OpenState(filepath.Dir(f.state.path()))
	if all, err := other.Agents(); err != nil || len(all) != 1 || all[0].Name != "pilot" || !all[0].ReadOnly || all[0].Only[0] != "Projects" {
		t.Fatal(all, err)
	}
	second, _ := other.AddAgent(Agent{Name: "crew"})
	_, out, _ = f.do("GET", "/api/agents", nil)
	agents := out["agents"].([]any)
	if len(agents) != 2 || agents[0].(m)["used"] == nil || agents[1].(m)["used"] != nil || agents[1].(m)["only"] != nil {
		t.Fatal(agents)
	}
	if text := fmt.Sprint(out); strings.Contains(text, digest(c.key)) || strings.Contains(text, digest(second)) || strings.Contains(text, "hash") {
		t.Fatal("a digest left the server: ", text)
	}
	if data, _ := os.ReadFile(f.state.path()); strings.Contains(string(data), c.key) || strings.Contains(f.logs.String(), c.key) {
		t.Fatal("the key was kept")
	}

	status, out, _ = f.do("POST", "/api/agents/remove", m{"name": "pilot"})
	if status != 200 || len(out["agents"].([]any)) != 1 {
		t.Fatal(status, out)
	}
	if status, _ := c.post(list, nil); status != 401 {
		t.Fatal("a removed agent got", status)
	}
	if status, _, _ = f.do("POST", "/api/agents/remove", m{"name": "pilot"}); status != 200 {
		t.Fatal("removed twice:", status)
	}
}

func TestAddingAnAgentNeedsTheAccessKey(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	good := m{"key": f.key, "name": "pilot", "readOnly": true, "only": nil}
	for _, wrong := range []string{"", "x", f.secret, digest(plainKey(f.key))} {
		if status, out, _ := f.do("POST", "/api/agents", m{"key": wrong, "name": "pilot"}); status != 403 || out["error"] != "key" {
			t.Fatal(wrong, status, out)
		}
	}
	for _, bad := range []m{
		{"name": ""}, {"name": "-x"}, {"name": "a\nb"}, {"name": strings.Repeat("a", 65)},
		{"name": "pilot", "only": []string{}}, {"name": "pilot", "only": []string{""}}, {"name": "pilot", "only": []string{"Logs", ""}},
	} {
		bad["key"], bad["readOnly"] = f.key, true
		if bad["only"] == nil {
			bad["only"] = nil // all notes, and said
		}
		if status, out, _ := f.do("POST", "/api/agents", bad); status != 422 || out["error"] != "agent" {
			t.Error(bad, status, out)
		}
	}
	// What it may do has to be said, or a mistake would give it more than was meant.
	for _, one := range []struct {
		unsaid string
		body   m
	}{
		{"readOnly", m{"only": []string{"Logs"}}}, {"readOnly", m{"only": nil, "readOnly": nil}}, {"only", m{"readOnly": true}}, {"only", m{"readOnly": false}},
	} {
		one.body["key"], one.body["name"] = f.key, "pilot"
		if status, out, _ := f.do("POST", "/api/agents", one.body); status != 422 || out["error"] != one.unsaid {
			t.Error(one.body, status, out)
		}
	}
	if status, out, _ := f.do("POST", "/api/agents", m{"key": f.key, "name": "pilot", "readOnly": true, "only": "Logs"}); status != 400 {
		t.Error(status, out)
	}
	if status, _, _ := f.do("POST", "/api/agents", good, "X-Logbook-Vault", "other"); status != 409 {
		t.Fatal("meant for another notebook:", status)
	}
	if all, _ := f.state.Agents(); len(all) != 0 {
		t.Fatal("added all the same:", all)
	}

	// Wrong keys count together with those at the sign-in, and the right one always works.
	for range 16 {
		f.do("POST", "/api/session", m{"key": "x"})
	}
	if status, _, h := f.do("POST", "/api/agents", m{"key": "x", "name": "pilot"}); status != 429 || h.Get("Retry-After") == "" {
		t.Fatal(status)
	}
	if status, _, _ := f.do("POST", "/api/agents", good); status != 200 {
		t.Fatal(status)
	}
	if all, _ := f.state.Agents(); len(all) != 1 || !all[0].ReadOnly || all[0].Only != nil {
		t.Fatal("null is all notes:", all)
	}
}

func TestAgentsFromBeforeKeepWhatTheyHave(t *testing.T) {
	dir := t.TempDir()
	key := "logbook_OLD"
	os.WriteFile(filepath.Join(dir, "state.json"), []byte(`{"vault":"v","agents":[{"name":"old","hash":"`+digest(key)+`","added":"2026-12-01T08:00:00Z"}]}`), 0o600)
	state, err := OpenState(dir)
	if err != nil {
		t.Fatal(err)
	}
	if old, err := state.agentWith(digest(key), time.Now()); err != nil || old == nil || old.ReadOnly || old.Only != nil {
		t.Fatal(old, err)
	}
}

func TestAnAgentCannotManageAgents(t *testing.T) {
	c := start(t, nil).agent(Agent{})
	c.secret = c.key
	for _, one := range []struct {
		method, path string
		body         any
	}{{"GET", "/api/agents", nil}, {"POST", "/api/agents", m{"key": c.fixture.key, "name": "spy"}}, {"POST", "/api/agents/remove", m{"name": "pilot"}}} {
		if status, out, _ := c.fixture.do(one.method, one.path, one.body, "Cookie", "logbook_files="+digest(c.key)); status != 401 || len(out) != 1 {
			t.Error(one.path, status, out)
		}
	}
	if all, _ := c.state.Agents(); len(all) != 1 || all[0].Name != "pilot" {
		t.Fatal(all)
	}
}

func TestARemovedAgentDoesNotFinish(t *testing.T) {
	c := start(t, nil).agent(Agent{})
	body, more := io.Pipe()
	req, _ := http.NewRequest("POST", c.url+"/mcp", body)
	req.Header.Set("Authorization", "Bearer "+c.key)
	status := make(chan int)
	go func() {
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			status <- 0
			return
		}
		res.Body.Close()
		status <- res.StatusCode
	}()
	io.WriteString(more, `{"jsonrpc":"2.0","id":1,"method":"tools/call",`)
	for { // until the server has let the request in
		if all, _ := c.state.Agents(); !all[0].Used.IsZero() {
			break
		}
		time.Sleep(time.Millisecond)
	}
	c.state.RemoveAgent("pilot")
	io.WriteString(more, `"params":{"name":"write","arguments":{"path":"late.md","text":"x"}}}`)
	more.Close()
	if got := <-status; got != 401 {
		t.Fatal(got)
	}
	c.file("late.md", "")
}

// A call can take seconds. Meanwhile another folder can get the name of the agent's own, or the agent is removed.
func TestALimitThatChangesDuringACall(t *testing.T) {
	c := start(t, map[string]string{"Projects/x.md": "x", "Private/diary.md": "# private words"}).agent(Agent{Only: []string{"Projects"}})
	agent, err := c.state.agentWith(digest(c.key), time.Now()) // as it was when the call began
	if err != nil {
		t.Fatal(err)
	}
	use := func(why, tool, arguments string) {
		t.Helper()
		var req rpcRequest
		req.Method, req.Params.Name, req.Params.Arguments = "tools/call", tool, json.RawMessage(arguments)
		result, _ := c.inner.answer(&desk{Server: c.inner, agent: *agent, room: maxPictures}, &req)
		if text, _ := json.Marshal(result); result["isError"] != true || !strings.Contains(string(text), why) || strings.Contains(string(text), "private") {
			t.Errorf("%s: %s", tool, text)
		}
	}
	all := func(why string) {
		t.Helper()
		use(why, "read", `{"paths":["Projects/diary.md"]}`)
		use(why, "read", `{"paths":["Projects/diary.md"],"heading":"other"}`)
		use(why, "search", `{"query":"words"}`)
		use(why, "edit", `{"path":"Projects/diary.md","append":"more","heading":"other"}`)
		use(why, "edit", `{"path":"Projects/diary.md","append":"more"}`)
		use(why, "write", `{"path":"Projects/new.md","text":"new"}`)
		use(why, "folder", `{"path":"Projects/New"}`)
		use(why, "move", `{"from":"Projects/diary.md","to":"Projects/b.md"}`)
		use(why, "trash", `{"path":"Projects/diary.md"}`)
		if there, _ := os.ReadDir(filepath.Join(c.dir, "Projects")); len(there) != 1 {
			t.Error(there)
		}
		c.file("Projects/diary.md", "# private words")
	}
	for _, one := range [][2]string{{"Projects", "Old"}, {"Private", "Projects"}} {
		if err := c.inner.relocate(one[0], one[1]); err != nil {
			t.Fatal(err)
		}
	}
	all("was moved")
	if text := c.do("read", m{"paths": []string{"Old/x.md"}}); !strings.HasSuffix(text, "\nx\n") {
		t.Fatal(text)
	}
	c.state.RemoveAgent("pilot")
	all("was removed")
}

func TestLastUsedIsWrittenOnceAnHour(t *testing.T) {
	c := start(t, nil).agent(Agent{})
	now := time.Now().UTC().Truncate(time.Second)
	for _, one := range []struct{ after, want time.Duration }{{0, 0}, {59 * time.Minute, 0}, {61 * time.Minute, 61 * time.Minute}} {
		if a, err := c.state.agentWith(digest(c.key), now.Add(one.after)); a == nil || err != nil {
			t.Fatal(a, err)
		}
		if all, _ := c.state.Agents(); !all[0].Used.Equal(now.Add(one.want)) {
			t.Fatal(one.after, all[0].Used)
		}
	}
}

func TestTheRecordOfChanges(t *testing.T) {
	c := start(t, map[string]string{"Projects/a.md": "whale\n", "Private/b.md": "b\n"}).agent(Agent{})
	c.signIn()
	c.do("search", m{"query": "whale"})
	c.do("read", m{"paths": []string{"Projects/a.md"}})
	c.refused("already", "write", m{"path": "Projects/a.md", "text": "x"})
	if all := c.changed(); len(all) != 0 {
		t.Fatal("nothing was changed yet:", all)
	}
	c.do("write", m{"path": "Projects/new.md", "text": "kraken"})
	c.do("edit", m{"path": "Projects/a.md", "append": "kraken"})
	c.do("edit", m{"path": "Projects/a.md", "append": "squid"})
	c.do("move", m{"from": "Projects/a.md", "to": "Private/a.md"})
	c.do("trash", m{"path": "Private/a.md"})
	c.do("restore", m{"path": "trash/Private/a.md"})
	want := []string{"pilot restored Private/a.md", "pilot trashed Private/a.md", "pilot moved Private/a.md", "pilot edited Projects/a.md", "pilot edited Projects/a.md", "pilot wrote Projects/new.md"}
	if all := c.changed(); strings.Join(all, "|") != strings.Join(want, "|") {
		t.Fatal(all)
	}
	for _, one := range c.changedBy() { // the owner finds what they wrote themselves
		if want := map[string]string{"edited": "trash/Projects/a.md"}[one.Did]; one.Before != want {
			t.Fatal(one)
		}
	}
	data, _ := os.ReadFile(c.state.changesPath())
	info, err := os.Stat(c.state.changesPath())
	if err != nil || info.Mode().Perm() != 0o600 || strings.Contains(string(data), "kraken") {
		t.Fatal(err, info.Mode(), string(data))
	}

	// What changes nothing cannot push out what did.
	c.do("edit", m{"path": "Private/a.md", "edits": []m{{"find": "kraken", "replace": "kraken"}}})
	c.do("write", m{"path": "Private/b.md", "text": "b\n"})
	if all := c.changed(); len(all) != len(want) {
		t.Fatal(all)
	}

	// It stays short, with the latest first.
	for i := range maxChanges + 5 {
		if err := c.state.record(change{Agent: "crew", Did: "wrote", Path: fmt.Sprint(i, ".md")}); err != nil {
			t.Fatal(err)
		}
	}
	if all := c.changed(); len(all) != maxChanges || all[0] != fmt.Sprintf("crew wrote %d.md", maxChanges+4) || all[maxChanges-1] != "crew wrote 5.md" {
		t.Fatal(len(all), all)
	}

	// An agent that is limited sees nothing of it, whatever it asks for.
	limited := c.agent(Agent{Only: []string{"Projects"}})
	for _, tool := range []string{"search", "read"} {
		text, _ := limited.try(tool, m{"search": m{"query": "crew"}, "read": m{"paths": []string{"changes.json", c.state.changesPath()}}}[tool])
		if strings.Contains(text, ".md") {
			t.Fatal(text)
		}
	}
}

func TestAChangeWorksWithoutTheRecord(t *testing.T) {
	c := start(t, nil).agent(Agent{})
	c.signIn()
	os.WriteFile(c.state.changesPath(), []byte("{ damaged"), 0o600)
	if all := c.changed(); len(all) != 0 { // the agents are still there to be removed
		t.Fatal(all)
	}
	c.do("write", m{"path": "a.md", "text": "a"})
	if all := c.changed(); len(all) != 1 {
		t.Fatal("the record did not start again:", all)
	}
	os.Remove(c.state.changesPath())
	os.MkdirAll(filepath.Join(c.state.changesPath(), "in the way"), 0o700)
	c.do("write", m{"path": "secret.md", "text": "b"})
	c.file("secret.md", "b")
	if logs := c.logs.String(); !strings.Contains(logs, "could not be recorded") || strings.Contains(logs, "secret.md") {
		t.Fatal(logs)
	}
}

// Otherwise the folder is at its new place, and the next one with the old name is for the agent.
func TestAFolderStaysIfTheLimitsCannotGoAlong(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root can write anywhere")
	}
	f := start(t, map[string]string{"Work/a.md": "a", "Other/b.md": "b"})
	f.signIn()
	c := f.agent(Agent{Only: []string{"Work"}})
	dir := filepath.Dir(f.state.path())
	os.Chmod(dir, 0o500)
	defer os.Chmod(dir, 0o700)
	for p, body := range map[string]m{"/api/move": {"from": "Work", "to": "New"}, "/api/folder/trash": {"path": "Work"}} {
		if status, answer, _ := f.do("POST", p, body); status != 500 {
			t.Fatal(p, status, answer)
		}
		c.do("read", m{"paths": []string{"Work/a.md"}})
	}
	// Nobody has a limit there, so this does not need the disk with the state.
	if status, answer, _ := f.do("POST", "/api/move", m{"from": "Other", "to": "New"}); status != 200 {
		t.Fatal(status, answer)
	}
	os.Chmod(dir, 0o700)
	if status, answer, _ := f.do("POST", "/api/move", m{"from": "Work", "to": "Mine"}); status != 200 {
		t.Fatal(status, answer)
	}
	c.do("read", m{"paths": []string{"Mine/a.md"}})
}

// The folder went, but the server stopped or its disk was full before it wrote where the limit is now.
func TestALimitFindsItsFolderAfterACrash(t *testing.T) {
	begin := func() (*fixture, *client) {
		f := start(t, map[string]string{"Work/In/a.md": "a"})
		f.signIn()
		return f, f.agent(Agent{Only: []string{"Work/In"}})
	}
	const mine, theirs = "New/In/a.md", "Work/In/b.md"
	write := func(f *fixture, p string) {
		os.MkdirAll(filepath.Dir(filepath.Join(f.dir, p)), 0o755)
		os.WriteFile(filepath.Join(f.dir, p), []byte("b"), 0o644)
	}
	goes := func(f *fixture, from, to string) {
		t.Helper()
		if err := os.Rename(filepath.Join(f.dir, from), filepath.Join(f.dir, to)); err != nil {
			t.Fatal(err)
		}
	}
	reads := func(c *client, p string) {
		t.Helper()
		c.do("read", m{"paths": []string{p}})
	}
	none := func(c *client, p string) {
		t.Helper()
		if status, answer := c.post(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"read","arguments":{"paths":["`+p+`"]}}}`, nil); status == 200 && !strings.Contains(fmt.Sprint(answer), "There is no note at") {
			t.Fatal(p, status, answer)
		}
	}
	moves := func(f *fixture, from, to string) {
		t.Helper()
		if status, answer, _ := f.do("POST", "/api/move", m{"from": from, "to": to}); status != 200 {
			t.Fatal(status, answer)
		}
	}
	// What the last server wrote before the end, and then the next one looks.
	crash := func(f *fixture) {
		t.Helper()
		info, err := os.Stat(filepath.Join(f.dir, "Work"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.state.leave("Work", "New", info.Sys().(*syscall.Stat_t).Ino); err != nil {
			t.Fatal(err)
		}
	}
	next := func(f *fixture) { newServer(f.notes, f.state, slog.New(slog.DiscardHandler)) }
	settled := func(f *fixture) {
		t.Helper()
		if data, _ := os.ReadFile(f.state.path()); strings.Contains(string(data), "leaving") {
			t.Fatal(string(data))
		}
	}

	f, c := begin()
	crash(f)
	goes(f, "Work", "New")
	write(f, theirs) // whatever has the old name now
	next(f)
	settled(f)
	reads(c, mine)
	none(c, theirs)

	f, c = begin()
	crash(f)
	write(f, "New/In/b.md")
	next(f)
	settled(f)
	reads(c, "Work/In/a.md")
	none(c, "New/In/b.md")

	// Nobody can tell where it is, so the owner has to say it again.
	f, c = begin()
	other := f.agent(Agent{Name: "other", Only: []string{"Other"}})
	crash(f)
	goes(f, "Work", "Else")
	write(f, theirs)
	write(f, "New/In/b.md")
	next(f)
	other.do("search", m{"query": "a"})
	for _, to := range []string{"Final", "Final 2"} { // what these folders do says nothing about the first one
		none(c, theirs)
		none(c, "New/In/b.md")
		none(c, "Else/In/a.md")
		moves(f, "New", to)
		none(c, to+"/In/b.md")
		moves(f, "Work", "New")
		write(f, theirs)
	}
	goes(f, "Work", "Theirs")
	goes(f, "Else", "Work") // it is back
	reads(c, "Work/In/a.md")
	settled(f)

	// Each agent only has to be added again itself.
	f, c = begin()
	second := f.agent(Agent{Name: "second", Only: []string{"Work"}})
	crash(f)
	goes(f, "Work", "Else")
	write(f, theirs)
	none(c, theirs)
	none(second, theirs)
	c = f.agent(Agent{Only: []string{"Work/In"}})
	reads(c, theirs)
	none(second, theirs)
	moves(f, "Work", "Now")
	reads(c, "Now/In/b.md")
	none(second, "Now/In/b.md")
	reads(f.agent(Agent{Name: "second", Only: []string{"Else"}}), "Else/In/a.md")
	settled(f)

	// The disk is full only after the folder went.
	if os.Geteuid() == 0 {
		return
	}
	state := func(f *fixture) string { return filepath.Dir(f.state.path()) }
	for p, body := range map[string]m{"/api/move": {"from": "Work", "to": "New"}, "/api/folder/trash": {"path": "Work"}} {
		f, c = begin()
		leave := f.notes.Leaving
		f.notes.Leaving = func(from, to string, number uint64) (bool, error) {
			defer os.Chmod(state(f), 0o500)
			return leave(from, to, number)
		}
		status, answer, _ := f.do("POST", p, body)
		write(f, theirs)
		none(c, theirs)
		os.Chmod(state(f), 0o700)
		f.notes.Leaving = leave
		if status != 500 {
			t.Fatal(p, status, answer)
		}
		if p == "/api/move" { // it goes on before anybody asked for it
			moves(f, "New", "Final")
		}
		for _, now := range f.all() {
			if strings.HasSuffix(now, "/a.md") {
				reads(c, now)
			}
		}
		none(c, theirs)
		settled(f)
	}
}

func TestAnAgentIsLetInWithAFullDisk(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root can write anywhere")
	}
	c := start(t, nil).agent(Agent{})
	dir := filepath.Dir(c.state.path())
	os.Chmod(dir, 0o500)
	defer os.Chmod(dir, 0o700)
	if status, answer := c.post(list, nil); status != 200 {
		data, _ := json.Marshal(answer)
		t.Fatal(status, string(data))
	}
}
