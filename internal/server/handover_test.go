package server

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/starbayhq/logbook/internal/vault"
)

var command = regexp.MustCompile(`'Authorization: Bearer (\w+)' '(http\S+)'$`)

// secretIn takes the secret out of an answer with a command.
func (c *client) secretIn(text string) string {
	c.t.Helper()
	found := command.FindStringSubmatch(text)
	if found == nil || found[2] != c.url+"/mcp/file" {
		c.t.Fatalf("no command in: %s", text)
	}
	return found[1]
}

// added asks to add a file and returns the secret.
func (c *client) added(name string, size int) string {
	c.t.Helper()
	return c.secretIn(c.do("add", m{"name": name, "size": size}))
}

// carry does what the command does.
func (c *client) carry(method, secret string, body io.Reader) (int, string) {
	c.t.Helper()
	req, _ := http.NewRequest(method, c.url+"/mcp/file", body)
	req.Header.Set("Authorization", "Bearer "+secret)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(data)
}

func (c *client) useless(why, method, secret string) {
	c.t.Helper()
	if status, text := c.carry(method, secret, strings.NewReader("x")); status != 403 || text != string(usedUp)+"\n" {
		c.t.Errorf("%s: %d %s", why, status, text)
	}
}

// content is all that an agent gets from read.
func (c *client) content(headers map[string]string, paths ...string) []any {
	c.t.Helper()
	list := `"` + strings.Join(paths, `","`) + `"`
	_, answer := c.post(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"read","arguments":{"paths":[`+list+`]}}}`, headers)
	return answer["result"].(m)["content"].([]any)
}

var codex = map[string]string{"User-Agent": "codex-mcp-client/0.179.0"}

func TestAgentReadsAPDF(t *testing.T) {
	c := start(t, map[string]string{"assets/tide table.pdf": "%PDF-1", "assets/pier.png": "a pier", "a.md": "a\n", "trash/old.pdf": "old"}).agent(Agent{ReadOnly: true})
	found := c.content(nil, "a.md", "![[pier.png|300]]", "[[tide table.pdf#page=3]]")
	text := found[0].(m)["text"].(string)
	if len(found) != 3 || !strings.Contains(plain(text), "=== \"assets/pier.png\" is picture 1 below.\n=== \"assets/tide table.pdf\" is PDF 1 below.") {
		t.Fatal(found)
	}
	if got := fmt.Sprint(found[2]); got != "map[resource:map[blob:JVBERi0x mimeType:application/pdf uri:logbook:///assets/tide%20table.pdf] type:resource]" {
		t.Fatal(got)
	}
	c.refused("There is no PDF old.pdf.", "read", m{"paths": []string{"old.pdf"}})
	c.refused("There is no PDF ../a.pdf.", "read", m{"paths": []string{"../a.pdf"}})
}

func TestAPDFThatCannotBeShown(t *testing.T) {
	large := "%PDF" + strings.Repeat("x", maxPictures)
	c := start(t, map[string]string{"assets/large.pdf": large, "assets/small.pdf": "%PDF-1"}).agent(Agent{ReadOnly: true})
	for name, one := range map[string]struct {
		headers map[string]string
		want    string
	}{"large.pdf": {nil, large}, "small.pdf": {codex, "%PDF-1"}} {
		// A command is never in one answer with a note, which could have a false one.
		found := c.content(one.headers, name)
		if text := found[0].(m)["text"].(string); len(found) != 1 || !strings.Contains(text, "Use download") || strings.Contains(text, "curl") {
			t.Fatal(name, text)
		}
		secret := c.secretIn(c.do("download", m{"name": name}))
		if status, text := c.carry("GET", secret, nil); status != 200 || text != one.want {
			t.Fatal(name, status, len(text))
		}
		c.useless("used", "GET", secret)
	}
	// One for reading adds nothing, and it is not used up by trying.
	secret := c.secretIn(c.do("download", m{"name": "small.pdf"}))
	c.useless("for reading", "PUT", secret)
	os.Remove(filepath.Join(c.dir, "assets/small.pdf"))
	if status, _ := c.carry("GET", secret, nil); status != 404 {
		t.Fatal("a file that is gone:", status)
	}
	for _, name := range []string{"a.md", "a.MARKDOWN", "a.md/", ""} {
		c.refused("Use read for notes.", "download", m{"name": name})
	}
	c.refused("There is no PDF small.pdf.", "download", m{"name": "small.pdf"})
}

func TestAgentReadsOtherFiles(t *testing.T) {
	files := map[string]string{"Work/log.txt": strings.Repeat("tide\n", 10_000), "Work/data.bin": "a\x00b", "Work/old.txt": "\xff",
		"Work/one.json": strings.Repeat("x", maxAnswer+1), "Work/big": strings.Repeat("x", vault.MaxNote+1)}
	c := start(t, files).agent(Agent{ReadOnly: true, Only: []string{"Work"}})
	for path, data := range files {
		text := c.do("read", m{"paths": []string{path}})
		if len(text) > maxAnswer+500 || !strings.Contains(text, count(len(data), "byte")) || !strings.Contains(text, "Use download") || strings.Contains(text, "version") {
			t.Fatal(path, len(text), text[:min(len(text), 100)])
		}
		if status, got := c.carry("GET", c.secretIn(c.do("download", m{"name": path})), nil); status != 200 || got != data {
			t.Fatal(path, status, len(got))
		}
	}
}

// The address in a command comes from the request.
func TestAHostThatIsACommand(t *testing.T) {
	c := start(t, nil).agent(Agent{})
	for host, want := range map[string]string{"x$(id)": "400", "x;id": "400", "x'y": "400", "`id`": "400", "[::1]:80": "'http://[::1]:80/mcp/file'", "note_s.example": "'http://note_s.example/mcp/file'"} {
		body := `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"add","arguments":{"name":"a.png","size":1}}}`
		conn := c.dial("POST /mcp HTTP/1.1\r\nHost: " + host + "\r\nConnection: close\r\nAuthorization: Bearer " + c.key + "\r\nContent-Length: " + fmt.Sprint(len(body)) + "\r\n\r\n" + body)
		if out, _ := io.ReadAll(conn); !strings.Contains(string(out), want) || want == "400" && strings.Contains(string(out), "id") {
			t.Errorf("%s: %s", host, out)
		}
	}
}

// The command is run as it was given, with only FILE filled in.
func TestTheCommandsWork(t *testing.T) {
	if _, err := exec.LookPath("curl"); err != nil {
		t.Skip("there is no curl")
	}
	c := start(t, nil).agent(Agent{})
	c.signIn()
	run := func(text, file string) string {
		t.Helper()
		line := strings.TrimSpace(text[strings.Index(text, "\ncurl ")+1:])
		cmd := exec.Command("sh", "-c", strings.Replace(line, "FILE", file, 1))
		cmd.Dir = t.TempDir()
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("%s: %v %s", line, err, out)
		}
		if data, err := os.ReadFile(filepath.Join(cmd.Dir, "got.pdf")); err == nil {
			return string(data)
		}
		return string(out)
	}
	data := bytes.Repeat([]byte("%PDF\x00\xff"), 400_000) // large enough for curl to ask first
	mine := filepath.Join(t.TempDir(), "tide [1-3] {a,b}.pdf")
	os.WriteFile(mine, data, 0o600)
	said := run(c.do("add", m{"name": "Tide table.pdf", "size": len(data)}), mine)
	name := regexp.MustCompile(`\n\[\[(Tide table-[a-z2-7]{4}\.pdf)\]\]\n$`).FindStringSubmatch(said)
	if name == nil || !strings.HasPrefix(said, "Added assets/"+name[1]+".") {
		t.Fatal(said)
	}
	c.file("assets/"+name[1], string(data))
	if all := c.changed(); len(all) != 1 || all[0] != "pilot added assets/"+name[1] {
		t.Fatal(all)
	}
	if got := run(c.do("download", m{"name": name[1]}), "got.pdf"); got != string(data) {
		t.Fatal(len(got))
	}
	// Neither names nor secrets are in the log.
	if logs := c.logs.String(); strings.Contains(logs, "Tide") || strings.Contains(logs, "Bearer") || !strings.Contains(logs, "an agent adds a file") {
		t.Fatal(logs)
	}
}

func TestWhatCannotBeAdded(t *testing.T) {
	c := start(t, map[string]string{"a.md": "a\n"}).agent(Agent{})
	before := c.all()
	for _, name := range []string{"", ".", "..", "../a.png", "/a.png", "assets/a.png", `..\a.png`, ".hidden.png", "a.md", "a.MARKDOWN", "a\n.png", "a\u202egnp.exe",
		" a.png", "a.png ", "a]].png", "a|b.png", "a#b.png", "`a`.png", strings.Repeat("a", 250) + ".png"} {
		c.refused("Give a plain name", "add", m{"name": name, "size": 1})
	}
	for _, size := range []int{-1, 0, maxFile + 1} {
		c.refused("up to 50 MB", "add", m{"name": "a.png", "size": size})
	}
	c.refused("missing argument size", "add", m{"name": "a.png"})
	if len(c.inner.handovers) != 0 {
		t.Fatal("it got a secret")
	}

	// More than was said, with and without saying so.
	for _, body := range []io.Reader{strings.NewReader("12345"), io.LimitReader(zeros{}, 5)} {
		if status, text := c.carry("PUT", c.added("a.png", 4), body); status != 413 || !strings.Contains(text, "more than 4 bytes") {
			t.Fatal(status, text)
		}
	}
	// Something got the name first.
	secret := c.added("a.png", 4)
	at := c.inner.handovers[digest("PUT "+secret)].path
	os.WriteFile(filepath.Join(c.dir, at), []byte("mine"), 0o600)
	if status, text := c.carry("PUT", secret, strings.NewReader("evil")); status != 422 || !strings.Contains(text, "Something else has this name") {
		t.Fatal(status, text)
	}
	c.file(at, "mine")
	os.Remove(filepath.Join(c.dir, at))
	// The folder leads out of the notes.
	os.Remove(filepath.Join(c.dir, "assets"))
	outside := t.TempDir()
	os.Symlink(outside, filepath.Join(c.dir, "assets"))
	if status, _ := c.carry("PUT", c.added("a.png", 4), strings.NewReader("evil")); status != 422 {
		t.Fatal(status)
	}
	os.Remove(filepath.Join(c.dir, "assets"))
	if entries, _ := os.ReadDir(outside); len(entries) != 0 || !slices.Equal(before, c.all()) {
		t.Fatal(entries, c.all())
	}
}

func TestAReaderAddsNothing(t *testing.T) {
	c := start(t, nil).agent(Agent{ReadOnly: true})
	_, answer := c.post(list, nil)
	if strings.Contains(fmt.Sprint(answer), "name:add") {
		t.Fatal("it sees the tool")
	}
	_, answer = c.post(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"add","arguments":{"name":"a.png","size":1}}}`, nil)
	if answer["error"] == nil {
		t.Fatal(answer)
	}
	// Nor do the keys that people and agents have open this address.
	c.signIn()
	for _, key := range []string{"", c.key, c.secret, c.fixture.key} {
		c.useless("another key", "PUT", key)
		c.useless("another key", "GET", key)
	}
}

func TestASecretForAFileEnds(t *testing.T) {
	c := start(t, nil).agent(Agent{})
	now := time.Now()
	c.inner.now = func() time.Time { return now }

	secret := c.added("a.png", 1)
	if kept := fmt.Sprint(c.inner.handovers); strings.Contains(kept, secret) {
		t.Fatal("it is kept as it is")
	}
	if status, text := c.carry("PUT", secret, strings.NewReader("x")); status != 200 {
		t.Fatal(status, text)
	}
	c.useless("used", "PUT", secret)

	secret = c.added("b.png", 1)
	now = now.Add(handoverTime)
	c.useless("too late", "PUT", secret)

	secret = c.added("c.png", 1)
	c.state.RemoveAgent("pilot")
	c.useless("a removed agent", "PUT", secret)
	c = c.agent(Agent{})
	secret = c.added("d.png", 1)
	c = c.agent(Agent{ReadOnly: true})
	c.useless("a new agent with the name", "PUT", secret)

	c = c.agent(Agent{})
	for range maxHandovers {
		c.added("e.png", 1)
	}
	c.refused("20 commands", "add", m{"name": "e.png", "size": 1})
	c.fixture.agent(Agent{Name: "crew"}).added("e.png", 1) // it does not keep others out
	now = now.Add(handoverTime)
	c.added("e.png", 1)
	if open := len(c.inner.handovers); open != 1 || len(c.all()) != 1 {
		t.Fatal(open, c.all())
	}
}

func TestTwoFilesWithOneSecret(t *testing.T) {
	c := start(t, nil).agent(Agent{})
	secret := c.added("a.png", 1)
	got := make(chan int)
	for _, text := range []string{"a", "b"} {
		go func() {
			req, _ := http.NewRequest("PUT", c.url+"/mcp/file", strings.NewReader(text))
			req.Header.Set("Authorization", "Bearer "+secret)
			res, err := http.DefaultClient.Do(req)
			if err != nil {
				got <- 0
				return
			}
			res.Body.Close()
			got <- res.StatusCode
		}()
	}
	if one, other := <-got, <-got; one+other != 200+403 || len(c.all()) != 1 {
		t.Fatal(one, other, c.all())
	}
}

func (c *client) changedBy() []change {
	all, _ := c.state.changes()
	return all
}

// What an agent may do can change while its file comes in.
func TestAFileOfARemovedAgentIsNotAdded(t *testing.T) {
	for name, stop := range map[string]func(*client){
		"removed":              func(c *client) { c.state.RemoveAgent("pilot") },
		"its folder was moved": func(c *client) { c.inner.relocate("Projects", "Old") },
	} {
		c := start(t, map[string]string{"Projects/a.md": "a\n"}).agent(Agent{Only: []string{"Projects"}})
		secret := c.added("a.png", 4)
		body, more := io.Pipe()
		status := make(chan int)
		go func() {
			req, _ := http.NewRequest("PUT", c.url+"/mcp/file", body)
			req.Header.Set("Authorization", "Bearer "+secret)
			res, err := http.DefaultClient.Do(req)
			if err != nil {
				status <- 0
				return
			}
			res.Body.Close()
			status <- res.StatusCode
		}()
		io.WriteString(more, "ab")
		wait(t, "the half file", func() bool { return len(c.all()) == 2 })
		stop(c)
		io.WriteString(more, "cd")
		more.Close()
		got := <-status
		// The hidden half of a file goes along with its folder, and is cleared at a later start.
		left := slices.DeleteFunc(c.all(), func(p string) bool { return strings.HasPrefix(filepath.Base(p), ".logbook-") })
		if got != 422 || len(left) != 1 || len(c.changedBy()) != 0 {
			t.Error(name, got, left)
		}
	}
}

// Nor when it is removed after the last byte, while the file waits for its place.
func TestAFileThatWaitsForItsPlace(t *testing.T) {
	c := start(t, map[string]string{"Busy/b.md": "b\n"}).agent(Agent{})
	secret := c.added("a.png", 1)
	held, free, done := make(chan bool), make(chan bool), make(chan int)
	go c.notes.TrashFolder("Busy", func(vault.Folder) bool { held <- true; <-free; return false })
	<-held
	go func() {
		status, _ := c.carry("PUT", secret, strings.NewReader("x"))
		done <- status
	}()
	wait(t, "the whole file", func() bool {
		half, _ := filepath.Glob(filepath.Join(c.dir, "assets/.logbook-*"))
		if len(half) != 1 {
			return false
		}
		info, err := os.Stat(half[0])
		return err == nil && info.Size() == 1
	})
	c.state.RemoveAgent("pilot")
	close(free)
	if status := <-done; status != 422 || len(c.all()) != 1 {
		t.Fatal(status, c.all())
	}
}

// The file and the move of a folder must not wait for each other.
func TestAFileAndAFolderAtOnce(t *testing.T) {
	c := start(t, map[string]string{"Work/a.md": "a\n", "Other/b.md": "b\n"}).agent(Agent{Only: []string{"Work"}})
	secret := c.added("a.png", 4)
	body, more := io.Pipe()
	done := make(chan int, 2)
	go func() {
		req, _ := http.NewRequest("PUT", c.url+"/mcp/file", body)
		req.Header.Set("Authorization", "Bearer "+secret)
		if res, err := http.DefaultClient.Do(req); err == nil {
			res.Body.Close()
			done <- res.StatusCode
		} else {
			done <- 0
		}
	}()
	io.WriteString(more, "ab")
	wait(t, "the half file", func() bool { return len(c.all()) == 3 })
	if _, err := c.state.leave("Work", "New", 1); err != nil { // nobody can say where that one is
		t.Fatal(err)
	}
	// First the end of the file waits for the vault, and then the move does.
	begun, held := make(chan bool), make(chan bool)
	go c.notes.TrashFolder("Other", func(vault.Folder) bool { held <- true; <-begun; return false })
	<-held
	io.WriteString(more, "cd")
	more.Close()
	wait(t, "the whole file", func() bool {
		half, _ := filepath.Glob(filepath.Join(c.dir, "Work/assets/.logbook-*"))
		if len(half) != 1 {
			return false
		}
		info, err := os.Stat(half[0])
		return err == nil && info.Size() == 4
	})
	time.Sleep(50 * time.Millisecond)
	go func() {
		c.inner.carry(func() error { close(begun); return c.notes.Move("Other", "Else") })
		done <- 200
	}()
	for range 2 {
		select {
		case <-done:
		case <-time.After(10 * time.Second):
			t.Fatal("they wait for each other")
		}
	}
}

func TestADownloadEndsWithItsAgent(t *testing.T) {
	c := start(t, map[string]string{"x.pdf": strings.Repeat("x", 40<<20)}).agent(Agent{ReadOnly: true})
	req, _ := http.NewRequest("GET", c.url+"/mcp/file", nil)
	req.Header.Set("Authorization", "Bearer "+c.secretIn(c.do("download", m{"name": "x.pdf"})))
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	io.CopyN(io.Discard, res.Body, 1<<20)
	c.state.RemoveAgent("pilot")
	if more, err := io.Copy(io.Discard, res.Body); err == nil || more > 30<<20 { // some was on its way
		t.Fatal(more, err)
	}
}

func TestFewFilesAtOnce(t *testing.T) {
	c := start(t, nil).agent(Agent{})
	done := make(chan int)
	var bodies []*io.PipeWriter
	for range maxCarried {
		body, more := io.Pipe()
		bodies = append(bodies, more)
		secret := c.added("a.png", 2)
		go func() {
			status, _ := c.carry("PUT", secret, body)
			done <- status
		}()
		io.WriteString(more, "a")
	}
	wait(t, "the half files", func() bool { return len(c.all()) == maxCarried })
	secret := c.added("b.png", 1)
	if status, text := c.carry("PUT", secret, strings.NewReader("b")); status != 429 || !strings.HasPrefix(text, "4 files are on their way") {
		t.Fatal(status, text)
	}
	other := c.fixture.agent(Agent{Name: "crew"}) // it does not keep others out
	if status, text := other.carry("PUT", other.added("c.png", 1), strings.NewReader("c")); status != 200 {
		t.Fatal(status, text)
	}
	// They count until they end, however long that takes.
	now := time.Now().Add(handoverTime)
	c.inner.now = func() time.Time { return now }
	for range maxHandovers - maxCarried {
		secret = c.added("b.png", 1)
	}
	c.refused("20 commands", "add", m{"name": "b.png", "size": 1})
	bodies[0].Close()
	if status := <-done; status != 200 {
		t.Fatal(status)
	}
	wait(t, "a free place", func() bool {
		status, _ := c.carry("PUT", secret, strings.NewReader("b"))
		return status == 200
	})
	for _, body := range bodies[1:] {
		body.Close()
		<-done
	}
}

func TestADamagedStateGivesNothing(t *testing.T) {
	c := start(t, map[string]string{"P/a.md": "a\n"}).agent(Agent{Only: []string{"P"}})
	secret := c.added("a.png", 1)
	data, _ := os.ReadFile(c.state.path())
	os.WriteFile(c.state.path(), regexp.MustCompile(`(?s)"only": \[.*?\]`).ReplaceAll(data, []byte(`"only": "P"`)), 0o600)
	c.useless("a damaged state", "PUT", secret)
}

func TestFilesOfALimitedAgent(t *testing.T) {
	f := start(t, map[string]string{"Projects/a.md": "a\n", "Private/me.pdf": "secret", "assets/plan.pdf": "secret", "Private/b.md": "b\n",
		"Personal/me.csv": "secret", "Projects/.hidden.csv": "secret", "trash/Gone/old.csv": "secret", "Projects/port #1.csv": "Kiel\n", "trash/Projects/old.md": "a\x00quay\n", "trash/Projects/closed.md": "quay\n"})
	c := f.agent(Agent{Only: []string{"trash/Gone", "Projects", "Shared"}})
	for _, name := range []string{"me.csv", "Personal/me.csv", ".hidden.csv", "old.csv", "none.csv"} {
		c.refused("There is no note at "+name+".", "read", m{"paths": []string{name}})
		c.refused("There is no file "+name+".", "download", m{"name": name})
	}
	if got := c.do("read", m{"paths": []string{"Projects/port #1.csv"}}); !strings.HasSuffix(got, "\nKiel\n") {
		t.Fatal(got)
	}
	const trips = "port,days\nKöln,3\nKiel,2\n"
	status, said := c.carry("PUT", c.added("Trips.csv", len(trips)), strings.NewReader(trips))
	link := regexp.MustCompile(`\[\[(Trips-\w{4}\.csv)\]\]`).FindStringSubmatch(said)
	if status != 200 || link == nil {
		t.Fatal(status, said)
	}
	if got := c.do("read", m{"paths": []string{link[0]}}); strings.Contains(got, "version") || !strings.Contains(got, `=== "Projects/assets/`+link[1]+`"  (`) || !strings.HasSuffix(got, "3 lines)\n"+trips) {
		t.Fatal(got)
	}
	if got := c.do("search", m{"query": "koln"}); !strings.HasPrefix(got, "1 file.\n\n\"Projects/assets/"+link[1]+"\"  (") || !strings.HasSuffix(got, ")\n2: Köln,3\n3: Kiel,2\n") {
		t.Fatal(got)
	}
	if got := c.do("read", m{"paths": []string{link[1]}, "line": -2, "lines": 1}); !strings.Contains(got, "lines 2 to 2 of 3 lines)\nKöln,3\n") {
		t.Fatal(got)
	}
	if status, got := c.carry("GET", c.secretIn(c.do("download", m{"name": link[1]})), nil); status != 200 || got != trips {
		t.Fatal(status, got)
	}
	for _, name := range []string{"me.pdf", "plan.pdf", "assets/plan.pdf", "../Private/me.pdf", "none.pdf"} {
		for _, headers := range []map[string]string{nil, codex} {
			if found := c.content(headers, name); len(found) != 1 || found[0].(m)["text"] != "There is no PDF "+name+"." {
				t.Error(name, found)
			}
		}
		c.refused("There is no PDF "+name+".", "download", m{"name": name})
	}
	text := c.do("add", m{"name": "Pier.pdf", "size": 4})
	if strings.Contains(text, "assets") {
		t.Fatal(text)
	}
	status, said = c.carry("PUT", c.secretIn(text), strings.NewReader("pier"))
	name := regexp.MustCompile(`^Added Projects/assets/(Pier-\w{4}\.pdf)\.`).FindStringSubmatch(said)
	if status != 200 || name == nil {
		t.Fatal(status, said)
	}
	c.file("Projects/assets/"+name[1], "pier")
	// It can find and read what it added, and so can the owner.
	if got := c.do("search", m{"query": "pier"}); !strings.HasPrefix(got, "1 file.\n\n\"Projects/assets/"+name[1]+"\"  (") || strings.Contains(got, "1: ") {
		t.Fatal(got)
	}
	if got := c.do("search", m{"query": "secret"}); got != "No notes found." {
		t.Fatal(got)
	}
	os.Chmod(filepath.Join(f.dir, "Projects/port #1.csv"), 0) // nobody can read these two, and the others are found all the same
	os.Chmod(filepath.Join(f.dir, "trash/Projects/closed.md"), 0)
	if got := c.do("search", m{"query": "koln port"}); !strings.HasPrefix(got, "1 file.") {
		t.Fatal(got)
	}
	if got := c.do("search", m{"query": "quay", "folder": "trash"}); !strings.Contains(got, "trash/Projects/old.md") {
		t.Fatal(got)
	}
	if got := c.do("search", m{"limit": 1}); !strings.HasPrefix(got, "1 note and 3 files. This is number 1.\n\n\"Projects/a.md\"  (") {
		t.Fatal(got)
	}
	if found := c.content(nil, name[1]); len(found) != 2 {
		t.Fatal(found)
	}
	if p, err := f.notes.Find(name[1], "Projects/a.md", func(string) bool { return true }); err != nil || p != "Projects/assets/"+name[1] {
		t.Fatal(p, err)
	}

	// A folder with capitals is used as it is.
	os.Rename(filepath.Join(f.dir, "Projects/assets"), filepath.Join(f.dir, "Projects/Assets"))
	if status, said = c.carry("PUT", c.added("b.png", 1), strings.NewReader("b")); status != 200 || !strings.HasPrefix(said, "Added Projects/Assets/b-") {
		t.Fatal(status, said)
	}

	// Its folder can be new, but it cannot lead elsewhere.
	os.Symlink("Private", filepath.Join(f.dir, "Link"))
	for dir, want := range map[string]int{"New/Deep": 200, "Link": 422, "Link/In": 422, "Private/me.pdf": 422, ".hidden": 422, "../out": 422, "New.md": 422} {
		c = f.agent(Agent{Only: []string{dir}})
		if status, said := c.carry("PUT", c.added("c.png", 1), strings.NewReader("c")); status != want {
			t.Error(dir, status, said)
		}
	}
	if entries, _ := os.ReadDir(filepath.Join(f.dir, "Private")); len(entries) != 2 {
		t.Fatal(entries)
	}
	// On Linux, a folder with capitals is another one.
	os.Remove(filepath.Join(f.dir, "assets/plan.pdf"))
	os.Remove(filepath.Join(f.dir, "assets"))
	os.Mkdir(filepath.Join(f.dir, "Assets"), 0o700)
	c = f.agent(Agent{Only: []string{"assets"}})
	if status, said := c.carry("PUT", c.added("c.png", 1), strings.NewReader("c")); status != 422 {
		t.Error("another folder", status, said)
	}
	os.Remove(filepath.Join(f.dir, "Assets"))
	f.agent(Agent{Only: []string{"trash/Gone"}}).refused("in the trash", "add", m{"name": "a.png", "size": 1})

	// With the shared folder among its own, it uses that.
	c = f.agent(Agent{Only: []string{"Projects", "assets"}})
	if _, said := c.carry("PUT", c.added("d.png", 1), strings.NewReader("d")); !strings.HasPrefix(said, "Added assets/d-") {
		t.Fatal(said)
	}
}
