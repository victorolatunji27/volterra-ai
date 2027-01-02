# Tests for the "Can't reach the VolterraAI API" fix.
#
# The browser gives up after 12 seconds. Before this fix, a wrong database host
# or a slow Supabase key lookup could hold a request for 30-60 seconds, so the
# user saw a network error instead of a real one. These tests use local
# sockets that accept a connection and never answer, which is what a
# misconfigured host looks like from the server's side.
import asyncio
import json
import os
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("ENABLE_SCHEDULER", "false")
os.environ.setdefault("ADMIN_EMAILS", "test@example.com")

import api.deps as deps  # noqa: E402
import db.database as database  # noqa: E402
from api.limiter import limiter  # noqa: E402
from main import app  # noqa: E402

BROWSER_TIMEOUT_S = 12


@pytest.fixture(autouse=True)
def _reset_limiter():
    limiter.reset()
    yield
    limiter.reset()


# ── a TCP server that accepts and then says nothing ──────────────────────────

@pytest.fixture
def silent_port():
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", 0))
    srv.listen(16)
    held, stop = [], threading.Event()

    def accept():
        srv.settimeout(0.2)
        while not stop.is_set():
            try:
                conn, _ = srv.accept()
                held.append(conn)
            except OSError:
                pass

    t = threading.Thread(target=accept, daemon=True)
    t.start()
    yield srv.getsockname()[1]
    stop.set()
    t.join(1)
    for c in held:
        c.close()
    srv.close()


# ── database connect timeout ─────────────────────────────────────────────────

def test_db_timeouts_are_shorter_than_the_browser_timeout():
    assert database.DB_CONNECT_TIMEOUT_S < BROWSER_TIMEOUT_S
    assert database.DB_COMMAND_TIMEOUT_S < BROWSER_TIMEOUT_S
    args = database.CONNECT_ARGS
    assert args["timeout"] == database.DB_CONNECT_TIMEOUT_S
    assert args["command_timeout"] == database.DB_COMMAND_TIMEOUT_S
    assert args["statement_cache_size"] == 0  # still required by the pooler


def test_a_silent_database_host_fails_fast(silent_port):
    url = f"postgresql+asyncpg://u:p@127.0.0.1:{silent_port}/db"
    engine = database.make_engine(url, connect_timeout=2)

    async def go():
        async with engine.connect():
            pass

    start = time.monotonic()
    with pytest.raises(Exception):
        asyncio.run(go())
    elapsed = time.monotonic() - start
    asyncio.run(engine.dispose())
    assert elapsed < 6, f"connect took {elapsed:.1f}s"


# ── Supabase key lookup ──────────────────────────────────────────────────────

class _SlowHandler(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        time.sleep(30)

    def log_message(self, *a):
        pass


@pytest.fixture
def slow_http():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), _SlowHandler)
    srv.daemon_threads = True
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield f"http://127.0.0.1:{srv.server_address[1]}"
    srv.shutdown()
    srv.server_close()


def _fake_es256_token():
    import jwt
    from cryptography.hazmat.primitives.asymmetric import ec

    key = ec.generate_private_key(ec.SECP256R1())
    return jwt.encode({"sub": "x", "aud": "authenticated"}, key, algorithm="ES256", headers={"kid": "k1"})


def test_jwks_lookup_has_a_short_timeout(monkeypatch, slow_http):
    monkeypatch.setattr(deps, "SUPABASE_URL", slow_http)
    monkeypatch.setattr(deps, "_jwks_client", None)
    assert deps.JWKS_TIMEOUT_S < BROWSER_TIMEOUT_S
    assert deps._get_jwks_client().timeout == deps.JWKS_TIMEOUT_S

    monkeypatch.setattr(deps, "JWKS_TIMEOUT_S", 1)
    monkeypatch.setattr(deps, "_jwks_client", None)
    start = time.monotonic()
    with pytest.raises(Exception):
        deps.decode_token(_fake_es256_token())
    assert time.monotonic() - start < 5


def test_a_slow_key_lookup_does_not_freeze_other_requests(monkeypatch):
    """get_current_user must verify the token off the event loop."""
    calls = []

    def slow_decode(token):
        calls.append(token)
        time.sleep(0.6)
        raise deps.jwt.PyJWTError("nope")

    monkeypatch.setattr(deps, "SUPABASE_URL", "https://x.supabase.co")
    monkeypatch.setattr(deps, "decode_token", slow_decode)

    req = MagicMock()
    req.headers = {"Authorization": "Bearer abc"}

    async def go():
        gaps, last = [], time.monotonic()
        auth = asyncio.create_task(deps.get_current_user(req, MagicMock()))
        for _ in range(16):  # ~0.8s of loop activity while auth runs
            await asyncio.sleep(0.05)
            now = time.monotonic()
            gaps.append(now - last)
            last = now
        with pytest.raises(deps.HTTPException):
            await auth
        return max(gaps)

    worst_gap = asyncio.run(go())
    assert calls == ["abc"]
    # A blocking decode freezes the loop for the full 0.6s in one gap.
    assert worst_gap < 0.3, f"event loop stalled for {worst_gap:.2f}s"


# ── /health/ready ────────────────────────────────────────────────────────────

class _Conn:
    def __init__(self, exc=None):
        self.exc = exc
        self.sql = []

    async def __aenter__(self):
        if isinstance(self.exc, ConnectionError):
            raise self.exc
        return self

    async def __aexit__(self, *a):
        return False

    async def execute(self, stmt):
        self.sql.append(str(stmt))
        if self.exc is not None:
            raise self.exc


def _ready(monkeypatch, conn, jwks_ok=True, supabase_url="https://x.supabase.co"):
    import main

    eng = MagicMock()
    eng.connect = MagicMock(return_value=conn)
    eng.dispose = AsyncMock()
    monkeypatch.setattr(main, "engine", eng)
    monkeypatch.setattr(deps, "SUPABASE_URL", supabase_url)
    client = MagicMock()
    if jwks_ok:
        client.get_jwk_set = MagicMock(return_value=MagicMock(keys=[1]))
    else:
        client.get_jwk_set = MagicMock(side_effect=deps.jwt.PyJWKClientConnectionError("boom host.example"))
    monkeypatch.setattr(deps, "_get_jwks_client", lambda: client)
    with TestClient(app, raise_server_exceptions=False) as c:
        return c.get("/health/ready")


def test_ready_ok(monkeypatch):
    conn = _Conn()
    res = _ready(monkeypatch, conn)
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "database": "ok", "profiles_table": "ok", "auth_keys": "ok"}
    assert any("full_name" in s for s in conn.sql)


def test_ready_reports_unreachable_database(monkeypatch):
    res = _ready(monkeypatch, _Conn(ConnectionError("db.secret-host.supabase.co refused")))
    body = res.json()
    assert res.status_code == 503
    assert body["status"] == "error"
    assert body["database"].startswith("error")
    assert "secret-host" not in res.text  # no hostnames or passwords leak


def test_ready_reports_missing_migration(monkeypatch):
    class UndefinedColumnError(Exception):
        pass

    res = _ready(monkeypatch, _Conn(UndefinedColumnError('column "full_name" does not exist')))
    body = res.json()
    assert res.status_code == 503
    assert body["database"] == "ok"
    assert "005" in body["profiles_table"]


def test_ready_reports_bad_supabase_url(monkeypatch):
    res = _ready(monkeypatch, _Conn(), jwks_ok=False)
    body = res.json()
    assert res.status_code == 503
    assert body["auth_keys"].startswith("error")
    assert "SUPABASE_URL" in body["auth_keys"]
    assert "host.example" not in res.text


def test_ready_reports_missing_supabase_url(monkeypatch):
    res = _ready(monkeypatch, _Conn(), supabase_url="")
    assert res.status_code == 503
    assert "not set" in res.json()["auth_keys"]


def test_ready_has_cors_headers_for_the_site(monkeypatch):
    import main

    eng = MagicMock()
    eng.connect = MagicMock(return_value=_Conn())
    eng.dispose = AsyncMock()
    monkeypatch.setattr(main, "engine", eng)
    monkeypatch.setattr(deps, "SUPABASE_URL", "")
    with TestClient(app, raise_server_exceptions=False) as c:
        res = c.get("/health/ready", headers={"Origin": "https://volterraai.net"})
    assert res.headers.get("access-control-allow-origin") == "https://volterraai.net"


def test_plain_health_still_works():
    with TestClient(app, raise_server_exceptions=False) as c:
        res = c.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


# ── frontend: a timeout gets its own message ─────────────────────────────────

def _run_net(expr):
    import shutil
    import subprocess
    from pathlib import Path

    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    url = (Path(__file__).resolve().parents[2] / "frontend" / "lib" / "netErrors.ts").as_uri()
    proc = subprocess.run(
        [node, "--experimental-strip-types", "--input-type=module", "-e",
         f"import * as n from '{url}'; console.log(JSON.stringify({expr}));"],
        capture_output=True, text=True, timeout=30,
    )
    assert proc.returncode == 0, proc.stderr
    return json.loads(proc.stdout.strip().splitlines()[-1])


def test_timeout_errors_are_recognized():
    assert _run_net("n.isTimeoutError(Object.assign(new Error('signal timed out'), {name: 'TimeoutError'}))") is True
    assert _run_net("n.isTimeoutError(new Error('Failed to fetch'))") is False
    assert _run_net("n.isTimeoutError(undefined)") is False


def test_timeout_message_points_at_the_health_check():
    msg = _run_net("n.apiTimeoutMessage('https://api.up.railway.app')")
    assert "too long" in msg
    assert "https://api.up.railway.app/health/ready" in msg
