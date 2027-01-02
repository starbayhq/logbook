package server

import (
	"context"
	"fmt"
	"maps"
	"math/big"
	"math/rand/v2"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"
	"testing/synctest"
	"time"

	"github.com/starbayhq/logbook/internal/vault"
)

// direct hands a request to the server without a network, so that a test can
// use a clock that does not take the time.
type direct struct{ http.Handler }

func (d direct) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.Body == nil {
		r.Body = http.NoBody
	}
	w := httptest.NewRecorder()
	d.ServeHTTP(w, r)
	return w.Result(), nil
}

// waiters runs a test with a signed-in device and such a clock.
func waiters(t *testing.T, test func(*testing.T, *fixture)) {
	synctest.Test(t, func(t *testing.T) {
		f := prepare(t, map[string]string{"A.md": "one", "Logs/B.md": "two"})
		f.client.Transport, f.url = direct{f.server.Config.Handler}, "http://logbook"
		f.signIn()
		test(t, f)
	})
}

func (f *fixture) tag() string {
	_, _, h := f.do("GET", "/api/notes", nil)
	return h.Get("ETag")
}

type waited struct {
	status int
	tag    string
	after  time.Duration
}

func (f *fixture) wait(tag string) <-chan waited {
	out := make(chan waited, 1)
	from := time.Now()
	go func() {
		status, _, h := f.do("GET", "/api/wait", nil, "If-None-Match", tag)
		out <- waited{status, h.Get("ETag"), time.Since(from)}
	}()
	return out
}

func TestFewerLooksAtVeryManyNotes(t *testing.T) {
	for took, want := range map[time.Duration]time.Duration{0: lookEvery, 40 * time.Millisecond: lookEvery, 400 * time.Millisecond: 12 * time.Second, time.Minute: waitTime} {
		if got := (look{took: took}).next(); got != want {
			t.Errorf("a look that took %v is good for %v, not %v", took, got, want)
		}
	}
}

func TestWaitEndsWithAChange(t *testing.T) {
	waiters(t, func(t *testing.T, f *fixture) {
		tag, base := f.tag(), ""
		if got := <-f.wait(`"old"`); got.status != 204 || got.tag != tag || got.after != 0 {
			t.Fatalf("a list that is old already: %+v", got)
		}
		do := func(path string, body m) func() {
			return func() {
				status, out, _ := f.do("POST", path, body)
				if status != 200 {
					t.Fatalf("%s = %d %v", path, status, out)
				}
				if hash, ok := out["hash"].(string); ok {
					base = hash
				}
			}
		}
		agent := f.agent(Agent{})
		for i, change := range []func(){
			do("/api/save", m{"path": "C.md", "text": "three"}),
			do("/api/move", m{"from": "C.md", "to": "D.md"}),
			func() { do("/api/trash", m{"path": "D.md", "base": base})() },
			do("/api/restore", m{"from": "trash/D.md", "to": "D.md"}),
			func() { agent.do("write", m{"path": "E.md", "text": "four"}) },
		} {
			tag := f.tag()
			a, b := f.wait(tag), f.wait("W/"+tag)
			time.Sleep(time.Second)
			synctest.Wait()
			change()
			for _, one := range []waited{<-a, <-b} {
				if one.status != 204 || one.after != time.Second || one.tag != f.tag() || one.tag == tag {
					t.Errorf("change %d: %+v", i, one)
				}
			}
		}
	})
}

func TestWaitSeesOtherPrograms(t *testing.T) {
	waiters(t, func(t *testing.T, f *fixture) {
		waits := f.wait(f.tag())
		time.Sleep(4 * time.Second)
		if err := os.WriteFile(filepath.Join(f.dir, "A.md"), []byte("from an editor"), 0o644); err != nil {
			t.Fatal(err)
		}
		if got := <-waits; got.status != 204 || got.after != 6*time.Second {
			t.Fatalf("%+v", got)
		}
	})
}

func TestUnchangedList(t *testing.T) {
	f := prepare(t, map[string]string{"A.md": "one"})
	for _, change := range []func() error{
		func() error { return os.Mkdir(filepath.Join(f.dir, "Empty"), 0o700) },
		func() error { return os.WriteFile(filepath.Join(f.dir, "map.png"), nil, 0o600) },
		func() error { return os.WriteFile(filepath.Join(f.dir, "bad.md"), []byte{0xff}, 0o600) },
	} {
		before, err := f.inner.look(true)
		if err != nil {
			t.Fatal(err)
		}
		if same, err := f.inner.look(true); err != nil || same.name != before.name || same.mark != before.mark {
			t.Fatal("the same list got another name", err)
		}
		if err := change(); err != nil {
			t.Fatal(err)
		}
		if next, err := f.inner.look(true); err != nil || next.mark == before.mark || next.name == before.name {
			t.Fatal("a change outside the notes was missed", err)
		}
	}
}

func TestWaitEndsWithTheSession(t *testing.T) {
	waiters(t, func(t *testing.T, f *fixture) {
		waits := f.wait(f.tag())
		time.Sleep(time.Second)
		if status, _, _ := f.do("DELETE", "/api/session", nil); status != 204 {
			t.Fatal(status)
		}
		if got := <-waits; got.status != 401 || got.after > lookEvery {
			t.Fatalf("%+v", got)
		}
		if got := <-f.wait(`"any"`); got.status != 401 {
			t.Fatalf("without a session: %+v", got)
		}
	})
}

func TestWaitHasALimit(t *testing.T) {
	waiters(t, func(t *testing.T, f *fixture) {
		tag := f.tag()
		var all []<-chan waited
		for range maxWaiting {
			all = append(all, f.wait(tag))
		}
		synctest.Wait()
		if got := <-f.wait(tag); got.status != 429 || got.after != 0 {
			t.Fatalf("one too many: %+v", got)
		}
		for _, one := range all { // nothing changes
			if got := <-one; got.status != 304 || got.after != waitTime {
				t.Fatalf("%+v", got)
			}
		}
		if got := <-f.wait(tag); got.status != 304 {
			t.Fatalf("after the others left: %+v", got)
		}
	})
}

func TestADeviceGetsOnlyWhatChanged(t *testing.T) {
	f := start(t, map[string]string{"A.md": "one", "B.md": "two", "C.md": "three"})
	f.signIn()
	_, list, _ := f.do("GET", "/api/notes", nil)
	f.do("POST", "/api/save", m{"path": "D.md", "text": "four"})
	os.Remove(filepath.Join(f.dir, "B.md"))
	_, list, _ = f.do("GET", "/api/notes", nil, "X-Logbook-List", list["name"].(string))
	if notes := list["notes"].([]any); len(notes) != 1 || notes[0].(m)["path"] != "D.md" || fmt.Sprint(list["gone"]) != "[B.md]" {
		t.Errorf("after a change: %v", list)
	}
	_, list, _ = f.do("GET", "/api/notes", nil, "X-Logbook-List", "from before the server started1")
	if len(list["notes"].([]any)) != 3 || list["gone"] != nil {
		t.Errorf("with a name that the server does not know: %v", list)
	}

	// Some devices ask often and others seldom, and each puts its list together from what it hears.
	var w waiting
	devices := make([]struct {
		name  string
		notes map[string]vault.Note
	}, 6)
	notes, changes, whole := map[string]vault.Note{}, 0, 0
	for turn := range 100 {
		for range rand.IntN(maxNews / 16) {
			changes++
			p := fmt.Sprint(changes)
			for old := range notes {
				if rand.IntN(2) > 0 {
					p = old
				}
				break
			}
			if _, there := notes[p]; there && rand.IntN(2) > 0 {
				delete(notes, p)
			} else {
				notes[p] = vault.Note{Path: p, Hash: fmt.Sprintf("%08x", changes)}
			}
		}
		now := look{}
		for _, p := range slices.Sorted(maps.Keys(notes)) {
			now.notes = append(now.notes, notes[p])
		}
		w.add(&now, "Logs")
		var sum uint64
		var full vault.NoteSummary
		for _, n := range now.notes {
			first, _ := strconv.ParseUint(n.Hash, 16, 64)
			sum += first
			full.Update(n, false)
		}
		if now.summary.Sum != sum || now.mark != full.Fingerprint("Logs", nil, nil) {
			t.Fatalf("turn %d: summary differs from the full list", turn)
		}
		for i := range devices {
			d := &devices[i]
			if turn%(1<<i) > 0 {
				continue
			}
			some, gone, known := w.since(d.name, now)
			if !known {
				whole++
				d.notes, some = map[string]vault.Note{}, now.notes
			}
			for _, one := range some {
				d.notes[one.Path] = one
			}
			for _, p := range gone {
				delete(d.notes, p)
			}
			if d.name = now.name; !maps.Equal(d.notes, notes) {
				t.Fatalf("turn %d: what a device has is not the list", turn)
			}
		}
	}
	if whole < 2*len(devices) || whole > 3*len(devices) { // the first, and when it was too much to remember
		t.Errorf("%d changes, and the whole list was sent %d times", changes, whole)
	}
}

// A save says what it does to the tag, so that a device knows its own.
func TestStepOfASave(t *testing.T) {
	f := start(t, map[string]string{"Map.pdf": "one"}) // also the first note in a folder of files
	f.signIn()
	id := len(f.tag()) - 33 // the part before the step, which stays
	stepped := func(tag, step string) string {
		var old, by big.Int
		old.SetString(tag[id:len(tag)-1], 16)
		by.SetString(step, 16)
		return fmt.Sprintf(`%s%032x"`, tag[:id], old.Xor(&old, &by))
	}
	base := ""
	for _, text := range []string{"new", "changed"} {
		before := f.tag()
		_, saved, _ := f.do("POST", "/api/save", m{"path": "B.md", "base": base, "text": text})
		base = saved["hash"].(string)
		if got := stepped(before, saved["step"].(string)); got != f.tag() {
			t.Errorf("%s: %s, not %s", text, got, f.tag())
		}
	}
	if _, saved, _ := f.do("POST", "/api/save", m{"path": "B.md", "base": base, "text": "changed"}); saved["step"] != nil {
		t.Error("nothing changed, but there is a step")
	}
}

// As main does it: what waits ends when the server is told to stop.
func TestWaitEndsWhenTheServerStops(t *testing.T) {
	f := prepare(t, nil)
	ctx, stop := context.WithCancel(context.Background())
	f.server.Config.BaseContext = func(net.Listener) context.Context { return ctx }
	f.server.Start()
	f.url = f.server.URL
	f.signIn()
	waits := f.wait(f.tag())
	wait(t, "the open window", func() bool { return f.inner.waiting.windows.Load() == 1 })
	stop()
	last, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := f.server.Config.Shutdown(last); err != nil {
		t.Fatal(err)
	}
	if got := <-waits; got.status != 304 {
		t.Fatalf("%+v", got)
	}
}
