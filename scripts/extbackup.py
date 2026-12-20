#!/usr/bin/env python3
import argparse
import base64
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
DEFAULT_OUT = Path.home() / "nixos-config/home/kasiro/programs/chromium/ext_js_css"
MANIFEST_NAME = "_manifest.json"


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


def extract_site_name(key: str, obj: dict, parent_meta: dict | None = None) -> str:
    merged = {}
    if parent_meta:
        merged.update(parent_meta)
    merged.update(obj)

    for field in ("name", "title", "site", "domain", "host"):
        val = merged.get(field)
        if isinstance(val, str) and val.strip():
            if "://" in val or "/" in val or val.startswith("*."):
                h = extract_host(val)
                if h:
                    return h
            return sanitize(val)

    for field in ("url", "urls", "matches", "hosts", "pattern", "patterns", "match"):
        val = merged.get(field)
        items = [val] if isinstance(val, str) else val if isinstance(val, list) else []
        for item in items:
            if isinstance(item, str):
                host = extract_host(item)
                if host:
                    return host

    return sanitize(key.split(":")[-1])


def find_rules(node, parent_key="", parent_meta=None):
    found = []
    if isinstance(node, dict):
        js = node.get("js")
        css = node.get("css")
        has_js = isinstance(js, str) and js.strip()
        has_css = isinstance(css, str) and css.strip()

        meta = dict(parent_meta or {})
        for field in ("name", "title", "site", "domain", "host",
                      "url", "urls", "matches", "hosts",
                      "pattern", "patterns", "match"):
            if field in node and node[field]:
                meta[field] = node[field]

        if has_js or has_css:
            found.append((parent_key, node, meta))
            return found

        for k, v in node.items():
            found.extend(find_rules(v, k, meta))
    elif isinstance(node, list):
        for item in node:
            found.extend(find_rules(item, parent_key, parent_meta))
    return found


def open_db(path: Path, create: bool = True):
    path.mkdir(parents=True, exist_ok=True)
    try:
        return plyvel.DB(str(path), create_if_missing=create)
    except Exception as e:
        print(f"Ошибка открытия LevelDB: {e}", file=sys.stderr)
        print("Убедитесь, что Chromium закрыт.", file=sys.stderr)
        sys.exit(1)


# ---------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------

def export_data(out_dir: Path):
    if not SRC_DIR.exists():
        print(f"Не найдена папка LevelDB: {SRC_DIR}", file=sys.stderr)
        sys.exit(1)

    tmp = Path(tempfile.mkdtemp(prefix="chromium_leveldb_"))
    try:
        db_copy = tmp / "db"
        shutil.copytree(SRC_DIR, db_copy)
        db = plyvel.DB(str(db_copy), create_if_missing=False)

        sites = {}
        manifest_entries = []

        for k_raw, v_raw in db:
            key = k_raw.decode("utf-8", errors="replace")
            obj = parse_json(v_raw)
            if obj is None:
                continue

            rules = find_rules(obj, key)
            for rule_key, rule, meta in rules:
                site = extract_site_name(rule_key, rule, meta)
                if not site or site in ("*", "undefined", "null"):
                    continue
                bucket = sites.setdefault(site, {
                    "js": [], "css": [],
                    "seen_js": set(), "seen_css": set(),
                })

                js = rule.get("js")
                if isinstance(js, str):
                    js = js.strip()
                    if js and js not in bucket["seen_js"]:
                        bucket["seen_js"].add(js)
                        bucket["js"].append(js)

                css = rule.get("css")
                if isinstance(css, str):
                    css = css.strip()
                    if css and css not in bucket["seen_css"]:
                        bucket["seen_css"].add(css)
                        bucket["css"].append(css)

            # Сохраняем "сырую" запись в манифест, если в ней есть правила
            if rules:
                manifest_entries.append({
                    "key": base64.b64encode(k_raw).decode("ascii"),
                    "value": base64.b64encode(v_raw).decode("ascii"),
                })

        db.close()

        out_dir.mkdir(parents=True, exist_ok=True)

        for site, bucket in sites.items():
            site_dir = out_dir / site
            site_dir.mkdir(parents=True, exist_ok=True)

            js_path = site_dir / "main.js"
            css_path = site_dir / "main.css"

            if bucket["js"]:
                js_text = "\n\n".join(
                    f"(() => {{\n{rule}\n}})();" for rule in bucket["js"]
                )
                js_path.write_text(js_text.strip() + "\n", encoding="utf-8")
            elif js_path.exists():
                js_path.unlink()

            if bucket["css"]:
                css_text = "\n\n".join(bucket["css"])
                css_path.write_text(css_text.strip() + "\n", encoding="utf-8")
            elif css_path.exists():
                css_path.unlink()

        manifest_path = out_dir / MANIFEST_NAME
        manifest_path.write_text(
            json.dumps({"schema_version": 1, "entries": manifest_entries},
                       ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

        print(f"Готово: {len(sites)} сайтов -> {out_dir}")
        print(f"Манифест: {manifest_path} ({len(manifest_entries)} записей)")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# ---------------------------------------------------------------------------
# Import
# ---------------------------------------------------------------------------

def import_from_manifest(manifest_path: Path):
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    entries = manifest.get("entries", [])
    if not entries:
        print("Манифест пуст.", file=sys.stderr)
        sys.exit(1)

    db = open_db(SRC_DIR, create=True)
    try:
        for entry in entries:
            k_raw = base64.b64decode(entry["key"])
            v_raw = base64.b64decode(entry["value"])
            db.put(k_raw, v_raw)
        print(f"Импортировано {len(entries)} записей в {SRC_DIR}")
    finally:
        db.close()


def import_from_site_files(in_dir: Path):
    print("ВНИМАНИЕ: импорт по файлам сайтов (fallback). "
          "Структура записей может отличаться от оригинала.",
          file=sys.stderr)

    db = open_db(SRC_DIR, create=True)
    count = 0
    try:
        for site_dir in sorted(in_dir.iterdir()):
            if not site_dir.is_dir() or site_dir.name.startswith("_"):
                continue
            site = site_dir.name
            js_path = site_dir / "main.js"
            css_path = site_dir / "main.css"
            js = js_path.read_text(encoding="utf-8") if js_path.exists() else ""
            css = css_path.read_text(encoding="utf-8") if css_path.exists() else ""
            if not js.strip() and not css.strip():
                continue

            entry = {
                "name": site,
                "match": f"*://*.{site}/*",
                "matches": [f"*://*.{site}/*"],
            }
            if js.strip():
                entry["js"] = js
            if css.strip():
                entry["css"] = css

            key = f"imported:{site}".encode("utf-8")
            value = json.dumps(entry, ensure_ascii=False).encode("utf-8")
            db.put(key, value)
            count += 1
    finally:
        db.close()

    print(f"Импортировано {count} сайтов (fallback). "
          f"Проверьте работу расширения.", file=sys.stderr)


def import_data(in_dir: Path, force_fallback: bool = False):
    if not in_dir.exists():
        print(f"Не найдена папка: {in_dir}", file=sys.stderr)
        sys.exit(1)

    if force_fallback:
        import_from_site_files(in_dir)
        return

    manifest_path = in_dir / MANIFEST_NAME
    if manifest_path.exists():
        import_from_manifest(manifest_path)
        return

    print(f"Манифест не найден: {manifest_path}", file=sys.stderr)
    print("Используйте --fallback для импорта по файлам сайтов "
          "(структура может отличаться от оригинала).", file=sys.stderr)
    sys.exit(1)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(
        description="Экспорт/импорт данных расширения Chromium "
                    "(JS/CSS по сайтам)."
    )
    parser.add_argument("--import", dest="do_import", action="store_true",
                        help="Импортировать данные обратно в LevelDB "
                             "(Chromium должен быть закрыт)")
    parser.add_argument("--fallback", action="store_true",
                        help="При импорте использовать main.js/main.css "
                             "вместо _manifest.json (структура записей "
                             "может отличаться)")
    parser.add_argument("dir", nargs="?", default=None,
                        help="Директория экспорта/импорта "
                             "(по умолчанию: встроенная)")
    args = parser.parse_args()

    out_dir = Path(args.dir).expanduser() if args.dir else DEFAULT_OUT

    if args.do_import:
        import_data(out_dir, force_fallback=args.fallback)
    else:
        export_data(out_dir)


if __name__ == "__main__":
    main()
