//go:build darwin || freebsd || netbsd

package vault

import (
	"io/fs"
	"syscall"
	"time"
)

// placed is when a file came to where it is now, or changed there.
func placed(info fs.FileInfo) time.Time {
	return time.Unix(info.Sys().(*syscall.Stat_t).Ctimespec.Unix())
}
