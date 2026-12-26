#!/usr/bin/env python3
"""Submit hairlab.one URLs to IndexNow (Bing + partners) — no auth needed.

IndexNow works with a key file at https://www.hairlab.one/<KEY>.txt (already
in public/ and deployed). This script submits all sitemap URLs in one
batch call. Safe to re-run any time; re-submitting is how you ping
IndexNow after content changes.

Usage: python3 /home/z/my-project/scripts/submit-indexnow.py
"""

import json
import urllib.request

SITE = "https://www.hairlab.one"
KEY = "88a35987f4205b54220ba4a9407fcb1e"
KEY_LOCATION = f"{SITE}/{KEY}.txt"
# Keep in sync with src/app/sitemap.ts (homepage + 5 products).
URLS = [
    f"{SITE}/",
    f"{SITE}/product/resham",
    f"{SITE}/product/mane",
    f"{SITE}/product/neelam",
    f"{SITE}/product/ojas",
    f"{SITE}/product/karu",
]

def main():
    payload = {
        # Must match the urlList host exactly, or IndexNow rejects the batch.
        "host": "www.hairlab.one",
        "key": KEY,
        "keyLocation": KEY_LOCATION,
        "urlList": URLS,
    }
    req = urllib.request.Request(
        "https://api.indexnow.org/indexnow",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            print(f"IndexNow response: {resp.status} {resp.reason}")
    except urllib.error.HTTPError as e:
        print(f"IndexNow HTTP {e.code}: {e.reason}")
        print("  200/202 = accepted; 400 = bad payload; 422 = key not found (is the key file deployed?)")
    except Exception as e:
        print(f"Error: {e}")

    # Verify the key file is live (IndexNow requires it reachable).
    try:
        with urllib.request.urlopen(KEY_LOCATION, timeout=15) as resp:
            body = resp.read().decode().strip()
            ok = body == KEY
            print(f"Key file check: HTTP {resp.status}, content match: {ok}")
    except Exception as e:
        print(f"Key file check FAILED: {e} — deploy must include public/{KEY}.txt")

if __name__ == "__main__":
    main()
