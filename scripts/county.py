"""夜梟：各縣市科技執法／區間測速資料。

各縣市格式都不一樣，這裡用「欄位名稱猜測」統一處理，少數特例另外寫。
資料集編號常會換（高雄每年、雲林每季、臺東每次公告），所以用 data.gov.tw 的完整目錄
依名稱找出最新的一份，不寫死網址。

每個來源轉好的結果存在 data/_sources.json；某個來源抓不到時沿用上次的結果。
"""
from __future__ import annotations

import csv
import io
import json
import math
import re
import sys
import time
import urllib.parse
from typing import Callable

import geocode

SOURCE_TIMEOUT = 30  # 每個縣市網址最多等 30 秒（有些網站對國外主機不回應）
TOTAL_BUDGET = 8 * 60  # 縣市資料最多花 8 分鐘，超過的來源沿用上次結果

# 和 build_data.py 共用的旗標
F_SECTION = 1  # 區間測速
F_RED = 2  # 兼闖紅燈
F_TECH = 4  # 科技執法（闖紅燈、不停讓行人、違規轉彎等，沒有測速）
F_COUNTY = 8  # 來自縣市資料
F_SCHOOL = 16  # 學區：離學校 150 公尺內（build_data.py 用 data/_schools.json 標）

CATALOG_URL = "https://data.gov.tw/datasets/export/csv"

# key, 縣市檔名, 類型, 找資料集的方式（id 或名稱正規式，名稱取編號最大＝最新）, 只用網址符合的資源
SOURCES: list[tuple[str, str, str, dict, str | None]] = [
    ("keelung-tech", "keelung", "tech", {"id": "178159"}, r"TechArea\.csv"),
    ("keelung-sec", "keelung", "section", {"id": "178159"}, r"TechAreaAvgRate"),
    ("taipei-tech", "taipei", "tech", {"id": "135957"}, None),
    ("newtaipei-sec", "newtaipei", "section", {"id": "126156"}, None),
    ("taoyuan-tech", "taoyuan", "tech", {"id": "178168"}, None),
    ("hsinchu-city-tech", "hsinchu-city", "tech", {"id": "178144"}, None),
    ("hsinchu-tech", "hsinchu", "tech", {"id": "109336"}, None),
    ("hsinchu-sec", "hsinchu", "section", {"id": "172950"}, None),
    ("miaoli-tech", "miaoli", "tech", {"id": "172178"}, None),
    ("miaoli-sec", "miaoli", "section", {"id": "178412"}, None),
    ("taichung-tech", "taichung", "tech", {"id": "170673"}, None),
    ("changhua-tech", "changhua", "tech", {"id": "172905"}, None),
    ("changhua-sec", "changhua", "section", {"id": "178161"}, None),
    ("nantou-sec", "nantou", "section", {"id": "171261"}, None),
    ("chiayi-tech", "chiayi", "tech", {"id": "178140"}, None),
    ("tainan-tech", "tainan", "tech", {"id": "139129", "geo": "臺南市"}, None),  # 沒有座標，用路口名稱轉座標
    ("yunlin-tech", "yunlin", "tech", {"name": r"雲林縣警察局科技執法設備設置地點一覽表"}, None),
    ("kaohsiung-cross", "kaohsiung", "tech", {"name": r"^高雄市\d+年路口科技執法"}, None),
    ("kaohsiung-ped", "kaohsiung", "tech", {"name": r"^高雄市\d+年不停讓行人科技執法"}, None),
    ("kaohsiung-traffic", "kaohsiung", "tech", {"name": r"^高雄市\d+年交通局建置科技執法"}, None),
    ("kaohsiung-lrt", "kaohsiung", "tech", {"name": r"^高雄市\d+年.*輕軌沿線建置科技執法"}, None),
    ("kaohsiung-sec", "kaohsiung", "section", {"name": r"^高雄市\d+年(科技執法)?區間平均速率執法設備設置地點"}, None),
    ("pingtung-tech", "pingtung", "tech", {"id": "159972"}, None),
    ("taitung-tech", "taitung", "tech", {"name": r"^CSV-臺東縣警察局"}, None),
    ("penghu-tech", "penghu", "tech", {"id": "172940"}, None),
    ("kinmen-tech", "kinmen", "tech", {"id": "178121"}, None),
    ("kinmen-sec", "kinmen", "section", {"id": "178120"}, None),
    ("freeway-red", "freeway", "tech", {"id": "100856"}, None),
]

COUNTY_NAME = {
    "keelung": "基隆市", "taipei": "臺北市", "newtaipei": "新北市", "taoyuan": "桃園市",
    "hsinchu-city": "新竹市", "hsinchu": "新竹縣", "miaoli": "苗栗縣", "taichung": "臺中市",
    "changhua": "彰化縣", "nantou": "南投縣", "yunlin": "雲林縣", "chiayi": "嘉義縣", "tainan": "臺南市", "kaohsiung": "高雄市",
    "pingtung": "屏東縣", "taitung": "臺東縣", "penghu": "澎湖縣", "kinmen": "金門縣", "freeway": "國道",
}


# ---------------- 目錄 ----------------
def load_catalog(fetch: Callable[[str], bytes]) -> dict[str, dict]:
    csv.field_size_limit(10**9)
    t0 = time.time()
    text = fetch(CATALOG_URL, 240).decode("utf-8-sig")
    print(f"  目錄 {len(text) // 1_000_000} MB，{time.time() - t0:.0f} 秒", flush=True)
    return {r["資料集識別碼"]: r for r in csv.DictReader(io.StringIO(text))}


def find_dataset(catalog: dict[str, dict], how: dict) -> dict | None:
    if "id" in how:
        return catalog.get(how["id"])
    pat = re.compile(how["name"])
    hits = [r for r in catalog.values() if pat.search(r["資料集名稱"].strip())]
    return max(hits, key=lambda r: int(r["資料集識別碼"])) if hits else None


def resources(ds: dict) -> list[tuple[str, str]]:
    urls = [u for u in re.split(r"[;\s]+", ds["資料下載網址"]) if u.startswith("http")]
    fmts = ds["檔案格式"].split(";")
    return [(fmts[i] if i < len(fmts) else "", u) for i, u in enumerate(urls)]


# ---------------- 解析表格 ----------------
def decode(b: bytes) -> str:
    for enc in ("utf-8-sig", "cp950", "big5"):
        try:
            return b.decode(enc)
        except UnicodeDecodeError:
            pass
    return b.decode("utf-8", "replace")


def norm_header(h) -> str:
    return re.sub(r"\s+", "", str(h or "")).replace("﻿", "")


def to_table(b: bytes) -> list[dict] | None:
    """CSV 或 JSON → list of dict（欄名已去空白）。表頭藏在資料第一列的也處理。"""
    if b[:4] == b"%PDF" or b[:2] == b"PK":
        return None
    t = decode(b).strip()
    if t[:1] in "[{":
        j = json.loads(t)
        if isinstance(j, dict):
            j = next((v for v in j.values() if isinstance(v, list)), [])
        rows = [{norm_header(k): v for k, v in r.items()} for r in j if isinstance(r, dict)]
        rows = [[*r.keys()]] + [[*r.values()] for r in rows] if rows else []
    elif t.lower().startswith("<"):
        return None  # 拿到網頁不是資料
    else:
        rows = list(csv.reader(io.StringIO(t)))
    # 找真正的表頭：第一個含有「地點／位置／address」字樣的列
    for i, r in enumerate(rows[:5]):
        cells = [norm_header(c) for c in r]
        if sum(1 for c in cells if c) >= 3 and any(re.search(r"地點|位置|address|location|position|路段", c, re.I) for c in cells):
            head = cells
            return [dict(zip(head, [str(v).strip() if v is not None else "" for v in row])) for row in rows[i + 1:]]
    return None


def pick(head: list[str], *pats: str, exclude: str | None = None) -> str | None:
    for p in pats:
        for h in head:
            if re.search(p, h, re.I) and not (exclude and re.search(exclude, h)):
                return h
    return None


def fnum(s) -> float | None:
    try:
        return float(str(s).replace(",", "").strip())
    except ValueError:
        return None


def fix_latlng(a: float | None, b: float | None) -> tuple[float, float] | None:
    """回傳 (lat, lng)；欄位寫反也自動對調。"""
    if a is None or b is None:
        return None
    for lat, lng in ((a, b), (b, a)):
        if 21.5 <= lat <= 26.5 and 118 <= lng <= 122.5:
            return lat, lng
    return None


PARK_OR_BAN = re.compile(r"停車|禁行|限制車種|砂石車|大型車|大貨車|機車行駛|駛入|上客|下客|攬客|^違規上$")
SPEED = re.compile(r"超速|測速")


def classify(kind: str, items: str, ctype: str) -> int | None:
    """回傳旗標；None = 不提醒（純違規停車、禁行車種等跟開車提醒無關的）。"""
    text = f"{ctype} {items}"
    if kind == "section" or "區間" in text:
        return F_SECTION | F_COUNTY
    parts = [p for p in re.split(r"[、,，;；\s]+", items) if p]
    if parts and all(PARK_OR_BAN.search(p) for p in parts):
        return None
    if SPEED.search(text):
        return (F_RED if "闖紅燈" in text else 0) | F_COUNTY
    return F_TECH | F_COUNTY


def parse_rows(table: list[dict], kind: str, parse_direct, geo=None, missing: list | None = None) -> list[list]:
    """geo(行政區, 地址) → (lat, lng) 或 None：給沒有座標欄位的資料用；轉不出來的地址放進 missing。"""
    head = list(table[0].keys()) if table else []
    c_lat = pick(head, r"^緯度$", r"緯度", r"latitude", r"^lat", exclude=r"經緯|start|end")
    c_lng = pick(head, r"^經度$", r"經度", r"longitude", r"^lng|^lon", exclude=r"經緯|start|end")
    c_both = pick(head, r"經緯度")
    c_coord = pick(head, r"^座標$")  # 高雄：「座標」緯度，下一欄（沒有名字）經度
    c_addr = pick(head, r"設置地點", r"設置位置", r"^地點$", r"測照地點", r"address", r"location", r"position", r"路段", exclude=r"區域描述")
    c_dir = pick(head, r"拍攝方向", r"測照行向", r"測照方向", r"行向", r"direct", r"拍攝")
    c_limit = pick(head, r"速限", r"限速", r"limit")
    c_items = pick(head, r"取締項目", r"^ban$", r"^item$", r"違規取締")
    c_type = pick(head, r"科技執法種類", r"^種類$", r"^型式$")
    c_slat = pick(head, r"startlatitude")
    c_dist = pick(head, r"^行政區$", r"^鄉鎮市區$")

    out = []
    for r in table:
        addr = re.sub(r"\s+", " ", r.get(c_addr, "") if c_addr else "").strip()
        if not addr or addr in ("設置地點", "地點"):
            continue
        items = r.get(c_items, "") if c_items else ""
        ctype = r.get(c_type, "") if c_type else ""
        flags = classify(kind, items, ctype)
        if flags is None:
            continue
        m = re.search(r"\d+", r.get(c_limit, "") if c_limit else "")
        limit = int(m.group()) if m and 10 <= int(m.group()) <= 130 else None
        d, extra = parse_direct(r.get(c_dir, "") if c_dir else "")
        if d is None:  # 方向寫在地點的括號裡，例：「松藝路段(北往南往圓山路方向)」
            for inner in re.findall(r"[（(](.*?)[)）]", addr):
                d = parse_direct(inner)[0]
                if d is not None:
                    break
        flags |= extra & F_RED
        note = items.strip()

        points = []
        if c_slat:  # 新北區間：起點「緯度 緯度」兩個方向各一個
            lats = [fnum(x) for x in r.get(c_slat, "").split()]
            lngs = [fnum(x) for x in r.get(pick(head, r"startlongitude") or "", "").split()]
            points = [fix_latlng(a, b) for a, b in zip(lats, lngs)]
            d = None
        elif c_lat and c_lng:
            points = [fix_latlng(fnum(r.get(c_lat)), fnum(r.get(c_lng)))]
        elif c_both:
            nums = [fnum(x) for x in re.split(r"[,，\s]+", r.get(c_both, "")) if x]
            points = [fix_latlng(nums[0], nums[1])] if len(nums) >= 2 else []
        elif c_coord:
            keys = list(r.keys())
            nxt = keys[keys.index(c_coord) + 1] if keys.index(c_coord) + 1 < len(keys) else None
            points = [fix_latlng(fnum(r.get(c_coord)), fnum(r.get(nxt)) if nxt else None)]
        if not points and geo and not (c_lat or c_both or c_coord):
            ll = geo(r.get(c_dist, "") if c_dist else "", addr)
            points = [ll]
            if not ll and missing is not None:
                missing.append(addr)
        for p in points:
            if p:
                out.append([round(p[0], 6), round(p[1], 6), limit, d, flags, addr, note])
    return out


# ---------------- 主流程 ----------------
def collect(fetch: Callable[[str], bytes], parse_direct, cache: dict) -> tuple[dict[str, list], dict, list]:
    """回傳 ({縣市檔名: [rows]}, 新快取, 各來源狀態)。"""
    try:
        catalog = load_catalog(fetch)
    except Exception as e:  # 目錄抓不到：全部沿用快取
        print(f"目錄下載失敗，沿用上次的縣市資料：{e}", file=sys.stderr)
        catalog = None

    by_slug: dict[str, list] = {}
    new_cache = {}
    status = []
    start = time.time()
    geocoder = None
    dead_hosts: set[str] = set()  # 這次執行連不上的網站，剩下的網址直接跳過
    for key, slug, kind, how, res_pat in SOURCES:
        rows, info, err = None, None, ""
        t0 = time.time()
        over = t0 - start > TOTAL_BUDGET
        ds = find_dataset(catalog, how) if catalog and not over else None
        if over:
            err = "超過時間上限"
        if ds:
            info = {"id": ds["資料集識別碼"], "name": ds["資料集名稱"].strip(), "modified": ds["詮釋資料更新時間"][:10]}
            got = []
            for fmt, url in resources(ds):
                if res_pat and not re.search(res_pat, url):
                    continue
                if fmt.upper() in ("XML", "RDF", "PDF", "XLSX", "ODS"):
                    continue
                host = urllib.parse.urlparse(url).netloc
                if host in dead_hosts:
                    err = f"{host} 連不上"
                    continue
                try:
                    table = to_table(fetch(url, SOURCE_TIMEOUT))
                except Exception as e:
                    err = f"{host} {str(e)[:60]}"
                    if "HTTP Error" not in str(e):
                        dead_hosts.add(host)
                    continue
                if not table:
                    continue
                missing: list = []
                geo = None
                if how.get("geo"):
                    if geocoder is None:
                        geocoder = geocode.Geocoder()
                    geo = lambda d, a: geocoder.lookup(how["geo"], d, a)
                parsed = parse_rows(table, kind, parse_direct, geo, missing)
                if geo and geocoder.pending:  # 有新地址：查完座標再解析一次
                    print(f"  {key}：{sum(map(len, geocoder.pending.values()))} 個新地址轉座標…", flush=True)
                    geocoder.resolve_pending()
                    missing = []
                    parsed = parse_rows(table, kind, parse_direct, geo, missing)
                if missing:
                    err = f"{len(missing)} 筆地址轉不出座標"
                    print(f"  {key}：{err}", flush=True)
                got += parsed
                if parsed and not res_pat and key != "taitung-tech":
                    break  # 同一份資料的 JSON／CSV 版本只取一個
            if got:
                rows = got
        elif catalog and not over:
            err = "找不到資料集"
        stale = rows is None
        today = time.strftime("%Y-%m-%d", time.gmtime(time.time() + 8 * 3600))
        fetched = today if not stale else cache.get(key, {}).get("fetched")
        if stale and key in cache:
            rows, info = cache[key]["rows"], cache[key]["info"]
        if rows is None:
            rows = []
        # 同一來源內完全重複的點去掉
        seen, uniq = set(), []
        for r in rows:
            k = (r[0], r[1], r[3], r[4])
            if k not in seen:
                seen.add(k)
                uniq.append(r)
        new_cache[key] = {"info": info, "rows": uniq, "fetched": fetched}
        by_slug.setdefault(slug, []).extend(uniq)
        # 最後成功抓到的日期：App 用來提醒「這個縣市多久沒更新」
        status.append({"key": key, "county": COUNTY_NAME[slug], "kind": kind, "count": len(uniq),
                       "dataset": info["id"] if info else None, "fetched": fetched})
        print(f"  {key:18} {len(uniq):4} 筆 {time.time() - t0:4.0f} 秒 {'（沿用上次）' if stale else ''}{err if stale else ''}", flush=True)
    return by_slug, new_cache, status


def dist_m(a, b) -> float:
    dlat = (b[0] - a[0]) * 111000
    dlng = (b[1] - a[1]) * 111000 * math.cos(math.radians(a[0]))
    return math.hypot(dlat, dlng)


# 官方座標明顯放錯的點：{地址: (正確緯度, 正確經度)}；正確座標取自 OpenStreetMap 兩條路的交會點
# 只改「原座標在 1.5 公里內」的同地址點，避免地址相同但其實是別處的點被搬走（2026-12-14 起 500 m → 1.5 km：臺中有偏 1 km 以上的）
COORD_FIX: dict[str, tuple[float, float]] = {
    # 臺中市科技執法（data.gov.tw 170673）：官方座標在路口東北方約 250 m，往南開過崇德路時 300 m 就被判斷成已通過
    # OSM：崇德路二段 × 文心路四段 交會節點 (24.17222, 120.68555)、(24.17208, 120.68553)…取平均（2026-12-13）
    "北屯區崇德路與文心路口": (24.17215, 120.68549),
    # 2026-12-14 scripts/check_coords.py 全面比對（OSM 兩條路在官方座標 1.5 km 內唯一的交會點）後挑出明顯錯的：
    # 官方座標離兩條路都 ≥ 40 m（根本不在這個路口），或離路口 ≥ 300 m（路口照相機不會離這麼遠）
    # 不動的：落在其中一條路上、離路口 300 m 內（可能是設在路口前方的照相機）、巷弄／匝道／橋上（比對不夠可靠）
    # 2026-12-23 使用者實測：沿環中路開沒報；官方座標在路口西北約 95 m，環中路兩側車道離它 61／98 m（OSM 4 個交會節點取平均）
    "西屯區環中路與西屯路口": (24.181974, 120.635555),
    "鳳頂路與過埤路口": (22.590264, 120.3589),  # 偏 396 m：高雄，在鳳頂路上、離路口 396 m
    "基金三路、武隆街口": (25.152866, 121.697281),  # 偏 501 m：基隆，在基金三路上、離路口 501 m
    "大里區環中東路與德芳南路": (24.100597, 120.691768),  # 偏 827 m：兩條路都不在附近（離環中東路 62 m、德芳南路 815 m）
    "大里區環中東路與新仁路口": (24.111205, 120.696873),  # 偏 749 m：在新仁路上、離路口 749 m
    "南區五權南路與忠明南路口": (24.119101, 120.670041),  # 偏 842 m：兩條路都不在附近（835／164 m）
    "南屯區環中路與永春路口": (24.140535, 120.622959),  # 偏 1110 m：兩條路都不在附近（500／975 m）
    "南屯區五權西路二段與向上路三段路口": (24.145462, 120.632449),  # 偏 1015 m：兩條路都不在附近（210／884 m）
    "南屯區環中路與五權西路口": (24.149628, 120.623406),  # 偏 1015 m：兩條路都不在附近（570／519 m）
    "西區五權西一街與五權西路一段": (24.140089, 120.664169),  # 偏 772 m：兩條路都不在附近（770／312 m）
    "中區三民路與公園路口": (24.144573, 120.681769),  # 偏 245 m：兩條路都不在附近（137／232 m）
    "南屯區惠中路三段與向上路二段路口": (24.146879, 120.640676),  # 偏 134 m：兩條路都不在附近（92／77 m）
    "南屯區向上路與忠勇路口": (24.14777, 120.615264),  # 偏 672 m：在忠勇路上、離路口 672 m
    "北區忠明路與西屯路一段路口": (24.162106, 120.664125),  # 偏 748 m：兩條路都不在附近（351／521 m）
    "北區崇德路一段與進化北路口": (24.163046, 120.685054),  # 偏 344 m：兩條路都不在附近（325／98 m）
    "北屯區環中東路與太原路口": (24.163097, 120.719354),  # 偏 793 m：兩條路都不在附近（702／385 m）
    "北屯區太原路三段與旱溪東路二段": (24.164697, 120.705706),  # 偏 913 m：兩條路都不在附近（742／907 m）
    "大雅區科雅路與平和路口": (24.228584, 120.631019),  # 偏 1243 m：兩條路都不在附近（881／1004 m）
    "沙鹿區臺灣大道七段與英才路口": (24.227157, 120.575891),  # 偏 1197 m：兩條路都不在附近（456／990 m）
    "豐原區圓環北路一段與豐洲路口": (24.256177, 120.715227),  # 偏 976 m：兩條路都不在附近（457／947 m）
    "石岡區豐勢路與廣華街口": (24.27468, 120.783487),  # 偏 114 m：兩條路都不在附近（71／93 m）
    "中山北路與民族西路口": (25.068426, 121.522827),  # 偏 506 m：臺北，在民族東路上，離中山北路 480 m、民族西路 492 m
}


def fix_coords(rows: list[list]) -> list[list]:
    out = []
    for r in rows:
        ll = COORD_FIX.get(r[5].strip()) if len(r) > 5 and isinstance(r[5], str) else None
        if ll and dist_m((r[0], r[1]), ll) <= 1500:
            r = [ll[0], ll[1], *r[2:]]
        out.append(r)
    return out


def merge(official: list[list], extra: list[list]) -> list[list]:
    """縣市資料併進警政署資料：40 公尺內已有測速點就不重複，科技執法則幫原點加上「兼闖紅燈」。"""
    out = [r + [""] if len(r) == 6 else r for r in official]
    for e in extra:
        near = [o for o in out if abs(o[0] - e[0]) < 0.0005 and abs(o[1] - e[1]) < 0.0005 and dist_m(o, e) <= 40
                and (o[3] is None or e[3] is None or abs((o[3] - e[3] + 180) % 360 - 180) <= 60)]
        if near:
            if e[4] & F_TECH:
                for o in near:
                    if not (o[4] & F_TECH):
                        o[4] |= F_RED
                        if e[6] and not o[6]:
                            o[6] = e[6]
            elif e[4] & F_SECTION:
                for o in near:
                    o[4] |= F_SECTION
            continue
        out.append(e)
    return out
