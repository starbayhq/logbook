//go:build !linux && !darwin && !freebsd

package vault

import "math"

func (v *Vault) Free() float64 { return math.Inf(1) }
