"""One-time release of the signed desktop builds from this workflow."""
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import time
import urllib.request

repo = os.environ["GH_REPO"]
sha = "23bc54e2da3d12d9d92aa6acabefce25917627e4"
version = "0.1.5"
tag = "v" + version
conf = json.loads(Path("desktop/src-tauri/tauri.conf.json").read_text())
assert repo == "marcusyang-meta/blocklink" and conf["version"] == version
updater = conf["plugins"]["updater"]
public = base64.b64decode(updater["pubkey"]).decode().splitlines()[1]
targets = {
    "windows-x86_64": ("Windows-x64", "exe"),
    "linux-x86_64": ("Linux-x64", "AppImage"),
    "darwin-aarch64": ("macOS-Apple-Silicon", "app.tar.gz"),
}
notes = ("Fixes Windows sign-in when Microsoft credentials exceed the vault entry limit. "
         "Includes Microsoft sign-in and local player switching. "
         "Microsoft mode requires a Minecraft Java Edition license. "
         "Complete account sign-in still needs verification with a game owner.")
platforms = {}
assets = []
root = Path("release-files")
for target, (label, ext) in targets.items():
    matches = list((root / ("Blocklink-" + label)).rglob(f"update-{target}.json"))
    assert len(matches) == 1, matches
    folder = matches[0].parent
    item = json.loads((folder / f"update-{target}.json").read_text())
    name = f"Blocklink-update-{label}.{ext}"
    assert (item["file"], item["version"], item["target"]) == (name, version, target)
    payload = folder / name
    signature = folder / (name + ".sig")
    assert payload.stat().st_size > 1000000 and signature.read_text().strip() == item["signature"]
    decoded = root / (target + ".minisig")
    decoded.write_bytes(base64.b64decode(item["signature"]))
    subprocess.run(["minisign", "-Vm", str(payload), "-x", str(decoded), "-P", public], check=True)
    portable = folder / f"Blocklink-{label}.zip"
    checksum = folder / (portable.name + ".sha256")
    assert hashlib.sha256(portable.read_bytes()).hexdigest() == checksum.read_text().split()[0]
    assets.extend([portable, checksum, payload, signature])
    platforms[target] = {"url": f"https://github.com/{repo}/releases/download/{tag}/{name}",
                         "signature": item["signature"]}

feed = {"version": version, "notes": notes, "platforms": platforms}
manifest = root / "latest.json"
manifest.write_text(json.dumps(feed, indent=2) + "\n")
assets.append(manifest)

def gh(*args):
    return subprocess.check_output(["gh", *map(str, args)], text=True).strip()

releases = json.loads(gh("api", f"repos/{repo}/releases?per_page=100"))
previous = next((r for r in releases if r["tag_name"] == tag), None)
if previous is None:
    gh("release", "create", tag, "--draft", "--target", sha, "--title", "Blocklink 0.1.5",
       "--notes", notes, *assets)
elif previous["draft"]:
    assert previous["target_commitish"] == sha
    gh("release", "upload", tag, "--clobber", *assets)
else:
    assert gh("api", f"repos/{repo}/commits/{tag}", "--jq", ".sha") == sha
if not previous or previous["draft"]:
    draft = json.loads(gh("release", "view", tag, "--json", "assets,isDraft"))
    assert draft["isDraft"]
    assert {a["name"]: a["size"] for a in draft["assets"]} == {a.name: a.stat().st_size for a in assets}
    gh("release", "edit", tag, "--draft=false", "--latest")
print("Published", tag, flush=True)
for attempt in range(15):
    try:
        with urllib.request.urlopen(f"https://github.com/{repo}/releases/download/{tag}/latest.json", timeout=30) as response:
            remote = json.load(response)
        assert remote["version"] == version and remote["platforms"] == platforms
        print("GitHub release feed matches all signed packages")
        break
    except Exception as exc:
        print("Feed check pending:", type(exc).__name__, flush=True)
        if attempt == 14:
            raise
        time.sleep(8)

for attempt in range(12):
    try:
        with urllib.request.urlopen(f"https://github.com/{repo}/releases/latest/download/latest.json", timeout=30) as response:
            assert json.load(response) == feed
        with urllib.request.urlopen(f"https://github.com/{repo}/releases/download/{tag}/Blocklink-Windows-x64.zip", timeout=90) as response:
            assert hashlib.sha256(response.read()).hexdigest() == assets[1].read_text().split()[0]
        print("Public Windows download and latest feed verified")
        break
    except Exception as exc:
        print(type(exc).__name__)
        if attempt == 11:
            raise
        time.sleep(10)
