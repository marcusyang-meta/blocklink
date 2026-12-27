#!/usr/bin/env bash
# Runs only inside the disposable Fedora guest.
set -euo pipefail
test "$(getenforce)" = Enforcing
test ! -e /var/lib/blocklink-docker
dnf -y -q install moby-engine docker-cli container-selinux jq openssl
systemctl cat docker | grep ExecStart
start_engine() {
  systemctl restart docker || { journalctl -u docker -n 45 --no-pager; exit 1; }
}
start_engine
if ! docker info --format '{{json .SecurityOptions}}' | grep -q selinux; then
  mkdir -p /etc/docker
  test ! -s /etc/docker/daemon.json
  echo '{"selinux-enabled":true}' >/etc/docker/daemon.json
  start_engine
fi
docker info --format '{{json .SecurityOptions}}' | tee security | grep selinux
trap 'echo "Guest failed at $LINENO"; docker ps -a; journalctl -k --no-pager | grep "avc:  denied" | tail -10 || true' ERR
mkdir -p /srv/crafty/servers /srv/stage
stage=/srv/stage
cp kit/blocklink-service-linux-x86_64 "$stage/blocklink-service"
cp crates/blocklink-service/src/managed.Dockerfile "$stage/"
printf '{"url":"http://127.0.0.1:8787","hostId":"%s","agentToken":"%s"}' \
  "$(openssl rand -hex 16)" "$(openssl rand -hex 32)" > "$stage/agent.json"
deploy() { bash crates/blocklink-service/src/managed-docker-install.sh "$stage"; }
deploy
docker exec blocklink-agent id
ls -Zd /var/lib/blocklink-docker
crafty=registry.gitlab.com/crafty-controller/crafty-4:latest
docker pull "$crafty" || docker pull "$crafty"
docker run -d --name crafty -p 127.0.0.1:8443:8443 \
  -v /srv/crafty/servers:/crafty/servers:Z "$crafty"
for i in {1..120}; do
  if curl -kfsS https://127.0.0.1:8443/ -o /dev/null 2>/dev/null; then break; fi
  sleep 2
done
curl -kfSs https://127.0.0.1:8443/ -o /dev/null
echo 'Crafty HTTPS ready'
ls -Zd /srv/crafty/servers
test "$(stat -c %C /srv/crafty/servers)" != "$(stat -c %C /var/lib/blocklink-docker)"
src=/srv/crafty/servers/$(cat /proc/sys/kernel/random/uuid)
mkdir "$src"
manifest=https://piston-meta.mojang.com/mc/game/version_manifest_v2.json
meta=$(curl -fsSL --retry 3 "$manifest" | jq -er '.versions[] | select(.id=="1.21.1") | .url')
curl -fsSL --retry 3 "$meta" | jq -e '.downloads.server' >server.json
curl -fsSL --retry 3 "$(jq -r .url server.json)" -o "$src/server.jar"
echo "$(jq -r .sha1 server.json)  $src/server.jar" | sha1sum -c -
printf 'eula=true\n' >"$src/eula.txt"
printf 'server-ip=127.0.0.1\nserver-port=25565\nmotd=CraftyFedoraTest\n' >"$src/server.properties"
chown -R --reference=/srv/crafty/servers "$src"
game=/crafty/servers/${src##*/}
docker exec -i -w "$game" crafty bash -es <<'GAME'
java_bin=$(find / -name java -type f -path '*/bin/java' 2>/dev/null | while read -r j; do
  if "$j" -version 2>&1 | grep -q 'version "21'; then echo "$j"; break; fi
done)
java_bin=${java_bin:-java}
"$java_bin" -version
mkfifo commands
exec 3<>commands
"$java_bin" -Xmx2G -jar server.jar nogui <&3 >fixture.log 2>&1 &
pid=$!
for n in {1..240}; do
  if grep -q 'Done (' fixture.log; then break; fi
  kill -0 "$pid" || { tail -30 fixture.log; exit 1; }
  sleep 2
done
grep -F 'Done (' fixture.log
printf 'save-all flush\nstop\n' >&3
wait "$pid"
grep 'Stopping server' fixture.log
rm commands
GAME
(cd "$src" && sha256sum world/level.dat server.properties) >before.sha256
mkdir /srv/snapshot
cp -R "$src/." /srv/snapshot/
python3 scripts/crafty_import.py /srv/snapshot --minecraft 1.21.1 --loader vanilla --port 25602 --memory 2048 --apply >result.json
cat result.json
id=$(jq -er .id result.json)
cmp "$src/world/level.dat" "/var/lib/blocklink-docker/instances/$id/game/world/level.dat"
export IMPORT_ID="$id"
python3 - <<'PY'
import os, sys, time, subprocess
sys.path.insert(0, "scripts")
from crafty_import import rpc
ident = os.environ["IMPORT_ID"]
rpc("launch", id=ident, eula=True)
for _ in range(120):
    if subprocess.run(["python3","scripts/slp-ping.py","127.0.0.1","25602"],stderr=subprocess.DEVNULL).returncode == 0:
        break
    time.sleep(2)
else:
    raise SystemExit("Imported instance failed to answer")
rpc("stop", id=ident)
for _ in range(60):
    if not rpc("status")["instances"][0]["running"]:
        break
    time.sleep(2)
else:
    raise SystemExit("Stop failed")
PY
deploy
sleep 4
docker exec blocklink-agent blocklink-service --root /data --request status |
  jq -e --arg id "$id" '.instances[] | select(.instance.instanceId==$id and .installed and (.running|not)) | .instance.name'
(cd "$src" && sha256sum -c "$OLDPWD/before.sha256")
curl -kfSs https://127.0.0.1:8443/ -o /dev/null
test "$(getenforce)" = Enforcing
echo 'Fedora SELinux / Crafty coexistence / snapshot migration / repair passed'
