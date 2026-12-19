#!/usr/bin/env python3
import json
import re
import shutil
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlparse

import plyvel

EXT_ID = "nbhcbdghjpllgmfilhnhkllmkecfmpld"
SRC_DIR = Path.home() / f".config/chromium/Default/Local Extension Settings/{EXT_ID}"

# По умолчанию кладём в nixos-config/programs/chromium/ext_js_css
DEFAULT_OUT = Path.home() / "nixos-config/programs/chromium/ext_js_css"
OUT_DIR = Path(sys.argv[1]).expanduser() if len(sys.argv) > 1 else DEFAULT_OUT


def parse_json(raw: bytes):
    if not raw:
        return None
    for prefix in (b"", b"\x00", b"\x01"):
        if prefix and not raw.startswith(prefix):
            continue
        data = raw[len(prefix):] if prefix else raw
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            continue
        idx = min((i for i in (text.find("{"), text.find("[")) if i != -1), default=-1)
        if idx == -1:
            continue
        try:
            return json.loads(text[idx:])
        except Exception:
            continue
    return None


def sanitize(name: str) -> str:
    name = name.strip().lower()
    name = re.sub(r"[^a-z0-9._-]+", "-", name).strip("-")
    return name


def extract_host(value: str):
    value = value.strip()
    if not value:
        return None
    if "://" in value:
        host = urlparse(value).hostname or ""
    else:
        # шаблоны вида *://*.github.com/* или github.com/path
        v = re.sub(r"^[a-z*]+://", "", value, flags=re.I)
        v = v.split("/")[0].split(":")[0]
        host = v.lstrip("*.")
    if not host or host in ("*", "localhost"):
        return None
    parts = host.split(".")
    if len(parts) >= 2:
        if parts[-2] in ("co", "com", "org", "net", "gov", "edu") and len(parts) >= 3:
            label = parts[-3]
        else:
            label = parts[-2]
        return sanitize(label)
    return sanitize(host)


def extract_site_name(key: str, obj: dict) -> str:
    for field in ("name", "title", "site", "domain", "host"):
        val = obj.get(field)
        if isinstance(val, str) and val.strip():
            return sanitize(val)

    for field in ("url", "urls", "matches", "hosts", "pattern", "patterns", "match"):
        val = obj.get(field)
        items = [val] if isinstance(val, str) else val if isinstance(val, list) else []
        for item in items:
            if isinstance(item, str):
                host = extract_host(item)
                if host:
                    return host

    return sanitize(key.split(":")[-1])


def find_rules(node, parent_key=""):
    found = []
    if isinstance(node, dict):
        js = node.get("js")
        css = node.get("css")
        has_js = isinstance(js, str) and js.strip()
        has_css = isinstance(css, str) and css.strip()
        if has_js or has_css:
            found.append((parent_key, node))
            return found
        for k, v in node.items():
            found.extend(find_rules(v, k))
    elif isinstance(node, list):
        for item in node:
            found.extend(find_rules(item, parent_key))
    return found


def main():
    if not SRC_DIR.exists():
        print(f"Не найдена папка LevelDB: {SRC_DIR}", file=sys.stderr)
        sys.exit(1)

    tmp = Path(tempfile.mkdtemp(prefix="chromium_leveldb_"))
    try:
        db_copy = tmp / "db"
        shutil.copytree(SRC_DIR, db_copy)
        db = plyvel.DB(str(db_copy), create_if_missing=False)

        sites = {}
        for k_raw, v_raw in db:
            key = k_raw.decode("utf-8", errors="replace")
            obj = parse_json(v_raw)
            if obj is None:
                continue
            for rule_key, rule in find_rules(obj, key):
                site = extract_site_name(rule_key, rule)
                if not site or site in ("*", "undefined", "null"):
                    continue
                bucket = sites.setdefault(site, {"js": [], "css": []})
                if isinstance(rule.get("js"), str) and rule["js"].strip():
                    bucket["js"].append(rule["js"].strip())
                if isinstance(rule.get("css"), str) and rule["css"].strip():
                    bucket["css"].append(rule["css"].strip())
        db.close()

        OUT_DIR.mkdir(parents=True, exist_ok=True)
        for site, bucket in sites.items():
            site_dir = OUT_DIR / site
            site_dir.mkdir(parents=True, exist_ok=True)

            if bucket["js"]:
                (site_dir / "main.js").write_text(
                    "\n\n".join(bucket["js"]) + "\n", encoding="utf-8"
                )
            if bucket["css"]:
                (site_dir / "main.css").write_text(
                    "\n\n".join(bucket["css"]) + "\n", encoding="utf-8"
                )

        print(f"Готово: {len(sites)} сайтов -> {OUT_DIR}")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
