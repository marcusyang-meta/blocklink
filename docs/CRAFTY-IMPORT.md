# Import a Crafty Java server into the Docker agent

Use Python 3.9+ on the Linux Docker host. The agent must already be running as
`blocklink-agent`. This tool uses the container's local administration interface.
It never needs your SSH password, the Docker socket inside the container, the
Crafty database, or an API token.

1. Record the Minecraft version, exact loader version, active world, memory,
   player authentication mode and game port from Crafty. Stop the selected game
   cleanly. Make a complete backup and extract a private, read-only copy outside
   the Blocklink data directory. Keep that backup through cutover. Do not use a
   live server directory. Keep the source server stopped for final migration.
2. Point the tool at the **directory containing server.properties**, not the
   Crafty root. Review the dry run and skipped names. The example versions and
   path below are illustrative. Mod jars, scripts and datapacks execute code.
   Only use a trusted snapshot. Do not let others edit it while importing.
3. Use the same options with `--apply` once the inventory matches. A fresh
   instance is created on each run. Keep other operators from launching or
   editing it during import.

```sh
python3 scripts/crafty_import.py /srv/backups/extracted-server \
  --minecraft 1.21.1 --loader fabric --loader-version 0.16.10 --port 25602

python3 scripts/crafty_import.py /srv/backups/extracted-server \
  --minecraft 1.21.1 --loader fabric --loader-version 0.16.10 --port 25602 --apply
```

For vanilla, use `--loader vanilla` and omit the loader version. Other supported
loader names are forge, neoforge and quilt. The operator supplies versions.
The importer cannot infer compatibility. Offline-mode UUID conversion, plugin
servers and split dimensions are unsupported. Keep independent backups of any
extra mod data outside the selected paths. Review configs for secrets and
additional ports before enabling sharing or starting mods.

The importer stages files inside the agent as UID 10001. It checks SHA-256
before creating an instance and again after installation. It imports the
active world (including playerdata, dimensions and datapacks), config,
defaultconfigs, scripts, kubejs, datapacks, access lists, user cache and icon.
Each direct mods/*.jar goes through Blocklink's local mod registry. Runtime
jars, launch scripts outside those directories, logs, session.lock and EULA
acceptance are excluded. Empty directories are not preserved. Properties are
rewritten for loopback testing with query, management and RCON disabled.
No automatic launch or port forwarding occurs.

## Verify and recover

On Fedora, check `getenforce`, `docker info --format '{{json .SecurityOptions}}'`
and `sudo ls -Zd /var/lib/blocklink-docker`. Verify SELinux is enforcing and
the agent has access to its dedicated private label. Never relabel Crafty data.
The transfer uses docker exec and requires no bind mount of the backup.

Confirm the new ID in the desktop app. Start it only after reviewing the EULA.
Run `python3 scripts/slp-ping.py 127.0.0.1 25602` on the host. Review logs and
test with a matching authenticated client over an SSH tunnel. Check inventory,
spawn, dimensions, operator access and mod state. Stop it and back it up.
A change to the game port alone leaves server-ip on loopback. Plan the bind
address, firewall and final port separately before any public cutover.

If import fails after creation, the new ID is printed to stderr. Keep that
instance stopped. Inspect it and remove only that failed copy via Blocklink
before retrying. The tool never deletes existing instances. To roll back
before cutover, stop the copy and resume Crafty. After cutover, preserve any
new player progress separately before reverting.

CI phase `full` uses a stopped vanilla world in Crafty directory layout on
Ubuntu. It does not run Crafty itself or validate SELinux on Fedora.
