"""Publish a complete set of release installers to the download directory."""

import os
import ssl
import sys
import time
from ftplib import FTP_TLS, error_perm
from pathlib import Path
from urllib.request import Request, urlopen
from uuid import uuid4


INSTALLERS = (
    "meeting-AIsist-Setup.exe",
    "meeting-AIsist-arm64.dmg",
    "meeting-AIsist-x64.dmg",
)
BASE_URL = "https://asistente.maurocastro.cl/descargas/"


def publish(directory):
    files = [directory / name for name in INSTALLERS]
    sizes = {file.name: file.stat().st_size for file in files}
    if not all(sizes.values()):
        raise ValueError("El release contiene un instalador vacío")

    with FTP_TLS(context=ssl.create_default_context(), timeout=120) as ftp:
        ftp.connect(os.environ["FTPS_HOST"], 21)
        ftp.login(os.environ["FTPS_USER"], os.environ["FTPS_PASSWORD"])
        ftp.prot_p()
        # FTP root = docroot (descargas/) or = /home/maurocastro (the site deploy needs that).
        try:
            ftp.cwd("asistente.maurocastro.cl/descargas")
        except error_perm:
            ftp.cwd("descargas")
        ftp.voidcmd("TYPE I")
        pending = {}
        try:
            for file in files:
                temporary = f".{file.name}.{uuid4().hex}.part"
                pending[file.name] = temporary
                with file.open("rb") as source:
                    ftp.storbinary(f"STOR {temporary}", source, blocksize=256 * 1024)
                if ftp.size(temporary) != sizes[file.name]:
                    raise PublishError(f"Carga incompleta: {file.name}")
            for name in INSTALLERS:
                ftp.rename(pending[name], name)
                del pending[name]
        finally:
            for temporary in pending.values():
                try:
                    ftp.delete(temporary)
                except Exception:
                    print(f"No se pudo eliminar {temporary}", file=sys.stderr)

    for name, size in sizes.items():
        verify_public(name, size)


def verify_public(name, size, attempts=6, wait=10):
    """HEAD the public URL until it serves the new size. Right after the rename
    the web server (LiteSpeed cache) can still answer with the old file's size,
    so retry for about a minute, with a cache-busting query."""
    last = ""
    for attempt in range(1, attempts + 1):
        request = Request(f"{BASE_URL}{name}?v={uuid4().hex}", method="HEAD")
        try:
            with urlopen(request, timeout=30) as response:
                got = response.headers.get("Content-Length")
                if response.status == 200 and got == str(size):
                    print(f"{name}: HTTP 200, {size} bytes")
                    return
                last = f"HTTP {response.status}, Content-Length {got} (esperado {size})"
        except OSError as error:
            last = type(error).__name__
        print(f"{name}: intento {attempt}/{attempts}: {last}", file=sys.stderr)
        if attempt < attempts:
            time.sleep(wait)
    raise PublishError(f"Descarga pública no coincide: {name}: {last}")


class PublishError(Exception):
    """Our own failures: the message holds no server response, safe to log."""


if __name__ == "__main__":
    try:
        publish(Path(sys.argv[1]))
    except PublishError as error:
        print(f"Publicación fallida: {error}", file=sys.stderr)
        sys.exit(1)
    except Exception as error:
        # FTP responses can echo account details. Never log the server response.
        print(f"Publicación fallida ({type(error).__name__})", file=sys.stderr)
        sys.exit(1)
