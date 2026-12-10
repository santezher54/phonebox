#!/usr/bin/env python3
"""Validate custom release metadata, or prepare the next numbered release."""
import argparse
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "android/custom-release.json"


def version_tuple(value):
    if not isinstance(value, str) or not re.fullmatch(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)", value):
        raise ValueError("Version must have three non-negative numbers, for example 0.11.2")
    return tuple(map(int, value.split(".")))


def validate(data):
    version_tuple(data.get("version"))
    code = data.get("versionCode")
    if type(code) is not int or not 75 < code <= 2100000000:
        raise ValueError("Invalid custom Android versionCode")
    if data.get("applicationId") != "net.oxog.phonebox.deskpanel.custom":
        raise ValueError("The custom application identity must remain unchanged")
    if not re.fullmatch(r"[0-9a-f]{64}", data.get("certificateSha256", "")):
        raise ValueError("Missing permanent signing certificate fingerprint")
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version", nargs="?", help="Prepare a higher version and increment the Android code")
    args = parser.parse_args()
    data = validate(json.loads(MANIFEST.read_text()))
    if args.version:
        if version_tuple(args.version) <= version_tuple(data["version"]):
            parser.error("The next version must be greater than the current version")
        data["version"] = args.version
        data["versionCode"] += 1
        validate(data)
        MANIFEST.write_text(json.dumps(data, indent=2) + "\n")
    print(f'{data["version"]} (Android {data["versionCode"]}) — {data["applicationId"]}')


if __name__ == "__main__":
    main()
