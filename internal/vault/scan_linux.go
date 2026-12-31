//go:build amd64 || arm64

package vault

import (
	"os"
	"runtime"
	"syscall"
	"unsafe"
)

// openListed asks Linux to do the whole walk in open: stay below dir and follow
// no links. An older system may not know openat2. Then open does it as usual.
func openListed(dir *os.File, p string) (*os.File, os.FileInfo) {
	if dir == nil {
		return nil, nil
	}
	const openat2, noSymlinks, beneath = 437, 0x04, 0x08
	name, err := syscall.BytePtrFromString(p)
	if err != nil {
		return nil, nil
	}
	how := [3]uint64{syscall.O_RDONLY | syscall.O_NONBLOCK | syscall.O_NOCTTY | syscall.O_CLOEXEC, 0, noSymlinks | beneath}
	fd, _, failed := syscall.Syscall6(openat2, dir.Fd(), uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(&how)), unsafe.Sizeof(how), 0, 0)
	runtime.KeepAlive(dir)
	if failed != 0 {
		return nil, nil
	}
	file := os.NewFile(fd, p)
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		file.Close() // something else took its place since List
		return nil, nil
	}
	return file, info
}
