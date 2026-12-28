"""
Add the GK Furnish logo watermark to photos that were uploaded before watermarking existed.

Placement matches src/lib/watermark.ts: bottom-right, 16% of the shorter side, 55% opacity.

  python scripts/watermark-existing.py assets            # watermark the built-in photos in src/assets
  python scripts/watermark-existing.py storage           # dry run: list what would change in Supabase
  python scripts/watermark-existing.py storage --apply   # make watermarked copies and point the site at them
  python scripts/watermark-existing.py revert            # point the site back at the original photos

Storage mode never changes or deletes an existing file. It uploads new watermarked copies under
product-images/wm/ and updates the database links; the originals stay as the clean copies.
Every change is recorded in scripts/watermark-backfill-log.json, which `revert` uses.
Needs VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment (see .env).
"""

import io
import json
import os
import re
import sys
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
LOGO_PATH = ROOT / "public" / "brand" / "gk-furnish-logo-240.webp"
LOG_PATH = ROOT / "scripts" / "watermark-backfill-log.json"
BUCKET = "product-images"
PUBLIC_MARK = f"/storage/v1/object/public/{BUCKET}/"
FULL, CARD, QUALITY = 1600, 800, 80

# Same numbers as src/lib/watermark.ts
SCALE, OPACITY, MIN_WIDTH, MARGIN = 0.16, 0.55, 40, 0.035


def watermark_box(width, height, logo_w, logo_h):
    shorter = max(1, min(width, height))
    w = round(min(width * 0.5, max(MIN_WIDTH, shorter * SCALE)))
    h = round(w * logo_h / max(1, logo_w))
    margin = round(shorter * MARGIN)
    # Bottom-right of the centred square, so square shop cards never crop it.
    right, bottom = (width + shorter) / 2, (height + shorter) / 2
    return max(0, round(right - w - margin)), max(0, round(bottom - h - margin)), w, h


def fitted(img, max_side):
    scale = min(1, max_side / max(img.width, img.height, 1))
    if scale >= 1:
        return img.copy()
    return img.resize((max(1, round(img.width * scale)), max(1, round(img.height * scale))), Image.LANCZOS)


def add_watermark(img, logo):
    img = img.convert("RGBA")
    x, y, w, h = watermark_box(img.width, img.height, logo.width, logo.height)
    mark = logo.resize((w, h), Image.LANCZOS)
    alpha = mark.getchannel("A").point(lambda a: round(a * OPACITY))
    # Soft shadow under the logo, like the canvas version, so it reads on light wood and white walls.
    blur = max(2, round(w * 0.04))
    shadow = Image.new("RGBA", img.size, (0, 0, 0, 0))
    shadow_alpha = Image.new("L", img.size, 0)
    shadow_alpha.paste(alpha.point(lambda a: round(a * 0.35)), (x, y))
    shadow.putalpha(shadow_alpha.filter(ImageFilter.GaussianBlur(blur / 2)))
    img = Image.alpha_composite(img, shadow)
    mark.putalpha(alpha)
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    layer.paste(mark, (x, y))
    return Image.alpha_composite(img, layer)


def encode(img, fmt="WEBP"):
    out = io.BytesIO()
    if fmt == "JPEG":
        img.convert("RGB").save(out, "JPEG", quality=88, optimize=True)
    else:
        img.save(out, "WEBP", quality=QUALITY, method=6)
    return out.getvalue()


def load_logo():
    return Image.open(LOGO_PATH).convert("RGBA")


# ---------- built-in photos ----------

def do_assets():
    logo = load_logo()
    for path in sorted((ROOT / "src" / "assets").iterdir()):
        if path.suffix.lower() not in (".jpg", ".jpeg", ".webp", ".png"):
            continue
        with Image.open(path) as src:
            marked = add_watermark(src, logo)
        fmt = "JPEG" if path.suffix.lower() in (".jpg", ".jpeg") else "WEBP"
        if fmt == "WEBP" and path.suffix.lower() == ".png":
            fmt = "PNG"
        data = encode(marked, fmt) if fmt != "PNG" else _png(marked)
        before = path.stat().st_size
        path.write_bytes(data)
        print(f"  {path.name}: {before // 1024} KB -> {len(data) // 1024} KB")


def _png(img):
    out = io.BytesIO()
    img.save(out, "PNG", optimize=True)
    return out.getvalue()


# ---------- Supabase ----------

def env(name):
    value = os.environ.get(name)
    if not value:
        sys.exit(f"{name} is not set. Load .env first.")
    return value


def api(method, url, body=None, headers=None):
    key = env("SUPABASE_SERVICE_ROLE_KEY")
    h = {"apikey": key, "Authorization": f"Bearer {key}", **(headers or {})}
    data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
    if body is not None and not isinstance(body, bytes):
        h.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    with urllib.request.urlopen(req, timeout=120) as r:
        raw = r.read()
        return json.loads(raw) if raw and "json" in r.headers.get("Content-Type", "") else raw


def rest(path):
    return f"{env('VITE_SUPABASE_URL')}/rest/v1/{path}"


def is_target(url):
    return bool(url) and PUBLIC_MARK in url and f"{PUBLIC_MARK}wm/" not in url and \
        re.search(r"\.(jpe?g|png|webp)(\?|#|$)", url, re.I)


def find_links():
    """Every database field that shows an uploaded photo: (table, id column, id, field, old url)."""
    links = []
    for row in api("GET", rest("product_images?select=id,image_url,sort_order&sort_order=in.(0,1)")):
        if is_target(row["image_url"]):
            links.append(("product_images", "id", row["id"], "image_url", row["image_url"]))
    for row in api("GET", rest("products?select=id,image_url&image_url=not.is.null")):
        if is_target(row["image_url"]):
            links.append(("products", "id", row["id"], "image_url", row["image_url"]))
    for row in api("GET", rest("page_sections?select=id,section_key,content_en&page_key=eq.site_images")):
        text = row["content_en"] or ""
        for url in sorted(set(re.findall(r"https?://[^\"\s]+", text))):
            if is_target(url):
                links.append(("page_sections", "id", row["id"], "content_en", url))
    return links


def upload(path, data):
    url = f"{env('VITE_SUPABASE_URL')}/storage/v1/object/{BUCKET}/{path}"
    api("POST", url, data, {"Content-Type": "image/webp", "cache-control": "max-age=31536000", "x-upsert": "false"})
    return f"{env('VITE_SUPABASE_URL')}{PUBLIC_MARK}{path}"


def watermarked_copy(old_url, logo):
    with urllib.request.urlopen(old_url.split("?")[0], timeout=120) as r:
        src = Image.open(io.BytesIO(r.read()))
        src.load()
    name = uuid.uuid4()
    full = upload(f"wm/{name}.webp", encode(add_watermark(fitted(src, FULL), logo)))
    upload(f"wm/{name}-w800.webp", encode(add_watermark(fitted(src, CARD), logo)))
    return full


def replace_link(table, id_col, row_id, field, old, new):
    if table == "page_sections":
        row = api("GET", rest(f"page_sections?select={field}&{id_col}=eq.{row_id}"))[0]
        value = (row[field] or "").replace(old, new)
    else:
        value = new
    api("PATCH", rest(f"{table}?{id_col}=eq.{urllib.parse.quote(str(row_id))}"), {field: value},
        {"Prefer": "return=minimal"})


def do_storage(apply):
    links = find_links()
    urls = sorted({link[4] for link in links})
    print(f"{len(urls)} uploaded photos, used in {len(links)} places:")
    for table in ("product_images", "products", "page_sections"):
        print(f"  {table}: {sum(1 for l in links if l[0] == table)}")
    if not apply:
        print("Dry run. Nothing changed. Run with --apply to make watermarked copies.")
        return
    log = json.loads(LOG_PATH.read_text()) if LOG_PATH.exists() else {"copies": {}, "changes": []}
    logo = load_logo()
    for i, url in enumerate(urls, 1):
        if url not in log["copies"]:
            log["copies"][url] = watermarked_copy(url, logo)
            LOG_PATH.write_text(json.dumps(log, indent=2))
        print(f"  [{i}/{len(urls)}] {url.rsplit('/', 1)[-1]} -> {log['copies'][url].rsplit('/', 1)[-1]}")
    for table, id_col, row_id, field, old in links:
        new = log["copies"][old]
        replace_link(table, id_col, row_id, field, old, new)
        log["changes"].append({"table": table, "id": row_id, "field": field, "old": old, "new": new})
        LOG_PATH.write_text(json.dumps(log, indent=2))
    print(f"Done. {len(links)} links now point at watermarked copies. Log: {LOG_PATH}")


def do_revert():
    if not LOG_PATH.exists():
        sys.exit("No log to revert.")
    log = json.loads(LOG_PATH.read_text())
    for change in reversed(log["changes"]):
        replace_link(change["table"], "id", change["id"], change["field"], change["new"], change["old"])
    print(f"Reverted {len(log['changes'])} links to the original photos. Watermarked copies were left in storage.")


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    if mode == "assets":
        do_assets()
    elif mode == "storage":
        do_storage("--apply" in sys.argv)
    elif mode == "revert":
        do_revert()
    else:
        sys.exit(__doc__)
