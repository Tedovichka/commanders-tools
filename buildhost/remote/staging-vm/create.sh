#!/usr/bin/env bash
# Makes the virtual machine of the staging stand on the build host, once, beside the node's (~/commanders-vm),
# with its image and its firewall:
#   create.sh          from this folder, copied to the build host
# ~/commanders-staging-vm/run gets start.sh, firewall.nft (the node's), user-data and meta-data (the node's, with the
# stand's name), disk/staging.qcow2 (Debian 13 of ~/commanders-vm/image) and disk/seed.iso; the Quadlet
# commanders-staging-vm.container goes to ~/.config/containers/systemd and starts. The machine is then at
# ssh -i ~/.ssh/commanders_vm -p 2223 commanders@127.0.0.1 (known hosts ~/.ssh/known_hosts_staging_vm).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
VM="$HOME/commanders-staging-vm"
RUN="$VM/run"
[ ! -e "$RUN/disk/staging.qcow2" ] || { echo "$RUN/disk/staging.qcow2 is there already" >&2; exit 1; }
mkdir -p "$RUN/disk" "$VM/image"
install -m 755 "$HERE/start.sh" "$RUN/start.sh"
cp "$HOME/commanders-vm/run/firewall.nft" "$RUN/firewall.nft"
sed 's/^hostname: commanders-node$/hostname: commanders-staging/; s/gecos: The administrator of the game node/gecos: The administrator of the staging stand/' \
	"$HOME/commanders-vm/run/user-data" > "$RUN/user-data"
grep -q '^hostname: commanders-staging$' "$RUN/user-data" || { echo "user-data of the node has no hostname line to change" >&2; exit 1; }
printf 'instance-id: commanders-staging-1\nlocal-hostname: commanders-staging\n' > "$RUN/meta-data"
cp "$HOME/commanders-vm/image/debian-13-genericcloud-amd64.qcow2" "$VM/image/"
podman run --rm -v "$RUN:/vm:Z" -v "$VM/image:/img:Z" localhost/commanders-vm:1 sh -ec '
	qemu-img convert -O qcow2 /img/debian-13-genericcloud-amd64.qcow2 /vm/disk/staging.qcow2
	qemu-img resize /vm/disk/staging.qcow2 120G
	cloud-localds /vm/disk/seed.iso /vm/user-data /vm/meta-data'
mkdir -p "$HOME/.config/containers/systemd"
cp "$HERE/commanders-staging-vm.container" "$HOME/.config/containers/systemd/"
systemctl --user daemon-reload
systemctl --user start commanders-staging-vm.service
echo "started; the machine answers ssh on 127.0.0.1:2223 once cloud-init is done"
