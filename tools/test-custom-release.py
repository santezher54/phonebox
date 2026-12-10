"""Check the release identity and numbering that protect in-place Android updates."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("custom_release", ROOT / "scripts/release-custom.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(release.MANIFEST.read_text())

    def test_real_release_has_valid_identity(self):
        release.validate(self.data)

    def test_invalid_versions_and_codes_are_rejected(self):
        for value in ["0.11", "v0.11.2", "0.11.2-beta", "00.11.2", "-1.0.0"]:
            with self.subTest(version=value), self.assertRaises(ValueError):
                release.version_tuple(value)
        for value in [True, 75, 0, 2100000001, "76"]:
            with self.subTest(code=value), self.assertRaises(ValueError):
                release.validate({**self.data, "versionCode": value})

    def test_different_application_or_missing_certificate_is_rejected(self):
        for change in [{"applicationId": "net.oxog.phonebox.deskpanel"}, {"certificateSha256": ""}]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                release.validate({**self.data, **change})

    def test_preparing_release_keeps_signing_identity_and_increments_code(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "scripts").mkdir()
            (root / "android").mkdir()
            script = root / "scripts/release-custom.py"
            script.write_text((ROOT / "scripts/release-custom.py").read_text())
            manifest = root / "android/custom-release.json"
            manifest.write_text(json.dumps(self.data))
            major, minor, patch = release.version_tuple(self.data["version"])
            next_version = f"{major}.{minor}.{patch + 1}"
            subprocess.run([sys.executable, str(script), next_version], check=True, capture_output=True)
            saved = json.loads(manifest.read_text())
            self.assertEqual(saved, {**self.data, "version": next_version, "versionCode": self.data["versionCode"] + 1})
            before = manifest.read_bytes()
            rejected = subprocess.run([sys.executable, str(script), self.data["version"]], capture_output=True)
            self.assertNotEqual(rejected.returncode, 0)
            self.assertEqual(manifest.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
