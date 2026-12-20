"""Start and monitor this checkout's FastAPI and Expo development processes."""

import argparse
import errno
import ipaddress
import json
import os
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit, urlunsplit
from urllib.request import ProxyHandler, build_opener

from dotenv import dotenv_values


ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"


def available_port(host: str, preferred: int, *, fixed: bool, label: str) -> int:
    if not 1 <= preferred <= 65535:
        raise ValueError(f"{label} port must be between 1 and 65535.")
    for port in range(preferred, min(preferred + (1 if fixed else 21), 65536)):
        addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        try:
            for family, sock_type, protocol, _, address in addresses:
                # On macOS a loopback bind can succeed beside a wildcard listener.
                probe_host = {"0.0.0.0": "127.0.0.1", "::": "::1"}.get(address[0], address[0])
                with socket.socket(family, sock_type, protocol) as probe:
                    probe.settimeout(0.3)
                    if probe.connect_ex((probe_host, *address[1:])) == 0:
                        raise OSError(errno.EADDRINUSE, "Address already in use")
                with socket.socket(family, sock_type, protocol) as listener:
                    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                    listener.bind(address)
                    listener.listen(1)
        except OSError as error:
            if error.errno != errno.EADDRINUSE:
                raise
        else:
            if port != preferred:
                print(f"{label} port {preferred} is in use. Starting this checkout on {port}.", flush=True)
            return port

    raise RuntimeError(f"{label} port {preferred} is unavailable.")


def current_address(configured: str) -> str:
    """Use this computer's current address when the configured one no longer belongs to it.

    Phones reach the API and partner links at this address. The router can give the computer a
    new one, and a VS Code terminal keeps the EXPO_PUBLIC_API_URL that .env had when it opened.
    """
    try:
        address = ipaddress.ip_address(configured)
    except ValueError:
        return configured  # A host name such as localhost resolves by itself.
    family = socket.AF_INET6 if address.version == 6 else socket.AF_INET
    try:
        with socket.socket(family, socket.SOCK_DGRAM) as probe:
            probe.bind((configured, 0))
        return configured
    except OSError:
        pass
    try:
        with socket.socket(family, socket.SOCK_DGRAM) as probe:
            # Connecting a UDP socket sends nothing. It only picks the interface that reaches that network.
            probe.connect((configured, 9))
            current = probe.getsockname()[0]
    except OSError:
        return configured
    if ipaddress.ip_address(current).is_loopback or ipaddress.ip_address(current).is_unspecified:
        return configured
    print(f"{configured} is no longer this computer's address. Using {current}, its current one.", flush=True)
    return current


def wait_for_backend(process: subprocess.Popen, health_url: str) -> None:
    opener = build_opener(ProxyHandler({}))
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError("The backend exited before it was ready. Check its startup logs.")
        try:
            with opener.open(health_url, timeout=1) as response:
                if json.load(response).get("status") == "connected":
                    return
                raise RuntimeError("The API readiness response was unexpected.")
        except HTTPError as error:
            raise RuntimeError(f"The backend failed its database readiness check (HTTP {error.code}).") from None
        except (URLError, TimeoutError):
            time.sleep(0.2)

    raise RuntimeError("The backend did not become ready. Check the database connection and startup logs.")


def stop(process: subprocess.Popen | None) -> None:
    if process is None or process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def start() -> int:
    parser = argparse.ArgumentParser(add_help=False, allow_abbrev=False)
    parser.add_argument("--port", type=int, default=os.getenv("EXPO_PORT") or None)
    args, expo_args = parser.parse_known_args()
    backend_env = Path(os.getenv("KEZZA_BACKEND_ENV") or BACKEND / ".env").expanduser().resolve()
    if not backend_env.is_file():
        raise RuntimeError("Configure the backend environment file as described in backend/README.md.")

    backend_settings = dotenv_values(backend_env)
    public_api = os.environ.get("EXPO_PUBLIC_API_URL") or dotenv_values(ROOT / ".env").get("EXPO_PUBLIC_API_URL")
    api = urlsplit(public_api or "http://localhost:8000/api/v1")
    if api.scheme != "http" or not api.hostname or api.path.rstrip("/") != "/api/v1" or api.query or api.fragment or api.username is not None:
        raise ValueError("Local startup requires an HTTP API URL ending in /api/v1. Use npm run start for a remote API.")

    bind_host = os.environ.get("BACKEND_HOST") or backend_settings.get("BACKEND_HOST") or "0.0.0.0"
    explicit_port = os.environ.get("PORT") or backend_settings.get("PORT")
    backend_port = available_port(bind_host, int(explicit_port or api.port or 8000), fixed=bool(explicit_port), label="API")
    expo_port = available_port("0.0.0.0", args.port if args.port is not None else 8081, fixed=args.port is not None, label="Expo")
    if expo_port == backend_port:
        raise ValueError("Expo and the API need different ports. Choose another Expo port with --port.")

    api_host = current_address(api.hostname)
    host = f"[{api_host}]" if ":" in api_host else api_host
    api_url = urlunsplit(("http", f"{host}:{backend_port}", "/api/v1", "", ""))
    configured_origins = os.environ.get("WEB_ALLOWED_ORIGINS") or backend_settings.get("WEB_ALLOWED_ORIGINS") or ""
    local_origins = [f"http://{web_host}:{expo_port}" for web_host in (host, "localhost", "127.0.0.1", "[::1]")]
    web_origins = ",".join(dict.fromkeys([*configured_origins.split(","), *local_origins])).strip(",")
    # Partner QR codes and links open the app at the address phones on this network use.
    app_url = os.environ.get("APP_PUBLIC_URL") or backend_settings.get("APP_PUBLIC_URL") or local_origins[0]
    health_host = {"0.0.0.0": "127.0.0.1", "::": "::1"}.get(bind_host, bind_host)
    health_host = f"[{health_host}]" if ":" in health_host else health_host
    expo = ROOT / "node_modules" / ".bin" / "expo"
    if not expo.is_file():
        raise RuntimeError("Expo dependencies are missing. Run npm install first.")

    backend = subprocess.Popen(
        ["bash", str(BACKEND / "run.sh")],
        cwd=ROOT,
        env={
            **os.environ,
            "PORT": str(backend_port),
            "BACKEND_HOST": bind_host,
            "KEZZA_BACKEND_ENV": str(backend_env),
            "WEB_ALLOWED_ORIGINS": web_origins,
            "APP_PUBLIC_URL": app_url,
        },
    )
    frontend = None
    try:
        wait_for_backend(backend, f"http://{health_host}:{backend_port}/health/db")
        print(f"API ready at {api_url}", flush=True)
        frontend = subprocess.Popen(
            [str(expo), "start", "--clear", "--port", str(expo_port), *expo_args],
            cwd=ROOT,
            env={**os.environ, "EXPO_PUBLIC_API_URL": api_url, "EXPO_PUBLIC_DEV_API_PORT": str(backend_port)},
        )
        while frontend.poll() is None:
            if backend.poll() is not None:
                raise RuntimeError("The backend stopped. Expo has been stopped to avoid requests to the wrong API.")
            time.sleep(0.2)
        return frontend.returncode
    finally:
        stop(frontend)
        stop(backend)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    try:
        sys.exit(start())
    except KeyboardInterrupt:
        sys.exit(130)
    except (RuntimeError, ValueError, OSError) as error:
        print(f"Kezza startup: {error}", file=sys.stderr)
        sys.exit(1)
