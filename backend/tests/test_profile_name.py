# Tests for the display-name feature and the API-error fixes that shipped with it:
# no hard-coded identity on real deployments, name at sign-up and in Settings,
# additive CORS origins, and CORS headers on 500 responses.
import json
import os
import re
import shutil
import subprocess
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("ENABLE_SCHEDULER", "false")
os.environ.setdefault("ADMIN_EMAILS", "test@example.com")

from api.deps import _create_profile, get_current_user  # noqa: E402
from api.limiter import limiter  # noqa: E402
from api.schemas import FULL_NAME_MAX, normalize_full_name  # noqa: E402
from db.database import get_db  # noqa: E402
from main import app  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
MIGRATION = BACKEND / "db" / "migrations" / "004_user_full_name.sql"


def _read(rel: str) -> str:
    return (FRONTEND / rel).read_text()


@pytest.fixture(autouse=True)
def _reset_limiter():
    limiter.reset()
    yield
    limiter.reset()


def _fake_user(full_name=None) -> MagicMock:
    user = MagicMock()
    user.id = uuid.uuid4()
    user.email = "ada@example.com"
    user.tier = "free"
    user.full_name = full_name
    user.avatar_path = None
    user.strategy_tags = []
    user.created_at = datetime.now(tz=timezone.utc)
    return user


@pytest.fixture
def client():
    db = MagicMock()
    db.flush = AsyncMock()
    db.refresh = AsyncMock()
    user = _fake_user()
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = lambda: db
    with TestClient(app, raise_server_exceptions=False) as c:
        c.user, c.db = user, db
        yield c
    app.dependency_overrides.clear()


# ── name normalization ───────────────────────────────────────────────────────

@pytest.mark.parametrize(
    "raw, expected",
    [
        ("Ada Lovelace", "Ada Lovelace"),
        ("  Ada   Lovelace  ", "Ada Lovelace"),
        ("Ada\nLovelace", "Ada Lovelace"),
        ("Ada\x00\x07Lovelace", "Ada Lovelace"),
        ("Victor Olatunji", "Victor Olatunji"),
        ("Zoë Åström", "Zoë Åström"),
        ("x" * 200, "x" * FULL_NAME_MAX),
        ("", None),
        ("   ", None),
        ("\n\t", None),
        (None, None),
        (123, None),
        (["Ada"], None),
    ],
)
def test_normalize_full_name(raw, expected):
    assert normalize_full_name(raw) == expected


# ── PATCH /api/users/me ──────────────────────────────────────────────────────

def test_patch_me_sets_the_name(client):
    res = client.patch("/api/users/me", json={"full_name": "  Ada   Lovelace "})
    assert res.status_code == 200
    assert res.json()["full_name"] == "Ada Lovelace"
    assert client.user.full_name == "Ada Lovelace"
    client.db.flush.assert_awaited_once()
    client.db.refresh.assert_awaited_once()


@pytest.mark.parametrize("body", [{"full_name": ""}, {"full_name": "   "}, {"full_name": "\n"}, {}])
def test_patch_me_rejects_blank_or_missing_name(client, body):
    assert client.patch("/api/users/me", json=body).status_code == 422
    client.db.flush.assert_not_awaited()


def test_patch_me_rejects_oversized_names(client):
    assert client.patch("/api/users/me", json={"full_name": "x" * 201}).status_code == 422


def test_patch_me_truncates_long_but_accepted_names(client):
    res = client.patch("/api/users/me", json={"full_name": "x" * 120})
    assert res.status_code == 200
    assert len(res.json()["full_name"]) == FULL_NAME_MAX


def test_patch_me_cannot_change_tier_or_email(client):
    for field in ("tier", "email", "id"):
        res = client.patch("/api/users/me", json={"full_name": "Ada", field: "pro"})
        assert res.status_code == 422, field
    assert client.user.tier == "free"
    assert client.user.email == "ada@example.com"


def test_patch_me_requires_auth():
    app.dependency_overrides.clear()
    with TestClient(app, raise_server_exceptions=False) as c:
        assert c.patch("/api/users/me", json={"full_name": "Ada"}).status_code == 401


def test_patch_me_is_rate_limited(client):
    codes = [client.patch("/api/users/me", json={"full_name": "Ada"}).status_code for _ in range(12)]
    assert codes[:10] == [200] * 10
    assert 429 in codes[10:]


def test_get_me_returns_full_name(client):
    client.user.full_name = "Ada Lovelace"
    assert client.get("/api/users/me").json()["full_name"] == "Ada Lovelace"


def test_get_me_full_name_is_null_when_unset(client):
    assert client.get("/api/users/me").json()["full_name"] is None


# ── profile self-heal reads the name from the JWT ────────────────────────────

def _heal(payload):
    db = MagicMock()
    db.add = MagicMock()
    db.flush = AsyncMock()
    db.refresh = AsyncMock()
    import asyncio

    profile = asyncio.run(_create_profile(db, uuid.uuid4(), payload))
    return profile


def test_self_heal_uses_metadata_name():
    p = _heal({"email": "a@b.co", "user_metadata": {"full_name": "  Ada   Lovelace "}})
    assert p.full_name == "Ada Lovelace"
    assert p.tier == "free"


@pytest.mark.parametrize(
    "payload",
    [
        {"email": "a@b.co"},
        {"email": "a@b.co", "user_metadata": None},
        {"email": "a@b.co", "user_metadata": "nope"},
        {"email": "a@b.co", "user_metadata": {}},
        {"email": "a@b.co", "user_metadata": {"full_name": "   "}},
        {"email": "a@b.co", "user_metadata": {"full_name": 42}},
    ],
)
def test_self_heal_without_a_usable_name_leaves_it_null(payload):
    assert _heal(payload).full_name is None


# ── migration 004 ────────────────────────────────────────────────────────────

def test_migration_adds_column_and_keeps_trigger_hardening():
    sql = MIGRATION.read_text()
    assert "ADD COLUMN IF NOT EXISTS full_name" in sql
    assert "raw_user_meta_data ->> 'full_name'" in sql
    assert "ON CONFLICT (id) DO NOTHING" in sql
    assert "SECURITY DEFINER" in sql
    assert "SET search_path = public" in sql
    assert "left(" in sql and ", 80)" in sql
    assert "regexp_replace(" in sql  # collapses inner whitespace like the API does


def test_migration_is_re_runnable():
    sql = MIGRATION.read_text()
    assert "CREATE OR REPLACE FUNCTION public.handle_new_user" in sql
    assert re.search(r"ADD COLUMN IF NOT EXISTS", sql)
    # The backfill only touches rows that still have no name.
    assert "p.full_name IS NULL" in sql


# ── CORS ─────────────────────────────────────────────────────────────────────

def _allowed_origins_with_env(value):
    env = {**os.environ, "ENABLE_SCHEDULER": "false"}
    if value is None:
        env.pop("ALLOWED_ORIGINS", None)
    else:
        env["ALLOWED_ORIGINS"] = value
    for k, v in {
        "DB_USER": "t", "DB_PASSWORD": "t", "DB_HOST": "localhost", "DB_PORT": "5432",
        "DB_NAME": "t", "ANTHROPIC_API_KEY": "t", "NEWSAPI_KEY": "t",
    }.items():
        env.setdefault(k, v)
    out = subprocess.run(
        [sys.executable, "-c", "import json, main; print(json.dumps(main.allowed_origins))"],
        cwd=BACKEND, env=env, capture_output=True, text=True, timeout=60,
    )
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout.strip().splitlines()[-1])


BUILT_IN = [
    "http://localhost:3000",
    "https://volterraai.net",
    "https://www.volterraai.net",
    "https://volterra-ai-phi.vercel.app",
]


def test_env_origins_are_added_to_the_built_in_list():
    origins = _allowed_origins_with_env("https://preview.example.app")
    assert "https://preview.example.app" in origins
    for o in BUILT_IN:
        assert o in origins


def test_a_stale_env_value_cannot_remove_production_origins():
    # The Railway variable once held only the .net addresses.
    origins = _allowed_origins_with_env("https://volterraai.net")
    for o in BUILT_IN:
        assert o in origins
    assert len(origins) == len(set(origins))


@pytest.mark.parametrize("value", [None, "", " , ,"])
def test_empty_env_gives_the_built_in_list(value):
    assert _allowed_origins_with_env(value) == BUILT_IN


def _boom_client():
    def boom():
        raise RuntimeError("database exploded")

    app.dependency_overrides[get_current_user] = boom
    return TestClient(app, raise_server_exceptions=False)


@pytest.mark.parametrize(
    "origin", ["https://volterra-ai-phi.vercel.app", "https://volterraai.net", "https://www.volterraai.net"]
)
def test_500_responses_carry_cors_headers_for_allowed_origins(origin):
    try:
        with _boom_client() as c:
            res = c.get("/api/users/me", headers={"Origin": origin})
    finally:
        app.dependency_overrides.clear()
    assert res.status_code == 500
    assert res.json() == {"detail": "Internal server error"}
    assert res.headers["access-control-allow-origin"] == origin
    assert res.headers["access-control-allow-credentials"] == "true"
    assert "Origin" in res.headers["vary"]


@pytest.mark.parametrize("origin", ["https://evil.example", "http://volterraai.net", None])
def test_500_responses_stay_closed_to_other_origins(origin):
    headers = {"Origin": origin} if origin else {}
    try:
        with _boom_client() as c:
            res = c.get("/api/users/me", headers=headers)
    finally:
        app.dependency_overrides.clear()
    assert res.status_code == 500
    assert "access-control-allow-origin" not in res.headers


def test_500_body_does_not_leak_the_exception():
    try:
        with _boom_client() as c:
            res = c.get("/api/users/me", headers={"Origin": "https://volterraai.net"})
    finally:
        app.dependency_overrides.clear()
    assert "exploded" not in res.text


# ── frontend helpers, executed with node ─────────────────────────────────────

_NODE = shutil.which("node")


def _node_ok() -> bool:
    if not _NODE:
        return False
    out = subprocess.run([_NODE, "--version"], capture_output=True, text=True).stdout
    m = re.match(r"v(\d+)\.(\d+)", out.strip())
    return bool(m) and (int(m[1]), int(m[2])) >= (22, 6)


needs_node = pytest.mark.skipif(not _node_ok(), reason="node >= 22.6 required")


def _run_account(expr: str):
    url = (FRONTEND / "lib" / "account.ts").as_uri()
    script = f"import * as a from '{url}'; console.log(JSON.stringify({expr}));"
    proc = subprocess.run(
        [_NODE, "--experimental-strip-types", "--input-type=module", "-e", script],
        capture_output=True, text=True, timeout=30,
    )
    assert proc.returncode == 0, proc.stderr
    return json.loads(proc.stdout.strip().splitlines()[-1])


@needs_node
@pytest.mark.parametrize(
    "person, expected",
    [
        ({"email": "victor@umd.edu", "full_name": "Victor Olatunji"}, "Victor Olatunji"),
        ({"email": "victor@umd.edu", "full_name": "  Victor  "}, "Victor"),
        ({"email": "victor@umd.edu", "full_name": None}, "victor"),
        ({"email": "victor@umd.edu", "full_name": ""}, "victor"),
        ({"email": "victor@umd.edu", "full_name": "   "}, "victor"),
        ({"email": "victor@umd.edu"}, "victor"),
        ({"email": "", "full_name": None}, "Account"),
    ],
)
def test_display_name_prefers_full_name_then_email_prefix(person, expected):
    assert _run_account(f"a.displayName({json.dumps(person)})") == expected


@needs_node
def test_identity_from_me_uses_full_name_and_plan():
    me = {"email": "v@x.co", "full_name": "Victor O", "tier": "pro"}
    assert _run_account(f"a.identityFromMe({json.dumps(me)})") == {"name": "Victor O", "plan": "Pro plan"}
    me = {"email": "v@x.co", "full_name": None, "tier": "free"}
    assert _run_account(f"a.identityFromMe({json.dumps(me)})") == {"name": "v", "plan": "Free plan"}


@needs_node
def test_session_identity_uses_metadata_name_and_has_no_plan():
    user = {"email": "v@x.co", "user_metadata": {"full_name": "Victor O"}}
    assert _run_account(f"a.identityFromSessionUser({json.dumps(user)})") == {"name": "Victor O", "plan": ""}
    for user in ({"email": "v@x.co"}, {"email": "v@x.co", "user_metadata": None}, {"email": "v@x.co", "user_metadata": {"full_name": 5}}):
        assert _run_account(f"a.identityFromSessionUser({json.dumps(user)})") == {"name": "v", "plan": ""}
    assert _run_account("a.identityFromSessionUser({})") == {"name": "Account", "plan": ""}


@needs_node
def test_session_identity_never_returns_the_demo_name():
    for user in ({}, {"email": ""}, {"email": "a@b.co"}):
        assert "Rivera" not in json.dumps(_run_account(f"a.identityFromSessionUser({json.dumps(user)})"))


# ── frontend wiring (text-level guards) ──────────────────────────────────────

def test_demo_identity_is_gated_on_demo_mode_in_the_sidebar():
    src = _read("app/(app)/layout.tsx")
    assert "if (!isSupabaseConfigured) return DEMO_IDENTITY;" in src
    assert src.count("DEMO_IDENTITY") == 2  # import + the one gated use
    assert "identityFromSessionUser" in src
    assert "PROFILE_UPDATED_EVENT" in src and "removeEventListener" in src
    assert "identity.plan ?" in src


def test_settings_never_starts_from_demo_data_on_a_real_deployment():
    src = _read("app/(app)/settings/page.tsx")
    assert "isSupabaseConfigured ? null : DEMO_ACCOUNT" in src
    assert "loadFailed" in src
    assert "Jul 1, 2026" not in src.split("function accountFromMe", 1)[1].split("const ACCENT_LABELS", 1)[0]


def test_settings_has_a_display_name_form_wired_to_the_api():
    src = _read("app/(app)/settings/page.tsx")
    assert 'id="settings-name"' in src
    assert "saveProfileName(cleanDraft)" in src
    assert "notifyProfileUpdated()" in src
    assert "displayName(me)" in src


def test_signup_collects_a_name_and_sends_it_as_metadata():
    src = _read("app/auth/page.tsx")
    assert 'id="auth-name"' in src
    assert "data: { full_name: name }" in src
    assert 'setError("Enter your name.")' in src
    assert '{mode === "signup" ? (\n                <div style={{ marginBottom: 16 }}>\n                  <label style={label} htmlFor="auth-name">' in src


def test_api_layer_exposes_the_profile_name_helpers():
    src = _read("lib/api.ts")
    assert "full_name: string | null;" in src
    assert 'apiSend("/api/users/me", "PATCH", { full_name: fullName })' in src
    # A failed /me is not cached on a real deployment, so Retry works.
    assert "if (me === null && isSupabaseConfigured) mePromise = null;" in src
