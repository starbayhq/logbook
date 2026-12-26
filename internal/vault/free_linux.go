package vault

import (
	"math"
	"syscall"
)

func (v *Vault) free() float64 {
	var disk syscall.Statfs_t
	if err := syscall.Statfs(v.root.Name(), &disk); err != nil || disk.Blocks == 0 {
		return math.Inf(1)
	}
	return float64(disk.Bavail) * float64(disk.Frsize) // Bsize can be larger, for a folder shared with a virtual machine
}
