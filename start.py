import os
import stat
import sys
import urllib.request

BINARY = os.path.join(os.getcwd(), "lucid-obs-player")
YTDLP_DIR = os.path.join(os.getcwd(), "bin")
YTDLP_BIN = os.path.join(YTDLP_DIR, "yt-dlp")
YTDLP_URL = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp"


def ensure_executable(path: str) -> None:
    if os.path.exists(path):
        mode = os.stat(path).st_mode
        os.chmod(path, mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def ensure_ytdlp() -> None:
    if os.path.exists(YTDLP_BIN):
        ensure_executable(YTDLP_BIN)
        return
    os.makedirs(YTDLP_DIR, exist_ok=True)
    print("[start.py] Downloading Linux yt-dlp binary...", flush=True)
    try:
        urllib.request.urlretrieve(YTDLP_URL, YTDLP_BIN)
        ensure_executable(YTDLP_BIN)
        print("[start.py] yt-dlp installed.", flush=True)
    except Exception as exc:
        print(f"[start.py] Warning: could not download yt-dlp ({exc}). Trying system PATH.", flush=True)


def main() -> None:
    if not os.path.exists(BINARY):
        print(f"[start.py] Error: missing binary {BINARY}", file=sys.stderr, flush=True)
        sys.exit(1)

    ensure_executable(BINARY)
    ensure_ytdlp()

    os.environ.setdefault("HOST", "0.0.0.0")
    port = os.environ.get("PORT") or os.environ.get("SERVER_PORT") or os.environ.get("APP_PORT") or "5000"
    os.environ["PORT"] = port

    print(
        f"[start.py] Launching lucid-obs-player on {os.environ['HOST']}:{os.environ['PORT']}...",
        flush=True,
    )
    os.execv(BINARY, [BINARY])


if __name__ == "__main__":
    main()
