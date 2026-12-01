"""Deploy the website code to asistente.maurocastro.cl over FTPS.

Uploads the same files as package.py (website/asistente-app and
website/public), never config.php, uploads/, descargas/ or
transcripciones-desktop/. The FTP account must see the server's home
folder (/home/maurocastro): both `asistente-app/` and
`asistente.maurocastro.cl/` have to exist there, and
`asistente-app/config.php` too, or nothing is uploaded.

Each file goes to a temporary name and is then renamed over the old one,
so a request never reads a half-written file. Private code is uploaded
before the public pages that require it.

Environment: FTPS_HOST, FTPS_USER, FTPS_PASSWORD; optional FTPS_ROOT
(folder under the login directory that holds both targets, default: the
login directory itself) and SITE_URL (checked at the end).

Usage: python website/deploy/deploy_site.py [--dry-run]
"""
import os
import ssl
import sys
from ftplib import FTP_TLS, error_perm
from pathlib import Path
from urllib.request import Request, urlopen
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parent))
from package import MAP, SKIP_DIRS, SKIP_NAMES  # noqa: E402

SITE_URL = os.environ.get("SITE_URL", "https://asistente.maurocastro.cl/")


def collect():
    """[(local Path, remote 'top/rel/path')], private app first."""
    out = []
    for src, dest in MAP.items():
        for f in sorted(src.rglob("*")):
            rel = f.relative_to(src)
            if f.is_dir() or f.name in SKIP_NAMES or SKIP_DIRS & set(rel.parts):
                continue
            out.append((f, f"{dest}/{rel.as_posix()}"))
    order = list(MAP.values())
    return sorted(out, key=lambda item: order.index(item[1].split("/", 1)[0]))


def exists(ftp, path):
    try:
        ftp.size(path)
        return True
    except error_perm:
        return False


def ensure_dir(ftp, path, known):
    """Creates missing folders below a top-level target (never the target itself)."""
    parts = path.split("/")
    for i in range(2, len(parts) + 1):
        d = "/".join(parts[:i])
        if d in known:
            continue
        try:
            ftp.mkd(d)
        except error_perm:
            pass  # already there
        known.add(d)


def deploy(ftp, files):
    root = os.environ.get("FTPS_ROOT", "").strip("/")
    if root:
        ftp.cwd(root)
    ftp.voidcmd("TYPE I")
    home = ftp.pwd()
    for top in MAP.values():
        try:
            ftp.cwd(top)
        except error_perm:
            raise RuntimeError(f"La cuenta FTP no ve la carpeta {top}/ (¿raíz distinta de /home/maurocastro?)")
        ftp.cwd(home)
    if not exists(ftp, "asistente-app/config.php"):
        raise RuntimeError("Falta asistente-app/config.php en el servidor: destino equivocado, no se sube nada")

    known = set()
    for local, remote in files:
        parent = remote.rsplit("/", 1)[0]
        if "/" in parent:
            ensure_dir(ftp, parent, known)
        temporary = f"{parent}/.{remote.rsplit('/', 1)[1]}.{uuid4().hex}.part"
        size = local.stat().st_size
        try:
            with local.open("rb") as source:
                ftp.storbinary(f"STOR {temporary}", source, blocksize=256 * 1024)
            if ftp.size(temporary) != size:
                raise RuntimeError(f"Carga incompleta: {remote}")
            ftp.rename(temporary, remote)
        except Exception:
            try:
                ftp.delete(temporary)
            except Exception:
                pass
            raise
        print(f"{remote} ({size} bytes)")


def check_site():
    with urlopen(Request(SITE_URL, method="GET"), timeout=30) as response:
        if response.status != 200:
            raise RuntimeError(f"{SITE_URL} respondió {response.status}")
    print(f"{SITE_URL}: HTTP 200")


def main():
    files = collect()
    if "--dry-run" in sys.argv:
        for _, remote in files:
            print(remote)
        print(f"{len(files)} archivos")
        return
    with FTP_TLS(context=ssl.create_default_context(), timeout=120) as ftp:
        ftp.connect(os.environ["FTPS_HOST"], 21)
        ftp.login(os.environ["FTPS_USER"], os.environ["FTPS_PASSWORD"])
        ftp.prot_p()
        deploy(ftp, files)
    print(f"{len(files)} archivos publicados")
    check_site()


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as error:
        print(f"Deploy cancelado: {error}", file=sys.stderr)
        sys.exit(1)
    except Exception as error:
        # FTP responses can echo account details. Never log the server response.
        print(f"Deploy fallido ({type(error).__name__})", file=sys.stderr)
        sys.exit(1)
