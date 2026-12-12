import os
from app.config import IS_PRODUCTION


def main() -> None:
    import uvicorn

    trusted_proxies = os.environ.get("BACKEND_TRUSTED_PROXIES", "127.0.0.1,::1")
    if IS_PRODUCTION and "*" in trusted_proxies:
        raise RuntimeError("Configure the exact trusted proxy IP addresses or subnets")
    uvicorn.run(
        "app.main:app",
        host=os.environ.get("BACKEND_HOST", "127.0.0.1" if IS_PRODUCTION else "0.0.0.0"),
        port=int(os.environ.get("PORT", "8000")),
        proxy_headers=IS_PRODUCTION,
        forwarded_allow_ips=trusted_proxies,
        server_header=False,
        access_log=not IS_PRODUCTION,
    )


if __name__ == "__main__":
    main()
