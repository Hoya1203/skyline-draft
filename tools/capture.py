#!/usr/bin/env python3
"""Capture the screenshots used in the README and the Devpost page.

    python3 tools/capture.py            # needs the app served on :8000 or uses a temp server
"""
import functools
import http.server
import pathlib
import socketserver
import threading
import time

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP = ROOT / "app"
OUT = ROOT / "docs" / "screenshots"
PORT = 8733


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(APP), **k)

    def log_message(self, *a):
        pass


def serve():
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("127.0.0.1", PORT), Handler) as httpd:
        httpd.serve_forever()


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    threading.Thread(target=serve, daemon=True).start()
    time.sleep(0.5)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        page.goto(f"http://127.0.0.1:{PORT}/#scout")
        page.wait_for_timeout(1200)
        page.screenshot(path=str(OUT / "scout.png"))

        page.goto(f"http://127.0.0.1:{PORT}/#draft")
        page.wait_for_timeout(900)
        page.get_by_role("button", name="Auto-draft game").click()
        page.wait_for_timeout(600)
        page.mouse.wheel(0, 0)
        page.screenshot(path=str(OUT / "draft.png"))

        # game 2 of the same series: the Fearless pool is already carrying champions
        page.get_by_role("button", name="Start next game").click()
        page.wait_for_timeout(500)
        page.screenshot(path=str(OUT / "draft-fearless.png"))

        page.goto(f"http://127.0.0.1:{PORT}/#report")
        page.wait_for_timeout(900)
        page.screenshot(path=str(OUT / "brief.png"))

        page.goto(f"http://127.0.0.1:{PORT}/#method")
        page.wait_for_timeout(700)
        page.screenshot(path=str(OUT / "method.png"), full_page=True)

        page.goto(f"http://127.0.0.1:{PORT}/tests.html")
        page.wait_for_function("window.__testResults && window.__testResults.done", timeout=60000)
        page.screenshot(path=str(OUT / "tests.png"), full_page=True)
        browser.close()
    print("saved to", OUT)


if __name__ == "__main__":
    main()
