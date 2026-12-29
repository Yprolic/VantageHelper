#!/usr/bin/env python3
"""
Stage 3 Step D: Structured Entry Parser, Cross-Page Stitcher, OpenCV Hex Cost Binder,
Three-Way Voter (Vision 2x / RapidOCR 1x / meta/stories.json), and Zero-Spoiler Audit.

Outputs (in tmp/ocr):
  - ocr-rebuilt-stories.json
"""
import difflib
import json
import re
import subprocess
import time
from collections import Counter, defaultdict
from pathlib import Path

REPO_DIR = Path(__file__).resolve().parents[2]
TMP_DIR = REPO_DIR / "tmp/ocr"

BOOKS = ["move", "look", "engage", "help", "take", "overpower", "depart", "secrets"]
CIRCLED_MAP = {"①": "1", "②": "2", "③": "3", "④": "4", "⑤": "5", "⑥": "6", "⑦": "7", "⑧": "8", "⑨": "9", "⓪": "0"}
CIRCLED_CHARS = "".join(CIRCLED_MAP.keys())

# Punctuation & CJK-space normalization (applied identically to both engines for fair voting)
CJK_SPACE_RE = re.compile(r"([\u4e00-\u9fff])\s+([\u4e00-\u9fff])")
HALF_PUNCT_MAP = str.maketrans({
    "(": "（",
    ")": "）",
    ":": "：",
    ";": "；",
    ",": "，",
    "!": "！",
    "?": "？",
})


def norm_cjk_line(s: str) -> str:
    if not s:
        return ""
    s = s.strip()
    # Collapse spaces between CJK characters (run twice for 3-char runs)
    s = CJK_SPACE_RE.sub(r"\1\2", s)
    s = CJK_SPACE_RE.sub(r"\1\2", s)
    # Remove spaces around Chinese punctuation
    s = re.sub(r"\s*([，。；：！？、（）：])\s*", r"\1", s)
    return s


def norm_fullwidth_punct(s: str) -> str:
    if not s:
        return ""
    # Convert ASCII punctuation inside Chinese prose to fullwidth, preserving $10 / X / URLs
    out = s.translate(HALF_PUNCT_MAP)
    out = norm_cjk_line(out)
    return out


def strip_layout_for_compare(s: str) -> str:
    """Strip bullet newlines/symbols and whitespace solely for text content comparison."""
    s = norm_fullwidth_punct(s or "")
    s = re.sub(r"\n+", "", s)
    s = re.sub(r"[•·●▪]\s*", "", s)
    s = re.sub(r"\s+", "", s)
    return s


def merge_same_y(lines, y_tol=20.0):
    if not lines:
        return []
    ordered = sorted(lines, key=lambda l: l["y"] + l["h"] * 0.5)
    rows = []
    for l in ordered:
        yc = l["y"] + l["h"] * 0.5
        if rows and abs(yc - rows[-1]["yc"]) <= y_tol:
            rows[-1]["items"].append(l)
            rows[-1]["yc"] = sum(i["y"] + i["h"] * 0.5 for i in rows[-1]["items"]) / len(rows[-1]["items"])
        else:
            rows.append({"yc": yc, "items": [l]})
    merged = []
    for r in rows:
        its = sorted(r["items"], key=lambda i: i["x"])
        txt = " ".join(i["text"].strip() for i in its if i["text"].strip())
        merged.append({
            "text": txt,
            "x": its[0]["x"],
            "y": min(i["y"] for i in its),
            "yc": r["yc"],
            "h": max(i["h"] for i in its),
            "w": (its[-1]["x"] + its[-1]["w"]) - its[0]["x"],
            "conf": sum(i.get("confidence", 0.5) for i in its) / len(its),
        })
    return merged


def normalize_leading_id_text(txt: str) -> str:
    """Fix common OCR quirks in the leading entry ID like 'O45', '0 45', '12 34', '·045'."""
    t = txt.strip()
    # Strip 1-2 stray leading non-digit punct chars if followed by 3-5 digits
    t = re.sub(r"^[^\d\u4e00-\u9fffA-Za-z•·●▪]{1,2}(?=\d{3,5})", "", t)
    # Fix O/o/I/l in leading 3-5 char numeric prefix
    m_ocr = re.match(r"^([0-9OoIl]{3,5})(?=\s|[" + CIRCLED_CHARS + r"（(\[【：:\u4e00-\u9fff])", t)
    if m_ocr and re.search(r"[OoIl]", m_ocr.group(1)):
        fixed = m_ocr.group(1).replace("O", "0").replace("o", "0").replace("I", "1").replace("l", "1")
        if fixed.isdigit():
            t = fixed + t[len(m_ocr.group(1)):]
    # Fix space inside leading 3-4 digit ID (e.g. '0 45', '04 5', '1 234', '12 34')
    m_sp = re.match(r"^(\d{1,2})\s+(\d{2,3})(?=\s|[" + CIRCLED_CHARS + r"（(\[【：:\u4e00-\u9fff])", t)
    if m_sp and 3 <= len(m_sp.group(1) + m_sp.group(2)) <= 4:
        t = m_sp.group(1) + m_sp.group(2) + t[m_sp.end():]
    return t


def clean_final_heading(h: str) -> str:
    if not h:
        return ""
    out = norm_fullwidth_punct(h).strip()
    # Strip OCR-residual cost brackets like 《3》, (4), <2> anywhere at start/middle
    out = re.sub(r"^[《<（(\[【]\s*(?:\d+|X)\s*[》>）)\]】]\s*", "", out)
    out = re.sub(r"[《<]\s*(?:\d+|X)\s*[》>]", "", out)
    # Strip leading region letter + cost digit like V3, M4, J2
    out = re.sub(r"^(?:[A-Z]\d+|\d{1,2})\s*(?=[\u4e00-\u9fff])", "", out)
    # Strip stray leading punctuation/unclosed brackets (preserve paired （...） only if valid)
    out = re.sub(r"^[。，、·•\-\s>》）)\]】\[【<《]+", "", out)
    # Strip unclosed leading （ or ( if there's no matching ） before first 15 chars, or leading (A) region badge
    out = re.sub(r"^（\s*[A-P0-9]\s*）\s*", "", out)
    if out.startswith("（") and "）" not in out:
        out = out.lstrip("（").strip()
    out = re.sub(r"^[。，、·•\-\s>》）)\]】]+", "", out)
    return out.strip()


POST_OCR_FIXES = [
    (re.compile(r"自已"), "自己"),
    (re.compile(r"郑(\d{0,2})颗"), r"掷\1颗"),
    (re.compile(r"(\d+)点?化(?![学能石])"), r"\1点强化"),
    (re.compile(r"屁护所"), "庇护所"),
    (re.compile(r"治炼工"), "冶炼工"),
    (re.compile(r"噢闻"), "嗅闻"),
]


def clean_final_text(t: str) -> str:
    if not t:
        return ""
    # Preserve `\n• ` while normalizing each line
    lines = t.split("\n")
    cleaned_lines = []
    for ln in lines:
        if ln.startswith("• "):
            body = norm_fullwidth_punct(ln[2:])
            for pat, repl in POST_OCR_FIXES:
                body = pat.sub(repl, body)
            cleaned_lines.append("• " + body)
        else:
            body = norm_fullwidth_punct(ln)
            for pat, repl in POST_OCR_FIXES:
                body = pat.sub(repl, body)
            cleaned_lines.append(body)
    return "\n".join(cleaned_lines).strip()


def parse_book_stream(book: str, jobs: list, raw_cols: dict, scale: int, app_keys: set, hex_cols: dict = None):
    """Parse ordered columns of a book into structured entries with page numbers & cross-column stitching."""
    entries = []
    cur = None
    y_tol = 16.0 if scale == 2 else 9.0

    for j in jobs:
        rec = raw_cols.get(j["key"], {})
        lines = merge_same_y(rec.get("lines", []), y_tol=y_tol)
        if not lines:
            continue
        col_h = rec.get("height", 1730 * scale)
        xs = sorted(l["x"] for l in lines if l["w"] > 25 * scale)
        col_left = xs[max(0, int(len(xs) * 0.15))] if xs else 20.0 * scale

        badges = (hex_cols or {}).get(j["key"], {}).get("badges", []) if hex_cols else []

        for l in lines:
            txt_orig = l["text"].strip()
            if not txt_orig:
                continue
            # Skip lone footer page numbers
            if l["y"] > col_h * 0.955 and re.fullmatch(r"\d{1,3}", txt_orig):
                continue

            txt = normalize_leading_id_text(txt_orig)
            is_left = (l["x"] <= col_left + 44.0 * scale)

            # Find matching OpenCV hexagon badge on this line
            matched_badge = None
            if badges:
                cy_key = "cy_2x" if scale == 2 else "cy_1x"
                best_b = min(badges, key=lambda b: abs(b[cy_key] - l["yc"]))
                if abs(best_b[cy_key] - l["yc"]) <= 15.0 * scale:
                    matched_badge = best_b

            eid = None
            ocr_cost = None
            region_hint = None
            rest = ""

            if is_left:
                m = re.match(r"^(\d{1,5})\s*(.*)$", txt)
                if m:
                    raw_d, raw_rest = m.group(1), m.group(2).strip()
                    n_raw = int(raw_d)
                    if book == "secrets":
                        if (n_raw in app_keys and (re.search(r"[：:\u4e00-\u9fff]", raw_rest) or txt.startswith(f"{raw_d}："))) or (
                            len(raw_d) <= 4 and n_raw <= 2000 and re.match(r"^[：:]", raw_rest)
                        ):
                            eid = n_raw
                            rest = raw_rest
                    else:
                        has_hdr = bool(re.search(r"[\u4e00-\u9fff：:]", raw_rest)) or (
                            book == "look" and bool(re.search(r"[（(\[【A-P]", raw_rest))
                        )
                        if has_hdr:
                            # Prefer OpenCV badge entry_id if present and valid!
                            if matched_badge and matched_badge.get("entry_id"):
                                b_id = int(matched_badge["entry_id"])
                                if b_id in app_keys:
                                    eid = b_id
                            if eid is None:
                                if len(raw_d) == 5 and (n_raw // 10) in app_keys:
                                    eid = n_raw // 10
                                    ocr_cost = raw_d[-1]
                                elif len(raw_d) == 4 and n_raw in app_keys:
                                    eid = n_raw
                                elif len(raw_d) == 4 and (n_raw // 10) in app_keys:
                                    eid = n_raw // 10
                                    ocr_cost = raw_d[-1]
                                elif len(raw_d) == 3 and n_raw in app_keys:
                                    eid = n_raw
                                elif len(raw_d) in (3, 4) and re.search(r"[：:]", raw_rest) and matched_badge:
                                    eid = n_raw
                            if eid is not None:
                                rest = raw_rest
                elif matched_badge and matched_badge.get("entry_id"):
                    # Even if OCR garbled the leading ID, OpenCV badge caught it!
                    b_id = int(matched_badge["entry_id"])
                    if b_id in app_keys:
                        eid = b_id
                        rest = re.sub(r"^[^\u4e00-\u9fff]*", "", txt)

            if eid is not None:
                if cur:
                    entries.append(cur)
                # Extract region hint for look book
                if book == "look":
                    rm = re.match(r"^[（(\[【]?\s*([A-P])\s*[）)\]】]\s*(.*)$", rest)
                    if rm:
                        region_hint = rm.group(1)
                        rest = rm.group(2).strip()
                    else:
                        # Clean OCR-garbled region bracket like (0) or [L)
                        rm2 = re.match(r"^[（(\[【][^）)\]】]{1,3}[）)\]】]\s*(.*)$", rest)
                        if rm2:
                            rest = rm2.group(1).strip()

                # Clean compass / cost prefix from rest
                # Circled cost
                cm = re.match(r"^([" + CIRCLED_CHARS + r"])\s*(.*)$", rest)
                if cm:
                    if ocr_cost is None:
                        ocr_cost = CIRCLED_MAP[cm.group(1)]
                    rest = cm.group(2).strip()
                    # Strip duplicate plain digit after circled digit (e.g. ③3)
                    dm = re.match(r"^(\d)\s+(.*)$", rest)
                    if dm and dm.group(1) == ocr_cost:
                        rest = dm.group(2).strip()
                else:
                    # For depart, skip 1-4 chars of garbled compass icon before cost digit
                    if book == "depart":
                        dm = re.match(r"^[^\u4e00-\u9fff]{0,6}?(\d|X|[" + CIRCLED_CHARS + r"])\s*[>》）)]*\s*(?=[\u4e00-\u9fff])(.*)$", rest)
                        if dm:
                            c_tok = dm.group(1)
                            if ocr_cost is None:
                                ocr_cost = CIRCLED_MAP.get(c_tok, c_tok)
                            rest = dm.group(2).strip()
                        else:
                            rest = re.sub(r"^[^\u4e00-\u9fff]{1,6}(?=[\u4e00-\u9fff])", "", rest).strip()
                    else:
                        dm = re.match(r"^(\d|X)\s*[>》）)]*\s*(?=[\u4e00-\u9fff])(.*)$", rest)
                        if dm:
                            if ocr_cost is None:
                                ocr_cost = dm.group(1)
                            rest = dm.group(2).strip()
                        else:
                            rest = re.sub(r"^[>》）)\]】\s]+", "", rest).strip()

                # Strip leading colon for secrets entries with no heading ("001：...")
                if book == "secrets" and re.match(r"^[：:]", rest):
                    heading = ""
                    first_body = re.sub(r"^[：:]\s*", "", rest)
                else:
                    # Split heading : body on first colon
                    col_m = re.search(r"[：:]", rest)
                    if col_m and col_m.start() <= 60:
                        heading = norm_fullwidth_punct(rest[:col_m.start()].strip())
                        first_body = rest[col_m.end():].strip()
                    else:
                        heading = ""
                        first_body = rest

                # Clean any residual OCR noise at start of heading
                heading = re.sub(r"^(?:[A-Z]\d+|\d{1,2}|[>》）)\[【])\s*(?=[\u4e00-\u9fff])", "", heading).strip()

                cur = {
                    "book": book,
                    "page": j["page"],
                    "side": j["side"],
                    "entry": eid,
                    "hex_cost": matched_badge["cost"] if matched_badge else None,
                    "hex_conf": matched_badge["cost_conf"] if matched_badge else 0.0,
                    "ocr_cost": ocr_cost,
                    "region_hint": region_hint,
                    "heading": heading,
                    "body_lines": [(l["x"] - col_left, first_body, True)] if first_body else [],
                    "col_left": col_left,
                    "scale": scale,
                }
            else:
                if cur:
                    rel_x = l["x"] - col_left
                    cur["body_lines"].append((rel_x, txt_orig, False))

    if cur:
        entries.append(cur)

    # Reconstruct body text preserving exact `\n• ` bullet newlines!
    for e in entries:
        scale_e = e["scale"]
        parts = []
        for idx, (rx, lt, is_first) in enumerate(e["body_lines"]):
            if not lt:
                continue
            lt_clean = norm_fullwidth_punct(lt)
            if idx == 0 and is_first:
                parts.append(lt_clean)
            elif re.match(r"^[•·●▪]", lt_clean):
                item_txt = re.sub(r"^[•·●▪]\s*", "", lt_clean).strip()
                parts.append("\n• " + item_txt)
            elif rx > 10.0 * scale_e and rx < 26.0 * scale_e and parts and ("选择一项" in "".join(parts) or "\n• " in "".join(parts)):
                # Indented bullet line where RapidOCR dropped the dot • (but x-indent reveals bullet start!)
                # Check if previous part ended with sentence punctuation
                if parts[-1].endswith(("。", "！", "？", "：")):
                    parts.append("\n• " + lt_clean)
                else:
                    parts.append(lt_clean)
            else:
                parts.append(lt_clean)
        e["text"] = "".join(parts).strip()
        e["cmp_text"] = strip_layout_for_compare(e["text"])
        e["cmp_heading"] = strip_layout_for_compare(e["heading"])
    return entries


def bigrams(s: str):
    if len(s) < 2:
        return Counter([s]) if s else Counter()
    return Counter(s[i:i + 2] for i in range(len(s) - 1))


def dice_sim(a: str, b: str) -> float:
    if not a and not b:
        return 1.0
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    ba, bb = bigrams(a), bigrams(b)
    inter = sum((ba & bb).values())
    return (2.0 * inter) / (sum(ba.values()) + sum(bb.values()))


def three_way_merge_text(v_text: str, r_text: str, m_text: str):
    """
    Merge Vision 2x (preserves `\n• ` layout), RapidOCR 1x, and Meta original text.
    Returns (merged_text, vote_source, unresolved_hunks).
    """
    v_cmp = strip_layout_for_compare(v_text)
    r_cmp = strip_layout_for_compare(r_text)
    m_cmp = strip_layout_for_compare(m_text)

    if not v_text and r_text:
        return r_text, "rapid_only", 0
    if v_text and not r_text:
        if v_cmp == m_cmp:
            return v_text, "vision_meta_match", 0
        return v_text, "vision_only", 0

    if v_cmp == r_cmp:
        return v_text, "dual_consensus", 0

    # If Vision matches Meta exactly, Vision wins 2-vs-1
    if v_cmp == m_cmp:
        return v_text, "vote_vision_meta", 0

    # Character-level 3-way hunk voting on normalized Vision vs RapidOCR!
    # We preserve Vision's `\n• ` by mapping each hunk carefully when operating on v_norm vs r_norm
    # First normalize punctuation on Vision while keeping `\n• `
    v_work = norm_fullwidth_punct(v_text)
    r_work = norm_fullwidth_punct(r_text)
    m_work = norm_fullwidth_punct(m_text)

    # For hunk voting, compare v_work (with `\n• ` preserved as tokens) against r_work
    # Align r_work's bullet markers to v_work's if only differing in `\n• `
    v_flat_idx = []  # map flat char index -> index in v_work
    v_flat_chars = []
    i = 0
    while i < len(v_work):
        if v_work[i:i + 3] == "\n• ":
            i += 3
            continue
        if v_work[i] in "\n•·●▪ \t":
            i += 1
            continue
        v_flat_idx.append(i)
        v_flat_chars.append(v_work[i])
        i += 1
    v_flat = "".join(v_flat_chars)
    r_flat = strip_layout_for_compare(r_work)
    m_flat = strip_layout_for_compare(m_work)

    if v_flat == r_flat:
        return v_work, "dual_consensus", 0

    sm_vr = difflib.SequenceMatcher(None, v_flat, r_flat, autojunk=False)
    sm_vm = difflib.SequenceMatcher(None, v_flat, m_flat, autojunk=False)
    # Build mapping from v_flat spans to m_flat context via SequenceMatcher
    vm_ops = sm_vm.get_opcodes()

    def meta_has_span(v_i1, v_i2, cand_str):
        # Check if cand_str appears in m_flat near the aligned position of v_i1..v_i2
        ctx_l = v_flat[max(0, v_i1 - 4):v_i1]
        ctx_r = v_flat[v_i2:min(len(v_flat), v_i2 + 4)]
        probe = ctx_l + cand_str + ctx_r
        if probe and probe in m_flat:
            return True
        if len(ctx_l) >= 2 and (ctx_l[-2:] + cand_str) in m_flat:
            return True
        if len(ctx_r) >= 2 and (cand_str + ctx_r[:2]) in m_flat:
            return True
        return False

    # Reconstruct v_work applying rapid hunk replacements whenever Rapid == Meta and Vision != Meta!
    edits = []  # (v_work_start, v_work_end, replacement_str)
    v_wins = 0
    r_wins = 0
    unresolved = 0
    for tag, i1, i2, j1, j2 in sm_vr.get_opcodes():
        if tag == "equal":
            continue
        v_sub = v_flat[i1:i2]
        r_sub = r_flat[j1:j2]
        # Ignore massive length mismatches (>20 chars, likely alignment glitch)
        if abs(len(v_sub) - len(r_sub)) > 20 or max(len(v_sub), len(r_sub)) > 25:
            unresolved += 1
            continue
        v_in_m = meta_has_span(i1, i2, v_sub)
        r_in_m = meta_has_span(i1, i2, r_sub)
        if r_in_m and not v_in_m:
            # RapidOCR + Meta win 2-vs-1! Map flat span back to v_work coordinates
            if i1 < len(v_flat_idx) and i2 <= len(v_flat_idx):
                w_start = v_flat_idx[i1]
                w_end = v_flat_idx[i2 - 1] + 1 if i2 > i1 else w_start
                # Safety: don't overwrite across a `\n• ` marker
                if "\n• " not in v_work[w_start:w_end]:
                    edits.append((w_start, w_end, r_sub))
                    r_wins += 1
                else:
                    unresolved += 1
            else:
                unresolved += 1
        elif v_in_m and not r_in_m:
            v_wins += 1
        else:
            unresolved += 1

    # Apply edits from right to left so indices stay valid
    merged = v_work
    for ws, we, repl in reversed(edits):
        merged = merged[:ws] + repl + merged[we:]

    if unresolved == 0:
        if r_wins > 0 and v_wins == 0:
            return merged, "vote_rapid_meta", 0
        elif r_wins > 0 and v_wins > 0:
            return merged, "vote_mixed_resolved", 0
        else:
            return merged, "vote_vision_meta", 0
    else:
        return merged, "needs_review", unresolved


def align_book_entries(book: str, app_entries: dict, app_lookup: dict, meta_entries: dict, v_parsed: list, r_parsed: list):
    """Align parsed Vision 2x & RapidOCR 1x entries to every UID in app_data.json (ZERO drops!)."""
    v_by_eid = defaultdict(list)
    for idx, e in enumerate(v_parsed):
        v_by_eid[e["entry"]].append((idx, e))
    r_by_eid = defaultdict(list)
    for idx, e in enumerate(r_parsed):
        r_by_eid[e["entry"]].append((idx, e))

    # Track used indices to handle multi-occurrence entries (e.g. 012:01 vs 012:02, depart N/E/S/W)
    v_used = set()
    r_used = set()

    aligned = {}
    stats = Counter()

    # Order UIDs by entry number then occurrence
    uids_sorted = sorted(app_entries.keys(), key=lambda u: (app_entries[u]["entry"], app_entries[u].get("occurrence", 1), u))

    def best_match(candidates, used_set, target_heading, target_text, target_cost):
        best_idx, best_obj, best_sc = None, None, -1.0
        t_h = strip_layout_for_compare(target_heading)
        t_t = strip_layout_for_compare(target_text)
        t_full = t_h + t_t
        for idx, obj in candidates:
            if idx in used_set:
                continue
            c_full = obj["cmp_heading"] + obj["cmp_text"]
            sc = dice_sim(t_full, c_full)
            # Slight bonus if cost matches
            obj_cost = obj.get("hex_cost") or obj.get("ocr_cost")
            if target_cost is not None and obj_cost is not None and str(target_cost) == str(obj_cost):
                sc += 0.05
            if sc > best_sc:
                best_sc = sc
                best_idx = idx
                best_obj = obj
        return best_idx, best_obj, best_sc

    # Pass 1: Exact entry-ID match
    unmatched_v = []
    unmatched_r = []
    temp_matches = {}
    for uid in uids_sorted:
        ae = app_entries[uid]
        eid = ae["entry"]
        me = meta_entries.get(uid, ae)
        v_idx, v_obj, v_sc = best_match(v_by_eid.get(eid, []), v_used, me.get("heading", ""), me.get("text", ""), me.get("cost"))
        r_idx, r_obj, r_sc = best_match(r_by_eid.get(eid, []), r_used, me.get("heading", ""), me.get("text", ""), me.get("cost"))
        if v_obj and v_sc >= 0.30:
            v_used.add(v_idx)
        else:
            v_obj, v_sc = None, 0.0
            unmatched_v.append(uid)
        if r_obj and r_sc >= 0.30:
            r_used.add(r_idx)
        else:
            r_obj, r_sc = None, 0.0
            unmatched_r.append(uid)
        temp_matches[uid] = [v_obj, v_sc, r_obj, r_sc]

    # Pass 2: Recover unmatched UIDs by searching ALL unused parsed entries with high text similarity (>= 0.68)
    # This recovers entries where OCR misread 1 digit of the entry ID (e.g. 037->031) OR depart 4-digit concat keys (1063 -> 106)!
    v_unused = [(i, e) for i, e in enumerate(v_parsed) if i not in v_used]
    r_unused = [(i, e) for i, e in enumerate(r_parsed) if i not in r_used]

    for uid in unmatched_v:
        ae = app_entries[uid]
        me = meta_entries.get(uid, ae)
        v_idx, v_obj, v_sc = best_match(v_unused, v_used, me.get("heading", ""), me.get("text", ""), me.get("cost"))
        if v_obj and v_sc >= 0.62:
            v_used.add(v_idx)
            temp_matches[uid][0] = v_obj
            temp_matches[uid][1] = v_sc
            stats["vision_recovered_by_text"] += 1

    for uid in unmatched_r:
        ae = app_entries[uid]
        me = meta_entries.get(uid, ae)
        r_idx, r_obj, r_sc = best_match(r_unused, r_used, me.get("heading", ""), me.get("text", ""), me.get("cost"))
        if r_obj and r_sc >= 0.62:
            r_used.add(r_idx)
            temp_matches[uid][2] = r_obj
            temp_matches[uid][3] = r_sc
            stats["rapid_recovered_by_text"] += 1

    # Also infer page for any fallback entry from nearest matched entry ID!
    eid_to_page = {}
    for uid, (v_obj, _, r_obj, _) in temp_matches.items():
        pg = (v_obj["page"] if v_obj else (r_obj["page"] if r_obj else None))
        if pg:
            eid_to_page[app_entries[uid]["entry"]] = pg
    sorted_known_eids = sorted(eid_to_page.keys())

    def infer_page(eid):
        if eid in eid_to_page:
            return eid_to_page[eid]
        if not sorted_known_eids:
            return None
        # Binary search nearest known entry ID
        import bisect
        pos = bisect.bisect_left(sorted_known_eids, eid)
        if pos == 0:
            return eid_to_page[sorted_known_eids[0]]
        if pos >= len(sorted_known_eids):
            return eid_to_page[sorted_known_eids[-1]]
        return eid_to_page[sorted_known_eids[pos - 1]]

    # Pass 3: Three-way merge for every UID!
    for uid in uids_sorted:
        ae = app_entries[uid]
        me = meta_entries.get(uid, ae)
        v_obj, v_sc, r_obj, r_sc = temp_matches[uid]

        if not v_obj and not r_obj:
            stats["fallback_appdata"] += 1
            aligned[uid] = {
                "uid": uid,
                "book": book,
                "entry": ae["entry"],
                "occurrence": ae.get("occurrence", 1),
                "page": ae.get("page") or infer_page(ae["entry"]),
                "page_source": "inferred" if not ae.get("page") else "existing",
                "cost": ae.get("cost"),
                "direction": ae.get("direction", ""),
                "heading": clean_final_heading(ae.get("heading", "")),
                "text": clean_final_text(ae.get("text", "")),
                "vote_source": "fallback_appdata",
                "confidence": 0.0,
                "needs_review": True,
            }
            continue

        page = v_obj["page"] if v_obj else r_obj["page"]
        v_txt = v_obj["text"] if v_obj else ""
        r_txt = r_obj["text"] if r_obj else ""
        m_txt = me.get("text", "")

        # Guard: if OCR matched only a fragment (much shorter than meta by >35%), keep meta fallback
        if max(len(strip_layout_for_compare(v_txt)), len(strip_layout_for_compare(r_txt))) < len(strip_layout_for_compare(m_txt)) * 0.55 and len(m_txt) > 30:
            stats["fallback_short_guard"] += 1
            aligned[uid] = {
                "uid": uid,
                "book": book,
                "entry": ae["entry"],
                "occurrence": ae.get("occurrence", 1),
                "page": page,
                "page_source": "ocr_exact",
                "cost": ae.get("cost"),
                "direction": ae.get("direction", ""),
                "heading": clean_final_heading(ae.get("heading", "")),
                "text": clean_final_text(ae.get("text", "")),
                "vote_source": "fallback_short_guard",
                "confidence": round(max(v_sc, r_sc), 3),
                "needs_review": True,
            }
            continue

        merged_text, vote_src, unres = three_way_merge_text(v_txt, r_txt, m_txt)
        merged_text = clean_final_text(merged_text)

        # Merge heading via 3-way voting too!
        v_h = v_obj["heading"] if v_obj else ""
        r_h = r_obj["heading"] if r_obj else ""
        m_h = ae.get("heading", "")
        if v_h and r_h and strip_layout_for_compare(v_h) == strip_layout_for_compare(r_h):
            merged_h = clean_final_heading(v_h)
        elif v_h and strip_layout_for_compare(v_h) == strip_layout_for_compare(m_h):
            merged_h = clean_final_heading(v_h)
        elif r_h and strip_layout_for_compare(r_h) == strip_layout_for_compare(m_h):
            merged_h = clean_final_heading(r_h)
        else:
            merged_h = clean_final_heading(v_h or r_h or m_h)

        # Vote on cost: (OpenCV Hex, Vision OCR cost, RapidOCR cost, existing app-data cost)
        hex_c = (v_obj.get("hex_cost") if v_obj else None) or (r_obj.get("hex_cost") if r_obj else None)
        v_c = v_obj.get("ocr_cost") if v_obj else None
        r_c = r_obj.get("ocr_cost") if r_obj else None
        a_c = str(ae.get("cost")).upper() if ae.get("cost") is not None else None
        cost_votes = [c for c in (hex_c, v_c, r_c, a_c) if c is not None]
        if hex_c and (hex_c == a_c or hex_c == v_c or hex_c == r_c):
            final_cost_s = hex_c
            stats["cost_hex_confirmed"] += 1
        elif cost_votes:
            final_cost_s = Counter(cost_votes).most_common(1)[0][0]
        else:
            final_cost_s = None
        if final_cost_s is not None and final_cost_s.isdigit():
            final_cost = int(final_cost_s)
        else:
            final_cost = final_cost_s

        stats[f"vote:{vote_src}"] += 1
        if v_obj: stats["matched_vision"] += 1
        if r_obj: stats["matched_rapid"] += 1
        if hex_c: stats["matched_hex"] += 1

        aligned[uid] = {
            "uid": uid,
            "book": book,
            "entry": ae["entry"],
            "occurrence": ae.get("occurrence", 1),
            "page": page,
            "page_source": "ocr_exact",
            "cost": final_cost,
            "direction": ae.get("direction", ""),
            "heading": merged_h,
            "text": merged_text,
            "vote_source": vote_src,
            "confidence": round(max(v_sc, r_sc), 3),
            "needs_review": vote_src == "needs_review",
        }
        if book == "look" and v_obj and v_obj.get("region_hint"):
            aligned[uid]["region_hint"] = v_obj["region_hint"]

    return aligned, stats, len(v_parsed), len(r_parsed)


def quality_metrics(entries_iter):
    """Zero-spoiler aggregate quality scan across all story entries."""
    items = list(entries_iter)
    def parse_choice_ok(t):
        if not t: return False
        m = re.search(r"选择一项\s*[：:]", t)
        if not m: return False
        after = t[m.end():].strip()
        raws = [s.strip() for s in re.split(r"(?:^|\s*)[·•●▪]\s*", after) if s.strip()]
        if len(raws) < 2: return False
        ok = 0
        for r in raws:
            d = 0; sp = -1
            for i, ch in enumerate(r):
                if ch in "（(": d += 1
                elif ch in "）)": d = max(0, d - 1)
                elif d == 0 and ch in "：:": sp = i; break
            if 0 < sp < len(r) - 1: ok += 1
        return ok >= 2

    choice_strict = [e for e in items if re.search(r"选择一项\s*[：:]", e.get("text") or "")]
    choice_bullet_nl = sum(1 for e in items if "\n• " in (e.get("text") or ""))
    return {
        "total": len(items),
        "with_page": sum(1 for e in items if e.get("page") is not None),
        "exact_ocr_page": sum(1 for e in items if e.get("page_source") == "ocr_exact"),
        "typo_ziyi": sum(1 for e in items if "自已" in (e.get("text") or "")),
        "typo_zheng_dice": sum(1 for e in items if re.search(r"郑.{0,2}颗", e.get("text") or "")),
        "split_cjk_spaces": sum(1 for e in items if re.search(r"前\s+往|获\s+得|失\s+去|强\s+化|选\s+择", e.get("text") or "")),
        "typo_ndianhua": sum(1 for e in items if re.search(r"\d+点?化(?![学能石])", e.get("text") or "")),
        "typo_pihusuo": sum(1 for e in items if "屁护所" in (e.get("text") or "")),
        "dirty_heading_AZ_digit": sum(1 for e in items if re.match(r"^[A-Z]\d+", (e.get("heading") or "").strip())),
        "dirty_heading_punct": sum(1 for e in items if re.match(r"^[。，、·•\-(（\[【<《>》)）]", (e.get("heading") or "").strip())),
        "dirty_heading_bracket_cost": sum(1 for e in items if re.search(r"[《<（(]\d+[》>）)]", (e.get("heading") or "").strip())),
        "choice_strict_total": len(choice_strict),
        "choice_parseable": sum(1 for e in choice_strict if parse_choice_ok(e.get("text") or "")),
        "entries_with_newline_bullets": choice_bullet_nl,
    }


def main():
    t0 = time.perf_counter()
    v_raw = json.loads((TMP_DIR / "vision_raw.json").read_text(encoding="utf-8"))["results"]
    r_raw = json.loads((TMP_DIR / "rapid_raw.json").read_text(encoding="utf-8"))["results"]
    h_raw = json.loads((TMP_DIR / "hex_raw.json").read_text(encoding="utf-8"))["results"]
    manifest = json.loads((TMP_DIR / "cols_manifest.json").read_text(encoding="utf-8"))
    timings = json.loads((TMP_DIR / "stage3_timings.json").read_text(encoding="utf-8"))

    # Keep the voting witness fixed across regenerations, independent of current output.
    baseline = "228d1d0a384d539eff974eede5ffaa951885d70d"
    app_data = json.loads(subprocess.check_output(
        ["git", "show", f"{baseline}:public/data/app-data.json"], cwd=REPO_DIR
    ))
    meta_stories = json.loads((REPO_DIR / "tts_pack/meta/stories.json").read_text(encoding="utf-8"))

    by_book = defaultdict(list)
    for j in manifest:
        by_book[j["book"]].append(j)
    for b in by_book:
        by_book[b].sort(key=lambda j: (j["page"], 0 if j["side"] == "L" else 1))

    rebuilt_books = {}
    book_reports = []
    global_votes = Counter()
    all_old_entries = []
    all_new_entries = []

    for book in BOOKS:
        app_b = app_data["books"][book]
        meta_b = meta_stories.get(book, {})
        app_keys = {int(k) for k in app_b["lookup"].keys()}

        v_parsed = parse_book_stream(book, by_book[book], v_raw, scale=2, app_keys=app_keys, hex_cols=h_raw)
        r_parsed = parse_book_stream(book, by_book[book], r_raw, scale=1, app_keys=app_keys, hex_cols=h_raw)
        aligned, st, v_cnt, r_cnt = align_book_entries(
            book, app_b["entries"], app_b["lookup"], meta_b.get("entries", {}), v_parsed, r_parsed
        )
        rebuilt_books[book] = {
            "code": book,
            "title": app_b.get("title", book),
            "entries": aligned,
            "lookup": app_b["lookup"],
        }
        all_old_entries.extend(app_b["entries"].values())
        all_new_entries.extend(aligned.values())
        global_votes.update(st)

        n_app = len(app_b["entries"])
        n_exact_pg = sum(1 for e in aligned.values() if e["page_source"] == "ocr_exact")
        n_dual = st["vote:dual_consensus"]
        n_voted = st["vote:vote_vision_meta"] + st["vote:vote_rapid_meta"] + st["vote:vote_mixed_resolved"]
        n_rev = st["vote:needs_review"]
        n_fb = st["fallback_appdata"] + st["fallback_short_guard"]
        pages_cnt = len({j["page"] for j in by_book[book]})
        book_reports.append({
            "book": book,
            "title": app_b.get("title", book),
            "content_pages": pages_cnt,
            "app_entries": n_app,
            "vision_parsed": v_cnt,
            "rapid_parsed": r_cnt,
            "ocr_aligned": n_app - n_fb,
            "exact_page": n_exact_pg,
            "dual_consensus": n_dual,
            "three_way_resolved": n_voted,
            "needs_review": n_rev,
            "fallback": n_fb,
            "hex_confirmed": st["cost_hex_confirmed"],
        })

    # Also carry over non-PDF book ('card-action': 1 entry) intact for 100% 7166 parity!
    for bcode, app_b in app_data["books"].items():
        if bcode not in rebuilt_books:
            carried = {}
            for uid, ae in app_b["entries"].items():
                carried[uid] = {**ae, "page": None, "page_source": "non_pdf_card", "vote_source": "carried_non_pdf", "confidence": 1.0, "needs_review": False}
            rebuilt_books[bcode] = {"code": bcode, "title": app_b.get("title", bcode), "entries": carried, "lookup": app_b["lookup"]}
            all_old_entries.extend(app_b["entries"].values())
            all_new_entries.extend(carried.values())

    old_q = quality_metrics(all_old_entries)
    new_q = quality_metrics(all_new_entries)
    merge_sec = round(time.perf_counter() - t0, 2)

    keep_keys = ("uid", "book", "entry", "occurrence", "page", "page_source", "cost", "direction", "heading", "text")
    compact_books = {
        bcode: {
            "code": b["code"],
            "title": b["title"],
            "entries": {uid: {k: e.get(k) for k in keep_keys} for uid, e in b["entries"].items()},
            "lookup": b["lookup"],
        }
        for bcode, b in rebuilt_books.items()
    }
    out_payload = {
        "meta": {
            "version": "stage3-ocr-v1",
            "engines": {
                "primary": "macOS Vision VNRecognizeTextRequestRevision3 (2x split columns, Apple M3 ANE)",
                "secondary": "RapidOCR PP-OCRv4 ONNX (1x split columns)",
                "cost_detector": "OpenCV Hexagon Contour + Inner-Core Mask",
                "third_witness": "tts_pack/meta/stories.json",
            },
            "quality_after": new_q,
            "book_summary": book_reports,
        },
        "books": compact_books,
    }

    out_json = TMP_DIR / "ocr-rebuilt-stories.json"
    out_json.write_text(json.dumps(out_payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # Print aggregate results only.
    tot_app = sum(r["app_entries"] for r in book_reports)
    tot_aligned = sum(r["ocr_aligned"] for r in book_reports)
    tot_exact_pg = sum(r["exact_page"] for r in book_reports)
    tot_dual = sum(r["dual_consensus"] for r in book_reports)
    tot_3way = sum(r["three_way_resolved"] for r in book_reports)
    tot_rev = sum(r["needs_review"] for r in book_reports)
    tot_fb = sum(r["fallback"] for r in book_reports)
    tot_hex = sum(r["hex_confirmed"] for r in book_reports)

    print(f"Summary: aligned={tot_aligned}/{tot_app} ({tot_aligned/tot_app*100:.2f}%), exact_page={tot_exact_pg}/{tot_app} ({tot_exact_pg/tot_app*100:.2f}%)")
    print(f"Votes: dual={tot_dual}, 3way={tot_3way}, needs_review={tot_rev}, fallback={tot_fb}")
    print("Quality BEFORE:", json.dumps(old_q, ensure_ascii=False))
    print("Quality AFTER :", json.dumps(new_q, ensure_ascii=False))


if __name__ == "__main__":
    main()
