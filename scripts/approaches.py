"""夜梟：替科技執法路口、沒有拍攝方向的測速點算出「進路」——哪幾條路會開到這個點。

為什麼：App 原本只看「測速點在不在車頭前方」，T 字路口對面、建築物後面另一條路上的科技執法也會被當成前方
（2026-12-18 使用者實測：台中往台灣大道方向的 T 字路口報「前方 500 公尺科技執法」）。
有了進路，App 只有在你開在其中一條進路上、朝著測速點開時才提醒（app.js onApproach）。

做法（讀 Geofabrik 臺灣地圖檔，不用 Overpass）：
  1. 目標：所有科技執法（flags 4）＋所有沒有拍攝方向（dir = null）的點；國道（freeway）不算
  2. 起點：測速點 30 m 內所有路段的兩端（雙向分隔的大路兩邊車道都要算到），加上 45 m 內所有路口節點
  3. 從起點沿著每條往外的路走：同一條路轉彎照樣跟著走；遇到路口挑轉角最小（< 40°）的那條繼續，走到 700 m
     每條進路第一點是測速點本身（長直路段的起點可能離測速點很遠，中間那段也要算在進路上）
     單行道只留「車子能往測速點開」的方向；走到不能往內開的路段就停
  4. 簡化（6 m）後存成相對座標：data/approaches.json
     { "lat,lng": [[dlat1, dlng1, dlat2, dlng2, …], …] }，單位 1e-5 度（約 1 公尺），第一點靠近測速點
  找不到路（測速點離道路 35 m 以上）、或一條進路都沒有的點不輸出 → App 照舊用方向判斷（不會因此不報）

  uv run --no-project --with osmium python scripts/approaches.py taiwan-latest.osm.pbf
之後再跑 build_data.py（--no-county 也可以），index.json 會記下 approaches.json 的 hash，手機才會下載

地圖資料 © OpenStreetMap contributors（ODbL）
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import osmium

DATA = Path(__file__).resolve().parent.parent / "data"
OUT = DATA / "approaches.json"

DRIVE = {
    "motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street",
    "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link",
}
NEAR_ROAD = 35  # 測速點離最近的路超過這個距離：不算
SEG_NEAR = 30  # 這個距離內的路段兩端都當起點
CLUSTER = 45  # 這個距離內的路口節點都當起點
LENGTH = 700  # 每條進路走多長
MAX_TURN = 40  # 繼續走時，轉角超過這個就停
MIN_LEN = 60  # 太短的進路不要
SIMPLIFY = 6
CELL = 0.01  # 約 1.1 km 的格子
SKIP_FILES = {"index.json", "hotspots.json", "approaches.json"}


def load_targets():
    out = {}
    for f in sorted(DATA.glob("*.json")):
        if f.name.startswith("_") or f.name in SKIP_FILES or f.stem == "freeway":
            continue
        for lat, lng, _limit, d, flags, *_ in json.loads(f.read_text(encoding="utf-8")):
            if flags & 4 or d is None:
                out[f"{lat},{lng}"] = (lat, lng)
    return out


class Roads(osmium.SimpleHandler):
    def __init__(self, cells):
        super().__init__()
        self.cells = cells
        self.ways = []  # (node ids, coords, oneway)
        self.coord = {}

    def way(self, w):
        hw = w.tags.get("highway")
        if hw not in DRIVE or w.tags.get("area") == "yes":
            return
        try:
            nodes = [(n.ref, n.location.lat, n.location.lon) for n in w.nodes]
        except osmium.InvalidLocationError:
            return
        if not any((int(la // CELL), int(lo // CELL)) in self.cells for _, la, lo in nodes):
            return
        ow = w.tags.get("oneway", "")
        if ow in ("yes", "true", "1") or (ow == "" and (hw == "motorway" or w.tags.get("junction") in ("roundabout", "circular"))):
            oneway = 1
        elif ow == "-1":
            oneway = -1
        else:
            oneway = 0
        self.ways.append(([n[0] for n in nodes], oneway))
        for ref, la, lo in nodes:
            self.coord[ref] = (la, lo)


def build_graph(ways):
    """adj[a] = {b: 能不能從 a 開到 b}"""
    adj: dict[int, dict[int, bool]] = {}
    for refs, oneway in ways:
        for a, b in zip(refs, refs[1:]):
            if a == b:
                continue
            fwd, back = oneway >= 0, oneway <= 0
            adj.setdefault(a, {})
            adj.setdefault(b, {})
            adj[a][b] = adj[a].get(b, False) or fwd
            adj[b][a] = adj[b].get(a, False) or back
    return adj


def meters(lat0):
    ky = 110540.0
    kx = 111320.0 * math.cos(math.radians(lat0))
    return kx, ky


def bearing(p, q, kx, ky):
    return math.degrees(math.atan2((q[1] - p[1]) * kx, (q[0] - p[0]) * ky)) % 360


def ang(a, b):
    d = abs(a - b) % 360
    return 360 - d if d > 180 else d


def dist(p, q, kx, ky):
    return math.hypot((q[0] - p[0]) * ky, (q[1] - p[1]) * kx)


def seg_dist(c, a, b, kx, ky):
    ax, ay = (a[1] - c[1]) * kx, (a[0] - c[0]) * ky
    bx, by = (b[1] - c[1]) * kx, (b[0] - c[0]) * ky
    dx, dy = bx - ax, by - ay
    L = dx * dx + dy * dy
    t = 0 if L == 0 else max(0, min(1, -(ax * dx + ay * dy) / L))
    return math.hypot(ax + t * dx, ay + t * dy)


def simplify(pts, kx, ky, eps):
    if len(pts) < 3:
        return pts
    a, b = pts[0], pts[-1]
    best, idx = 0, 0
    for i in range(1, len(pts) - 1):
        d = seg_dist(pts[i], a, b, kx, ky)
        if d > best:
            best, idx = d, i
    if best <= eps:
        return [a, b]
    return simplify(pts[: idx + 1], kx, ky, eps)[:-1] + simplify(pts[idx:], kx, ky, eps)


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 1
    targets = load_targets()
    cells = set()
    for la, lo in targets.values():
        i, j = int(la // CELL), int(lo // CELL)
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                cells.add((i + di, j + dj))
    print(f"目標 {len(targets)} 處，讀地圖檔…", flush=True)
    h = Roads(cells)
    h.apply_file(sys.argv[1], locations=True)
    coord = h.coord
    adj = build_graph(h.ways)
    print(f"道路 {len(h.ways)} 條、節點 {len(adj)} 個", flush=True)

    # 路段的格子索引（找測速點旁邊最近的路）
    seg_grid: dict[tuple, list] = {}
    for a, nb in adj.items():
        for b in nb:
            if a < b:
                la, lo = coord[a]
                seg_grid.setdefault((int(la // 0.002), int(lo // 0.002)), []).append((a, b))

    def near_segs(la, lo):
        i, j = int(la // 0.002), int(lo // 0.002)
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                yield from seg_grid.get((i + di, j + dj), ())

    result = {}
    no_road = 0
    for key, (la, lo) in targets.items():
        c = (la, lo)
        kx, ky = meters(la)
        best = None
        cluster = set()
        for a, b in near_segs(la, lo):
            d = seg_dist(c, coord[a], coord[b], kx, ky)
            if d <= NEAR_ROAD and (best is None or d < best[0]):
                best = (d, a, b)
            if d <= SEG_NEAR:
                cluster.update((a, b))
            for n in (a, b):
                if len(adj[n]) >= 3 and dist(c, coord[n], kx, ky) <= CLUSTER:
                    cluster.add(n)
        if best is None:
            no_road += 1
            continue
        cluster.update(best[1:])
        paths = []
        for s in cluster:
            for n in adj[s]:
                if n in cluster:
                    continue
                if not adj[n].get(s):  # 車子不能從 n 開往 s（單行道往外）
                    continue
                path, prev, cur, total = [s, n], s, n, dist(coord[s], coord[n], kx, ky)
                seen = {s, n}
                while total < LENGTH:
                    b_in = bearing(coord[prev], coord[cur], kx, ky)
                    cand = None
                    bend = len(adj[cur]) == 2  # 不是路口：同一條路轉彎，照樣跟著走
                    for m in adj[cur]:
                        if m in seen or m in cluster or not adj[m].get(cur):
                            continue
                        t = ang(b_in, bearing(coord[cur], coord[m], kx, ky))
                        if (t < MAX_TURN or bend) and (cand is None or t < cand[0]):
                            cand = (t, m)
                    if cand is None:
                        break
                    m = cand[1]
                    # 路繞回測速點那邊：停
                    if dist(c, coord[m], kx, ky) < dist(c, coord[cur], kx, ky) - 5 and total > 50:
                        break
                    total += dist(coord[cur], coord[m], kx, ky)
                    path.append(m)
                    seen.add(m)
                    prev, cur = cur, m
                if total >= MIN_LEN:
                    paths.append((total, [c] + [coord[x] for x in path]))
        # 去掉幾乎重疊的（雙向道路兩個起點走出同一條）
        paths.sort(key=lambda p: -p[0])
        keep = []
        for total, pts in paths:
            probe = pts[min(len(pts) - 1, 4)]
            if any(min(seg_dist(probe, q[i], q[i + 1], kx, ky) for i in range(len(q) - 1)) < 12 and
                   ang(bearing(pts[1], probe, kx, ky), bearing(q[1], q[min(len(q) - 1, 4)], kx, ky)) < 20 for q in keep):
                continue
            keep.append(pts)
        if not keep:
            continue
        enc = []
        for pts in keep:
            pts = simplify(pts, kx, ky, SIMPLIFY)
            flat = []
            for p in pts:
                flat += [round((p[0] - la) * 1e5), round((p[1] - lo) * 1e5)]
            enc.append(flat)
        result[key] = enc

    body = json.dumps(result, separators=(",", ":"), sort_keys=True)
    OUT.write_text(body, encoding="utf-8")
    print(f"有進路 {len(result)}／{len(targets)} 處（離道路太遠 {no_road}），{len(body) // 1024} KB → {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
