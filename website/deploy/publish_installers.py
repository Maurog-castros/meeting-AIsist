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
UPLOAD_ATTEMPTS = 3


def connect():
    ftp = FTP_TLS(context=ssl.create_default_context(), timeout=120)
    ftp.connect(os.environ["FTPS_HOST"], 21)
    ftp.login(os.environ["FTPS_USER"], os.environ["FTPS_PASSWORD"])
    ftp.prot_p()
    # FTP root = docroot (descargas/) or = /home/maurocastro (the site deploy needs that).
    try:
        ftp.cwd("asistente.maurocastro.cl/descargas")
    except error_perm:
        ftp.cwd("descargas")
    ftp.voidcmd("TYPE I")
    return ftp


def close(ftp):
    try:
        ftp.quit()
    except Exception:
        try:
            ftp.close()
        except Exception:
            pass


def is_temporary(name):
    name = name.rsplit("/", 1)[-1]
    return name.startswith(".meeting-AIsist-") and name.endswith(".part")


def listing(ftp):
    """-> {name: size} of the directory, hidden files included."""
    out = {}
    try:
        for name, facts in ftp.mlsd(facts=["size", "type"]):
            if facts.get("type") == "file":
                out[name] = int(facts.get("size") or 0)
        return out
    except error_perm:
        pass
    for name in ftp.nlst():
        out[name.rsplit("/", 1)[-1]] = 0
    return out


def remove_stale(ftp):
    """Deletes .part files left by earlier failed runs: a dropped connection
    cannot clean up after itself, and they eat the hosting disk quota."""
    files = listing(ftp)
    mine = {n: s for n, s in files.items() if n in INSTALLERS or is_temporary(n)}
    print("En el hosting: " + ", ".join(f"{n} {s // 1048576} MB" for n, s in sorted(mine.items())))
    removed = 0
    for name in files:
        if is_temporary(name):
            try:
                ftp.delete(name)
                removed += 1
            except Exception:
                print("No se pudo eliminar un temporal anterior", file=sys.stderr)
    print(f"Temporales anteriores eliminados: {removed}")


def upload(file, size):
    """Uploads one file to a temporary name, on a fresh connection per attempt.
    -> the temporary name, already verified by size."""
    last = None
    for attempt in range(1, UPLOAD_ATTEMPTS + 1):
        temporary = f".{file.name}.{uuid4().hex}.part"
        ftp = None
        try:
            ftp = connect()
            if attempt > 1:
                # Likely out of disk quota: drop the old copy of this file
                # (it is briefly unavailable) to make room for the new one.
                try:
                    ftp.delete(file.name)
                    print(f"{file.name}: versión anterior eliminada para liberar espacio")
                except Exception:
                    pass
            with file.open("rb") as source:
                ftp.storbinary(f"STOR {temporary}", source, blocksize=256 * 1024)
            if ftp.size(temporary) != size:
                raise PublishError(f"Carga incompleta: {file.name}")
            close(ftp)
            print(f"{file.name}: subido ({size} bytes)")
            return temporary
        except Exception as error:
            last = error
            print(f"{file.name}: intento de carga {attempt}/{UPLOAD_ATTEMPTS} falló ({type(error).__name__})", file=sys.stderr)
            if ftp is not None:
                close(ftp)
            cleanup([temporary])
            if attempt < UPLOAD_ATTEMPTS:
                time.sleep(15)
    raise last


def cleanup(temporaries):
    if not temporaries:
        return
    try:
        ftp = connect()
    except Exception:
        print("No se pudo reconectar para limpiar temporales", file=sys.stderr)
        return
    try:
        for temporary in temporaries:
            try:
                ftp.delete(temporary)
            except Exception:
                pass
    finally:
        close(ftp)


def publish(directory):
    files = [directory / name for name in INSTALLERS]
    sizes = {file.name: file.stat().st_size for file in files}
    if not all(sizes.values()):
        raise ValueError("El release contiene un instalador vacío")

    ftp = connect()
    try:
        remove_stale(ftp)
    finally:
        close(ftp)

    # Each file replaces the public one as soon as it is uploaded, so the
    # hosting never holds more than one extra copy (disk quota).
    for file in files:
        temporary = upload(file, sizes[file.name])
        try:
            ftp = connect()
            try:
                ftp.rename(temporary, file.name)
            finally:
                close(ftp)
        except Exception:
            cleanup([temporary])
            raise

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
