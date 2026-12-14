"""夜梟：用內政部「傷亡道路交通事故資料」（A1 死亡、A2 受傷，逐案經緯度）算出事故熱點。

做法：
- 同一件事故有好幾列（每個當事者一列）：用 日期＋時間＋地點＋座標 當同一件
- 以約 60 公尺的格子計數，再把相鄰格子併成一個熱點（中心＝件數加權平均）
- 一年內件數 ≥ MIN_CASES 的才算熱點（114 年資料：全台約 1300 處，避免每個路口都提醒）
- 國道不算（國道事故多半是追撞，而且國道沒有「路口」可言；國道有自己的測速提醒）

輸出 data/hotspots.json：[[緯度, 經度, 件數, 死亡數, 主要型態], ...]，件數多的在前
資料一年更新一次（不定期），下載新年度的 ZIP 後在本機執行：
  uv run scripts/hotspots.py 114年傷亡道路交通事故資料.zip
資料來源：內政部警政署 傷亡道路交通事故資料（政府資料開放授權條款第 1 版）
"""
from __future__ import annotations

import csv
import io
import json
import math
import re
import sys
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "data" / "hotspots.json"
CELL = 0.0006  # 約 60 公尺
MIN_CASES = 30  # 一年 30 件以上（約 4 天一件）才算熱點；25 件會有近 3000 處，市區幾乎每個路口都提醒


def rows_of(zip_path: str):
    z = zipfile.ZipFile(zip_path)
    for info in z.infolist():
        name = info.filename  # 中文檔名的編碼各版 Python 解讀不同，只看 A1／A2 字樣
        if not name.endswith(".csv") or not re.search(r"A[12]", name):
            continue
        with z.open(info) as f:
            yield from csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig"))


MAX_ROADS = 4  # 同一組座標最多幾條不同的路（真的路口：兩三條路＋寫法不同）


def roads_of(place: str) -> set[str]:
    """「新北市新莊區中正路 / 新北市新莊區大觀街」→ {中正路, 大觀街}"""
    out = set()
    for part in place.split("/"):
        part = re.sub(r"^.{2,3}[縣市].{1,3}?[區鄉鎮市]", "", part.strip())
        m = re.match(r"(.+?(?:路|街|大道|道路|公路|橋|線|巷))", part)
        if m:
            out.add(re.sub(r"\d+段|[一二三四五六七八九十]+段", "", m.group(1)))
    return out


def minute_only(lat: float, lng: float) -> bool:
    return abs(lat * 60 - round(lat * 60)) < 0.002 and abs(lng * 60 - round(lng * 60)) < 0.002


def main() -> int:
    cases: dict[tuple, dict] = {}
    for path in sys.argv[1:]:
        for r in rows_of(path):
            try:
                lng, lat = float(r["經度"]), float(r["緯度"])
            except (ValueError, KeyError):
                continue
            if not (21.5 <= lat <= 26.5 and 118 <= lng <= 122.5):
                continue
            if "國道" in (r.get("道路類別-第1當事者-名稱") or "") or "國道" in (r.get("處理單位名稱警局層") or ""):
                continue
            key = (r["發生日期"], r["發生時間"], r["發生地點"], r["經度"], r["緯度"])
            if key in cases:
                continue
            m = re.search(r"死亡(\d+)", r.get("死亡受傷人數") or "")
            cases[key] = {"lat": lat, "lng": lng, "dead": int(m.group(1)) if m else 0,
                          "type": (r.get("事故類型及型態子類別名稱") or "").strip(),
                          "xy": (r["經度"], r["緯度"]), "roads": roads_of(r["發生地點"]),
                          "district": (re.match(r"(.{2,3}[縣市].{1,3}?[區鄉鎮市])", r["發生地點"]) or [""])[0]}
    print(f"事故 {len(cases)} 件（不含國道）")

    # 代用座標（2026-12-14 發現，新北市最多）：同一組座標底下有一堆不同的路 → 不是真的位置，整組不用
    # 只精確到「分」的座標（例：25.033333 = 25°02'、121.000000）也是代用的
    roads_at: dict[tuple, set] = defaultdict(set)
    for c in cases.values():
        roads_at[c["xy"]] |= c["roads"]
    bad = {xy for xy, rs in roads_at.items() if len(rs) > MAX_ROADS}
    before = len(cases)
    cases = {k: c for k, c in cases.items() if c["xy"] not in bad and not minute_only(c["lat"], c["lng"])}
    print(f"去掉代用座標 {before - len(cases)} 件（{len(bad)} 組座標）")

    cells: dict[tuple[int, int], list] = defaultdict(list)
    for c in cases.values():
        cells[(math.floor(c["lat"] / CELL), math.floor(c["lng"] / CELL))].append(c)

    # 相鄰（含斜角）且件數夠多的格子併成一群；從件數最多的格子開始，每群最多 3×3 格
    used: set = set()
    spots = []
    dropped: list = []
    lat_lng = lambda items: (round(sum(c["lat"] for c in items) / len(items), 5), round(sum(c["lng"] for c in items) / len(items), 5))
    for cell in sorted(cells, key=lambda k: -len(cells[k])):
        if cell in used:
            continue
        group = [k for k in ((cell[0] + i, cell[1] + j) for i in (-1, 0, 1) for j in (-1, 0, 1)) if k in cells and k not in used]
        items = [c for k in group for c in cells[k]]
        if len(items) < MIN_CASES:
            continue
        used.update(group)
        # 代用座標加了一點偏移（例：新北市政府附近 3000 多件，來自好幾個區、幾十條路）：
        # 真的熱點案件集中在一兩個區、少數幾條路
        dists = Counter(c["district"] for c in items if c["district"])
        roads = Counter(rd for c in items for rd in c["roads"])
        top_roads = sum(n for _, n in roads.most_common(3))
        if dists and (len(dists) >= 4 or dists.most_common(1)[0][1] < len(items) * 0.6):
            dropped.append((len(items), "行政區分散", lat_lng(items)))
            continue
        if roads and top_roads < sum(roads.values()) * 0.5:
            dropped.append((len(items), "道路分散", lat_lng(items)))
            continue
        lat = sum(c["lat"] for c in items) / len(items)
        lng = sum(c["lng"] for c in items) / len(items)
        types = Counter(c["type"] for c in items if c["type"] and c["type"] != "其他")
        spots.append([round(lat, 5), round(lng, 5), len(items), sum(c["dead"] for c in items), types.most_common(1)[0][0] if types else ""])
    spots.sort(key=lambda s: -s[2])
    OUT.write_text(json.dumps(spots, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"熱點 {len(spots)} 處（每處一年至少 {MIN_CASES} 件）→ {OUT}，{OUT.stat().st_size // 1024} KB")
    for s in spots[:8]:
        print("  ", s)
    print(f"不像真熱點、去掉 {len(dropped)} 處：", sorted(dropped, reverse=True)[:8])
    return 0


if __name__ == "__main__":
    sys.exit(main())
