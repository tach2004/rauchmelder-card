"""Build the optional local ZIP. Do not upload it as a Dashboard release asset."""
import argparse
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
NAME = "rauchmelder_backend"
FILES = (
    "__init__.py", "alarm_rules.py", "button.py", "config_flow.py", "const.py", "coordinator.py",
    "manifest.json", "notifications.py", "reservations.py", "storage.py", "strings.json", "translations/de.json",
    "translations/en.json", "websocket_api.py",
)


def package(destination):
    backend = ROOT / "custom_components" / NAME
    version = json.loads((ROOT / "package.json").read_text())["version"]
    if json.loads((backend / "manifest.json").read_text())["version"] != version:
        raise ValueError("Card and backend versions must match")
    if f"VERSION = {json.dumps(version)}" not in (backend / "const.py").read_text():
        raise ValueError("Backend API version label differs from the package")
    if f"relayVersion = '{version}'" not in (ROOT / "src/relay.ts").read_text():
        raise ValueError("Card version label differs from the package")
    with ZipFile(destination, "w") as archive:
        for name in FILES:
            source = backend / name
            if source.is_symlink() or not source.is_file():
                raise ValueError("Invalid backend file")
            file = ZipInfo(f"{NAME}/{name}")
            file.external_attr = 0o100644 << 16
            archive.writestr(file, source.read_bytes(), compress_type=ZIP_DEFLATED)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    package(parser.parse_args().destination)
