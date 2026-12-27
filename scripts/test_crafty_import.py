import io
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace
import crafty_import as ci


class ImportTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.world = self.root / "My World"
        self.world.mkdir()
        (self.world / "level.dat").write_bytes(b"world")
        (self.world / "session.lock").write_bytes(b"lock")
        self.props = self.root / "server.properties"
        self.props.write_bytes(b"level-name=My World\nserver-port=25565\nserver-ip=0.0.0.0\n"
                               b"enable-rcon=true\nrcon.password=secret\nmotd=Hello\n")

    def scan(self, loader="vanilla"):
        return ci.inventory(self.root, 25602, loader)

    def test_preview_rejects_changes_before_docker(self):
        import json
        args = ["crafty_import.py", str(self.root), "--minecraft=1.21.1", "--loader=vanilla"]
        with patch("sys.argv", args), patch("sys.stdout", new_callable=io.StringIO) as output:
            ci.main()
            preview = json.loads(output.getvalue())
        (self.world / "level.dat").write_bytes(b"new save")
        with patch("sys.argv", args + ["--apply","--expect-digest="+preview["digest"]]), patch.object(ci,"migrate") as migrate:
            with self.assertRaisesRegex(ValueError, "Snapshot changed"):
                ci.main()
            migrate.assert_not_called()

    def test_snapshot(self):
        before = self.props.read_bytes()
        (self.root / "server.jar").touch()
        (self.world / "playerdata").mkdir()
        (self.world / "playerdata/a.dat").write_bytes(b"player")
        world, entries, skipped = self.scan()
        self.assertEqual(skipped, ["server.jar"])
        self.assertEqual(world, "My World")
        out = io.BytesIO()
        ci.archive(out, entries)
        out.seek(0)
        with tarfile.open(fileobj=out) as tar:
            self.assertNotIn("My World/session.lock", tar.getnames())
            self.assertEqual(tar.extractfile("My World/playerdata/a.dat").read(), b"player")
            props = tar.extractfile("server.properties").read()
            for value in (b"127.0.0.1", b"server-port=25602", b"motd=Hello", b"enable-rcon=false"):
                self.assertIn(value, props)
            self.assertNotIn(b"secret", props)
        self.assertEqual(self.props.read_bytes(), before)

    def test_invalid(self):
        for bad in (b"level-name=../outside", b"server-port=25602", b"online-mode=false",
                    b"level-name=mods", b"level-name=a\nlevel-name=b", b"server\\u002dip=x"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                ci.properties(bad, 25602)

    def test_missing_level(self):
        (self.world / "level.dat").unlink()
        with self.assertRaises(ValueError):
            self.scan()

    def test_symlink(self):
        try:
            (self.world / "link").symlink_to(self.props)
        except OSError:
            self.skipTest("symlink permissions")
        with self.assertRaises(ValueError):
            self.scan()

    def test_plugins(self):
        (self.root / "plugins").mkdir()
        with self.assertRaises(ValueError):
            self.scan()

    def test_mods(self):
        (self.root / "mods").mkdir()
        (self.root / "mods/a.jar").write_bytes(b"mod")
        with self.assertRaises(ValueError):
            self.scan()
        self.assertIn("mods/a.jar", self.scan("fabric")[1])

    @patch.object(ci, "docker")
    @patch.object(ci, "rpc")
    def test_collision(self, rpc, docker):
        docker.return_value = b"10001"
        rpc.return_value = {"instances": [{"config": {"port": 25602}}]}
        with self.assertRaises(ValueError):
            ci.migrate(SimpleNamespace(port=25602), {})
        rpc.assert_called_once_with("status")

    @patch.object(ci.socket, "socket")
    @patch.object(ci, "transfer")
    @patch.object(ci, "docker")
    @patch.object(ci, "rpc")
    def test_mod_registration(self, rpc, docker, transfer, sock):
        stage = "/data/crafty.1234567890"
        ident = "9c592e63-f61e-4baa-baf1-464a61e64f68"
        docker.side_effect = lambda *a, **kw: {"id": b"10001", "mktemp": stage.encode()}.get(a[0], b"")
        rpc.side_effect = [{"instances": []}, {"id": ident}, {}, {}]
        args = SimpleNamespace(port=25602, minecraft="1.21.1", loader="fabric",
                               name="Copy", memory=2048, loader_version="0.16.10")
        (self.root / "mods").mkdir()
        (self.root / "mods/demo.jar").write_bytes(b"mock jar")
        entries = self.scan("fabric")[1]
        self.assertEqual(ci.migrate(args, entries), ident)
        transfer.assert_called_once_with(stage, entries)
        self.assertEqual([c.args[0] for c in rpc.call_args_list],
                         ["status", "create", "mod-local", "install"])
        rpc.assert_any_call("mod-local", id=ident, path=stage + "/mods/demo.jar")
        docker.assert_called_with("rm", "-rf", "--", stage)

    @patch.object(ci.socket, "socket")
    @patch.object(ci, "transfer", side_effect=ValueError("checksum mismatch"))
    @patch.object(ci, "docker")
    @patch.object(ci, "rpc")
    def test_transfer_failure_precedes_creation(self, rpc, docker, transfer, sock):
        stage = "/data/crafty.1234567890"
        docker.side_effect = [b"10001", stage.encode(), b""]
        rpc.return_value = {"instances": []}
        with self.assertRaisesRegex(ValueError, "checksum mismatch"):
            ci.migrate(SimpleNamespace(port=25602), self.scan()[1])
        rpc.assert_called_once_with("status")
        docker.assert_called_with("rm", "-rf", "--", stage)


if __name__ == "__main__":
    unittest.main()
