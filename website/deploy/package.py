"""Builds the deploy zip for asistente.maurocastro.cl.

Layout inside the zip mirrors /home/maurocastro on the server:
  asistente-app/...              (private app code, outside docroot)
  asistente.maurocastro.cl/...   (public docroot, from website/public)

config.php and uploads/ are never packaged, so extracting over the
server keeps the live credentials and user files.

Usage: python website/deploy/package.py [out.zip]
"""
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAP = {
    ROOT / "asistente-app": "asistente-app",
    ROOT / "public": "asistente.maurocastro.cl",
}
SKIP_NAMES = {"config.php"}
SKIP_DIRS = {"uploads", "descargas", "transcripciones-desktop"}  # server-only data


def main() -> None:
    out = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "deploy" / "asistente-deploy.zip")
    count = 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for src, dest in MAP.items():
            for f in sorted(src.rglob("*")):
                rel = f.relative_to(src)
                if f.is_dir() or f.name in SKIP_NAMES or SKIP_DIRS & set(rel.parts):
                    continue
                z.write(f, f"{dest}/{rel.as_posix()}")
                count += 1
    print(f"{out} ({count} files)")


if __name__ == "__main__":
    main()
