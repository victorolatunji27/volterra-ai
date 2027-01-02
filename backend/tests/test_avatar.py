# PATCH /api/users/me with a profile picture.
import pytest

from tests.test_profile_name import _reset_limiter, client  # noqa: F401  (fixtures)


def _own(client, name="1767290000000.jpg"):
    return f"{client.user.id}/{name}"


def test_sets_own_picture_and_keeps_the_name(client):
    client.user.full_name = "Ada"
    res = client.patch("/api/users/me", json={"avatar_path": _own(client)})
    assert res.status_code == 200
    assert res.json()["avatar_path"] == _own(client)
    assert res.json()["full_name"] == "Ada"


def test_saving_a_name_keeps_the_picture(client):
    client.user.avatar_path = _own(client)
    res = client.patch("/api/users/me", json={"full_name": "Ada"})
    assert res.json()["avatar_path"] == _own(client)


def test_null_removes_the_picture(client):
    client.user.avatar_path = _own(client)
    res = client.patch("/api/users/me", json={"avatar_path": None})
    assert res.status_code == 200
    assert client.user.avatar_path is None


@pytest.mark.parametrize("path", [
    "00000000-0000-0000-0000-000000000000/1.jpg",  # someone else's folder
    "https://evil.example/x.jpg", "../1.jpg", "1.jpg", "",
])
def test_rejects_paths_outside_own_folder(client, path):
    assert client.patch("/api/users/me", json={"avatar_path": path}).status_code == 422
    assert client.user.avatar_path is None


@pytest.mark.parametrize("name", ["1.svg", "1.jpg/../x", "a.jpg", "1.jpg?x=1"])
def test_rejects_odd_file_names(client, name):
    assert client.patch("/api/users/me", json={"avatar_path": _own(client, name)}).status_code == 422


def test_null_name_is_rejected(client):
    assert client.patch("/api/users/me", json={"full_name": None}).status_code == 422