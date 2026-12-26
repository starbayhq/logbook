//go:build amd64 || arm64

package vault

import "testing"

func TestScanNeedsLittleSpaceInDeepFolders(t *testing.T) {
	const p = "A/B/C/D/E/F/G/h.md"
	v, _ := open(t, map[string]string{p: "one"})
	dir, err := v.root.Open(".")
	if err != nil {
		t.Fatal(err)
	}
	defer dir.Close()
	file := openListed(dir, p)
	if file == nil {
		t.Skip("no openat2 here")
	}
	file.Close()
	notes := make([]Note, 100)
	for i := range notes {
		notes[i].Path = p
	}
	n := testing.AllocsPerRun(3, func() {
		if err := v.Scan(notes, func(_ int, text []byte) {
			if string(text) != "one" {
				t.Error(string(text))
			}
		}); err != nil {
			t.Fatal(err)
		}
	})
	if n > 15*float64(len(notes)) {
		t.Fatalf("%g allocations to scan %d notes", n, len(notes))
	}
}
