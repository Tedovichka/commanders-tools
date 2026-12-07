#!/bin/sh
# The virtual machine of the staging stand (staging.commanders-online.net), in its container: the stand's lobby with its
# site and its game node, as the VPS and the game node are for the live site. The firewall first, and no machine without
# it.
set -eu
nft -f /vm/firewall.nft
nft list table inet node_guard > /dev/null
rm -f /vm/monitor.sock
# Its processors and memory are in the qemu line below.
# The lobby listens on 5080 in the machine, which the container gives as 5180. Stopping the container powers the machine
# down as its power button would, and waits for it.
qemu() {
	exec taskset -c 20-21 qemu-system-x86_64 -name commanders-staging -machine q35,accel=kvm -cpu host -smp 2 -m 8G \
		-drive file=/vm/disk/staging.qcow2,if=virtio,discard=unmap \
		-drive file=/vm/disk/seed.iso,if=virtio,format=raw,readonly=on \
		-netdev user,id=n0,ipv6=off,hostfwd=tcp::2222-:22,hostfwd=tcp::5180-:5080 -device virtio-net-pci,netdev=n0 \
		-display none -serial file:/vm/serial.log -monitor unix:/vm/monitor.sock,server,nowait
}
qemu &
pid=$!
trap 'echo system_powerdown | socat - UNIX-CONNECT:/vm/monitor.sock > /dev/null 2>&1 || kill $pid' TERM INT
wait $pid || true
wait $pid 2>/dev/null || true
