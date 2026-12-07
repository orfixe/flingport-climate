# SPDX-License-Identifier: BSL-1.0
"""python scripts/pack.py: dist/MMM-FlingportClimate.zip, the file for Settings -> Widgets -> Add from file.
Only what the module needs goes in, with fixed times: the same files always give the same zip."""
import json
import pathlib
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
NAME = "MMM-FlingportClimate"
FILES = [f"{NAME}.js", f"{NAME}.css", "climate-model.js", "package.json", "translations/en.json", "translations/ru.json",
         "README.md", "README.ru.md", "LICENSE"]


def main():
    for f in FILES:
        if f.endswith(".json"):
            json.loads((ROOT / f).read_text("utf-8"))
    out = ROOT / "dist" / f"{NAME}.zip"
    out.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for f in FILES:
            info = zipfile.ZipInfo(f"{NAME}/{f}", (2026, 1, 1, 0, 0, 0))
            info.compress_type, info.create_system, info.external_attr = zipfile.ZIP_DEFLATED, 3, 0o644 << 16
            z.writestr(info, (ROOT / f).read_bytes().replace(b"\r\n", b"\n"))
    print(out.relative_to(ROOT), out.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
