#!/usr/bin/env bash
# Disposable GitHub runner only. No public SSH or game port.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
vm=$(mktemp -d)
base=linux/releases/44/Cloud/x86_64/images
image=Fedora-Cloud-Base-Generic-44-1.7.x86_64.qcow2
checksum=Fedora-Cloud-44-1.7-x86_64-CHECKSUM
(
  cd "$vm"
  curl -fsSL --retry 3 "https://dl.fedoraproject.org/pub/fedora/$base/$checksum" -o checksum
  for mirror in https://mirrors.mit.edu/fedora https://dl.fedoraproject.org/pub/fedora; do
    curl -fLsS --max-time 240 "$mirror/$base/$image" -o disk && break
  done
  awk -v name="($image)" '$1=="SHA256" && $2==name {print $4"  disk"}' checksum | sha256sum -c -
  qemu-img resize -f qcow2 disk 28G
  ssh-keygen -q -t ed25519 -N '' -f key
  printf '#cloud-config\nssh_authorized_keys:\n  - %s\nssh_pwauth: false\n' "$(cat key.pub)" > user-data
  cloud-localds seed.img user-data
  accel=(-accel tcg,thread=multi -cpu max)
  if test -c /dev/kvm; then
    sudo setfacl -m "u:$(id -un):rw" /dev/kvm
    accel=(-accel kvm -cpu host)
  fi
  echo "Boot: ${accel[*]}"
  qemu-system-x86_64 "${accel[@]}" -smp 3 -m 6144 -display none -serial file:boot.log \
    -drive file=disk,format=qcow2,if=virtio -drive file=seed.img,format=raw,if=virtio \
    -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:2222-:22 \
    -daemonize -pidfile pid
)
trap 'kill "$(cat "$vm/pid")" || true' EXIT
remote=(ssh -p 2222 -i "$vm/key" -o BatchMode=yes -o ConnectTimeout=5 -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$vm/hosts" fedora@127.0.0.1)
for i in {1..100}; do
  if "${remote[@]}" true 2>/dev/null; then break; fi
  sleep 4
done
"${remote[@]}" 'sudo cloud-init status --wait; cat /etc/fedora-release; getenforce' || { tail -60 "$vm/boot.log"; exit 1; }
tar -cf - kit/blocklink-service-linux-x86_64 scripts/{fedora-guest.sh,crafty_import.py,slp-ping.py} \
  crates/blocklink-service/src/{managed.Dockerfile,managed-docker-install.sh} |
  "${remote[@]}" 'tar -xf - && sudo bash scripts/fedora-guest.sh'
