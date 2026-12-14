"""夜梟：把「A路與B路口」這類地址轉成座標（給沒有座標的縣市資料用，例：臺南市）。

做法：從 OpenStreetMap（Overpass）抓整個縣市有名字的道路和行政區界線，
在行政區內（含區界 60 公尺內）找兩條路「真正交會」的節點。
- 找不到、或同名路口在區內不只一處（相距超過 300 公尺）→ 留空，不猜，避免把點放錯位置
- 不是路口的地址（例：「高鐵臺南站U型車道」）也留空；可在 MANUAL 手動補座標
- 結果快取在 data/_geocode.json；只有新地址才查，查不到的 7 天後再試

地圖資料 © OpenStreetMap contributors（ODbL）
"""
from __future__ import annotations

import json
import math
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

CACHE_PATH = Path(__file__).resolve().parent.parent / "data" / "_geocode.json"
ENDPOINTS = ("https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter")
RETRY_DAYS = 7

# 自動找不到、要人工確認的座標：{"縣市|行政區|地址": [緯度, 經度]}
MANUAL: dict[str, list[float]] = {}

CN_NUM = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10}


def cn_to_int(s: str) -> str:
    """「一」→1、「十九」→19；阿拉伯數字原樣。"""
    if s.isdigit():
        return s
    if s == "十":
        return "10"
    if s.startswith("十"):
        return str(10 + CN_NUM[s[1]])
    if "十" in s:
        a, _, b = s.partition("十")
        return str(CN_NUM[a] * 10 + (CN_NUM[b] if b else 0))
    return str(CN_NUM.get(s, s))


def norm(s: str) -> str:
    return s.replace("臺", "台").replace(" ", "")


def road_ref(part: str) -> str | None:
    """「臺一線」→「台1」、「臺19甲線」→「台19甲」、「南48線」→「南48」、「市道182線」→「182」。"""
    m = re.fullmatch(r"(台|省道|市道|縣道|[一-鿿])?([一二三四五六七八九十\d]+)([甲乙丙丁]?)線", norm(part))
    if not m:
        return None
    pre = m.group(1) or ""
    if pre in ("省道",):
        pre = "台"
    if pre in ("市道", "縣道"):
        pre = ""
    return f"{pre}{cn_to_int(m.group(2))}{m.group(3)}"


def split_address(addr: str, district: str) -> list[list[str]] | None:
    """「中華路與中山南路口」→ [["中華路"], ["中山南路"]]；括號內是別名，例「紫楝路(王甲路)」。
    不是「A與B」的地址回傳 None。"""
    a = norm(addr.split("\n")[0])
    a = re.sub(r"【.*?】", "", a)
    a = re.sub(rf"^{norm(district)}", "", a)
    a = re.sub(r"^近", "", a)
    a = re.sub(r"[（(]近[^)）]*[)）]$", "", a)  # 「(近兵仔市場)」
    a = re.sub(r"周邊路段$", "", a)
    a = re.sub(r"(交岔)?路?口$", "", a) if not re.search(r"[段巷弄街路道線橋]口$", a) else re.sub(r"口$", "", a)
    a = re.sub(r"[（(][^)）]*(與|和|前|周邊)[^)）]*[)）]", "", a)  # 說明文字，例「（與中山路段交織之行人穿越道）」
    # 「中正南(北)路」→ 中正南路／中正北路
    a = re.sub(r"([一-鿿]+?)([東西南北])[（(]([東西南北])[)）](路|街)",
               lambda m: f"{m[1]}{m[2]}{m[4]}({m[1]}{m[3]}{m[4]})", a)
    # 「和」也可能是路名的一部分（和緯路、長和路）：只有接在路名結尾後面才當「與」
    parts = re.split(r"與|(?<=[路街道段巷弄線橋])和", a)
    if len(parts) != 2:
        return None
    out = []
    for p in parts:
        alts = [re.sub(r"[（(].*?[)）]", "", p)] + re.findall(r"[（(](.*?)[)）]", p)
        alts = [x.strip() for x in alts if x.strip()]
        # 「富農街二段路」這種多一個「路」字的
        alts += [x[:-1] for x in alts if re.search(r"[段巷弄街道線橋]路$", x)]
        if not alts or any(re.search(r"[，。：]|公尺|公里|周邊|前$", x) for x in alts):
            return None
        out.append(alts)
    return out


def name_match(part: str, way_tags: dict) -> bool:
    ref = road_ref(part)
    if ref:
        refs = [norm(r) for r in re.split(r"[;；]", way_tags.get("ref", "")) if r]
        refs = [re.sub(r"^(省道|台)", "台", r) for r in refs]
        if ref in refs or ref.lstrip("台") in refs or f"台{ref}" in refs:
            return True
    for k in ("name", "alt_name", "old_name", "official_name"):
        for n in re.split(r"[;；]", way_tags.get(k, "")):
            n = norm(n)
            if not n:
                continue
            if n == part:
                return True
            # 「中華路」也要對到「中華路一段」；「中正路三段」只對「中正路三段」
            rest = n[len(part):] if n.startswith(part) else None
            if rest is not None and re.fullmatch(r"[一二三四五六七八九十\d]+段", rest):
                return True
    return False


def http_json(url: str, data: bytes | None = None, timeout: float = 150):
    # Overpass 會拒絕假裝成瀏覽器的程式（2026-12-13 起回 HTTP 406），用單純的程式名稱
    req = urllib.request.Request(url, data=data, headers={"User-Agent": "nightowl-geocode"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def overpass(q: str) -> dict:
    last = None
    for ep in ENDPOINTS:  # 伺服器忙碌很常見，換一台再試；都不行就等下次（每天的更新有 20 分鐘上限）
        try:
            return http_json(ep, urllib.parse.urlencode({"data": q}).encode())
        except Exception as e:
            last = e
            time.sleep(5)
    raise RuntimeError(f"Overpass 查詢失敗：{last}")


def assemble_rings(segments: list[list[tuple[float, float]]]) -> list[list[tuple[float, float]]]:
    """把邊界的一段段線（Overpass 的 relation 成員）頭尾接成封閉的環。"""
    segs = [list(x) for x in segments if len(x) >= 2]
    rings = []
    while segs:
        ring = segs.pop(0)
        while ring[0] != ring[-1]:
            for i, sg in enumerate(segs):
                if sg[0] == ring[-1]:
                    ring += sg[1:]
                elif sg[-1] == ring[-1]:
                    ring += sg[::-1][1:]
                else:
                    continue
                segs.pop(i)
                break
            else:
                break  # 接不起來：資料不完整，就用目前這段
        rings.append(ring)
    return rings


def load_county(county: str) -> tuple[list[dict], dict[int, tuple[float, float]], dict[str, list]]:
    """整個縣市有名字的道路＋各行政區界線，一次抓（逐區查太慢也容易被擋）。
    環境變數 NIGHTOWL_OSM_JSON 可指定本機檔案（scripts/osm_extract.py 從地圖檔轉出），Overpass 掛掉時用。"""
    local = os.environ.get("NIGHTOWL_OSM_JSON")
    if local:
        d = json.loads(Path(local).read_text(encoding="utf-8"))
        districts = {k: [[tuple(p) for p in ring] for ring in v] for k, v in d["districts"].items()}
    else:
        area = f'[out:json][timeout:300];area["name"="{county}"]["admin_level"="4"]->.c;'
        d = overpass(area + 'way(area.c)[highway][~"^(name|ref|alt_name|old_name)$"~"."];out body;>;out skel qt;')
        time.sleep(5)
        b = overpass(area + 'rel(area.c)["boundary"="administrative"]["admin_level"="7"];out geom;')
        districts = {}
        for rel in b["elements"]:
            segs = [[(g["lat"], g["lon"]) for g in m.get("geometry", [])]
                    for m in rel.get("members", []) if m.get("type") == "way" and m.get("role") == "outer"]
            districts[rel["tags"].get("name", "")] = assemble_rings(segs)
    ways = [e for e in d["elements"] if e["type"] == "way"]
    nodes = {e["id"]: (e["lat"], e["lon"]) for e in d["elements"] if e["type"] == "node"}
    return ways, nodes, districts


def inside(p: tuple[float, float], shape: list[list[tuple[float, float]]]) -> bool:
    lat, lng = p
    for ring in shape:
        hit = False
        for (a_lat, a_lng), (b_lat, b_lng) in zip(ring, ring[1:] + ring[:1]):
            if (a_lat > lat) != (b_lat > lat) and lng < (b_lng - a_lng) * (lat - a_lat) / (b_lat - a_lat) + a_lng:
                hit = not hit
        if hit:
            return True
    return False


def near_edge(p: tuple[float, float], shape: list[list[tuple[float, float]]], meters: float) -> bool:
    """離行政區界線 meters 公尺內（路口常常就在區界上，例：健康路是中西區和南區的界線）。"""
    k = math.cos(math.radians(p[0]))
    px, py = p[1] * 111000 * k, p[0] * 111000
    for ring in shape:
        for (a_lat, a_lng), (b_lat, b_lng) in zip(ring, ring[1:]):
            if abs(a_lat - p[0]) > 0.02 and abs(b_lat - p[0]) > 0.02:
                continue
            ax, ay, bx, by = a_lng * 111000 * k, a_lat * 111000, b_lng * 111000 * k, b_lat * 111000
            dx, dy = bx - ax, by - ay
            t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy or 1)))
            if math.hypot(px - ax - t * dx, py - ay - t * dy) <= meters:
                return True
    return False


def dist_m(a, b) -> float:
    dlat = (b[0] - a[0]) * 111000
    dlng = (b[1] - a[1]) * 111000 * math.cos(math.radians(a[0]))
    return math.hypot(dlat, dlng)


def find_crossing(parts: list[list[str]], ways: list[dict], nodes: dict, in_district) -> tuple[list[float] | None, str]:
    sets = []
    for alts in parts:
        ids = set()
        for w in ways:
            if any(name_match(p, w.get("tags", {})) for p in alts):
                ids.update(i for i in w["nodes"] if i in nodes and in_district(i))
        if not ids:
            return None, f"地圖上找不到「{alts[0]}」"
        sets.append(ids)
    shared = [nodes[i] for i in sets[0] & sets[1] if i in nodes]
    if not shared:
        # 有些路口兩條路沒有共用節點（例：快慢車道分開畫）：30 公尺內最近的兩點
        a = [nodes[i] for i in sets[0] if i in nodes]
        b = [nodes[i] for i in sets[1] if i in nodes]
        best = None
        for p in a:
            for q in b:
                if abs(p[0] - q[0]) < 0.0004 and abs(p[1] - q[1]) < 0.0004:
                    dd = dist_m(p, q)
                    if dd <= 30 and (best is None or dd < best[0]):
                        best = (dd, ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2))
        if not best:
            return None, "兩條路沒有交會"
        shared = [best[1]]
    # 交會點分散（同名路口不只一處）→ 不猜
    far = max(dist_m(p, q) for p in shared for q in shared)
    if far > 300:
        return None, f"同名路口有好幾處（相距 {far:.0f} 公尺）"
    lat = sum(p[0] for p in shared) / len(shared)
    lng = sum(p[1] for p in shared) / len(shared)
    return [round(lat, 6), round(lng, 6)], ""


def load_cache() -> dict:
    try:
        return json.loads(CACHE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_cache(cache: dict) -> None:
    CACHE_PATH.write_text(json.dumps(dict(sorted(cache.items())), ensure_ascii=False, indent=0) + "\n", encoding="utf-8")


def today() -> str:
    return time.strftime("%Y-%m-%d", time.gmtime(time.time() + 8 * 3600))


class Geocoder:
    """county.py 用：geo(縣市, 行政區, 地址) → (lat, lng) 或 None。新地址整批查完再存檔。"""

    def __init__(self):
        self.cache = load_cache()
        self.pending: dict[tuple[str, str], list[str]] = {}
        self.changed = False

    @staticmethod
    def key(county: str, district: str, addr: str) -> str:
        return f"{county}|{district}|{addr.strip()}"

    def lookup(self, county: str, district: str, addr: str):
        k = self.key(county, district, addr)
        if k in MANUAL:
            return tuple(MANUAL[k])
        hit = self.cache.get(k)
        if hit and hit.get("ll"):
            return tuple(hit["ll"])
        tried = hit.get("tried") if hit else None
        if not tried or _days_since(tried) >= RETRY_DAYS:
            self.pending.setdefault((county, district), []).append(addr)
        return None

    def resolve_pending(self) -> int:
        """查完所有新地址；回傳新找到的數量。地圖服務失敗就留到下次。"""
        found = 0
        roads: dict[str, tuple] = {}
        for (county, district), addrs in self.pending.items():
            if roads.get(county, ()) is None:
                continue  # 這個縣市的地圖剛才抓不到
            parsed = {a: split_address(a, district) for a in addrs}
            in_district = None
            for a, parts in parsed.items():
                ll, why = None, "不是路口地址"
                if parts:
                    try:
                        if county not in roads:
                            roads[county] = load_county(county)
                        if in_district is None:
                            ways, nodes, districts = roads[county]
                            if district not in districts:
                                raise RuntimeError("地圖上找不到這個行政區")
                            shape = districts[district]
                            memo: dict[int, bool] = {}
                            in_district = lambda i, shape=shape, nodes=nodes, memo=memo: memo.setdefault(
                                i, inside(nodes[i], shape) or near_edge(nodes[i], shape, 60))
                    except Exception as e:
                        print(f"  地址轉座標：{county}{district} {e}", file=sys.stderr)
                        if county not in roads or roads[county] is None:
                            roads[county] = None
                        break
                    ll, why = find_crossing(parts, *roads[county][:2], in_district)
                self.cache[self.key(county, district, a)] = {"ll": ll, "tried": today(), **({"why": why} if why else {})}
                self.changed = True
                found += ll is not None
        self.pending = {}
        if self.changed:
            save_cache(self.cache)
        return found


def _days_since(day: str) -> int:
    try:
        return int((time.mktime(time.strptime(today(), "%Y-%m-%d")) - time.mktime(time.strptime(day, "%Y-%m-%d"))) // 86400)
    except ValueError:
        return RETRY_DAYS
