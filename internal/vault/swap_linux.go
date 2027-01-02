//go:build amd64 || arm64

package vault

import (
	"errors"
	"os"
	"runtime"
	"syscall"
	"unsafe"
)

// exchange lets two names in one folder change places in one step. It is renameat2 with
// RENAME_EXCHANGE, which the syscall package does not have for every processor.
func exchange(dir *os.File, a, b string) error {
	return renameAt(dir, a, b, 2) // RENAME_EXCHANGE
}

// publish refuses even an empty directory that appeared since the last
// look. Both names are single components in the vault's top folder.
func publish(root *os.Root, from, to string) error {
	dir, err := root.Open(".")
	if err != nil {
		return err
	}
	defer dir.Close()
	err = renameAt(dir, from, to, 1) // RENAME_NOREPLACE
	if errors.Is(err, errors.ErrUnsupported) || errors.Is(err, syscall.EINVAL) {
		// As in replace, some network drives cannot do that.
		return root.Rename(from, to)
	}
	return err
}

func renameAt(dir *os.File, a, b string, flags uintptr) error {
	number := uintptr(316)
	if runtime.GOARCH == "arm64" {
		number = 276
	}
	one, err := syscall.BytePtrFromString(a)
	if err != nil {
		return err
	}
	other, err := syscall.BytePtrFromString(b)
	if err != nil {
		return err
	}
	_, _, failed := syscall.Syscall6(number, dir.Fd(), uintptr(unsafe.Pointer(one)), dir.Fd(), uintptr(unsafe.Pointer(other)), flags, 0)
	runtime.KeepAlive(dir)
	if failed != 0 {
		return failed
	}
	return nil
}
