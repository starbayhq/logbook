package vault

import (
	"math"
	"syscall"
)

// Free is how many bytes of the disk are left. It is without end if the system does not say.
func (v *Vault) Free() float64 {
	var disk syscall.Statfs_t
	if err := syscall.Statfs(v.root.Name(), &disk); err != nil || disk.Blocks == 0 {
		return math.Inf(1)
	}
	return float64(disk.Bavail) * float64(disk.Frsize) // Bsize can be larger, for a folder shared with a virtual machine
}
