"""夜梟：從 OpenStreetMap 的臺灣地圖檔取出學校（國小、國中、高中、幼兒園）的範圍，給「學區提醒」用。

輸出 data/_schools.json：[[南, 西, 北, 東], ...]（校地外框；只有一個點的學校，四個值是同一點）
build_data.py 會把離學校 150 公尺內的測速點標成學區（flags 16）。
學校很少變動，幾個月跑一次就好（Overpass 常被限流，所以用 Geofabrik 的整份地圖檔）：

  curl -L -o taiwan.osm.pbf https://download.geofabrik.de/asia/taiwan-latest.osm.pbf
  uv run --no-project --with osmium python scripts/schools.py taiwan.osm.pbf

地圖資料 © OpenStreetMap contributors（ODbL）
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import osmium

OUT = Path(__file__).resolve().parent.parent / "data" / "_schools.json"
# amenity=school 有時被標在補習班、駕訓班上：名字看得出來的排除
NOT_SCHOOL = re.compile(r"補習|駕訓|駕駛|安親|才藝|美語|英語|文理|課輔|家教|音樂|舞蹈|電腦|語言|托嬰|大學|學院|研究|訓練|職訓|社區大學|長青|樂齡")


class Schools(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.boxes: list[list[float]] = []

    def keep(self, tags) -> bool:
        if tags.get("amenity") not in ("school", "kindergarten"):
            return False
        name = tags.get("name", "")
        return not NOT_SCHOOL.search(name)

    def node(self, n):
        if self.keep(n.tags) and n.location.valid():
            lat, lng = round(n.location.lat, 5), round(n.location.lon, 5)
            self.boxes.append([lat, lng, lat, lng])

    def area(self, a):
        if not self.keep(a.tags):
            return
        pts = [(n.lat, n.lon) for ring in a.outer_rings() for n in ring]
        if not pts:
            return
        lats, lngs = [p[0] for p in pts], [p[1] for p in pts]
        self.boxes.append([round(min(lats), 5), round(min(lngs), 5), round(max(lats), 5), round(max(lngs), 5)])


def main():
    h = Schools()
    h.apply_file(sys.argv[1], locations=True)
    boxes = sorted(b for b in h.boxes if 21.5 <= b[0] <= 26.5 and 118 <= b[1] <= 122.5)
    # 同一間學校常常同時有點和範圍：點落在別的範圍裡就不用另外存
    areas = [b for b in boxes if b[0] != b[2] or b[1] != b[3]]
    points = [b for b in boxes if b[0] == b[2] and b[1] == b[3]]
    inside = lambda p: any(a[0] <= p[0] <= a[2] and a[1] <= p[1] <= a[3] for a in areas if abs(a[0] - p[0]) < 0.02)
    points = [p for p in points if not inside(p)]
    out = areas + points
    OUT.write_text(json.dumps(sorted(out), separators=(",", ":")), encoding="utf-8")
    print(f"學校 {len(out)} 處（範圍 {len(areas)}、只有點 {len(points)}）→ {OUT}")


if __name__ == "__main__":
    main()
