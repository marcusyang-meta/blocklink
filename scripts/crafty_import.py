#!/usr/bin/env python3
"""Copy a trusted, offline Crafty Java server snapshot into a NEW Docker agent instance."""
import argparse
import hashlib
import io
import json
import re
import socket
import subprocess
import sys
import tarfile
import uuid
from pathlib import Path

CONTAINER = "blocklink-agent"
FOLDERS = {"config", "defaultconfigs", "kubejs", "scripts", "datapacks"}
FILES = {"ops.json", "whitelist.json", "banned-ips.json", "banned-players.json",
         "usercache.json", "server-icon.png"}
OVERRIDE = {"server-ip", "server-port", "enable-query", "enable-rcon",
            "rcon.password", "management-server-enabled", "management-server-secret",
            "level-name", "online-mode", "enable-status"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def properties(raw, port):
    keep, values = [], {}
    for line in raw.decode("utf-8-sig").splitlines():
        line = line.strip()
        if not line or line.startswith(("#", "!")):
            continue
        key, sep, value = line.partition("=")
        require(sep and re.fullmatch(r"[\w.-]+", key.strip(), re.ASCII)
                and not line.endswith("\\"), "Unsupported Java properties syntax")
        key = key.strip()
        require(key not in values, "Duplicate property: " + key)
        values[key] = value.strip()
        if key not in OVERRIDE:
            keep.append(line)
    world = values.get("level-name", "world")
    require(re.fullmatch(r"[\w-][\w .-]{0,127}", world) and world.lower() not in
            FOLDERS | {"plugins", "mods", "libraries", "logs", "versions", "backups"},
            "Unsafe or conflicting level-name")
    require(values.get("online-mode", "true").lower() == "true",
            "Offline UUID migration requires a separate player identity plan")
    require(int(values.get("server-port", "25565")) != port, "Choose a different test port")
    keep.extend([f"level-name={world}", f"server-port={port}", "server-ip=127.0.0.1",
                 "online-mode=true", "enable-status=true", "enable-rcon=false",
                 "enable-query=false", "management-server-enabled=false"])
    return world, ("\n".join(keep) + "\n").encode()


def digest(stream):
    h = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        h.update(chunk)
    return h.hexdigest()


def inventory(root, port, loader):
    require(root.is_dir() and not root.is_symlink(), "Expected an extracted server directory")
    props = root / "server.properties"
    require(not props.is_symlink() and props.is_file(), "Missing regular server.properties")
    world, data = properties(props.read_bytes(), port)
    entries = {"server.properties": (data, len(data), hashlib.sha256(data).hexdigest())}

    def visit(path):
        name = path.relative_to(root).as_posix()
        require(not path.is_symlink() and "\\" not in name and name.isprintable(),
                f"Unsafe entry: {name!r}")
        if path.is_dir():
            for child in sorted(path.iterdir()):
                visit(child)
            return
        require(path.is_file() and path.stat().st_nlink == 1, f"Not a private file: {name}")
        if name == world + "/session.lock":
            return
        if name.startswith("mods/"):
            require(path.parent == root / "mods" and name.endswith(".jar") and loader != "vanilla",
                    f"Review unsupported mod entry: {name}")
        with path.open("rb") as f:
            entries[name] = (path, path.stat().st_size, digest(f))

    skipped = []
    for child in sorted(root.iterdir()):
        if child.name in FOLDERS | FILES | {world, "mods"}:
            if child.name in FILES:
                require(child.is_file(), "Expected file: " + child.name)
            else:
                require(child.is_dir(), "Expected directory: " + child.name)
            visit(child)
        elif child.name != "server.properties":
            require(child.name not in {"plugins", world + "_nether", world + "_the_end"},
                    "Plugin servers and split dimensions require manual conversion")
            skipped.append(child.name)
    require(entries.get(world + "/level.dat", (None, 0))[1] > 0, "No nonempty level.dat")
    return world, entries, skipped


def docker(*args, data=None):
    return subprocess.run(["docker", "exec", "-i", CONTAINER, *args],
                          input=data or b"", stdout=subprocess.PIPE, check=True).stdout


def rpc(action, **payload):
    return json.loads(docker("sh", "-ec", """
        payload=$(mktemp /data/request.XXXXXXXXXX)
        trap 'rm -f "$payload"' EXIT
        cat > "$payload"
        blocklink-service --root /data --request "$1" --payload-file "$payload" --wait
        """, "rpc", action,
                             data=json.dumps(payload).encode()))


def archive(out, entries):
    with tarfile.open(fileobj=out, mode="w|") as tar:
        for name, (source, size, _) in entries.items():
            info = tarfile.TarInfo(name)
            info.mode, info.size = 0o600, size
            with (io.BytesIO(source) if isinstance(source, bytes) else source.open("rb")) as f:
                tar.addfile(info, f)


def transfer(stage, entries):
    with subprocess.Popen(["docker", "exec", "-i", CONTAINER, "tar", "--no-same-owner",
                           "-xf", "-", "-C", stage], stdin=subprocess.PIPE) as proc:
        with proc.stdin:
            archive(proc.stdin, entries)
        require(proc.wait() == 0, "Snapshot transfer failed")
    manifest = "".join(f"{item[2]}  {name}\n" for name, item in entries.items())
    docker("sh", "-ec", 'cd "$1" && sha256sum --check --strict --quiet -',
           "verify", stage, data=manifest.encode())


def migrate(args, entries):
    require(docker("id", "-u").strip() == b"10001", "Unexpected agent UID")
    status = rpc("status")
    require(len(status["instances"]) < 30, "Instance limit reached")
    require(all((i.get("config") or {}).get("port") != args.port for i in status["instances"]),
            "Port already assigned to a Blocklink instance")
    with socket.socket() as sock:
        sock.bind(("0.0.0.0", args.port))
    stage = docker("mktemp", "-d", "/data/crafty.XXXXXXXXXX").decode().strip()
    require(re.fullmatch(r"/data/crafty\.[a-zA-Z0-9]{10}", stage), "Invalid staging path")
    try:
        transfer(stage, entries)
        result = rpc("create", name=args.name, server=True, install=False,
                     minecraft=args.minecraft, loader=args.loader, loaderVersion=args.loader_version,
                     memory=args.memory, port=args.port)
        ident = str(uuid.UUID(result["id"]))
        print("New instance (do not launch until import succeeds):", ident, file=sys.stderr)
        game = "/data/instances/" + ident + "/game"
        for name in entries:
            if name.startswith("mods/"):
                rpc("mod-local", id=ident, path=stage + "/" + name)
        for top in sorted({name.split("/")[0] for name in entries} - {"mods"}):
            docker("sh", "-ec", 'mv -Tn -- "$1" "$2" && test ! -e "$1"',
                   "publish", stage + "/" + top, game + "/" + top)
        rpc("install", id=ident)
        checks = "".join(f"{item[2]}  {name}\n" for name, item in entries.items())
        docker("sh", "-ec", 'cd "$1" && sha256sum --check --strict --quiet -',
               "verify", game, data=checks.encode())
        return ident
    finally:
        docker("rm", "-rf", "--", stage)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--minecraft", required=True)
    parser.add_argument("--loader", choices=["vanilla", "fabric", "forge", "neoforge", "quilt"],
                        required=True)
    parser.add_argument("--loader-version")
    parser.add_argument("--name", default="Crafty import")
    parser.add_argument("--memory", type=int, default=4096)
    parser.add_argument("--port", type=int, default=25602)
    parser.add_argument("--expect-digest")
    parser.add_argument("--apply", action="store_true", help="Use only with a trusted offline copy")
    args = parser.parse_args()
    require(1024 <= args.port <= 65535, "Invalid port")
    require(args.loader == "vanilla" or args.loader_version, "Pin the exact loader version")
    world, entries, skipped = inventory(args.snapshot, args.port, args.loader)
    report = dict(world=world, files=len(entries), bytes=sum(v[1] for v in entries.values()),
                  mods=sum(k.startswith("mods/") for k in entries), skipped=skipped,
                  port=args.port, dryRun=not args.apply)
    summary = [args.minecraft, args.loader, args.loader_version, args.name, args.port, args.memory,
               sorted((name, size, sha) for name, (_, size, sha) in entries.items())]
    report["digest"] = hashlib.sha256(json.dumps(summary).encode()).hexdigest()
    if args.expect_digest:
        require(args.expect_digest == report["digest"], "Snapshot changed; preview it again")
    if args.apply:
        report["id"] = migrate(args, entries)
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
