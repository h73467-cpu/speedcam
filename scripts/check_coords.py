"""夜梟：檢查「A路與B路口」這類測速點的官方座標有沒有放錯位置。

做法：讀 Geofabrik 的臺灣地圖檔（不用 Overpass，常被限流），對每個路口型地址：
在官方座標 1.5 公里內找兩條路真正交會的點（geocode.find_crossing，同名路口分散超過 300 m 就不猜），
和官方座標差超過 THRESHOLD 公尺的列出來，人工確認後加進 county.COORD_FIX。

  uv run --no-project --with osmium python scripts/check_coords.py taiwan.osm.pbf [縣市檔名…]
輸出：repo 外一層的 coord_check.json（不 commit；路徑印在最後），以及差距大的清單

地圖資料 © OpenStreetMap contributors（ODbL）
"""
from __future__ import annotations

import json
import math
import re
import sys
from pathlib import Path

import osmium

sys.path.insert(0, str(Path(__file__).resolve().parent))
import geocode  # noqa: E402

DATA = Path(__file__).resolve().parent.parent / "data"
RADIUS = 1500  # 只在官方座標附近找（同名路口全台很多）
THRESHOLD = 80  # 差超過幾公尺列出來
CELL = 0.02
SKIP = {"tainan"}  # 臺南本來就是用 OSM 路口換算的座標


class Roads(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.ways: list[dict] = []
        self.nodes: dict[int, tuple[float, float]] = {}

    def way(self, w):
        t = w.tags
        if "highway" not in t or not any(k in t for k in ("name", "ref", "alt_name", "old_name")):
            return
        ids = []
        for n in w.nodes:
            if n.location.valid():
                self.nodes[n.ref] = (round(n.location.lat, 7), round(n.location.lon, 7))
                ids.append(n.ref)
        if ids:
            self.ways.append({"nodes": ids, "tags": {k.k: k.v for k in t if k.k in ("highway", "name", "ref", "alt_name", "old_name", "official_name")}})


ADMIN = re.compile(r"^(?:.{2}[縣市])?(.{1,3}?[區鄉鎮市])(?=.)")


def main() -> int:
    pbf, only = sys.argv[1], set(sys.argv[2:])
    h = Roads()
    h.apply_file(pbf, locations=True)
    print(f"道路 {len(h.ways)} 條、節點 {len(h.nodes)} 個", flush=True)
    grid: dict[tuple[int, int], list[int]] = {}
    for wi, w in enumerate(h.ways):
        cells = {(math.floor(h.nodes[i][0] / CELL), math.floor(h.nodes[i][1] / CELL)) for i in w["nodes"]}
        for c in cells:
            grid.setdefault(c, []).append(wi)

    results = []
    for f in sorted(DATA.glob("*.json")):
        slug = f.stem
        if slug.startswith("_") or slug in ("index", "hotspots") or slug in SKIP or (only and slug not in only):
            continue
        seen = set()
        for r in json.loads(f.read_text(encoding="utf-8")):
            lat, lng, addr = r[0], r[1], (r[5] or "").strip()
            if (addr, lat, lng) in seen or not re.search(r"與|、", addr):
                continue
            seen.add((addr, lat, lng))
            a = re.sub(r"\s*[（(][^)）]*[)）]\s*$", "", addr)  # 地址後面的說明括號
            m = ADMIN.match(geocode.norm(a))
            district = m.group(0) if m else ""
            a = re.sub(r"^.{2}[縣市](?=.{1,3}[區鄉鎮市])", "", geocode.norm(a))
            parts = geocode.split_address(a.replace("、", "與", 1) if "與" not in a else a, district[-3:] if district else "")
            if not parts and district:
                parts = geocode.split_address(a[len(district):], "")
            if not parts:
                continue
            ci, cj = math.floor(lat / CELL), math.floor(lng / CELL)
            wis = {wi for di in (-1, 0, 1) for dj in (-1, 0, 1) for wi in grid.get((ci + di, cj + dj), [])}
            ways = [h.ways[wi] for wi in wis]
            near = lambda i, lat=lat, lng=lng: geocode.dist_m((lat, lng), h.nodes[i]) <= RADIUS
            ll, why = geocode.find_crossing(parts, ways, h.nodes, near)
            d = round(geocode.dist_m((lat, lng), ll)) if ll else None
            results.append({"slug": slug, "addr": addr, "official": [lat, lng], "osm": ll, "dist": d, "why": why})
    out = Path(__file__).resolve().parent.parent.parent / "coord_check.json"
    if len(sys.argv) > 2:
        out = out.with_name("coord_check_" + "_".join(sorted(only)) + ".json")
    out.write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    found = [x for x in results if x["osm"]]
    big = sorted((x for x in found if x["dist"] > THRESHOLD), key=lambda x: -x["dist"])
    print(f"路口地址 {len(results)} 個，OSM 找得到 {len(found)} 個，差超過 {THRESHOLD} m：{len(big)} 個 → {out}")
    for x in big:
        print(f"  {x['dist']:5d} m  {x['slug']:12} {x['addr']}  官方 {x['official']} → OSM {x['osm']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
