#!/usr/bin/env python3
"""Record the six demo clips used to build the Devpost video.

    python3 tools/demo.py            # writes docs/video/clips/*.webm
"""
import http.server
import pathlib
import socketserver
import threading
import time

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP = ROOT / "app"
OUT = ROOT / "docs" / "video" / "clips"
PORT = 8735
SIZE = {"width": 1280, "height": 800}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(APP), **k)

    def log_message(self, *a):
        pass


def serve():
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("127.0.0.1", PORT), Handler) as httpd:
        httpd.serve_forever()


def glide(page, x, y, steps=18, pause=0.02):
    page.mouse.move(x, y, steps=steps)
    time.sleep(pause)


def fill(page, seconds):
    """Keep the frame alive with a gentle scroll instead of freezing on the last one."""
    end = time.time() + seconds
    step = 70
    while time.time() < end:
        page.mouse.wheel(0, step)
        step = -step if abs(step) == 70 else 70
        page.wait_for_timeout(650)


def record(browser, name, script, target):
    OUT.mkdir(parents=True, exist_ok=True)
    context = browser.new_context(viewport=SIZE, record_video_dir=str(OUT), record_video_size=SIZE)
    page = context.new_page()
    started = time.time()
    page.goto(f"http://127.0.0.1:{PORT}/", wait_until="networkidle")
    page.wait_for_timeout(1200)
    script(page)
    remaining = target - (time.time() - started)
    if remaining > 0.5:
        fill(page, remaining)
    page.wait_for_timeout(400)
    video = page.video
    context.close()
    path = video.path()
    target = OUT / f"{name}.webm"
    pathlib.Path(path).replace(target)
    print("clip", target.name)


def main():
    threading.Thread(target=serve, daemon=True).start()
    time.sleep(0.5)
    with sync_playwright() as p:
        browser = p.chromium.launch()

        def s1(page):
            page.goto(f"http://127.0.0.1:{PORT}/#scout")
            page.wait_for_timeout(1500)
            page.mouse.move(640, 120)
            page.wait_for_timeout(1500)
            glide(page, 900, 520)
            page.wait_for_timeout(2500)
            page.mouse.wheel(0, 240)
            page.wait_for_timeout(2600)
            glide(page, 700, 640)
            page.wait_for_timeout(2200)

        def s2(page):
            page.goto(f"http://127.0.0.1:{PORT}/#scout")
            page.wait_for_timeout(1000)
            page.mouse.wheel(0, 780)
            page.wait_for_timeout(900)
            glide(page, 500, 400)
            page.wait_for_timeout(1800)
            glide(page, 500, 520)
            page.wait_for_timeout(2600)
            page.mouse.wheel(0, 380)
            page.wait_for_timeout(900)
            glide(page, 760, 470)
            page.wait_for_timeout(2800)
            glide(page, 560, 620)
            page.wait_for_timeout(2400)

        def s3(page):
            page.goto(f"http://127.0.0.1:{PORT}/#draft")
            page.wait_for_timeout(1200)
            glide(page, 830, 320)
            page.wait_for_timeout(1500)
            page.get_by_role("button", name="Auto-draft game").click()
            page.wait_for_timeout(900)
            glide(page, 900, 330)
            page.wait_for_timeout(1800)
            glide(page, 1180, 480)
            page.wait_for_timeout(2600)
            glide(page, 760, 620)
            page.wait_for_timeout(2200)

        def s4(page):
            page.goto(f"http://127.0.0.1:{PORT}/#draft")
            page.wait_for_timeout(1200)
            page.get_by_role("button", name="Auto-draft game").click()
            page.wait_for_timeout(800)
            page.get_by_role("button", name="Start next game").click()
            page.wait_for_timeout(1200)
            glide(page, 700, 240)
            page.wait_for_timeout(1600)
            page.get_by_role("button", name="Used in series").click()
            page.wait_for_timeout(1000)
            glide(page, 420, 530)
            page.wait_for_timeout(2400)
            glide(page, 300, 620)
            page.wait_for_timeout(2200)

        def s5(page):
            page.goto(f"http://127.0.0.1:{PORT}/#report")
            page.wait_for_timeout(1600)
            glide(page, 700, 400)
            page.wait_for_timeout(1500)
            page.mouse.wheel(0, 420)
            page.wait_for_timeout(2000)
            page.mouse.wheel(0, 420)
            page.wait_for_timeout(2600)
            glide(page, 1200, 240)
            page.wait_for_timeout(1800)

        def s6(page):
            page.goto(f"http://127.0.0.1:{PORT}/#method")
            page.wait_for_timeout(1200)
            page.mouse.wheel(0, 470)
            page.wait_for_timeout(1400)
            glide(page, 640, 420)
            page.wait_for_timeout(2600)
            page.goto(f"http://127.0.0.1:{PORT}/tests.html")
            page.wait_for_function("window.__testResults && window.__testResults.done", timeout=60000)
            page.wait_for_timeout(1800)
            glide(page, 640, 380)
            page.wait_for_timeout(2200)

        targets = {"s1": 22.6, "s2": 16.4, "s3": 21.0, "s4": 15.5, "s5": 11.4, "s6": 19.3}
        for name, script in (("s1", s1), ("s2", s2), ("s3", s3), ("s4", s4), ("s5", s5), ("s6", s6)):
            record(browser, name, script, targets[name])
        browser.close()


if __name__ == "__main__":
    main()
