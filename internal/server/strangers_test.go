package server

import (
	"os"
	"path/filepath"
	"runtime/pprof"
	"sync"
	"syscall"
	"testing"
	"time"
)

// held locks the state as another program does, until the test or the returned function ends it.
func (f *fixture) held() (free func()) {
	f.t.Helper()
	lock, err := os.OpenFile(filepath.Join(f.state.dir, "lock"), os.O_RDWR, 0)
	if err != nil {
		f.t.Fatal(err)
	}
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX); err != nil {
		f.t.Fatal(err)
	}
	free = sync.OnceFunc(func() { lock.Close() })
	f.t.Cleanup(free)
	return free
}

// Whoever has no key could otherwise hold up everybody who has one.
func TestAStrangerNeverWaitsForTheLock(t *testing.T) {
	f := start(t, nil)
	free := f.held()
	f.client.Timeout = 5 * time.Second
	for _, one := range []struct {
		method, path string
		body         any
		want         int
	}{
		{"POST", "/api/session", m{"key": "wrong"}, 403},
		{"POST", "/api/session/passkey", m{"ID": []byte("unknown")}, 403},
		{"DELETE", "/api/session", nil, 204},
	} {
		if status, out, _ := f.do(one.method, one.path, one.body, "Authorization", "Bearer wrong"); status != one.want {
			t.Errorf("%s %s = %d %v", one.method, one.path, status, out)
		}
	}
	free()
	f.signIn()
	if status, _, _ := f.do("DELETE", "/api/session", nil); status != 204 {
		t.Fatal(status)
	}
	if status, _, _ := f.do("GET", "/api/notes", nil); status != 401 {
		t.Fatal("the session goes on after signing out:", status)
	}
}

// The system stops the server if it has too many threads.
func TestWaitingForTheLockTakesNoThreads(t *testing.T) {
	f := start(t, nil)
	free, threads := f.held(), pprof.Lookup("threadcreate").Count()
	var done sync.WaitGroup
	for range 200 {
		done.Go(func() { f.state.update(func(*stateFile) error { return nil }) })
	}
	time.Sleep(300 * time.Millisecond)
	if more := pprof.Lookup("threadcreate").Count() - threads; more > 50 {
		t.Errorf("%d more threads", more)
	}
	free()
	done.Wait()
}
