import sys, threading, functools, http.server, socketserver, time, pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent / "app"
PORT = 8731

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(ROOT), **k)
    def log_message(self, *a): pass

def serve():
    with socketserver.TCPServer(("127.0.0.1", PORT), Handler) as httpd:
        httpd.serve_forever()

threading.Thread(target=serve, daemon=True).start()
time.sleep(0.6)

targets = sys.argv[1:] or ["#scout"]
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 1440, "height": 980}, device_scale_factor=1)
    errs = []
    pg.on("console", lambda m: errs.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    pg.on("pageerror", lambda e: errs.append(f"pageerror: {e}"))
    for t in targets:
        pg.goto(f"http://127.0.0.1:{PORT}/index.html{t}")
        pg.wait_for_timeout(1400)
        name = t.replace("#", "").replace("/", "_") or "view"
        pg.screenshot(path=f"shots/{name}.png", full_page=True)
        print("shot", name)
    if errs:
        print("CONSOLE:", *errs[:12], sep="\n  ")
    b.close()
