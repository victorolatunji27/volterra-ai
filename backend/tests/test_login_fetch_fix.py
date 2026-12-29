# Tests for the "Failed to fetch" login fix.
#
# The pure TypeScript helpers (frontend/lib/env.ts, frontend/lib/netErrors.ts)
# are executed with node's built-in type stripping, so no frontend test runner
# is needed. Those tests skip when node is missing or too old.
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("ENABLE_SCHEDULER", "false")
os.environ.setdefault("ADMIN_EMAILS", "test@example.com")

from main import DEFAULT_ALLOWED_ORIGINS, app  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
FRONTEND = ROOT / "frontend"
VERCEL_ORIGIN = "https://volterra-ai-phi.vercel.app"


def _read(rel: str) -> str:
    return (FRONTEND / rel).read_text()


# ── node-executed helpers ────────────────────────────────────────────────────

_NODE = shutil.which("node")


def _node_supports_ts() -> bool:
    if not _NODE:
        return False
    out = subprocess.run([_NODE, "--version"], capture_output=True, text=True).stdout
    m = re.match(r"v(\d+)\.(\d+)", out.strip())
    return bool(m) and (int(m[1]), int(m[2])) >= (22, 6)


needs_node = pytest.mark.skipif(not _node_supports_ts(), reason="node >= 22.6 required")


def _run_ts(expr: str):
    """Evaluate a JS expression that can use `env` and `net`; return its JSON."""
    env_url = (FRONTEND / "lib" / "env.ts").as_uri()
    net_url = (FRONTEND / "lib" / "netErrors.ts").as_uri()
    script = (
        f"import * as env from '{env_url}';"
        f"import * as net from '{net_url}';"
        f"console.log(JSON.stringify({expr}));"
    )
    proc = subprocess.run(
        [_NODE, "--experimental-strip-types", "--input-type=module", "-e", script],
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert proc.returncode == 0, proc.stderr
    return json.loads(proc.stdout.strip().splitlines()[-1])


@needs_node
@pytest.mark.parametrize(
    "raw, expected",
    [
        ("https://abc.supabase.co", "https://abc.supabase.co"),
        ("https://abc.supabase.co/", "https://abc.supabase.co"),
        ("https://abc.supabase.co/rest/v1/", "https://abc.supabase.co"),
        ('"https://abc.supabase.co"', "https://abc.supabase.co"),
        ("'https://abc.supabase.co'", "https://abc.supabase.co"),
        ("  https://abc.supabase.co\n", "https://abc.supabase.co"),
        ("abc.supabase.co", "https://abc.supabase.co"),
        ("", None),
        ("ftp://abc.supabase.co", None),
        ("not a url", None),
    ],
)
def test_supabase_url_is_normalized(raw, expected):
    assert _run_ts(f"env.supabaseUrl({json.dumps(raw)}) ?? null") == expected


@needs_node
@pytest.mark.parametrize(
    "raw, expected",
    [
        ("https://api.up.railway.app", "https://api.up.railway.app"),
        ("https://api.up.railway.app/", "https://api.up.railway.app"),
        ("https://api.up.railway.app///", "https://api.up.railway.app"),
        ('"https://api.up.railway.app"', "https://api.up.railway.app"),
        ("api.up.railway.app", "https://api.up.railway.app"),
        ("localhost:8000", "http://localhost:8000"),
        ("http://localhost:8000/", "http://localhost:8000"),
        ("https://example.com/v1/", "https://example.com/v1"),
        ("", "http://localhost:8000"),
        ("not a url", "http://localhost:8000"),
    ],
)
def test_api_base_url_is_normalized(raw, expected):
    assert _run_ts(f"env.apiBaseUrl({json.dumps(raw)})") == expected


@needs_node
def test_api_base_url_unset_uses_fallback():
    assert _run_ts("env.apiBaseUrl(undefined)") == "http://localhost:8000"
    assert _run_ts("env.apiBaseUrl(undefined, 'https://x.test')") == "https://x.test"


@needs_node
@pytest.mark.parametrize(
    "message, expected",
    [
        ("Failed to fetch", True),
        ("NetworkError when attempting to fetch resource.", True),
        ("Load failed", True),
        ("signal timed out", True),
        ("Invalid login credentials", False),
        ("Email not confirmed", False),
        ("", False),
    ],
)
def test_network_error_detection(message, expected):
    assert _run_ts(f"net.isNetworkError(new Error({json.dumps(message)}))") is expected


@needs_node
def test_network_error_detection_handles_non_errors():
    assert _run_ts("net.isNetworkError(undefined)") is False
    assert _run_ts("net.isNetworkError('Failed to fetch')") is True


@needs_node
def test_missing_api_url_on_a_deployed_site_names_the_fix():
    msg = _run_ts("net.apiUnreachableMessage('http://localhost:8000', 'volterra-ai-phi.vercel.app')")
    assert "NEXT_PUBLIC_API_URL" in msg


@needs_node
def test_unreachable_api_message_is_plain_elsewhere():
    for api, host in [
        ("https://api.up.railway.app", "volterraai.net"),
        ("http://localhost:8000", "localhost"),
        ("http://localhost:8000", None),
    ]:
        host_js = "undefined" if host is None else json.dumps(host)
        msg = _run_ts(f"net.apiUnreachableMessage({json.dumps(api)}, {host_js})")
        assert "NEXT_PUBLIC_API_URL" not in msg
        assert "Can't reach" in msg


# ── CORS ─────────────────────────────────────────────────────────────────────

def test_default_cors_origins_cover_every_site_users_open():
    origins = DEFAULT_ALLOWED_ORIGINS.split(",")
    for expected in (
        "https://volterraai.net",
        "https://www.volterraai.net",
        VERCEL_ORIGIN,
        "http://localhost:3000",
    ):
        assert expected in origins


def _preflight(origin: str):
    with TestClient(app, raise_server_exceptions=False) as client:
        return client.options(
            "/api/users/me",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "authorization",
            },
        )


@pytest.mark.skipif("ALLOWED_ORIGINS" in os.environ, reason="ALLOWED_ORIGINS overrides the defaults")
@pytest.mark.parametrize(
    "origin", [VERCEL_ORIGIN, "https://volterraai.net", "https://www.volterraai.net"]
)
def test_preflight_allows_production_origins(origin):
    res = _preflight(origin)
    assert res.status_code == 200
    assert res.headers.get("access-control-allow-origin") == origin


@pytest.mark.skipif("ALLOWED_ORIGINS" in os.environ, reason="ALLOWED_ORIGINS overrides the defaults")
@pytest.mark.parametrize(
    "origin", ["https://evil.example", "http://volterraai.net", "https://volterra-ai-evil.vercel.app"]
)
def test_preflight_rejects_other_origins(origin):
    res = _preflight(origin)
    assert res.headers.get("access-control-allow-origin") is None


# ── frontend wiring (text-level guards) ──────────────────────────────────────

def test_supabase_client_uses_the_normalized_url():
    src = _read("lib/supabase.ts")
    assert "supabaseUrl(rawUrl)" in src
    assert "cleanEnv(rawKey)" in src
    assert "createBrowserClient(url, anonKey)" in src
    # Literal reads so Next can inline the values at build time.
    assert "process.env.NEXT_PUBLIC_SUPABASE_URL" in src
    assert "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY" in src


def test_invalid_supabase_url_raises_instead_of_falling_into_demo_mode():
    src = _read("lib/supabase.ts")
    configured = re.search(r"isSupabaseConfigured = (.+);", src).group(1)
    assert "cleanEnv(rawUrl)" in configured and "url" not in configured.replace("rawUrl", "")
    assert "is not a valid URL" in src


def test_middleware_normalizes_and_fails_closed():
    src = _read("middleware.ts")
    assert "supabaseUrl(rawUrl)" in src
    assert "status: 500" in src
    assert "process.env.NEXT_PUBLIC_SUPABASE_URL" in src


def test_api_layer_uses_normalized_base_url_and_keeps_real_error_behavior():
    src = _read("lib/api.ts")
    assert "apiBaseUrl(process.env.NEXT_PUBLIC_API_URL)" in src
    assert "throw isNetworkError(err) ? unreachable() : err" in src
    assert "if (isSupabaseConfigured) throw new Error(`Request failed (${res.status}).`)" in src
    assert 'TIMEOUT_MS = 12000' in src


def test_failed_writes_tell_the_user_when_supabase_is_configured():
    src = _read("lib/api.ts")
    send = src.split("export async function apiSend", 1)[1].split("\n}\n", 1)[0]
    catch_block = send.split("catch (err) {", 1)[1].split("return false;", 1)[0]
    assert "isSupabaseConfigured" in catch_block
    assert "notifyApiError" in catch_block


def test_auth_page_catches_errors_and_maps_network_failures():
    src = _read("app/auth/page.tsx")
    assert 'from "@/lib/netErrors"' in src
    assert src.count("isNetworkError(err) ? SIGN_IN_UNREACHABLE : err.message") == 2
    submit = src.split("const submit = async () => {", 1)[1].split("const run = async", 1)[0]
    assert "try {" in submit and "await run();" in submit
    assert "setBusy(false)" in submit
    assert "SIGN_IN_UNREACHABLE" in submit


def test_helper_files_have_no_imports_so_node_can_load_them():
    for rel in ("lib/env.ts", "lib/netErrors.ts"):
        assert not re.search(r"^\s*import\s", _read(rel), re.M), rel
