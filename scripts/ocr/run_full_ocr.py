#!/usr/bin/env python3
"""
Stage 3: Zero-Cost Dual-Engine Offline OCR Pipeline for Vantage (万境奇旅) 8 Storybooks.
- Extracts all 8 storybook PDFs (284 pages) via pdfimages.
- Dynamically detects per-page white center gutter & colored edge strips to split into 1x & 2x columns.
- Runs macOS native Vision (2x columns, 4 threads on Apple Neural Engine) via compiled Swift helper.
- Runs RapidOCR PP-OCRv4 (1x columns) + OpenCV Hexagon Cost Badge Detector (2x columns) in 4-proc Pool.
"""
import json
import multiprocessing as mp
import os
import re
import subprocess
import time
from pathlib import Path

import cv2
import numpy as np

REPO_DIR = Path(__file__).resolve().parents[2]
TMP_DIR = REPO_DIR / "tmp/ocr"
PAGES_DIR = TMP_DIR / "pages"
COLS_DIR = TMP_DIR / "cols"
BOOKS = ["move", "look", "engage", "help", "take", "overpower", "depart", "secrets"]


def detect_layout_and_split(img_path: Path, book: str, page_num: int):
    im = cv2.imread(str(img_path))
    if im is None:
        return None
    h, w = im.shape[:2]
    gray = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
    white_frac = float((gray > 235).mean())
    # Skip front/back covers (dark colored full-bleed art pages)
    if page_num == 1 or white_frac < 0.35:
        return {"book": book, "page": page_num, "skipped": True, "white_frac": round(white_frac, 3)}

    # Dynamic vertical white gutter detection in [0.38w .. 0.62w]
    body_g = gray[int(h * 0.08):int(h * 0.92), :]
    dark = (body_g < 210).mean(axis=0)
    c0, c1 = int(w * 0.38), int(w * 0.62)
    mid_dark = dark[c0:c1]
    white_mask = mid_dark < 0.005
    best_len, best_mid = 0, w // 2
    cur = 0
    for i, is_w in enumerate(white_mask):
        if is_w:
            cur += 1
            if cur > best_len:
                best_len = cur
                best_mid = c0 + i - cur // 2
        else:
            cur = 0
    # Fallback if secrets page has wide illustration crossing center
    if best_len < 10:
        # Pick x with minimum dark density near center
        best_mid = c0 + int(np.argmin(mid_dark))

    # Trim outer colored decorative strips using HSV saturation
    hsv = cv2.cvtColor(im[int(h * 0.08):int(h * 0.92), :], cv2.COLOR_BGR2HSV)
    sat_col = (hsv[:, :, 1] > 40).mean(axis=0)
    left_edge = 0
    while left_edge < int(w * 0.10) and (sat_col[left_edge] > 0.25 or dark[left_edge] > 0.30):
        left_edge += 1
    right_edge = w - 1
    while right_edge > int(w * 0.90) and (sat_col[right_edge] > 0.25 or dark[right_edge] > 0.30):
        right_edge -= 1

    # Add small safety padding past decorative strip, keep clean white margin around text
    x_l0 = max(left_edge + 2, 0)
    x_l1 = min(best_mid + 2, w)
    x_r0 = max(best_mid - 2, 0)
    x_r1 = min(right_edge - 2, w)
    y0, y1 = 42, min(h - 24, 1776)

    out_book_dir = COLS_DIR / book
    out_book_dir.mkdir(parents=True, exist_ok=True)
    jobs = []
    for side, (xa, xb) in (("L", (x_l0, x_l1)), ("R", (x_r0, x_r1))):
        crop = im[y0:y1, xa:xb]
        p1 = out_book_dir / f"p{page_num:02d}_{side}_1x.png"
        p2 = out_book_dir / f"p{page_num:02d}_{side}_2x.png"
        cv2.imwrite(str(p1), crop)
        crop2 = cv2.resize(crop, (crop.shape[1] * 2, crop.shape[0] * 2), interpolation=cv2.INTER_CUBIC)
        cv2.imwrite(str(p2), crop2)
        key = f"{book}:{page_num:02d}:{side}"
        jobs.append({
            "key": key,
            "book": book,
            "page": page_num,
            "side": side,
            "path_1x": str(p1),
            "path_2x": str(p2),
            "x_offset": xa,
            "y_offset": y0,
            "width_1x": crop.shape[1],
            "height_1x": crop.shape[0],
        })
    return {
        "book": book,
        "page": page_num,
        "skipped": False,
        "gutter_x": best_mid,
        "gutter_w": best_len,
        "left_edge": left_edge,
        "right_edge": right_edge,
        "cols": jobs,
    }


# Worker globals for multiprocessing RapidOCR + OpenCV Hexagon Cost Detector
_WORKER_OCR = None


def _init_worker():
    global _WORKER_OCR
    os.environ["OMP_NUM_THREADS"] = "1"
    os.environ["OPENBLAS_NUM_THREADS"] = "1"
    cv2.setNumThreads(1)
    from rapidocr_onnxruntime import RapidOCR
    _WORKER_OCR = RapidOCR(intra_op_num_threads=1, inter_op_num_threads=1)


def _process_col_rapid_and_hex(job):
    global _WORKER_OCR
    key = job["key"]
    book = job["book"]
    t0 = time.perf_counter()

    # 1. RapidOCR PP-OCRv4 on 1x column
    res, _ = _WORKER_OCR(job["path_1x"])
    r_lines = []
    if res:
        for box, txt, score in res:
            xs = [p[0] for p in box]
            ys = [p[1] for p in box]
            r_lines.append({
                "text": txt,
                "confidence": round(float(score), 4),
                "x": round(min(xs), 1),
                "y": round(min(ys), 1),
                "w": round(max(xs) - min(xs), 1),
                "h": round(max(ys) - min(ys), 1),
            })
    r_lines.sort(key=lambda l: (round(l["y"] / 10), l["x"]))
    t_rapid = (time.perf_counter() - t0) * 1000.0

    # 2. OpenCV Hexagon Cost Badge Detector on 2x column (skip for 'secrets' which has no cost icons)
    t1 = time.perf_counter()
    badges = []
    if book != "secrets":
        img2 = cv2.imread(job["path_2x"])
        if img2 is not None:
            gray = cv2.cvtColor(img2, cv2.COLOR_BGR2GRAY)
            _, bw = cv2.threshold(gray, 180, 255, cv2.THRESH_BINARY_INV)
            cnts, _ = cv2.findContours(bw, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            scale = 2
            # Wider x window for 'look' (has (A)-(P) before cost) & 'depart' (has compass icon before cost)
            x_min = 38 * scale
            x_max = (225 if book in ("look", "depart") else 160) * scale
            for c in cnts:
                x, y, w, h = cv2.boundingRect(c)
                if not (20 * scale <= w <= 36 * scale and 18 * scale <= h <= 31 * scale):
                    continue
                if not (x_min <= x <= x_max):
                    continue
                area = cv2.contourArea(c)
                fill = area / float(w * h)
                aspect = w / float(h)
                if not (0.60 <= fill <= 0.86 and 0.90 <= aspect <= 1.36):
                    continue
                peri = cv2.arcLength(c, True)
                approx = cv2.approxPolyDP(c, 0.04 * peri, True)
                if not (5 <= len(approx) <= 8):
                    continue
                cx, cy = x + w / 2.0, y + h / 2.0
                pts = approx.reshape(-1, 2).astype(np.float32)
                shrunk = np.round(np.array([cx, cy]) + (pts - np.array([cx, cy])) * 0.66).astype(np.int32)
                mask = np.zeros_like(gray)
                cv2.fillPoly(mask, [shrunk], 255)
                roi_g = gray[y:y + h, x:x + w]
                roi_m = mask[y:y + h, x:x + w]
                cleaned = np.where(roi_m > 0, roi_g, 255)
                pad = 16
                canvas = np.full((h + 2 * pad, w + 2 * pad), 255, dtype=np.uint8)
                canvas[pad:pad + h, pad:pad + w] = cleaned
                rec_res, _ = _WORKER_OCR.text_rec([cv2.cvtColor(canvas, cv2.COLOR_GRAY2BGR)])
                cost_txt = (rec_res[0][0].strip().upper() if rec_res and rec_res[0] else "")
                cost_conf = float(rec_res[0][1]) if rec_res and rec_res[0] else 0.0
                if not re.fullmatch(r"[0-9X]", cost_txt):
                    continue
                # Extract entry ID from far left of this header line
                id_x0 = 0
                id_x1 = max(20, x - 3 * scale)
                # For look/depart, entry ID is at far left [0..135*scale]
                if book in ("look", "depart"):
                    id_x1 = min(id_x1, 140 * scale)
                id_roi = img2[max(0, y - 5):min(img2.shape[0], y + h + 5), id_x0:id_x1]
                id_pad = cv2.copyMakeBorder(id_roi, 12, 12, 16, 16, cv2.BORDER_CONSTANT, value=(255, 255, 255))
                id_res, _ = _WORKER_OCR.text_rec([id_pad])
                id_raw = (id_res[0][0].strip() if id_res and id_res[0] else "")
                m_id = re.search(r"(\d{3,4})", id_raw)
                badges.append({
                    "x": x,
                    "y": y,
                    "w": w,
                    "h": h,
                    "cy_1x": round(cy / 2.0, 1),
                    "cy_2x": round(cy, 1),
                    "entry_id": m_id.group(1) if m_id else "",
                    "id_raw": id_raw,
                    "cost": cost_txt,
                    "cost_conf": round(cost_conf, 4),
                })
            badges.sort(key=lambda b: b["cy_2x"])
    t_hex = (time.perf_counter() - t1) * 1000.0
    return key, {"elapsed_ms": round(t_rapid, 1), "lines": r_lines}, {"elapsed_ms": round(t_hex, 1), "badges": badges}


def main():
    t_all = time.perf_counter()
    print("=== STEP A: Splitting all 8 books into 1x & 2x columns ===", flush=True)
    t_split0 = time.perf_counter()
    all_jobs = []
    pages_meta = []
    pack = REPO_DIR / "tts_pack"
    books = {b["code"]: b for b in json.loads((pack / "meta/books.json").read_text(encoding="utf-8"))}
    for book in BOOKS:
        pages = PAGES_DIR / book
        pages.mkdir(parents=True, exist_ok=True)
        pdf = pack / books[book]["pdf"]
        subprocess.run(["pdfimages", "-j", str(pdf), str(pages / "p")], check=True)
        files = sorted(pages.glob("p-*.jpg"))
        if len(files) != books[book]["pages"]:
            raise ValueError("Expected one JPEG per PDF page")
        b_cols = 0
        for idx, f in enumerate(files):
            meta = detect_layout_and_split(f, book, idx + 1)
            if meta is None:
                raise ValueError("Unreadable PDF page")
            pages_meta.append(meta)
            if not meta["skipped"]:
                all_jobs.extend(meta["cols"])
                b_cols += len(meta["cols"])
        print(f"  {book:10s}: {len(files):2d} pages -> {b_cols:2d} columns", flush=True)
    t_split = time.perf_counter() - t_split0
    print(f"Split done: {len(all_jobs)} columns in {t_split:.1f}s", flush=True)

    (TMP_DIR / "cols_manifest.json").write_text(json.dumps(all_jobs, ensure_ascii=False), encoding="utf-8")
    (TMP_DIR / "pages_meta.json").write_text(json.dumps(pages_meta, ensure_ascii=False), encoding="utf-8")

    # Prepare Swift Vision batch manifest
    vision_manifest = [{"key": j["key"], "path": j["path_2x"]} for j in all_jobs]
    v_man_path = TMP_DIR / "vision_manifest.json"
    v_out_path = TMP_DIR / "vision_raw.json"
    v_man_path.write_text(json.dumps(vision_manifest, ensure_ascii=False), encoding="utf-8")

    # Compile Swift helper
    swift_src = Path(__file__).with_name("vision_batch.swift")
    swift_bin = TMP_DIR / "vision_batch"
    print("\n=== STEP B: Compiling & running macOS Vision batch (4 threads on M3 ANE) ===", flush=True)
    subprocess.run(["swiftc", "-O", str(swift_src), "-o", str(swift_bin)], check=True)
    t_v0 = time.perf_counter()
    subprocess.run([str(swift_bin), str(v_man_path), str(v_out_path), "4"], check=True)
    t_vision = time.perf_counter() - t_v0
    print(f"Vision batch complete in {t_vision:.1f}s", flush=True)

    # Run RapidOCR + OpenCV Hexagon Cost Detector in 4 processes
    print("\n=== STEP C: Running RapidOCR PP-OCRv4 (1x) + OpenCV Hex Detector (2x) [4 procs] ===", flush=True)
    t_r0 = time.perf_counter()
    rapid_results = {}
    hex_results = {}
    with mp.Pool(processes=4, initializer=_init_worker) as pool:
        for i, (key, r_out, h_out) in enumerate(pool.imap_unordered(_process_col_rapid_and_hex, all_jobs, chunksize=4), 1):
            rapid_results[key] = r_out
            hex_results[key] = h_out
            if i % 60 == 0 or i == len(all_jobs):
                print(f"  [rapid+hex] {i}/{len(all_jobs)} done ({time.perf_counter()-t_r0:.1f}s)", flush=True)
    t_rapid = time.perf_counter() - t_r0
    print(f"RapidOCR + Hex complete in {t_rapid:.1f}s", flush=True)

    (TMP_DIR / "rapid_raw.json").write_text(json.dumps({"wall_elapsed_sec": round(t_rapid, 2), "results": rapid_results}, ensure_ascii=False), encoding="utf-8")
    (TMP_DIR / "hex_raw.json").write_text(json.dumps({"wall_elapsed_sec": round(t_rapid, 2), "results": hex_results}, ensure_ascii=False), encoding="utf-8")

    timings = {
        "split_sec": round(t_split, 2),
        "vision_sec": round(t_vision, 2),
        "rapid_plus_hex_sec": round(t_rapid, 2),
        "total_ocr_sec": round(time.perf_counter() - t_all, 2),
        "total_columns": len(all_jobs),
    }
    (TMP_DIR / "stage3_timings.json").write_text(json.dumps(timings, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\n=== TIMINGS ===", json.dumps(timings, indent=2), flush=True)


if __name__ == "__main__":
    main()
