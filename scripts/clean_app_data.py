#!/usr/bin/env python3
"""
Deterministic data-cleaning pass for public/data/app-data.json.
Addresses ISSUES.md #6, #10, #12, #16 while preserving all 7166 original UIDs.
"""

from pathlib import Path
import sys
import json
import re

ROOT = Path(__file__).resolve().parents[1]
DATA_PATH = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "public/data/app-data.json"

CHARACTER_NAMES = {
    1435: "朱尔斯，舰长",
    1436: "索伦，领航员",
    1437: "埃米利安，学者",
    1438: "艾拉，医务官",
    1439: "爱丽儿，工程师",
    1440: "蒂娜，海军陆战队员",
}

MISPLACED_UIDS = {
    "story:move:1593:02",
    "story:move:1583:02",
}

TEXT_REPLACEMENTS = [
    (re.compile(r"(\d+)点化(?![学能])"), r"\1点强化"),
    (re.compile(r"郑([一二三四五六\d]{0,2})颗"), r"掷\1颗"),
    (re.compile(r"屁护所"), "庇护所"),
    (re.compile(r"啃食\s+部分"), "啃食一部分"),
    (re.compile(r"安全饮用\s+得1点生命\)"), "安全饮用（获得1点生命）"),
    (re.compile(r"(?<!如)果这么做"), "如果这么做"),
    (re.compile(r"治炼工"), "冶炼工"),
]

# Dirty OCR prefixes at the start of headings, e.g. "V3沿着...", "M4》向...", "《2）...", "（1说..."
DIRTY_HEADING_PREFIX_RE = re.compile(
    r"^(?:[VM]\d+[》>）)\s]*|[《<（(]\d{1,2}[》>）)]\s*|（\d{1,2}(?=[\u4e00-\u9fa5])|(?:\d{1,2}|[)）>》]))(?=[\u4e00-\u9fa5])"
)

RANGE_RE = re.compile(r"(\d{3,4})\s*[-–—~～]\s*(\d{3,4})")


def clean_heading(uid: str, heading: str) -> str:
    if not heading:
        return heading
    h = heading.strip().replace("自已", "自己")
    # Clean specific OCR prefix like "V3沿着..." or leading cost digit "2检查..."
    # Skip headings that are known scan fragments with 3-digit entry numbers
    if re.match(r"^\d{3,4}[\u4e00-\u9fa5]", h):
        return h
    h = DIRTY_HEADING_PREFIX_RE.sub("", h).strip()
    h = re.sub(r"郑([一二三四五六\d]{0,2})颗", r"掷\1颗", h)
    h = h.replace("治炼工", "冶炼工").replace("噢闻", "嗅闻")
    return h


def clean_text(text: str) -> str:
    if not text:
        return text
    out = text
    for pat, repl in TEXT_REPLACEMENTS:
        out = pat.sub(repl, out)
    return out


def expand_range_refs(entry: dict, all_card_ids: set[int]) -> int:
    text = entry.get("text") or ""
    refs = entry.setdefault("refs", {})
    other = refs.setdefault("other_cards", [])
    existing = set(other) | set(refs.get("gain_cards", [])) | set(refs.get("lose_cards", [])) | set(refs.get("locations", []))
    added = 0
    for m in RANGE_RE.finditer(text):
        a, b = int(m.group(1)), int(m.group(2))
        if a < b and (b - a) <= 20:
            for cid in range(a, b + 1):
                if cid in all_card_ids and cid not in existing:
                    other.append(cid)
                    existing.add(cid)
                    added += 1
    if added:
        other.sort()
    return added


def main():
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    all_card_ids = {int(k) for k in data.get("cards", {}).keys() if k.isdigit()}

    # 1. Fix character names (#16)
    for cid, name in CHARACTER_NAMES.items():
        card = data["cards"].get(str(cid))
        if card:
            card["name"] = name
    meta_chars = data.setdefault("meta", {}).get("characters", [])
    if meta_chars:
        for item in meta_chars:
            cid = int(item["id"])
            if cid in CHARACTER_NAMES:
                item["name"] = CHARACTER_NAMES[cid]
    else:
        data["meta"]["characters"] = [
            {"id": cid, "number": str(cid), "name": name}
            for cid, name in CHARACTER_NAMES.items()
        ]

    # 2. Clean text, headings, and expand range refs (#6, #10)
    fixed_texts = 0
    fixed_headings = 0
    expanded_refs = 0
    for book_code, book in data.get("books", {}).items():
        for uid, entry in book.get("entries", {}).items():
            old_t = entry.get("text", "")
            new_t = clean_text(old_t)
            if new_t != old_t:
                entry["text"] = new_t
                fixed_texts += 1

            old_h = entry.get("heading", "")
            new_h = clean_heading(uid, old_h)
            if new_h != old_h:
                entry["heading"] = new_h
                fixed_headings += 1

            expanded_refs += expand_range_refs(entry, all_card_ids)

    # 3. Mark misplaced entries and remove them from lookup indices (#12)
    removed_misplaced = 0
    for book_code, book in data.get("books", {}).items():
        for uid in MISPLACED_UIDS:
            if uid in book.get("entries", {}):
                book["entries"][uid]["misplaced"] = True
        lookup = book.get("lookup", {})
        for k, uids in list(lookup.items()):
            filtered = [u for u in uids if u not in MISPLACED_UIDS]
            if len(filtered) != len(uids):
                removed_misplaced += len(uids) - len(filtered)
                lookup[k] = filtered

    root_lookup = data.get("lookup", {})
    for k, uids in list(root_lookup.items()):
        filtered = [u for u in uids if u not in MISPLACED_UIDS]
        if len(filtered) != len(uids):
            root_lookup[k] = filtered

    DATA_PATH.write_text(
        json.dumps(data, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    print(
        f"Cleaned app-data.json: fixed_texts={fixed_texts}, fixed_headings={fixed_headings}, "
        f"expanded_refs={expanded_refs}, removed_misplaced={removed_misplaced}"
    )


if __name__ == "__main__":
    main()
