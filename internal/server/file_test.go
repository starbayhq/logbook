package server

import (
	"archive/zip"
	"bytes"
	"cmp"
	"encoding/json"
	"io"
	"maps"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

// file sends bytes to be added at a path, which is already escaped.
func (f *fixture) file(p string, body io.Reader, headers ...string) (int, m) {
	f.t.Helper()
	req, err := http.NewRequest("POST", f.url+"/api/file?path="+p, body)
	if err != nil {
		f.t.Fatal(err)
	}
	req.Header.Set("X-Logbook-Vault", f.vault)
	req.Header.Set("Authorization", "Bearer "+f.secret)
	status, out, _ := f.send(req, headers...)
	return status, out
}

// all is every file and link in the vault, hidden ones too.
func (f *fixture) all() []string {
	out := []string{}
	filepath.WalkDir(f.dir, func(p string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			rel, _ := filepath.Rel(f.dir, p)
			out = append(out, rel)
		}
		return err
	})
	return out
}

func TestAddAFile(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	data := []byte("\x89PNG\r\n\x00\xff")
	for range 2 { // the first answer may have been lost
		if status, out := f.file("assets/"+url.QueryEscape("Hafen im März (1)-k3f9.png"), bytes.NewReader(data)); status != 200 || out["size"] != float64(len(data)) {
			t.Fatalf("%d %v", status, out)
		}
	}
	name := filepath.Join(f.dir, "assets/Hafen im März (1)-k3f9.png")
	if got, _ := os.ReadFile(name); !bytes.Equal(got, data) {
		t.Fatalf("%q", got)
	}
	for p, want := range map[string]os.FileMode{name: 0o600, filepath.Dir(name): 0o700 | os.ModeDir} {
		if info, _ := os.Stat(p); info.Mode() != want {
			t.Errorf("mode %v", info.Mode())
		}
	}
	for _, other := range []string{"\x89PNG\r\n\x00\xfe", "longer than that", ""} {
		if status, out := f.file("assets/"+url.QueryEscape("Hafen im März (1)-k3f9.png"), strings.NewReader(other)); status != 409 || out["error"] != "name" {
			t.Fatalf("other bytes: %d %v", status, out)
		}
	}
	if got, _ := os.ReadFile(name); !bytes.Equal(got, data) || len(f.all()) != 1 {
		t.Fatalf("%q %q", got, f.all())
	}
	if strings.Contains(f.logs.String(), "Hafen") {
		t.Fatal(f.logs)
	}
}

func TestAFileNeedsASessionAndTheVault(t *testing.T) {
	f := start(t, nil)
	if status, _ := f.file("assets/a.png", strings.NewReader("x")); status != 401 {
		t.Fatalf("no session = %d", status)
	}
	if status, _ := f.file("assets/a.png", strings.NewReader("x"), "Authorization", "Bearer wrong"); status != 401 {
		t.Fatalf("a wrong session = %d", status)
	}
	f.signIn()
	for _, id := range []string{"", "SOMETHINGELSE"} {
		if status, out := f.file("assets/a.png", strings.NewReader("x"), "X-Logbook-Vault", id); status != 409 || out["error"] != "vault" {
			t.Fatalf("vault %q: %d %v", id, status, out)
		}
	}
	for _, site := range []string{"cross-site", "same-site"} {
		if status, _ := f.file("assets/a.png", strings.NewReader("x"), "Sec-Fetch-Site", site, "Origin", "https://evil.example"); status != 403 {
			t.Fatalf("%s = %d", site, status)
		}
	}
	if entries, _ := os.ReadDir(f.dir); len(entries) != 0 {
		t.Fatalf("left %v", entries)
	}
}

func TestAFileGoesNowhereElse(t *testing.T) {
	f := start(t, map[string]string{"A.md": "mine", "assets/sub/keep.png": "keep"})
	f.signIn()
	before := f.all()
	for _, p := range []string{
		"", "a.png", "/assets/a.png", "Logs/a.png", "Assets/a.png", "assets", "assets/", "assets//a.png", "assets/.", "assets/..",
		"assets/../a.png", "assets/../../a.png", "assets/%2e%2e/a.png", "assets%2f..%2fa.png", "..%2fassets%2fa.png", "./assets/a.png",
		"assets/sub/a.png", "assets/sub%2Fa.png", "assets/sub%5Ca.png", "assets/..%5C..%5Ca.png",
		"assets/.hidden.png", "assets/.htaccess", "assets/.logbook-x.tmp",
		"assets/a.md", "assets/a.MD", "assets/a.mD", "assets/a.Markdown",
		"assets/a%00.png", "assets/a%0A.png", "assets/a%7F.png", "assets/a%C2%85.png", "assets/a%FF.png",
		"assets/a%E2%80%AEgnp.exe", "assets/a%E2%80%8B.png", "assets/a%E2%80%A8.png", // turned around, no width, line separator
		"assets/" + strings.Repeat("a", 252) + ".png",
		"assets/a.png%00.md", "A.md", "trash/a.png",
		"assets/..%252Fa.png", // encoded twice, this is only a name with a dot in front
	} {
		if status, out := f.file(p, strings.NewReader("evil")); status != 422 || out["error"] != "path" {
			t.Errorf("%q = %d %v", p, status, out)
		}
	}
	// A folder with that name is not replaced either.
	if status, out := f.file("assets/sub", strings.NewReader("evil")); status != 409 || out["error"] != "name" {
		t.Errorf("a folder = %d %v", status, out)
	}
	if after := f.all(); !slices.Equal(before, after) {
		t.Fatalf("left %q", after)
	}
}

func TestAFileFollowsNoLinks(t *testing.T) {
	outside := t.TempDir()
	os.WriteFile(filepath.Join(outside, "secret.png"), []byte("secret"), 0o600)
	f := start(t, map[string]string{"Private/A.md": "mine"})
	f.signIn()
	for _, to := range []string{outside, "Private", "nowhere"} {
		link := filepath.Join(f.dir, "assets")
		os.Symlink(to, link)
		if status, out := f.file("assets/a.png", strings.NewReader("evil")); status != 422 || out["error"] != "path" {
			t.Errorf("assets to %s = %d %v", to, status, out)
		}
		os.Remove(link)
	}
	// A link inside it is neither followed nor replaced, whatever it leads to.
	os.Mkdir(filepath.Join(f.dir, "assets"), 0o700)
	os.Symlink(filepath.Join(outside, "secret.png"), filepath.Join(f.dir, "assets/a.png"))
	os.Symlink(filepath.Join(outside, "new.png"), filepath.Join(f.dir, "assets/b.png"))
	for _, c := range []struct{ path, text string }{{"assets/a.png", "secret"}, {"assets/a.png", "evil"}, {"assets/b.png", "evil"}} {
		if status, out := f.file(c.path, strings.NewReader(c.text)); status != 409 || out["error"] != "name" {
			t.Errorf("%s = %d %v", c.path, status, out)
		}
	}
	if entries, _ := os.ReadDir(outside); len(entries) != 1 {
		t.Fatalf("outside: %v", entries)
	}
	if got, _ := os.ReadFile(filepath.Join(outside, "secret.png")); string(got) != "secret" {
		t.Fatal("changed a file outside")
	}
	if len(f.all()) != 3 {
		t.Fatalf("left %q", f.all())
	}
}

// What was added comes back as it is, but a page or a script never runs.
func TestAnAddedPageIsOnlyDownloaded(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	for _, name := range []string{"page.html", "page.HTM", "code.js", "page.xhtml", "page.svg.xml", "page"} {
		if status, _ := f.file("assets/"+name, strings.NewReader("<script>evil</script>")); status != 200 {
			t.Fatalf("%s = %d", name, status)
		}
		status, _, h := f.do("GET", f.files+"?name="+name, nil)
		if status != 200 || h.Get("Content-Type") != "application/octet-stream" || h.Get("X-Content-Type-Options") != "nosniff" ||
			!strings.HasPrefix(h.Get("Content-Disposition"), "attachment") {
			t.Errorf("%s = %d %v", name, status, h)
		}
	}
}

func TestAFolderWithCapitals(t *testing.T) {
	f := start(t, map[string]string{"Assets/old.png": "old"})
	f.signIn()
	if status, out := f.file("assets/a.png", strings.NewReader("x")); status != 200 {
		t.Fatalf("%d %v", status, out)
	}
	if got := f.all(); !slices.Equal(got, []string{"Assets/a.png", "Assets/old.png"}) {
		t.Fatalf("%q", got)
	}
}

type zeros struct{}

func (zeros) Read(p []byte) (int, error) { clear(p); return len(p), nil }

func TestTheLargestFile(t *testing.T) {
	t.Parallel()
	f := start(t, nil)
	f.signIn()
	if status, out := f.file("assets/large.zip", io.LimitReader(zeros{}, maxFile+1)); status != 413 || out["error"] != "large" {
		t.Fatalf("too large, without saying so = %d %v", status, out)
	}
	// Announced: refused before a byte of it is read.
	conn := f.dial("POST /api/file?path=assets/large.zip HTTP/1.1\r\nContent-Length: 52428801\r\n")
	if answer := make([]byte, 12); !reads(conn, answer) || string(answer) != "HTTP/1.1 413" {
		t.Fatalf("too large, announced = %q", answer)
	}
	if got := f.all(); len(got) != 0 {
		t.Fatalf("left %q", got)
	}
	if status, out := f.file("assets/large.zip", io.LimitReader(zeros{}, maxFile)); status != 200 || out["size"] != float64(maxFile) {
		t.Fatalf("the largest = %d %v", status, out)
	}
}

// dial sends the start of a request that has the session, and leaves it open.
func (f *fixture) dial(start string) net.Conn {
	f.t.Helper()
	at, _ := url.Parse(f.url)
	conn, err := net.Dial("tcp", at.Host)
	if err != nil {
		f.t.Fatal(err)
	}
	f.t.Cleanup(func() { conn.Close() })
	conn.SetDeadline(time.Now().Add(10 * time.Second))
	io.WriteString(conn, start+"Host: "+at.Host+"\r\nX-Logbook-Vault: "+f.vault+"\r\nAuthorization: Bearer "+f.secret+"\r\n\r\n")
	return conn
}

func reads(conn net.Conn, into []byte) bool {
	_, err := io.ReadFull(conn, into)
	return err == nil
}

func TestABrokenConnectionLeavesNothing(t *testing.T) {
	t.Parallel()
	f := start(t, nil)
	f.signIn()
	for _, start := range []string{"Content-Length: 1000\r\n", "Transfer-Encoding: chunked\r\n"} {
		conn := f.dial("POST /api/file?path=assets/half.png HTTP/1.1\r\n" + start)
		io.WriteString(conn, "5\r\nhalf \r\n")
		wait(t, "the half file", func() bool { return len(f.all()) == 1 })
		if name := f.all()[0]; !strings.HasPrefix(name, "assets/.logbook-") {
			t.Fatalf("a half file can be seen: %s", name)
		}
		conn.Close()
		wait(t, "nothing left", func() bool { return len(f.all()) == 0 })
	}
	if strings.Contains(f.logs.String(), "could not") {
		t.Fatalf("a lost connection is not a problem of the disk:\n%s", f.logs)
	}
}

// The owner makes a new key when somebody else may have got in. What that one began to send
// before must not arrive after it.
func TestABodyEndsWithTheSession(t *testing.T) {
	f := start(t, map[string]string{"A.md": "a"})
	f.signIn()
	for _, start := range []string{"/api/save", "/api/move", "/api/file?path=assets/x.png", "/api/import/preview"} {
		body := map[string]string{
			"/api/save": `{"path": "New.md", "base": "", "text": "x"}`, "/api/move": `{"from": "A.md", "to": "B.md"}`,
		}[start]
		if start == "/api/import/preview" {
			body = string(archive(t))
		}
		body = cmp.Or(body, "0123456789")
		kind := map[bool]string{true: "application/json", false: "image/png"}[body[0] == '{']
		conn := f.dial("POST " + start + " HTTP/1.1\r\nExpect: 100-continue\r\nContent-Type: " + kind + "\r\nContent-Length: " + strconv.Itoa(len(body)) + "\r\n")
		// Go sends this on the first read of the body, after the first check of the session.
		const ready = "HTTP/1.1 100 Continue\r\n\r\n"
		first := make([]byte, len(ready))
		if !reads(conn, first) || string(first) != ready {
			t.Fatalf("%s: %q", start, first)
		}
		io.WriteString(conn, body[:5])
		if start == "/api/import/preview" {
			f.preview(bytes.NewReader(archive(t)), 409) // already checking one ZIP
		} else if body[0] != '{' {
			wait(t, "the half file", func() bool { return len(f.all()) == 2 })
		}
		f.key, _ = f.state.NewKey()
		io.WriteString(conn, body[5:])
		answer := make([]byte, len("HTTP/1.1 401"))
		if !reads(conn, answer) || string(answer) != "HTTP/1.1 401" {
			t.Errorf("%s: %q", start, answer)
		}
		wait(t, "nothing new", func() bool { return slices.Equal(f.all(), []string{"A.md"}) })
		f.signIn()
	}
}

func wait(t *testing.T, what string, done func() bool) {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); !done(); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatal("still waiting for " + what)
		}
	}
}

type drip struct {
	left  int
	pause time.Duration
}

func (d *drip) Read(p []byte) (int, error) {
	if d.left--; d.left < 0 {
		return 0, io.EOF
	}
	time.Sleep(d.pause)
	p[0] = 'x'
	return 1, nil
}

func TestOnlyAFileMayTakeLong(t *testing.T) {
	t.Parallel()
	f := start(t, nil)
	f.signIn()
	handler := f.server.Config.Handler
	slow := httptest.NewUnstartedServer(handler)
	slow.Config.ReadTimeout, slow.Config.WriteTimeout = 200*time.Millisecond, 200*time.Millisecond
	slow.Start()
	defer slow.Close()
	f.url = slow.URL // the session is for the host, whatever the port
	if status, _ := f.file("assets/slow.png", &drip{20, 30 * time.Millisecond}); status != 200 {
		t.Fatalf("a slow file = %d", status)
	}
	note := io.MultiReader(strings.NewReader(`{"path":"slow.md","text":"`), &drip{20, 30 * time.Millisecond}, strings.NewReader(`"}`))
	req, _ := http.NewRequest("POST", f.url+"/api/save", note)
	req.Header.Set("X-Logbook-Vault", f.vault)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+f.secret)
	if res, err := f.client.Do(req); err == nil {
		res.Body.Close()
		if res.StatusCode < 400 {
			t.Fatalf("a slow note = %d", res.StatusCode)
		}
	}
	// Without a session nobody gets more time.
	f.client.Jar = nil
	conn, _ := net.Dial("tcp", strings.TrimPrefix(f.url, "http://"))
	defer conn.Close()
	io.WriteString(conn, "POST /api/file?path=assets/x.png HTTP/1.1\r\nHost: x\r\nContent-Length: 1000\r\n\r\n")
	conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	if answer, err := io.ReadAll(conn); err != nil || strings.HasPrefix(string(answer), "HTTP/1.1 2") {
		t.Fatalf("still open, or let in: %q %v", answer, err)
	}
}

func TestNobodyHoldsAConnectionForever(t *testing.T) {
	t.Parallel()
	silent, end := io.Pipe()
	defer end.Close() // wake the sender when the test ends
	for name, c := range map[string]struct {
		body       io.Reader
		end, pause time.Duration
	}{
		"nothing comes":         {silent, time.Minute, 100 * time.Millisecond},
		"a letter now and then": {&drip{1000, 20 * time.Millisecond}, 200 * time.Millisecond, time.Minute},
	} {
		took := make(chan time.Duration, 1)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			began := time.Now()
			body := &slowly{body: r.Body, wire: http.NewResponseController(w), end: began.Add(c.end), pause: c.pause}
			if _, err := io.Copy(io.Discard, body); err == nil || !body.broken {
				t.Errorf("%s: %v", name, err)
			}
			took <- time.Since(began)
		}))
		defer srv.Close()
		go func() {
			if res, err := srv.Client().Post(srv.URL, "", c.body); err == nil {
				res.Body.Close()
			}
		}()
		select {
		case d := <-took:
			if d > 2*time.Second {
				t.Errorf("%s: held for %v", name, d)
			}
		case <-time.After(4 * time.Second):
			t.Errorf("%s: still held", name)
		}
		srv.CloseClientConnections()
	}
}

func TestFilesAndTheirTrash(t *testing.T) {
	f := start(t, map[string]string{"A.md": "[[pier.png]]", "assets/pier.png": "\xff123"})
	f.signIn()
	list := func() string {
		_, out, _ := f.do("GET", "/api/files", nil)
		if len(out) != 1 {
			t.Fatal(out)
		}
		data, _ := json.Marshal(out["files"])
		return string(data)
	}
	if got := list(); !strings.HasPrefix(got, `[{"modified":1`) || !strings.HasSuffix(got, `,"path":"assets/pier.png","size":4}]`) {
		t.Fatal(got)
	}
	_, view, _ := f.do("GET", "/api/files", nil, "X-Logbook-Inventory", "1")
	status, out, _ := f.do("POST", "/api/trash", m{"path": "assets/pier.png", "base": view["base"]})
	if status != 200 || out["path"] != "trash/assets/pier.png" || list() != "[]" {
		t.Fatalf("%d %v %s", status, out, list())
	}
	_, out, _ = f.do("GET", "/api/trashed", nil)
	if one := out["notes"].([]any); len(one) != 1 || one[0].(m)["from"] != "assets/pier.png" {
		t.Fatal(out)
	}
	if status, out, _ := f.do("POST", "/api/restore", m{"from": "trash/assets/pier.png", "to": "assets/pier.png"}); status != 200 || out["path"] != "assets/pier.png" {
		t.Fatalf("%d %v", status, out)
	}
	if got, _ := os.ReadFile(filepath.Join(f.dir, "assets/pier.png")); string(got) != "\xff123" {
		t.Fatalf("%q", got)
	}

	// Renaming another file sends an existing link to this picture.
	// Getting a fresh list in a second window must not renew the old choice.
	if err := os.WriteFile(filepath.Join(f.dir, "pier.png"), []byte("other"), 0600); err != nil {
		t.Fatal(err)
	}
	_, before, _ := f.do("GET", "/api/files", nil, "X-Logbook-Inventory", "1")
	if err := os.Rename(filepath.Join(f.dir, "pier.png"), filepath.Join(f.dir, "deck.png")); err != nil {
		t.Fatal(err)
	}
	_, now, _ := f.do("GET", "/api/files", nil, "X-Logbook-Inventory", "1")
	f.checkPost("/api/trash", m{"path": "assets/pier.png", "base": before["base"]}, 409, "conflict")
	status, out, _ = f.do("POST", "/api/trash", m{"path": "assets/pier.png", "base": now["base"]})
	if status != 200 || out["base"] == nil {
		t.Fatal(status, out)
	}
	f.checkPost("/api/trash", m{"path": "deck.png", "base": out["base"]}, 200, nil)
	if strings.Contains(f.logs.String(), "pier") {
		t.Fatal("the name of a file is in the log")
	}
}

func TestFileTrashFromAnOlderWindow(t *testing.T) {
	f := start(t, map[string]string{"pier.png": "first", "Map.MARKDOWN": "map"})
	f.signIn()
	f.do("GET", "/api/files", nil)
	if err := os.WriteFile(filepath.Join(f.dir, "pier.png"), []byte("second"), 0600); err != nil {
		t.Fatal(err)
	}
	f.checkPost("/api/trash", m{"path": "pier.png", "base": ""}, 409, "inventory")
	f.checkPost("/api/trash", m{"path": "pier.png"}, 409, "inventory")
	if got, err := os.ReadFile(filepath.Join(f.dir, "pier.png")); err != nil || string(got) != "second" {
		t.Fatal(string(got), err)
	}

	// Notes still use their own hash. Repeating a successful move is harmless.
	f.checkPost("/api/trash", m{"path": "Map.MARKDOWN"}, 409, "conflict")
	f.checkPost("/api/trash", m{"path": "Map.MARKDOWN", "base": digest("map")}, 200, nil)
	f.checkPost("/api/trash", m{"path": "Map.MARKDOWN"}, 200, nil)
}

func TestExport(t *testing.T) {
	want := map[string]string{"A.md": "a", "Projects/Über uns.md": "b\r\n", "assets/a.png": "\x89PNG", "plan.pdf": "%PDF"}
	files := map[string]string{"trash/old.md": "no", ".secret/a.md": "no", ".hidden.md": "no"}
	maps.Copy(files, want)
	files[`a\..\..\b.md`], want["a%5C..%5C..%5Cb.md"] = "c", "c"
	f := start(t, files)
	os.Mkdir(filepath.Join(f.dir, "Empty"), 0o755)
	want["Projects/"], want["assets/"], want["Empty/"] = "", "", ""
	if status, _, _ := f.do("POST", "/api/export", m{}); status != 401 {
		t.Fatalf("no session = %d", status)
	}
	f.signIn()
	_, out, _ := f.do("POST", "/api/export", m{})
	address := out["address"].(string)
	f.secret, f.client.Jar = "", nil
	res, err := http.Get(f.url + address)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := io.ReadAll(res.Body)
	res.Body.Close()
	got := map[string]string{}
	packed, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil || !strings.HasPrefix(res.Header.Get("Content-Disposition"), "attachment") {
		t.Fatal(err, res.Header)
	}
	for _, one := range packed.File {
		file, _ := one.Open()
		text, _ := io.ReadAll(file)
		got[one.Name] = string(text)
	}
	if !maps.Equal(got, want) {
		t.Fatalf("%q", got)
	}
	for _, other := range []string{address, "/api/export/", "/api/export/none"} {
		if status, _, _ := f.do("GET", other, nil); status != 404 {
			t.Fatalf("%s = %d", other, status)
		}
	}
}

func TestAnExportEnds(t *testing.T) {
	f := start(t, map[string]string{"A.md": "a"})
	now := time.Now()
	f.inner.now = func() time.Time { return now }
	for name, one := range map[string]struct {
		end  func()
		want int
	}{
		"signing out": {func() { f.do("DELETE", "/api/session", nil) }, 401},
		"a new key":   {func() { f.key, _ = f.state.NewKey() }, 401},
		"a minute":    {func() { now = now.Add(time.Minute) }, 404},
	} {
		f.signIn()
		_, out, _ := f.do("POST", "/api/export", m{})
		one.end()
		if status, _, _ := f.do("GET", out["address"].(string), nil); status != one.want {
			t.Errorf("after %s the export = %d", name, status)
		}
	}
}
