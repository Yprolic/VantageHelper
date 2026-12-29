"""Deterministic, repeatable post-processing of the bundled OCR export."""

from pathlib import Path
import json, collections, sys, re

root = Path(__file__).resolve().parents[1] / "public/data"
data_path = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "app-data.json"
a = json.loads(data_path.read_text(encoding="utf-8"))
c = {int(k): v for k, v in a["cards"].items() if v["group"] == "location"}
dirs = {"north": (0, -1), "east": (1, 0), "west": (-1, 0), "south": (0, 1)}
surf = {i for i in c if 100 <= i <= 509 or 601 <= i <= 790}
c[770]["directions"]["north"]["destination"] = 771
adj = collections.defaultdict(list)


def edge(i, j, x, y):
    if i in surf and j in surf:
        adj[i].append((j, x, y))
        adj[j].append((i, -x, -y))


for i in surf:
    for d, (x, y) in dirs.items():
        edge(i, c[i]["directions"][d]["destination"], x, y)
pos = {241: (1, 1)}


def fill():
    q = list(pos)
    for i in q:
        for j, x, y in adj[i]:
            v = ((pos[i][0] + x) % 24, (pos[i][1] + y) % 25)
            if j in pos:
                assert pos[j] == v
            else:
                pos[j] = v
                q.append(j)
    print(len(pos), len(set(pos.values())))


fill()
depart = list(a["books"]["depart"]["entries"].values())
edges = {
    (e["entry"], e["direction"], j) for e in depart for j in e["refs"]["locations"]
}
for i, d, j in edges:
    if (
        d
        and d in ["N", "S", "E", "W"]
        and (j, dict(N="S", E="W", S="N", W="E")[d], i) in edges
    ):
        edge(i, j, *next(v for k, v in dirs.items() if k[0].upper() == d))
fill()
assert len(pos) == len(set(pos.values())) == 600


def region(x, y):
    return chr(65 + x // 6 + 4 * sum(y >= b for b in (6, 12, 19)))


for i, (x, y) in pos.items():
    assert c[i]["region"] in (None, region(x, y))
    c[i].update(region=region(x, y), atlas=dict(x=x, y=y, z=0))
for k, i in enumerate([*range(64, 76), 8, 9, 10, 11]):
    c[i].update(
        region=chr(65 + k), atlas=dict(x=2 + 6 * (k % 4), y=[2, 8, 15, 21][k // 4], z=2)
    )
# Cards without a unique surface exit use a linked entry or return anchor.
parents = {
    36: 190,
    40: 157,
    41: 94,
    42: 41,
    43: 93,
    44: 98,
    45: 96,
    46: 79,
    47: 87,
    48: 84,
    49: 86,
    77: 346,
    78: 346,
    79: 50,
    512: 643,
    514: 644,
    515: 741,
    516: 515,
    517: 515,
    563: 201,
    591: 780,
    799: 76,
    801: 9,
    14: 80,
    15: 81,
    16: 83,
    17: 88,
    18: 89,
    19: 85,
    593: 90,
    594: 91,
    595: 94,
    596: 95,
    598: 97,
    599: 99,
}


def locate(i):
    card = c[i]
    if "atlas" in card:
        return card["atlas"]
    if i < 8:
        return
    z = -1
    parent = parents.get(i)
    if 51 <= i <= 63:
        b = a["books"]["move"]
        pair = next(
            b["entries"][u]["refs"]["locations"]
            for u in b["lookup"][str(i)]
            if len(b["entries"][u]["refs"]["locations"]) == 2
        )
        parent = pair[0]
        z = 1
    elif 510 <= i <= 531:
        z = 1
    elif i == 801:
        z = 2
    elif 80 <= i <= 99:
        parent = i - 60
        z = -2
    elif 43 <= i <= 49 or i == 79:
        z = -2
    elif 14 <= i <= 19 or 593 <= i <= 599 and i != 597:
        z = -3
    if not parent:
        exits = card["directions"]
        parent = next(
            exits[d]["destination"]
            for d in ["south", "north", "east", "west"]
            if exits[d]["destination"] in surf
        )
    base = locate(parent)
    card["region"] = card["region"] or c[parent]["region"]
    card["atlas"] = dict(x=base["x"], y=base["y"], z=z)
    if 51 <= i <= 63:
        for k in ("x", "y"):
            card["atlas"][k] = (base[k] + locate(pair[1])[k]) / 2
    return card["atlas"]


for i in c:
    locate(i)
assert sum(bool(v["region"]) for v in c.values()) == 778
# PDF-checked continuations. Preserve original UIDs so old saves still resolve.
by_xy = {v: i for i, v in pos.items()}
pages = {
    130: 4,
    148: 5,
    150: 5,
    155: 6,
    168: 6,
    197: 7,
    200: 8,
    260: 11,
    274: 11,
    286: 12,
    334: 14,
    495: 23,
    496: 23,
    471: 22,
    462: 21,
    464: 21,
    442: 20,
    430: 19,
    684: 30,
    648: 28,
    614: 27,
    623: 27,
    778: 35,
    751: 34,
    752: 34,
    718: 32,
    723: 32,
    726: 32,
    705: 31,
    714: 31,
    113: 3,
}
b = a["books"]["depart"]
for e in depart:
    i = e["entry"]
    if i > 999:
        e["mergedNumber"] = i
        e["entry"], e["cost"] = divmod(i, 10)
        i = e["entry"]
        if not e["direction"] or e["heading"].startswith("。"):
            e["fragment"] = True
    if not e["refs"]["locations"] and re.search(r"前\s*往\s*\d{3}|前往$", e["text"]):
        x, y = pos[i]
        dx, dy = next(v for k, v in dirs.items() if k[0].upper() == e["direction"])
        t = by_xy[(x + dx) % 24, (y + dy) % 25]
        e["page"] = pages[i]
        e["refs"]["locations"] = [t]
        if e["text"].endswith("前往"):
            e["text"] += str(t) + {
                684: "。\n• 不支付1点查看：你未能察觉到隐藏在左侧树上的甲虫，它耐心地等待着毫无防备的猎物；你感到一阵刺痛并从阶梯上摔了下去（失去1点生命值并向东前往685）。",
                726: "、向东前往410、向南前往725或向西前往720。",
                648: "。否则，失去1点生命值并前往一个相邻的列出地点。",
            }.get(i, "。")
            if i in (155, 200, 495, 496, 471, 462, 723, 705):
                e["text"] = e["text"][:-1] + "并获得1点士气。"
            if i in (168, 197, 260, 286, 464, 751, 752):
                e["text"] = (
                    e["text"][:-1] + "；如果此行动的费用未减少至1点，还能获得1点士气。"
                )
            if i == 684:
                e["refs"]["locations"].append(685)
            if i == 726:
                e["refs"]["locations"] += [410, 725, 720]
        else:
            e["text"] = re.sub(r"前\s+往", "前往", e["text"])
            assert str(t) in e["text"]
# Recovered OCR rows often duplicate the same printed direction. Keep all
# original UIDs readable, but index only one copy for these PDF-checked pairs.
for e in depart:
    if not e.get("mergedNumber") or e.get("fragment"):
        continue
    for original in depart:
        if (
            not original.get("mergedNumber")
            and original["entry"] == e["entry"]
            and original["direction"] == e["direction"]
        ):
            duplicate = original if e["mergedNumber"] == 1315 else e
            duplicate["duplicate"] = True
b["lookup"] = {}
for e in depart:
    if not e.get("fragment") and not e.get("duplicate") and not e.get("misplaced"):
        b["lookup"].setdefault(str(e["entry"]), []).append(e["uid"])
for k, entries in a["lookup"].items():
    a["lookup"][k] = [u for u in entries if not u.startswith("story:depart:")] + b[
        "lookup"
    ].get(k, [])
for i in (910, 1442, 1444, 1446, 1518, 1578, 1579):
    card = a["cards"][str(i)]
    for st in card["stories"]:
        if (
            ":recovered:" in st["event_uid"]
            and st["event_uid"] not in a["books"][st["book"]]["entries"]
        ):
            st["fallbackPage"] = 31 if i == 910 else 34
assert (
    sum("mergedNumber" in e for e in depart) == 27
    and all(e.get("page") for e in depart)
)
data_path.write_text(
    json.dumps(a, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
)
