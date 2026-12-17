#!/usr/bin/env python3
"""Run the in-browser suite headlessly and fail the build on any failure.

    python3 tests/run_browser_tests.py            # serves app/ and runs tests.html
"""
import functools, http.server, pathlib, socketserver, sys, threading, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent / "app"
PORT = 8917


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(ROOT), **k)
    def log_message(self, *a):
        pass


def serve():
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("127.0.0.1", PORT), Handler) as httpd:
        httpd.serve_forever()


def main() -> int:
    threading.Thread(target=serve, daemon=True).start()
    time.sleep(0.5)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(f"http://127.0.0.1:{PORT}/tests.html")
        page.wait_for_function("window.__testResults && window.__testResults.done", timeout=60000)
        data = page.evaluate("window.__testResults.results")
        browser.close()
    passed = sum(1 for r in data if r["ok"])
    for r in data:
        print(("PASS " if r["ok"] else "FAIL ") + r["name"] + ("" if r["ok"] else f"  ->  {r['err']}"))
    print(f"\n{passed}/{len(data)} passed")
    if errors:
        print("page errors:", *errors, sep="\n  ")
    return 0 if passed == len(data) and data else 1


if __name__ == "__main__":
    sys.exit(main())
