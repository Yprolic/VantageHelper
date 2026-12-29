#!/usr/bin/env python3
"""
ETL script (v2): transforms raw TTS pack metadata into a clean, spoiler-safe,
graph-ready app-data.json for the Vantage (万境奇旅) companion app.

Fixes in v2:
- Filters out `scene-action:*` from location printed actions (prevents leaking cost/desc/region)
  while harvesting region letters from them BEFORE dropping.
- Protects all referenced `event_uid`s from accidental continuation merging or dropping.
- Rebuilds multi-book `lookup` across ALL storybooks for every non-location card (fixes 271 cards).
- Splits card refs into `gain_cards`, `lose_cards`, `other_cards`.
- Captures multi-choice location refs like `前往633或639`.
- Cleans OCR noise prefixes in headings and preserves `dice_slots` / `boost_slots` on cards.
"""
import json
import os
import subprocess
import sys
import tempfile
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TTS_ROOT = Path(os.environ.get("TTS_PACK_DIR") or ROOT / "tts_pack")
META_DIR = TTS_ROOT / "meta"
OUT_DIR = ROOT / "public/data"
OUT_FILE = OUT_DIR / "app-data.json"

BOOK_ORDER = ["move", "look", "engage", "help", "take", "overpower", "depart", "secrets", "card-action"]

LOC_REF_RE = re.compile(
    r"(?:前往|进入|到达|抵达|退出至|降落在|移动到|返回至|传送至|前往洞窟|前往洞穴|前往地点|地点|洞窟|洞穴)[^0-9。；\n]{0,6}?(\d{3,4})"
)
LOC_MULTI_LIST_RE = re.compile(
    r"(?:前往|退出至|降落在|移动到|到达|抵达)(?:地点|洞窟|洞穴)?[^0-9。；\n]{0,4}?(\d{3,4}(?:\s*[或/、,，]\s*\d{3,4})+)"
)
GAIN_CARD_RE = re.compile(
    r"(?:获得|拿取)[^0-9。；\n]{0,6}?(\d{3,4})"
)
LOSE_CARD_RE = re.compile(
    r"(?:失去|弃置|丢弃|移除)[^0-9。；\n]{0,6}?(\d{3,4})"
)
OTHER_CARD_RE = re.compile(
    r"(?:查阅卡牌|物品|动物|植物|智慧生物|构筑物|载具|课程|能力|技能|命运|任务|卡牌)[^0-9。；\n]{0,4}?(\d{3,4})"
)
SECRET_REF_RE = re.compile(r"《?秘密之书》?[^0-9。；\n]{0,4}?(\d{1,4})")
BOOK_REF_RE = re.compile(
    r"《?(移动|查看|接触|帮助|获取|压制|离开)故事书》?[^0-9。；\n]{0,4}?(\d{1,4})"
)
BOOK_NAME_TO_CODE = {
    "移动": "move",
    "查看": "look",
    "接触": "engage",
    "帮助": "help",
    "获取": "take",
    "压制": "overpower",
    "离开": "depart",
}

DIRTY_HEADING_PREFIX_RE = re.compile(
    r"^(?:\d{1,4}\s*)?(?:[（(]\s*[A-Z]\s*[）)]\s*)?(?:(?:东北|西北|东南|西南|东|南|西|北)\s*\d+\s*)?(?:[《<（(]\s*(?:\d+|X)\s*[》>）)]\s*)+"
)
DIRTY_COMPASS_COST_RE = re.compile(r"^(?:东北|西北|东南|西南|东|南|西|北)\s*\d+\s*")
SCENE_REGION_RE = re.compile(r"^[（(]?([A-Z])\s*[)）]\s*[（(《<]")


def clean_heading(h: str) -> str:
    h = (h or "").strip()
    h = DIRTY_HEADING_PREFIX_RE.sub("", h).strip()
    h = DIRTY_COMPASS_COST_RE.sub("", h).strip()
    # Strip any remaining leading standalone region paren like "(J) "
    h = re.sub(r"^[（(]\s*[A-Z]\s*[）)]\s*", "", h).strip()
    return h


def extract_refs(text: str, valid_locs: set[int], valid_cards: set[int], valid_secrets: set[int]):
    if not text:
        return {
            "locations": [],
            "gain_cards": [],
            "lose_cards": [],
            "other_cards": [],
            "secrets": [],
            "stories": [],
        }

    locs = []
    for m in LOC_REF_RE.finditer(text):
        num = int(m.group(1))
        if num in valid_locs and num not in locs:
            locs.append(num)
    for m in LOC_MULTI_LIST_RE.finditer(text):
        for num_str in re.findall(r"\d{3,4}", m.group(1)):
            num = int(num_str)
            if num in valid_locs and num not in locs:
                locs.append(num)

    if any(k in text for k in ("降落", "退出至", "海洋地点", "前往", "洞穴", "洞窟")):
        for m in re.finditer(r"[（(](\d{3,4})[）)]", text):
            num = int(m.group(1))
            if num in valid_locs and num not in locs:
                locs.append(num)

    gain_cards = []
    for m in GAIN_CARD_RE.finditer(text):
        num = int(m.group(1))
        if num in valid_cards and num not in valid_locs and num not in gain_cards:
            gain_cards.append(num)

    lose_cards = []
    for m in LOSE_CARD_RE.finditer(text):
        num = int(m.group(1))
        if num in valid_cards and num not in valid_locs and num not in lose_cards:
            lose_cards.append(num)

    other_cards = []
    for m in OTHER_CARD_RE.finditer(text):
        num = int(m.group(1))
        if (
            num in valid_cards
            and num not in valid_locs
            and num not in gain_cards
            and num not in lose_cards
            and num not in other_cards
        ):
            other_cards.append(num)

    secrets = []
    for m in SECRET_REF_RE.finditer(text):
        num = int(m.group(1))
        if num in valid_secrets and num not in secrets:
            secrets.append(num)

    story_refs = []
    seen_sr = set()
    for m in BOOK_REF_RE.finditer(text):
        bcode = BOOK_NAME_TO_CODE[m.group(1)]
        num = int(m.group(2))
        key = (bcode, num)
        if key not in seen_sr:
            seen_sr.add(key)
            story_refs.append({"book": bcode, "entry": num})

    return {
        "locations": locs,
        "gain_cards": gain_cards,
        "lose_cards": lose_cards,
        "other_cards": other_cards,
        "secrets": secrets,
        "stories": story_refs,
    }


def unique_fields(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate key in OCR snapshot")
    return result


# These OCR rows truncate destinations preserved in the original transcription.
KEEP_DEPART_TEXT = {
    "story:depart:0602:01",
    "story:depart:0611:02",
    "story:depart:0657:01",
}


def apply_ocr(books, pdfs):
    path = ROOT / "data/ocr-rebuilt-stories.json"
    snapshot = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_fields)["books"]
    if set(snapshot) != set(books) or set(books) != set(BOOK_ORDER):
        raise ValueError("OCR book mismatch")
    limits = {p["code"]: p["pages"] for p in pdfs if p.get("pdf")}
    seen = set()
    for code, book in books.items():
        rows = snapshot[code]["entries"]
        if snapshot[code]["code"] != code or rows.keys() != book["entries"].keys():
            raise ValueError("OCR UID set mismatch")
        for uid, entry in book["entries"].items():
            row = rows[uid]
            number = entry["entry"]
            # The snapshot uses the corrected numbers from the layout pass.
            if code == "depart" and number > 999:
                number //= 10
            if uid in seen or row["entry"] != number or any(
                row[k] != entry[k] for k in ("uid", "book", "occurrence")
            ):
                raise ValueError("Duplicate or mismatched OCR identity")
            seen.add(uid)
            page, source = row["page"], row["page_source"]
            if code == "card-action":
                valid = page is None and source == "non_pdf_card"
            else:
                valid = (type(page) is int and 1 <= page <= limits[code]
                         and source in ("ocr_exact", "inferred", "existing"))
            if not valid or not all(isinstance(row[k], str) for k in ("heading", "text")):
                raise ValueError("Invalid OCR fields")
            if type(row["cost"]) is not int and row["cost"] not in (None, "X"):
                raise ValueError("Invalid OCR cost")
            if uid in KEEP_DEPART_TEXT:
                row["text"] = re.sub(r"(?<=[一-鿿])[ \t]+(?=[一-鿿])", "", entry["text"])
            entry.update({k: row[k] for k in ("page", "page_source", "cost", "heading", "text")})
    if len(seen) != 7166 or len(books["card-action"]["entries"]) != 1:
        raise ValueError("Unexpected OCR corpus size")


def main():
    with open(META_DIR / "cards.json", encoding="utf-8") as f:
        raw_cards = json.load(f)
    with open(META_DIR / "stories.json", encoding="utf-8") as f:
        raw_stories = json.load(f)
    with open(META_DIR / "books.json", encoding="utf-8") as f:
        raw_books = json.load(f)

    valid_cards = {int(c["id"]) for c in raw_cards.values()}
    valid_locs = {int(c["id"]) for c in raw_cards.values() if c.get("group") == "location"}
    valid_secrets = {
        int(e["entry"])
        for e in raw_stories.get("secrets", {}).get("entries", {}).values()
        if e.get("entry") is not None
    }

    referenced_uids = set()
    region_by_loc = {}

    for c in raw_cards.values():
        cid = int(c["id"])
        for st in c.get("stories") or []:
            auid = st.get("action_uid") or ""
            euid = st.get("event_uid")
            if auid.startswith("scene-action:"):
                act_txt = (st.get("action") or "").strip()
                m = SCENE_REGION_RE.match(act_txt)
                if m and cid in valid_locs:
                    region_by_loc[cid] = m.group(1)
            else:
                if euid:
                    referenced_uids.add(euid)
        for dinfo in (c.get("directions") or {}).values():
            if dinfo and dinfo.get("event_uid"):
                referenced_uids.add(dinfo["event_uid"])

    cleaned_books = {}
    stats = {"dropped_noise": 0, "merged_continuations": 0, "total_entries": 0, "broken_refs": 0}

    for bcode in BOOK_ORDER:
        if bcode not in raw_stories:
            continue
        bdata = raw_stories[bcode]
        raw_entries = bdata.get("entries", {})
        raw_book_lookup = bdata.get("lookup", {})

        entries_out = {}
        lookup_out = {}

        for key_str, uid_list in raw_book_lookup.items():
            kept_uids = []
            for uid in uid_list:
                e = raw_entries.get(uid)
                if not e:
                    continue
                occ = e.get("occurrence", 1)
                cost = e.get("cost")
                text = (e.get("text") or "").strip()
                raw_heading = (e.get("heading") or "").strip()
                heading = clean_heading(raw_heading)
                is_referenced = uid in referenced_uids

                if occ > 1 and cost is None and kept_uids and not is_referenced:
                    if len(text) <= 6 and re.fullmatch(r"[\d。．.,，\s]+", text):
                        stats["dropped_noise"] += 1
                        continue
                    prev = entries_out[kept_uids[-1]]
                    is_blank_or_punct_heading = (
                        not heading
                        or re.fullmatch(r"[\d。．.,，、；;：:\s]+", heading) is not None
                        or heading == prev["heading"]
                        or heading == text
                    )
                    if is_blank_or_punct_heading:
                        if text and text not in prev["text"]:
                            prev["text"] = (prev["text"] + "\n" + text).strip()
                        stats["merged_continuations"] += 1
                        continue

                if bcode == "look":
                    entry_num = int(e["entry"])
                    if re.fullmatch(r"[A-Z]", raw_heading):
                        region_by_loc[entry_num] = raw_heading
                    else:
                        rm = re.search(r"[（(]([A-Z])[）)]", raw_heading + " " + text)
                        if rm:
                            region_by_loc[entry_num] = rm.group(1)

                entries_out[uid] = {
                    "uid": uid,
                    "book": bcode,
                    "entry": int(e["entry"]),
                    "heading": heading,
                    "cost": cost,
                    "direction": (e.get("direction") or "").strip(),
                    "text": text,
                    "occurrence": occ,
                }
                kept_uids.append(uid)

            if kept_uids:
                lookup_out[str(key_str)] = kept_uids

        cleaned_books[bcode] = {
            "code": bcode,
            "title": bdata.get("title", bcode),
            "entries": entries_out,
            "lookup": lookup_out,
        }

    apply_ocr(cleaned_books, raw_books)
    for book in cleaned_books.values():
        for item in book["entries"].values():
            item["refs"] = extract_refs(item["text"], valid_locs, valid_cards, valid_secrets)
            stats["total_entries"] += 1

    raw_all_uids = {uid for b in raw_stories.values() for uid in b.get("entries", {})}
    all_valid_uids = {uid for b in cleaned_books.values() for uid in b["entries"]}
    stats["etl_broken_refs"] = sum(1 for u in referenced_uids if u in raw_all_uids and u not in all_valid_uids)
    stats["raw_missing_refs"] = sum(1 for u in referenced_uids if u not in raw_all_uids)

    cards_out = {}
    characters = []
    filtered_scene_actions = 0

    for cid_str, c in raw_cards.items():
        cid = int(c["id"])
        is_loc = c.get("group") == "location"

        clean_stories = []
        seen_euids = set()
        for st in c.get("stories") or []:
            auid = st.get("action_uid") or ""
            if auid.startswith("scene-action:"):
                filtered_scene_actions += 1
                continue
            euid = st.get("event_uid")
            if euid and euid in seen_euids:
                continue
            if euid:
                seen_euids.add(euid)
            clean_stories.append(
                {
                    "action_uid": auid,
                    "action": st.get("action") or "",
                    "family": st.get("family") or "",
                    "event_uid": euid,
                    "book": st.get("book"),
                    "entry": st.get("entry"),
                    "repeatable": bool(st.get("repeatable", False)),
                }
            )

        item = {
            "id": cid,
            "number": c["number"],
            "name": c.get("name", f"卡牌 {c['number']}"),
            "group": c.get("group", "other"),
            "group_zh": c.get("group_zh", "其他"),
            "card_type": c.get("card_type", "other"),
            "tags": c.get("tags", []),
            "description": (c.get("description") or "").strip(),
            "dice_slots": c.get("dice_slots") or [],
            "boost_slots": c.get("boost_slots") or [],
            "initial_reinforcement": c.get("initial_reinforcement"),
            "orientation": c.get("orientation"),
            "image_width": c.get("image_width"),
            "image_height": c.get("image_height"),
            "image": c.get("image") or f"cards/{c['number']}.jpg",
            "thumb": c.get("thumb") or f"thumbs/{c['number']}.jpg",
            "stories": clean_stories,
        }
        if is_loc:
            item["region"] = region_by_loc.get(cid)
            dirs = {}
            for dname in ("north", "east", "south", "west"):
                dinfo = (c.get("directions") or {}).get(dname)
                if dinfo:
                    dirs[dname] = {
                        "destination": dinfo.get("destination"),
                        "event_uid": dinfo.get("event_uid"),
                        "book": dinfo.get("book"),
                        "cost": dinfo.get("cost"),
                        "availability": dinfo.get("availability"),
                    }
            item["directions"] = dirs

        cards_out[str(cid)] = item
        if "character_card" in item["tags"]:
            characters.append({"id": cid, "number": item["number"], "name": item["name"]})

    characters.sort(key=lambda x: x["id"])

    lookup_out = {}
    for cid_str, c in cards_out.items():
        uids = []
        seen = set()
        for st in c["stories"]:
            u = st.get("event_uid")
            if u and u in all_valid_uids and u not in seen:
                seen.add(u)
                uids.append(u)
        for bcode in BOOK_ORDER:
            if bcode not in cleaned_books:
                continue
            if c["group"] != "location" and bcode == "depart":
                continue
            for u in cleaned_books[bcode]["lookup"].get(cid_str, []):
                if u in all_valid_uids and u not in seen:
                    seen.add(u)
                    uids.append(u)
        if uids:
            lookup_out[cid_str] = uids

    pdfs = [
        {
            "code": b["code"],
            "title": b["title"],
            "pdf": b.get("pdf"),
            "pages": b.get("pages"),
        }
        for b in raw_books
        if b.get("pdf")
    ]

    output = {
        "meta": {
            "version": 2,
            "stats": {
                **stats,
                "filtered_scene_actions": filtered_scene_actions,
                "cards": len(cards_out),
                "locations": len(valid_locs),
                "regions_detected": len(region_by_loc),
                "characters": len(characters),
                "lookup_keys": len(lookup_out),
            },
            "characters": characters,
            "start_locations": [
                {"id": 2, "number": "0002", "skill": "移动"},
                {"id": 3, "number": "0003", "skill": "查看"},
                {"id": 4, "number": "0004", "skill": "接触"},
                {"id": 5, "number": "0005", "skill": "帮助"},
                {"id": 6, "number": "0006", "skill": "获取"},
                {"id": 7, "number": "0007", "skill": "压制"},
            ],
            "pdfs": pdfs,
        },
        "cards": cards_out,
        "books": cleaned_books,
        "lookup": lookup_out,
    }

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # Publish only after all passes succeed, including layout integrity checks.
    with tempfile.TemporaryDirectory(dir=OUT_DIR) as tmp:
        staged = Path(tmp) / OUT_FILE.name
        staged.write_text(json.dumps(output, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        for script in ("clean_app_data.py", "build_planet_layout.py"):
            subprocess.run([sys.executable, ROOT / "scripts" / script, staged], check=True)
        staged.replace(OUT_FILE)

    size_mb = OUT_FILE.stat().st_size / (1024 * 1024)
    print(f"Built {OUT_FILE} ({size_mb:.2f} MB)")
    print("Stats:", json.dumps(output["meta"]["stats"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
