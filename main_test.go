package main

import (
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/starbayhq/logbook/internal/server"
)

// said runs a command and returns what it printed, for a program and for a person.
func said(t *testing.T, args ...string) (out, words string, err error) {
	t.Helper()
	files := []**os.File{&os.Stdout, &os.Stderr}
	var texts [2]string
	for i, file := range files {
		temp, bad := os.Create(filepath.Join(t.TempDir(), "said"))
		if bad != nil {
			t.Fatal(bad)
		}
		defer func(before *os.File) { *file = before }(*file)
		*file = temp
		defer temp.Close()
		defer func() {
			temp.Seek(0, io.SeekStart)
			data, _ := io.ReadAll(temp)
			texts[i] = string(data)
			out, words = texts[0], texts[1]
		}()
	}
	return "", "", run(args)
}

func TestANewAgentCanOnlyRead(t *testing.T) {
	dir := t.TempDir()
	for _, one := range []struct {
		args, words string
		readOnly    bool
		only        string
	}{
		{"", "claude can only read all notes. ", true, ""},
		{"--only Projects,Logs", "claude can only read Projects, Logs. ", true, "Projects,Logs"},
		{"--write", "claude can read and change all notes.\n", false, ""},
		{"--write --only Projects", "claude can read and change Projects.\n", false, "Projects"},
	} {
		out, words, err := said(t, append([]string{"agent", "add", "claude", "--state", dir}, strings.Fields(one.args)...)...)
		// The key is alone, for those who hand it on to another program.
		if err != nil || !strings.HasPrefix(out, "logbook_") || len(strings.Fields(out)) != 1 {
			t.Fatal(one.args, out, err)
		}
		if !strings.HasPrefix(words, one.words) || strings.Contains(words, "--write") != one.readOnly {
			t.Errorf("%q says %q", one.args, words)
		}
		state, _ := server.OpenState(dir)
		if all, _ := state.Agents(); len(all) != 1 || all[0].ReadOnly != one.readOnly || strings.Join(all[0].Only, ",") != one.only {
			t.Errorf("%q made %+v", one.args, all)
		}
	}
	if out, _, err := said(t, "agent", "list", "--state", dir); err != nil || !strings.HasPrefix(out, "claude can read and change Projects, since ") {
		t.Fatal(out, err)
	}

	// The old option says what to do now, and changes nothing.
	out, _, err := said(t, "agent", "add", "late", "--state", dir, "--read-only")
	if err == nil || !strings.Contains(err.Error(), "--write") || out != "" {
		t.Fatal(out, err)
	}
	state, _ := server.OpenState(dir)
	if all, _ := state.Agents(); len(all) != 1 {
		t.Fatal(all)
	}
}
