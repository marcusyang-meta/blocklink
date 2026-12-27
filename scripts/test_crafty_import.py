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


if __name__ == "__main__":
    unittest.main()
