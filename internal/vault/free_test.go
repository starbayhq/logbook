//go:build linux || darwin || freebsd

package vault

import (
	"math"
	"testing"
)

func TestTheSystemSaysHowMuchOfTheDiskIsLeft(t *testing.T) {
	v, _ := open(t, nil)
	if free := v.Free(); free <= 0 || math.IsInf(free, 0) {
		t.Fatal(free)
	}
}
