"""從 Geofabrik 的臺灣地圖檔（.osm.pbf）轉出某範圍內有名字的道路，格式同 Overpass 輸出。
Overpass 掛掉時給 geocode.py 用（環境變數 NIGHTOWL_OSM_JSON 指到輸出檔）。

用法：
  curl -L -o taiwan.osm.pbf https://download.geofabrik.de/asia/taiwan-latest.osm.pbf
  uv run --no-project --with osmium python scripts/osm_extract.py taiwan.osm.pbf 臺南市 tainan-roads.json
"""
from __future__ import annotations

import json
import sys

import osmium

# 縣市範圍（南、西、北、東），稍微放寬；真正的區界由 geocode.py 用行政區界線判斷
BBOX = {
    "臺南市": (22.85, 119.95, 23.45, 120.70),
    "嘉義市": (23.42, 120.38, 23.52, 120.50),
}


class Roads(osmium.SimpleHandler):
    def __init__(self, bbox):
        super().__init__()
        self.s, self.w, self.n, self.e = bbox
        self.ways, self.nodes, self.districts = [], {}, {}

    def area(self, a):
        """行政區界（admin_level 7，例：永康區）"""
        t = a.tags
        if a.from_way() or t.get("boundary") != "administrative" or t.get("admin_level") != "7":
            return
        rings = [[(round(n.lat, 7), round(n.lon, 7)) for n in ring] for ring in a.outer_rings()]
        # 用中心點判斷屬於哪個縣市（東區、北區等名字別的縣市也有）
        pts = [p for ring in rings for p in ring]
        lat, lon = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
        if not (self.s <= lat <= self.n and self.w <= lon <= self.e):
            return
        self.districts.setdefault(t.get("name", ""), []).extend(rings)

    def way(self, w):
        t = w.tags
        if "highway" not in t or not any(k in t for k in ("name", "ref", "alt_name", "old_name")):
            return
        pts = []
        for n in w.nodes:
            if not n.location.valid():
                continue
            pts.append((n.ref, n.location.lat, n.location.lon))
        if not any(self.s <= lat <= self.n and self.w <= lon <= self.e for _, lat, lon in pts):
            return
        self.ways.append({"type": "way", "id": w.id, "nodes": [p[0] for p in pts],
                          "tags": {k.k: k.v for k in t if k.k in ("highway", "name", "ref", "alt_name", "old_name", "official_name")}})
        for ref, lat, lon in pts:
            self.nodes[ref] = (round(lat, 7), round(lon, 7))


def main():
    pbf, county, out = sys.argv[1:4]
    h = Roads(BBOX[county])
    h.apply_file(pbf, locations=True)
    els = h.ways + [{"type": "node", "id": i, "lat": a, "lon": b} for i, (a, b) in h.nodes.items()]
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"elements": els, "districts": h.districts}, f, ensure_ascii=False)
    print(f"{county}：道路 {len(h.ways)} 條、節點 {len(h.nodes)} 個、行政區 {len(h.districts)} 個 → {out}")


if __name__ == "__main__":
    main()
