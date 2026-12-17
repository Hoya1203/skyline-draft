#!/usr/bin/env python3
"""Deploy app/ to Cloudflare Pages (direct upload, no wrangler).

    CLOUDFLARE_API_TOKEN=... python3 tools/deploy.py
"""
import base64, json, mimetypes, os, pathlib, sys, time
import requests
from blake3 import blake3

ACC = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "81f27acb11fe111424f2520599f40d07")
TOKEN = os.environ["CLOUDFLARE_API_TOKEN"]
API = "https://api.cloudflare.com/client/v4"
PROJECT = os.environ.get("CF_PROJECT", "skyline-draft")
ROOT = pathlib.Path(__file__).resolve().parent.parent / "app"

H = {"Authorization": f"Bearer {TOKEN}"}


def ensure_project():
    r = requests.get(f"{API}/accounts/{ACC}/pages/projects/{PROJECT}", headers=H, timeout=60)
    if r.status_code == 200 and r.json().get("success"):
        print("project exists")
        return
    r = requests.post(f"{API}/accounts/{ACC}/pages/projects", headers={**H, "Content-Type": "application/json"},
                      json={"name": PROJECT, "production_branch": "main"}, timeout=60)
    print("create project", r.status_code, r.json().get("success"))


def collect():
    files = {}
    for p in sorted(ROOT.rglob("*")):
        if not p.is_file():
            continue
        rel = "/" + p.relative_to(ROOT).as_posix()
        data = p.read_bytes()
        key = blake3(data + p.suffix.lstrip(".").encode()).hexdigest()[:32]
        files[rel] = (key, data, p)
    return files


def main():
    ensure_project()
    files = collect()
    print(f"files {len(files)} bytes {sum(len(v[1]) for v in files.values())}")

    jwt = requests.get(f"{API}/accounts/{ACC}/pages/projects/{PROJECT}/upload-token", headers=H, timeout=60).json()["result"]["jwt"]
    unique = {}
    for rel, (key, data, p) in files.items():
        unique.setdefault(key, (data, p))

    batch, size = [], 0

    def flush(batch):
        if not batch:
            return
        resp = requests.post(f"{API}/pages/assets/upload",
                             headers={"Authorization": f"Bearer {jwt}", "Content-Type": "application/json"},
                             data=json.dumps(batch), timeout=300)
        if not resp.json().get("success"):
            print(resp.text[:600]); sys.exit(1)
        print("  assets batch", len(batch))

    for key, (data, p) in unique.items():
        ctype = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
        batch.append({"key": key, "value": base64.b64encode(data).decode(),
                      "metadata": {"contentType": ctype}, "base64": True})
        size += len(data)
        if size > 6_000_000:
            flush(batch); batch, size = [], 0
    flush(batch)

    manifest = {rel: key for rel, (key, _, _) in files.items()}
    r = requests.post(f"{API}/accounts/{ACC}/pages/projects/{PROJECT}/deployments", headers=H,
                      files=[("manifest", (None, json.dumps(manifest), "application/json"))],
                      data={"branch": "main"}, timeout=180)
    j = r.json()
    if not j.get("success"):
        print("create failed", r.status_code, r.text[:800]); sys.exit(1)
    dep, url = j["result"]["id"], j["result"]["url"]
    print("deployment", dep, url)
    d = {}
    for _ in range(40):
        d = requests.get(f"{API}/accounts/{ACC}/pages/projects/{PROJECT}/deployments/{dep}", headers=H, timeout=60).json()["result"]
        st = d.get("latest_stage", {})
        if st.get("status") in ("success", "failure"):
            break
        time.sleep(3)
    print(json.dumps({"url": d.get("url"), "aliases": d.get("aliases"), "stage": d.get("latest_stage")}, ensure_ascii=False))


if __name__ == "__main__":
    main()
