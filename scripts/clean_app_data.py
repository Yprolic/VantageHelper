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
if str(ROOT / "data") not in sys.path:
    sys.path.insert(0, str(ROOT / "data"))
from build_data import extract_refs

DATA_PATH = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "public/data/app-data.json"

CHARACTER_NAMES = {
    1435: "朱尔斯，舰长",
    1436: "索伦，领航员",
    1437: "埃米利安，学者",
    1438: "艾拉，医务官",
    1439: "爱丽儿，工程师",
    1440: "蒂娜，海军陆战队员",
}

# Case-by-case verified misplaced entries, 4-digit entry+cost merged mis-keys,
# OCR noise fragments, and PDF line-wrap phantom splits (all have 0 card.stories refs).
# UIDs are preserved inside `books.*.entries` (marked `misplaced: true`) for save compatibility
# and removed from lookup indices so they never pollute branch selection.
MISPLACED_UIDS = {
    # Original #12a misplaced mission branches
    "story:move:1593:02",
    "story:move:1583:02",
    # 4-digit entry+cost merged mis-keys where canonical 3-digit entries already exist
    "story:take:1066:01",
    "story:take:1077:01",
    "story:take:1031:03",
    "story:take:1705:02",
    "story:overpower:1573:02",
    # OCR noise fragments
    "story:help:1092:01",
    "story:help:1092:02",
    # Verified PDF line-wrap phantom fragments (split at wrapped 3-4 digit numbers)
    "story:move:1034:01",
    "story:move:1034:02",
    "story:move:1213:01",
    "story:move:1323:01",
    "story:move:1343:01",
    "story:move:1389:01",
    "story:look:0104:02",
    "story:look:0533:01",
    "story:look:1148:01",
    "story:look:1346:02",
    "story:look:1498:01",
    "story:engage:0234:02",
    "story:engage:0478:02",
    "story:engage:0655:01",
    "story:engage:0774:01",
    "story:engage:0819:01",
    "story:engage:0885:01",
    "story:engage:0959:01",
    "story:engage:1039:recovered:0212",
    "story:engage:1162:01",
    "story:engage:1162:02",
    "story:engage:1162:03",
    "story:engage:1162:04",
    "story:engage:1165:01",
    "story:engage:1165:02",
    "story:engage:1165:03",
    "story:engage:1165:04",
    "story:engage:1165:05",
    "story:engage:1339:02",
    "story:engage:1344:02",
    "story:engage:1358:02",
    "story:engage:1606:01",
    "story:engage:1606:02",
    "story:engage:1673:01",
    "story:engage:1688:02",
    "story:help:0926:01",
    "story:help:0933:01",
    "story:help:1100:01",
    "story:help:1309:01",
    "story:help:1491:01",
    "story:help:1638:01",
    "story:help:1686:01",
    "story:take:0869:01",
    "story:take:0921:01",
    "story:take:0982:01",
    "story:take:1026:01",
    "story:take:1026:02",
    "story:take:1026:03",
    "story:take:1028:01",
    "story:take:1028:02",
    "story:take:1028:03",
    "story:take:1028:04",
    "story:take:1028:05",
    "story:take:1029:01",
    "story:take:1029:02",
    "story:take:1030:01",
    "story:take:1030:02",
    "story:take:1030:03",
    "story:take:1030:04",
    "story:take:1030:05",
    "story:take:1030:06",
    "story:take:1031:01",
    "story:take:1031:02",
    "story:take:1031:04",
    "story:take:1031:05",
    "story:take:1072:01",
    "story:take:1213:01",
    "story:take:1252:01",
    "story:take:1328:02",
    "story:take:1347:02",
    "story:take:1391:01",
    "story:take:1391:02",
    "story:take:1428:01",
    "story:take:1428:02",
    "story:take:1428:03",
    "story:take:1428:04",
    "story:take:1472:01",
    "story:take:1472:02",
    "story:overpower:0017:02",
    "story:overpower:0962:02",
    "story:overpower:1015:02",
    "story:overpower:1066:01",
    "story:overpower:1066:02",
    "story:overpower:1136:01",
    "story:overpower:1136:04",
    "story:overpower:1136:05",
    "story:overpower:1136:09",
    "story:overpower:1136:10",
    "story:overpower:1156:02",
    "story:overpower:1162:01",
    "story:overpower:1162:02",
    "story:overpower:1162:03",
    "story:overpower:1162:04",
    "story:overpower:1162:05",
    "story:overpower:1163:01",
    "story:overpower:1163:03",
    "story:overpower:1164:01",
    "story:overpower:1164:02",
    "story:overpower:1164:03",
    "story:overpower:1164:04",
    "story:overpower:1165:01",
    "story:overpower:1165:02",
    "story:overpower:1165:03",
    "story:overpower:1165:05",
    "story:overpower:1165:06",
    "story:overpower:1184:01",
    "story:overpower:1184:02",
    "story:overpower:1184:03",
    "story:overpower:1184:04",
    "story:overpower:1184:05",
    "story:overpower:1184:06",
    "story:overpower:1184:07",
    "story:overpower:1184:08",
    "story:overpower:1184:09",
    "story:overpower:1184:10",
    "story:overpower:1186:01",
    "story:overpower:1186:03",
    "story:overpower:1330:02",
    "story:depart:0021:01",
    "story:depart:0227:01",
    "story:depart:0265:01",
    "story:secrets:1604:02",
    "story:secrets:1605:01",
    "story:secrets:1616:01",
}

# Verified duplicate pairs (drop_uid, keep_uid):
# `keep_uid` is referenced by `card.stories`; copy exact OCR metadata/text from `drop_uid`
# onto `keep_uid`, then mark `drop_uid` duplicate and remove it from lookup indices.
DUPLICATE_CONSOLIDATIONS = [
    ("story:overpower:1315:01", "story:overpower:1315:02"),
    ("story:move:0183:01", "story:move:0183:02"),
    ("story:move:0272:01", "story:move:0272:02"),
    ("story:move:0545:01", "story:move:0545:02"),
    ("story:move:0719:01", "story:move:0719:02"),
    ("story:engage:0129:01", "story:engage:0129:scan:01"),
    ("story:engage:0149:01", "story:engage:0149:02"),
    ("story:engage:0150:01", "story:engage:0150:02"),
    ("story:engage:0160:01", "story:engage:0160:02"),
    ("story:take:0541:01", "story:take:0541:02"),
    ("story:take:0544:01", "story:take:0544:02"),
    ("story:take:0546:01", "story:take:0546:02"),
    ("story:overpower:0405:01", "story:overpower:0405:scan:01"),
]

# Case-by-case Vision-verified entry restorations for truncated line-wrap endings,
# garbled fallback entries, and heading-body merges (#10, #15).
ENTRY_PATCHES = {
    # 4 corrupted/misaligned help entries restored from exact PDF pages
    "story:help:0100:01": {
        "page": 4,
        "page_source": "ocr_exact",
        "cost": 6,
        "heading": "称赞智慧生物的服装",
        "text": "在一阵令人不适的沉默之后，智慧生物以更加热情洋溢的方式称赞了你的服装。他向你传授了一些如何更好地称赞他人的技巧。获得能力1480、1点强化和1点随机技能。",
    },
    "story:help:0471:01": {
        "page": 18,
        "page_source": "ocr_exact",
        "cost": 3,
        "heading": "使用箱子上一处松动的凹雕制作简单的金制物品",
        "text": "当你从宝箱上取下黄金装饰时，你意识到宝箱内的东西，可能远比你打算制作的简易饰品更有价值。你可以选择继续执行获取-拆卸行动且费用减少3点，或者使用黄金制作一个简易的“神马东东”（获得物品1099）。",
    },
    "story:help:0545:01": {
        "page": 21,
        "page_source": "ocr_exact",
        "cost": 6,
        "heading": "从遗迹中组装建筑，恢复其昔日的辉煌（你可以支付给当地智慧生物$X来减少此费用X点）",
        "text": "该区域丰富的原材料加速了修复过程，你惊叹不已地发现一座现代化前哨站从遗迹中拔地而起。退出至404，然后获得构筑物1292。",
    },
    "story:help:0691:01": {
        "page": 27,
        "page_source": "ocr_exact",
        "cost": 1,
        "heading": "向丰碑的神圣性致敬",
        "text": "你很清楚这是一个神圣的地方—更不用提还可能戒备森严。你向丰碑深深鞠躬，然后退开。当你这样做时，五名全副武装的战士从树根间出现，并整齐地向你回礼。其中一名战士递给你一篮果实。获得物品1224和1点士气。",
    },
    # Heading cleanup / title-body splits
    "story:look:0696:01": {
        "heading": "嗅闻莲花",
    },
    "story:engage:0241:01": {
        "heading": "用你拥有的水晶（失去它）交易换取这块水晶（如果你没有水晶，选择其他行动）",
        "text": "石智慧生物接受了交换。获得物品1161。",
    },
    "story:engage:0681:01": {
        "heading": "轻轻拨动一根丝引诱网的创造者（或者，如果该野兽不再是威胁，选择其他行动）",
        "text": "一只巨大的蜘蛛状野兽从中间的树上滑了下来，你向后跳去。它对你发出嘶嘶声但并没有攻击。获得1点强化，并选择一项（或继续向东、南或西执行一个移动行动）：\n• 移动-4-飞奔过树木左侧的缝隙：被诱离狩猎栖息地的蜘蛛无法在你跑过时抓住你。向北前往686。\n• 压制-4-攻击蜘蛛：即便面对如此危险的生物，你依然占据了上风。获得物品1164；你可以选择向北前往686，或者执行一个移动行动前往其他方向。",
    },
    "story:help:1275:01": {
        "heading": "许愿获得关爱（支付此构筑物上的1点强化；此行动每场游戏最多执行一次）",
        "text": "获得动物1117和2点士气。",
    },
    # Scan / line-wrap truncated real entries restored completely
    "story:help:0646:scan:01": {
        "heading": "通过献上礼物（在掷挑战骰之前，失去1张你网格或储备区中的牌）向生物致敬",
        "text": "为了感谢你的供奉，智慧生物将你誉为最卓越的陆行者。他让你选择参加北边的力量试炼（获得物品889并前往647），或者获得有关机甲位置的信息（获得任务1656；将其横向添加到你的供应区中）。",
    },
    "story:depart:0129:scan:02": {
        "heading": "利用石头向西纵身跃过水域",
        "text": "看到岩石漂浮，你不禁怀疑自己是否也能违抗重力。前往128。",
    },
    "story:depart:0155:scan:02": {
        "heading": "向南游向小岛",
        "text": "游了很久，但最终你爬上了一座岛屿，岛上除了一个不太可能平衡的火成岩构造之外空无一物。前往150并获得1点士气。",
    },
    "story:overpower:0405:scan:01": {
        "heading": "拆毁设备",
        "text": "你开始拆毁设备，很快你发现身边堆满了金属废料和电路板。符文投射器现在没用了，但你对它的创造者如何利用自然发生的现象—符文—并制造出更高端的合成版本而感到印象深刻。获得1点强化，选择获得金属废料（物品1184）或电路板（物品1190）。",
    },
    "story:take:0106:recovered:0017": {
        "text": "你其实并不知道自己在做什么，但你的直觉引导自己将手伸进门道中，并将那层透明的膜拉进你的意识之中。当你这样做时，一切变成了黑色。你在苔藓上醒来并且头痛欲裂，但也获得了新生的潜能。失去1点生命值，获得课程1428并获得1点强化。",
    },
    "story:take:0107:recovered:0018": {
        "text": "符文投射器的内核是一个复杂且几乎无法穿透的机械阵列，但你可以将其与自己的增强服配对。获得物品1026和2点强化。",
    },
    # All 10 truncated "选择一项：" entries restored from exact PDF pages (#15 -> 100%)
    "story:move:0109:01": {
        "text": "动物在毫无防备的情况下，摔向了叶智慧生物。你利用这个分散注意力的机会从智慧生物那里偷走一株植物（获得植物1075）并溜走了（选择一项：向北前往114；向东前往433；向南前往104；向西前往108）。",
    },
    "story:move:0759:01": {
        "text": "智慧生物因你的接近而吓了一跳，他丢下权杖飞快地跑开了。他的学生离开后，导师让你选择一项：获得法杖（获得物品934）；成为他的学生（获得智慧生物1343）；体验魔法（获得课程1433）。",
    },
    "story:move:0726:01": {
        "text": "智慧生物为了表达感谢送给你一个小信物（获得物品876），然后迅速离开了。选择一项：向北前往727；向东前往410；向南前往725；向西前往720。",
    },
    "story:move:0725:01": {
        "text": "你看不懂指示牌，但你发现了一条小路，从附近草丛中的点延伸到左侧的一条线。它通往北边。获得1点士气，然后选择一项：\n• 前往北边：你追上了一名朝相同方向前进的智慧生物。在超过他之前，你得知自己正向着“朝圣者之路”前进。获得任务1673（将其横向添加到你的供应区中）并前往726。\n• 留在此处。",
    },
    "story:move:1657:01": {
        "text": "选择一项：\n• 进入传送门前往设置好的目的地：选择前往：洞穴083、地点106、地点157或地点664。\n• 支付1点士气以前往你所选的目的地：前往任意地点（012-063、076-531、541-791、795、799或801）。",
    },
    "story:engage:0195:01": {
        "text": "智慧生物向你提供自己的建设服务，收费$7。选择一项：\n• 如果你支付：选择获得：赌场（1271）、许愿井（1275）、剧院（1276）、酒馆（1277）、学校（1280）或训练场（1293）。\n• 如果你不支付：智慧生物向你传授了几个关于建设过程的小窍门（选择获得：能力1488、$2或1点强化）。",
    },
    "story:engage:0507:01": {
        "text": "一艘小艇乘风向你驶来，但船长不愿意向北航行，因为他能“感觉到风雨欲来。”选择一项：\n• 如果你支付$1：获得1点强化，你可以前往：西北边翻腾的海洋边缘365、东北边的宝箱处367、东南边泛着微光的天际处344或西南边的繁忙城市342。\n• 如果你不支付：船长警告了你那些居住在海下的生物（获得1点强化）。",
    },
    "story:engage:0634:01": {
        "text": "智慧生物向你提供自己的建设服务，收费$6。选择一项：\n• 如果你支付：选择获得：赌场（1271）、许愿井（1275）、剧院（1276）、酒馆（1277）、学校（1280）或训练场（1293）。\n• 如果你不支付：智慧生物向你传授了几个关于建设过程的小窍门（选择获得：能力1488、$2或1点强化）。",
    },
    "story:help:1020:01": {
        "text": "选择一项：\n• 如果你位于地点740：智慧生物喜出望外地看到你种下了种子。他请求你与他一同穿越北边的时空传送门，寻找这个地点的未来版本。如果你接受，失去物品1020以获得智慧生物1364和任务1699（将任务横向添加到你的供应区中）。否则，在海洋种子牌上获得1点强化。\n• 如果你不位于地点740：你注意到种子中夹着一小张指引你穿越秘密通道的纸条。如果你无视该指引，现在或本场游戏任意时刻你均可以选择在某个地点种植此种子（保留该卡牌在你的网格中直至填满）；如果你遵循该指引，执行查看-4-导航行动以前往746；圣林就在其西侧。",
    },
    "story:depart:0682:03": {
        "text": "城市弥漫着浓郁的红木味。选择一项：\n• 进入城市：一碗蠕虫撑开着商店的门。如果你进入，参阅《查看》故事书中的结果519，然后前往城市519。否则，前往城市519并获得1点随机技能。\n• 跋涉绕过城市：前往677。",
    },
    "story:move:0762:01": {
        "text": "选择跟随的对象：\n• 跟随智慧生物向南：前往761并获得智慧生物1328且其“放置时”的效果只有1点强化（而非2点强化）。\n• 跟随道路向北：这条道路通向首都城市。前往763。\n• 跟随道路向东：这条道路通向首都城市的正门。前往768。",
    },
    "story:take:1592:01": {
        "text": "你来到这颗星球是为了征服它，但你现已精疲力尽。选择一项：\n• 如果你完成了命运：参阅《秘密之书》中关于该命运的条目。\n• 如果你完成了使命：以使命胜利结束游戏，你的命运未曾揭晓。\n• 如果你觉得自己已经为该使命竭尽全力了，是时候继续前行了：结束游戏，将你所获得的知识用于未来的尝试。\n• 如果你觉得自己壮志未酬但天不假年（无论是否完成了使命），你可以重整旗鼓进行最后一搏：刷新所有挑战骰，掷这些骰子并获得相应时间、士气和生命值的结果（在所有玩家之间协商如何分配这些收益）。如果这之后仍有玩家的属性值为0点，游戏结束。否则，阅读并结算当前行动的结果（如果有），刷新全部挑战骰并接着进行游戏。",
    },
    # #6 Verified print typo ("假对其" -> "假装对其") & coin symbol ($X) on take:650, plus truncated ending on take:710
    "story:take:0650:01": {
        "heading": "假装对其进行安慰的同时，扒窃该智慧生物",
        "text": "水流的波动完美掩盖了你娴熟的扒窃动作。获得$X。",
    },
    "story:take:0710:01": {
        "text": "你穿过一小群聚集在一起欣赏风景的智慧生物，并趁机顺走了其钱袋内的几枚钱币。获得$X；你可以继续。",
    },
}

# Load full-corpus Vision-verified curated patches (phantom splits, duplicate consolidations,
# mis-keyed rekeys, and truncated parent restorations across all 8 storybooks).
CURATED_PATCHES_PATH = ROOT / "data" / "curated_story_patches.json"
curated = json.loads(CURATED_PATCHES_PATH.read_text(encoding="utf-8"))
MISPLACED_UIDS.update(curated["misplaced_uids"])
for drop, keep in curated["duplicate_consolidations"]:
    if (drop, keep) not in DUPLICATE_CONSOLIDATIONS:
        DUPLICATE_CONSOLIDATIONS.append((drop, keep))
REKEY_ENTRIES = curated["rekey_entries"]
for uid, patch in curated["entry_patches"].items():
    ENTRY_PATCHES.setdefault(uid, patch)

TEXT_REPLACEMENTS = [
    (re.compile(r"(\d+)点化(?![学能])"), r"\1点强化"),
    (re.compile(r"郑([一二三四五六\d]{0,2})颗"), r"掷\1颗"),
    (re.compile(r"技能般"), "技能骰"),
    (re.compile(r"户体"), "尸体"),
    (re.compile(r"如果支你付"), "如果你支付"),
    (re.compile(r"屁护所"), "庇护所"),
    (re.compile(r"啃食\s+部分"), "啃食一部分"),
    (re.compile(r"安全饮用\s+得1点生命\)"), "安全饮用（获得1点生命）"),
    (re.compile(r"(?<!如)果这么做"), "如果这么做"),
    (re.compile(r"治炼工"), "冶炼工"),
    (re.compile(r"相[四［\[]配"), "相匹配"),
    (re.compile(r"继续行压制"), "继续执行压制"),
    (re.compile(r"当给地"), "给当地"),
    # #6 Fix all 41 corpus-verified OCR misreads of $ coin symbol as S (e.g. 获得SX, 支付S1, 获得S4)
    (re.compile(r"(?<![A-Za-z])S(\d{1,3}|X)(?![A-Za-z])"), r"$\1"),
    (re.compile(r"支付(\d{1,3}|X)\$"), r"支付$\1"),
    # Strip Look book running page-header OCR leaks ("每个地点编号后标有地区[A]-[P]。")
    (re.compile(r"\s*每个地点编号后标(?:有?地区)?\s*$"), ""),
    (re.compile(r"\s*(?:有地区)?\s*[<≤:：]*\s*[（(\[〔【]A[J\])）\]］】][-–—][（(\[〔【]P[J\])）\]］】][。.]?G?\s*$"), ""),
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
    # Skip headings that are known scan fragments with 3-digit entry numbers
    if re.match(r"^\d{3,4}[\u4e00-\u9fa5]", h):
        return h
    h = DIRTY_HEADING_PREFIX_RE.sub("", h).strip()
    h = re.sub(r"郑([一二三四五六\d]{0,2})颗", r"掷\1颗", h)
    h = re.sub(r"(?<![A-Za-z])S(\d{1,3}|X)(?![A-Za-z])", r"$\1", h)
    h = re.sub(r"支付(\d{1,3}|X)\$", r"支付$\1", h)
    h = h.replace("治炼工", "冶炼工").replace("噢闻", "嗅闻").replace("当给地", "给当地")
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
    valid_locs = {int(k) for k, v in data.get("cards", {}).items() if k.isdigit() and v.get("group") == "location"}
    # Build quick uid -> (book_code, entry_dict) map
    uid_index = {}
    for book_code, book in data.get("books", {}).items():
        for uid, entry in book.get("entries", {}).items():
            uid_index[uid] = (book_code, entry)

    # Card 0393 prints 问候 in the orange slot. Preserve existing action IDs in old saves.
    actions = data["cards"]["393"]["stories"]
    if not any(action["book"] == "engage" for action in actions):
        actions.insert(2, {
            "action_uid": "action:0393:engage", "action": "问候", "family": "交谈",
            "event_uid": "story:engage:0393:01", "book": "engage", "entry": 393, "repeatable": False,
        })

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

    # 2. Consolidate verified duplicate pairs (copy clean ocr_exact data to card-referenced UID)
    consolidated_dups = 0
    drop_dup_uids = set()
    patched_text_uids = set()
    for drop_uid, keep_uid in DUPLICATE_CONSOLIDATIONS:
        if drop_uid in uid_index and keep_uid in uid_index:
            _, drop_e = uid_index[drop_uid]
            _, keep_e = uid_index[keep_uid]
            for field in ("page", "page_source", "cost", "heading"):
                if drop_e.get(field) is not None:
                    keep_e[field] = drop_e[field]
            # Never overwrite a longer/more complete keep_e text with a truncated drop_e text
            drop_t = (drop_e.get("text") or "").strip()
            keep_t = (keep_e.get("text") or "").strip()
            if drop_t and len(drop_t) >= len(keep_t):
                keep_e["text"] = drop_e["text"]
                patched_text_uids.add(keep_uid)
            drop_e["duplicate"] = True
            drop_dup_uids.add(drop_uid)
            consolidated_dups += 1

    # Keep the original UID for saves and move only the lookup keys.
    rekeyed = 0
    for uid, spec in REKEY_ENTRIES.items():
        book_code, entry = uid_index[uid]
        old_key, new_key = str(entry["entry"]), str(spec["entry"])
        entry.update(spec)
        if old_key == new_key:
            continue
        for lookup in (data["books"][book_code]["lookup"], data["lookup"]):
            if uid in lookup.get(old_key, []):
                lookup[old_key].remove(uid)
                if not lookup[old_key]:
                    del lookup[old_key]
            if uid not in lookup.setdefault(new_key, []):
                lookup[new_key].append(uid)
        rekeyed += 1

    valid_secrets = {int(key) for key in data["books"]["secrets"]["lookup"]}

    # 3. Apply case-by-case Vision-verified entry patches (#10, #15)
    patched_entries = 0
    for uid, patch in ENTRY_PATCHES.items():
        if uid not in uid_index:
            continue
        _, entry = uid_index[uid]
        for k, v in patch.items():
            if k == "text":
                patched_text_uids.add(uid)
            entry[k] = v
        patched_entries += 1

    # 4. Clean text, headings, re-extract refs for patched texts, and expand range refs (#6, #10)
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

            if uid in patched_text_uids:
                entry["refs"] = extract_refs(entry["text"], valid_locs, all_card_ids, valid_secrets)

            expanded_refs += expand_range_refs(entry, all_card_ids)

    # 5. Mark misplaced / duplicate entries and remove them from lookup indices (#12)
    excluded_uids = MISPLACED_UIDS | drop_dup_uids
    removed_from_lookup = 0
    for book_code, book in data.get("books", {}).items():
        for uid in MISPLACED_UIDS:
            if uid in book.get("entries", {}):
                book["entries"][uid]["misplaced"] = True
        lookup = book.get("lookup", {})
        for k, uids in list(lookup.items()):
            filtered = [u for u in uids if u not in excluded_uids]
            if len(filtered) != len(uids):
                removed_from_lookup += len(uids) - len(filtered)
                if filtered:
                    lookup[k] = filtered
                else:
                    del lookup[k]

    root_lookup = data.get("lookup", {})
    for k, uids in list(root_lookup.items()):
        filtered = [u for u in uids if u not in excluded_uids]
        if len(filtered) != len(uids):
            if filtered:
                root_lookup[k] = filtered
            else:
                del root_lookup[k]

    DATA_PATH.write_text(
        json.dumps(data, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    print(
        f"Cleaned app-data.json: fixed_texts={fixed_texts}, fixed_headings={fixed_headings}, "
        f"patched_entries={patched_entries}, consolidated_dups={consolidated_dups}, "
        f"rekeyed={rekeyed}, expanded_refs={expanded_refs}, removed_from_lookup={removed_from_lookup}"
    )


if __name__ == "__main__":
    main()
