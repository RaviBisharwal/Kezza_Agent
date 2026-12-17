"""Checks for the server command. Commands that need the real server are replaced, so nothing is started.

    backend/.venv/bin/python -m pytest deploy/server
"""

import importlib.util
import subprocess
from pathlib import Path
from types import SimpleNamespace

import pytest

HERE = Path(__file__).resolve().parent
OWNER = "postgresql://doadmin:p%40ss%2Fword@db.example.com:25060/defaultdb?sslmode=require"


@pytest.fixture
def kezza(tmp_path, monkeypatch):
    monkeypatch.setenv("KEZZA_ROOT", str(tmp_path))
    spec = importlib.util.spec_from_file_location("kezza_server", HERE / "kezza.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    for folder in (module.ETC, module.SRV / "releases", module.SRV / "venvs", module.BACKUPS, module.CADDY_TEMPLATE.parent):
        folder.mkdir(parents=True)
    module.CADDY_TEMPLATE.write_text((HERE / "Caddyfile").read_text())
    module.calls = []
    module.sql = []
    module.answers = {"SHOW server_version_num": "160011"}
    module.healthy = []

    def psql(_url, database, sql, *, transaction=True):
        module.sql.append((database, sql, transaction))
        return module.answers.get(sql, "")

    monkeypatch.setattr(module, "psql", psql)
    def run(command, **_options):
        module.calls.append(" ".join(map(str, command)))
        if "venv" in command:
            Path(command[-1]).mkdir()

    monkeypatch.setattr(module, "run", run)
    monkeypatch.setattr(module, "run_app", lambda release, *arguments, **_options: module.calls.append(f"{release.name}: {' '.join(arguments)}"))
    monkeypatch.setattr(module, "is_healthy", lambda _seconds: module.healthy.pop(0) if module.healthy else True)
    return module


def configure(kezza, monkeypatch, tmp_path, domain="app.example.com", url=OWNER):
    certificate = tmp_path / "ca.crt"
    certificate.write_text("-----BEGIN CERTIFICATE-----\n")
    lines = iter([domain, str(certificate)])
    monkeypatch.setattr("builtins.input", lambda _prompt="": next(lines))
    monkeypatch.setattr(kezza.getpass, "getpass", lambda _prompt="": url)
    kezza.configure(None)


def add_release(kezza, name, chunk):
    folder = kezza.SRV / "releases" / name
    (folder / "backend/scripts").mkdir(parents=True)
    for path, content in {
        "backend/serve.py": "", "backend/requirements.txt": "a==1\n", "backend/requirements-sheets.txt": "b==1\n",
        "backend/scripts/least_privilege.sql": "CREATE ROLE :\"app_role\";\n",
        "web/index.html": name, f"web/_expo/static/js/{chunk}.js": chunk,
    }.items():
        (folder / path).parent.mkdir(parents=True, exist_ok=True)
        (folder / path).write_text(content)
    return folder


def test_configure_writes_production_settings_that_the_api_accepts(kezza, monkeypatch, tmp_path, capsys):
    configure(kezza, monkeypatch, tmp_path)
    api = kezza.read_env(kezza.BACKEND_ENV)

    assert api["WEB_ALLOWED_ORIGINS"] == api["APP_PUBLIC_URL"] == "https://app.example.com"
    assert api["API_ALLOWED_HOSTS"] == "app.example.com"
    assert api["ALLOW_PUBLIC_AGENT_REGISTRATION"] == "true"
    assert api["DB_USER"] == "kezza_app" and api["DB_SSLMODE"] == "verify-full"
    assert len(api["JWT_SECRET"]) >= 32 and api["JWT_SECRET"] != api["ADMIN_MFA_KEY"]
    # The API's file must not hold the database owner's password or the backup passphrase.
    assert "doadmin" not in kezza.BACKEND_ENV.read_text() and "PASSPHRASE" not in kezza.BACKEND_ENV.read_text()
    assert kezza.read_env(kezza.OWNER_ENV)["MIGRATION_DATABASE_URL"].startswith(
        "postgresql+psycopg://doadmin:p%40ss%2Fword@db.example.com:25060/kezza_db?sslmode=verify-full&sslrootcert=/")
    assert [oct(path.stat().st_mode & 0o777) for path in (kezza.BACKEND_ENV, kezza.OWNER_ENV, kezza.BACKUP_ENV)] == ["0o640", "0o600", "0o600"]
    assert ("defaultdb", "CREATE DATABASE kezza_db", False) in kezza.sql
    assert "app.example.com {" in kezza.CADDYFILE.read_text() and "APP_DOMAIN" not in kezza.CADDYFILE.read_text()

    shown = capsys.readouterr().out
    assert kezza.read_env(kezza.BACKUP_ENV)["KEZZA_BACKUP_PASSPHRASE"] in shown
    assert not any(api[name] in shown for name in ("JWT_SECRET", "ADMIN_MFA_KEY", "DB_PASSWORD"))

    # The real API starts with exactly this file.
    backend = HERE.parents[1] / "backend"
    result = subprocess.run(
        [backend / ".venv/bin/python", "-c", "import app.main; from app.config import IS_PRODUCTION; assert IS_PRODUCTION"],
        cwd=backend, capture_output=True, text=True, env={"PATH": "/usr/bin:/bin", "KEZZA_BACKEND_ENV": str(kezza.BACKEND_ENV), "PYTHONDONTWRITEBYTECODE": "1"},
    )
    assert result.returncode == 0, result.stderr


def test_configure_never_replaces_existing_secrets(kezza, monkeypatch, tmp_path):
    configure(kezza, monkeypatch, tmp_path)
    before = kezza.BACKEND_ENV.read_text()
    with pytest.raises(kezza.Problem, match="already configured"):
        configure(kezza, monkeypatch, tmp_path)
    assert kezza.BACKEND_ENV.read_text() == before


@pytest.mark.parametrize("domain, url, version, message", [
    ("https://app.example.com", OWNER, "160011", "without https"),
    ("app.example.com", "localhost:5432", "160011", "must look like"),
    ("app.example.com", OWNER, "180001", "version 16"),
])
def test_configure_refuses_wrong_answers_and_stays_unconfigured(kezza, monkeypatch, tmp_path, domain, url, version, message):
    kezza.answers["SHOW server_version_num"] = version
    with pytest.raises(kezza.Problem, match=message):
        configure(kezza, monkeypatch, tmp_path, domain, url)
    assert not kezza.BACKEND_ENV.exists()


def test_first_release_updates_the_database_before_it_starts(kezza, monkeypatch, tmp_path):
    configure(kezza, monkeypatch, tmp_path)
    kezza.calls.clear()
    first = add_release(kezza, "r1", "one")
    kezza.release(SimpleNamespace(name="r1"))

    assert kezza.CURRENT.resolve() == first.resolve()
    steps = [next(index for index, call in enumerate(kezza.calls) if text in call)
             for text in ("pip install", "import app.main", "alembic upgrade head", "systemctl restart kezza-api", "kezza-backup.timer")]
    assert steps == sorted(steps)
    role = next(sql for _database, sql, _transaction in kezza.sql if "CREATE ROLE" in sql)
    assert "\\set owner_role 'doadmin'" in role and f"\\set app_password '{kezza.read_env(kezza.BACKEND_ENV)['DB_PASSWORD']}'" in role


def test_next_release_backs_up_first_and_keeps_files_that_open_pages_still_need(kezza, monkeypatch, tmp_path):
    configure(kezza, monkeypatch, tmp_path)
    add_release(kezza, "r1", "one")
    kezza.release(SimpleNamespace(name="r1"))
    kezza.answers["SELECT 1 FROM pg_roles WHERE rolname = 'kezza_app'"] = "1"
    kezza.calls.clear()
    second = add_release(kezza, "r2", "two")
    kezza.release(SimpleNamespace(name="r2"))

    assert "ALTER ROLE" in kezza.sql[-1][1] and not any("CREATE ROLE" in sql for _database, sql, _transaction in kezza.sql[-2:])
    backup = next(index for index, call in enumerate(kezza.calls) if call.startswith("r1: -m app.backup_cli create"))
    assert backup < kezza.calls.index("r2: -m alembic upgrade head")
    assert sorted(path.stem for path in (second / "web/_expo/static/js").iterdir()) == ["one", "two"]
    assert (second / "web/index.html").read_text() == "r2"

    third = add_release(kezza, "r3", "three")
    kezza.release(SimpleNamespace(name="r3"))
    assert sorted(path.stem for path in (third / "web/_expo/static/js").iterdir()) == ["three", "two"]

    kezza.rollback(None)
    assert kezza.CURRENT.resolve() == second.resolve()


def test_a_release_that_does_not_start_is_replaced_by_the_running_one(kezza, monkeypatch, tmp_path):
    configure(kezza, monkeypatch, tmp_path)
    first = add_release(kezza, "r1", "one")
    kezza.release(SimpleNamespace(name="r1"))
    add_release(kezza, "r2", "two")
    kezza.healthy = [False]
    with pytest.raises(kezza.Problem, match="r1 is running again"):
        kezza.release(SimpleNamespace(name="r2"))
    assert kezza.CURRENT.resolve() == first.resolve()
    assert kezza.calls[-1] == "systemctl restart kezza-api"


def test_old_releases_are_removed_but_never_the_ones_in_use(kezza, monkeypatch, tmp_path):
    configure(kezza, monkeypatch, tmp_path)
    for number in range(8):
        add_release(kezza, f"r{number}", f"c{number}")
        kezza.release(SimpleNamespace(name=f"r{number}"))
    left = {path.name for path in (kezza.SRV / "releases").iterdir()}
    assert len(left) == kezza.KEEP_RELEASES and {"r7", "r6"} <= left


def test_a_setting_the_api_refuses_changes_nothing(kezza, monkeypatch, tmp_path):
    configure(kezza, monkeypatch, tmp_path)
    add_release(kezza, "r1", "one")
    kezza.release(SimpleNamespace(name="r1"))
    before = kezza.BACKEND_ENV.read_text()

    def refuse(*_arguments, **_options):
        raise subprocess.CalledProcessError(1, "python")

    with monkeypatch.context() as patch:
        patch.setattr(kezza, "run_app", refuse)
        with pytest.raises(kezza.Problem, match="nothing was changed"):
            kezza.change_settings({"SMS_PROVIDER": "wrong"})
    assert kezza.BACKEND_ENV.read_text() == before and not (kezza.ETC / "trial.env").exists()

    kezza.change_settings({"SMS_PROVIDER": "msg91", "MSG91_AUTH_KEY": "key", "MSG91_TEMPLATE_ID": "template"})
    assert kezza.read_env(kezza.BACKEND_ENV)["SMS_PROVIDER"] == "msg91"
    with pytest.raises(kezza.Problem, match="quote"):
        kezza.change_settings({"MSG91_AUTH_KEY": "it's"})
    with pytest.raises(kezza.Problem, match="Choose one of"):
        kezza.set_option(SimpleNamespace(name="JWT_SECRET"))


@pytest.mark.parametrize("name", ["../etc", "a b", "-x", ""])
def test_release_names_cannot_leave_the_folder(kezza, name):
    with pytest.raises(kezza.Problem, match="not a release name"):
        kezza.release(SimpleNamespace(name=name))


@pytest.mark.parametrize("arguments", [["provision", "--email", "a@example.com", "--super-admin"], ["--help"]])
def test_admin_passes_every_argument_on(kezza, monkeypatch, tmp_path, arguments):
    configure(kezza, monkeypatch, tmp_path)
    add_release(kezza, "r1", "one")
    kezza.release(SimpleNamespace(name="r1"))
    monkeypatch.setattr("sys.argv", ["kezza", "admin", *arguments])
    assert kezza.main() == 0
    assert kezza.calls[-1] == f"r1: -m app.admin_cli {' '.join(arguments)}"


def test_commands_explain_what_is_missing(kezza, monkeypatch, capsys):
    for command, message in ((["status"], "kezza configure"), (["rollback"], "no earlier release"), (["check-backup"], "no backup yet")):
        monkeypatch.setattr("sys.argv", ["kezza", *command])
        assert kezza.main() == 1
        assert message in capsys.readouterr().err
