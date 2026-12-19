"""Rendering from a thread that runs an asyncio loop, as a Jupyter kernel does.

Playwright's sync API refuses to start there, so RenderSession moves its browser to a worker
thread. This drives the public calls from inside a running loop.
"""
import asyncio

import pytest

pytest.importorskip("playwright.sync_api")

import comicbrain as cb  # noqa: E402

PNG = b"\x89PNG\r\n\x1a\n"
KW = dict(threshold=3.1, grid="1x1", views=["left_lateral"], width=400, height=300, scale=1)


def test_render_inside_running_loop():
    async def main():
        return cb.render(cb.example_map("language"), **KW)

    fig = asyncio.run(main())
    assert fig.png[:8] == PNG


def test_shared_session_inside_running_loop():
    async def main():
        with cb.RenderSession() as session:
            first = cb.render(cb.example_map("language"), session=session, **KW)
            second = cb.render(cb.example_map("faces"), session=session, **KW)
        return first, second

    first, second = asyncio.run(main())
    assert first.png[:8] == PNG and second.png[:8] == PNG
    assert first.png != second.png


def test_same_pixels_inside_and_outside_a_loop():
    async def main():
        return cb.render(cb.example_map("language"), **KW)

    assert asyncio.run(main()).png == cb.render(cb.example_map("language"), **KW).png
