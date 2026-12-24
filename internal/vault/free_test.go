//go:build linux || darwin || freebsd

package vault

import (
	"math"
	"testing"
)

func TestTheSystemSaysHowMuchOfTheDiskIsLeft(t *testing.T) {
	v, err := Open(t.TempDir(), "Logs")
	if err != nil {
		t.Fatal(err)
	}
	defer v.Close()
	if free := v.Free(); free <= 0 || math.IsInf(free, 0) {
		t.Fatal(free)
	}
}
