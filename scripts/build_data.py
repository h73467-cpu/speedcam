# /// script
# requires-python = ">=3.10"
# ///
"""夜梟：下載警政署「測速執法設置點」並轉成 App 用的格式。

再併入各縣市的科技執法／區間測速資料（scripts/county.py）。

輸出：
  data/index.json      目錄（每個分檔的版本 hash、筆數、各縣市涵蓋狀況、各來源狀態）
  data/<slug>.json     按縣市分檔（國道另成一檔 freeway）
  data/_sources.json   縣市資料快取（抓不到時沿用；App 不會下載）

每筆：[lat, lng, limit, dir, flags, addr, note]
  dir   ：被拍攝車輛的行進方位角（0=北 90=東 180=南 270=西），null = 雙向或看不出方向
  flags ：1 = 區間測速，2 = 兼闖紅燈，4 = 科技執法（不測速），8 = 縣市資料，16 = 學區（離學校 150 公尺內）
  note  ：取締項目（縣市資料才有）

用法：uv run scripts/build_data.py [--csv 本機檔案]
只用標準函式庫，GitHub Actions 每天執行一次。
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import re
import ssl
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import county  # noqa: E402

DATASET_ID = 7320  # data.gov.tw 測速執法設置點
META_URL = f"https://data.gov.tw/api/v2/rest/dataset/{DATASET_ID}"
OUT = Path(__file__).resolve().parent.parent / "data"
TW = timezone(timedelta(hours=8))

# 縣市 → 檔名（順序 = 設定頁顯示順序）
CITIES = [
    ("基隆市", "keelung"), ("臺北市", "taipei"), ("新北市", "newtaipei"),
    ("桃園市", "taoyuan"), ("新竹市", "hsinchu-city"), ("新竹縣", "hsinchu"),
    ("苗栗縣", "miaoli"), ("臺中市", "taichung"), ("彰化縣", "changhua"),
    ("南投縣", "nantou"), ("雲林縣", "yunlin"), ("嘉義市", "chiayi-city"),
    ("嘉義縣", "chiayi"), ("臺南市", "tainan"), ("高雄市", "kaohsiung"),
    ("屏東縣", "pingtung"), ("宜蘭縣", "yilan"), ("花蓮縣", "hualien"),
    ("臺東縣", "taitung"), ("澎湖縣", "penghu"), ("金門縣", "kinmen"),
    ("連江縣", "lienchiang"),
]
FREEWAY = ("國道", "freeway")
CITY_SLUG = dict(CITIES)

# 方位字 → 方位角
COMPASS = {
    "北": 0, "東北": 45, "東": 90, "東南": 135,
    "南": 180, "西南": 225, "西": 270, "西北": 315,
}
C = "(東北|東南|西北|西南|東|西|南|北)"


def parse_direct(text: str) -> tuple[int | None, int]:
    """拍攝方向文字 → (行進方位角或 None, flags)。"""
    t = re.sub(r"\s+", "", text or "")
    flags = 0
    if "區間" in t:
        flags |= 1
    if "闖紅燈" in t:
        flags |= 2
    # 雙向（含括號裡註明的「東往西(雙向)」）→ 不分方向
    if re.search(r"雙|相向|多向", t):
        return None, flags
    t = re.sub(r"[（(].*?[)）]", "", t)  # 去掉括號註記
    # 南北向／東西向 → 不分方向
    if re.search(r"南北|北南|東西|西東", t):
        return None, flags
    # 「北向南」「西南向東北」「東往西」：取終點方向；同時寫了兩個方向就當雙向
    ends = {m[1] for m in re.findall(C + r"[向往]" + C, t)}
    if len(ends) == 1:
        return COMPASS[ends.pop()], flags
    if ends:
        return None, flags
    # 「往南」「往北方向」
    m = re.search(r"往" + C + r"(?:方向|$)", t)
    if m:
        return COMPASS[m.group(1)], flags
    # 「南向」「北向」（國道用語：往南）
    m = re.fullmatch(C + r"向(?:方向)?", t)
    if m:
        return COMPASS[m.group(1)], flags
    # 「南下」「北上」「南下車道」
    if re.match(r"南下", t) or re.search(r"往南下", t):
        return 180, flags
    if re.match(r"北上", t) or re.search(r"往北上", t):
        return 0, flags
    # 「往大溪方向」這類地名方向：看不出方位，當作雙向提醒
    return None, flags


# 加密設定老舊的政府網站（例：嘉義縣 DH 金鑰太短）：只在預設連線被拒時才放寬
_OLD_TLS = ssl.create_default_context()
_OLD_TLS.set_ciphers("DEFAULT:@SECLEVEL=1")


def fetch(url: str, timeout: float = 120) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (nightowl-data-bot)"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read()
    except urllib.error.URLError as e:
        if "DH_KEY_TOO_SMALL" not in str(e) and "WEAK" not in str(e).upper():
            raise
    with urllib.request.urlopen(req, timeout=timeout, context=_OLD_TLS) as r:
        return r.read()


def load_source(csv_path: str | None) -> tuple[str, str]:
    """回傳 (CSV 文字, 來源更新日期 YYYY-MM-DD)。"""
    meta = json.loads(fetch(META_URL))["result"]
    modified = (meta.get("modifiedDate") or "")[:10]
    if csv_path:
        return Path(csv_path).read_text(encoding="utf-8-sig"), modified
    dist = next(d for d in meta["distribution"] if d.get("resourceFormat") == "CSV")
    return fetch(dist["resourceDownloadUrl"]).decode("utf-8-sig"), modified


def group_of(row: dict) -> str | None:
    city = row["CityName"].strip().replace("台", "臺")
    if city.startswith("國道") or "國道" in row["DeptNm"]:
        return FREEWAY[1]
    if city in CITY_SLUG:
        return CITY_SLUG[city]
    for name, slug in CITIES:  # 縣市欄位寫錯時用管轄警局判斷
        if row["DeptNm"].startswith(name):
            return slug
    return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", help="改用本機 CSV（測試用）")
    ap.add_argument("--no-county", action="store_true", help="不抓縣市資料，只用快取")
    args = ap.parse_args()

    text, modified = load_source(args.csv)
    rows = list(csv.DictReader(io.StringIO(text)))
    rows = [r for r in rows if r.get("Longitude") and r["Longitude"] != "經度"]

    groups: dict[str, list] = {}
    skipped = 0
    for r in rows:
        try:
            lng, lat = float(r["Longitude"]), float(r["Latitude"])
        except ValueError:
            skipped += 1
            continue
        if not (118 <= lng <= 122.5 and 21.5 <= lat <= 26.5):
            skipped += 1
            continue
        slug = group_of(r)
        if slug is None:
            skipped += 1
            continue
        d, flags = parse_direct(r["direct"])
        m = re.search(r"\d+", r["limit"] or "")
        limit = int(m.group()) if m else None
        addr = re.sub(r"\s+", " ", r["Address"]).strip()
        groups.setdefault(slug, []).append([round(lat, 6), round(lng, 6), limit, d, flags, addr])

    if sum(len(v) for v in groups.values()) < 500:
        print("資料筆數異常偏少，不更新", file=sys.stderr)
        return 1

    OUT.mkdir(exist_ok=True)
    cache_path = OUT / "_sources.json"
    cache = json.loads(cache_path.read_text(encoding="utf-8")) if cache_path.exists() else {}
    print("縣市資料：")
    if args.no_county:
        extra = {}
        for key, slug, *_ in county.SOURCES:
            extra.setdefault(slug, []).extend(cache.get(key, {}).get("rows", []))
        new_cache, status = cache, []
    else:
        extra, new_cache, status = county.collect(fetch, parse_direct, cache)
    for slug, rows in extra.items():
        groups[slug] = county.merge(groups.get(slug, []), rows)
    for slug in groups:  # 官方座標放錯的點換成正確座標（county.COORD_FIX）
        groups[slug] = county.fix_coords(groups[slug])
    for slug in groups:  # 統一成 7 欄
        groups[slug] = [r + [""] if len(r) == 6 else r for r in groups[slug]]
    mark_schools(groups)
    cache_body = json.dumps(new_cache, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    if not cache_path.exists() or cache_path.read_text(encoding="utf-8") != cache_body:
        cache_path.write_text(cache_body, encoding="utf-8")

    old = {}
    if (OUT / "index.json").exists():
        old = json.loads((OUT / "index.json").read_text(encoding="utf-8")).get("files", {})

    files = {}
    coverage = []
    for name, slug in [FREEWAY] + CITIES:
        cams = sorted(groups.get(slug, []), key=lambda c: (c[0], c[1], c[4]))
        section = sum(1 for c in cams if c[4] & county.F_SECTION)
        tech = sum(1 for c in cams if c[4] & county.F_TECH)
        old_path = OUT / f"{slug}.json"
        old_cams = json.loads(old_path.read_text(encoding="utf-8")) if old_path.exists() else []
        added, removed, modified = diff_counts(old_cams, cams)
        coverage.append({"name": name, "slug": slug, "fixed": len(cams) - section - tech, "section": section, "tech": tech,
                         "added": added, "removed": removed, "modified": modified})
        if not cams:
            continue
        body = json.dumps(cams, ensure_ascii=False, separators=(",", ":"))
        h = hashlib.sha1(body.encode()).hexdigest()[:12]
        (OUT / f"{slug}.json").write_text(body, encoding="utf-8")
        files[slug] = {"name": name, "hash": h, "count": len(cams)}

    changed = {k for k in files if old.get(k, {}).get("hash") != files[k]["hash"]} | (old.keys() - files.keys())
    for gone in old.keys() - files.keys():
        (OUT / f"{gone}.json").unlink(missing_ok=True)

    old_sources = json.loads((OUT / "index.json").read_text(encoding="utf-8")).get("sources", []) if (OUT / "index.json").exists() else []
    if not status:  # --no-county：沿用原本的來源狀態
        status = old_sources
    if status != old_sources:
        changed.add("sources")

    # 事故熱點（scripts/hotspots.py 一年產生一次）：App 看 hash 決定要不要重新下載
    hot_path = OUT / "hotspots.json"
    hotspots = None
    if hot_path.exists():
        hb = hot_path.read_bytes()
        hotspots = {"hash": hashlib.sha1(hb).hexdigest()[:12], "count": len(json.loads(hb)),
                    "source": "內政部警政署 傷亡道路交通事故資料（A1、A2）"}
    old_hot = json.loads((OUT / "index.json").read_text(encoding="utf-8")).get("hotspots") if (OUT / "index.json").exists() else None
    if hotspots != old_hot:
        changed.add("hotspots")

    # 進路（scripts/approaches.py 每週由雲端產生）：哪幾條路會開到科技執法路口、沒方向的測速點
    ap_path = OUT / "approaches.json"
    approaches = None
    if ap_path.exists():
        ab = ap_path.read_bytes()
        # 同一個座標算一處（和 approaches.py 一樣）
        targets = len({f"{r[0]},{r[1]}" for slug, rows in groups.items() if slug != "freeway"
                       for r in rows if r[4] & 4 or r[3] is None})
        approaches = {"hash": hashlib.sha1(ab).hexdigest()[:12], "count": len(json.loads(ab)), "targets": targets}
    old_ap = json.loads((OUT / "index.json").read_text(encoding="utf-8")).get("approaches") if (OUT / "index.json").exists() else None
    if approaches != old_ap:
        changed.add("approaches")

    if not changed and (OUT / "index.json").exists():
        print("資料沒有變動")
        return 0

    # 這次更新各縣市新增／移除幾筆；這次數量都沒變（只是內容或來源狀態改了）就沿用上一次的，App 顯示「最近一次變動」
    built = datetime.now(TW).strftime("%Y-%m-%d %H:%M")
    diff_at = built
    if not any(c["added"] or c["removed"] or c["modified"] for c in coverage):
        prev = json.loads((OUT / "index.json").read_text(encoding="utf-8")) if (OUT / "index.json").exists() else {}
        prev_cov = {c["slug"]: c for c in prev.get("coverage", [])}
        for c in coverage:
            p = prev_cov.get(c["slug"], {})
            c["added"], c["removed"], c["modified"] = p.get("added", 0), p.get("removed", 0), p.get("modified", 0)
        diff_at = prev.get("diffAt")

    index = {
        "version": hashlib.sha1("".join(f"{k}{v['hash']}" for k, v in sorted(files.items())).encode()).hexdigest()[:12],
        "built": built,
        "diffAt": diff_at,
        "source": {"name": "警政署 測速執法設置點", "url": f"https://data.gov.tw/dataset/{DATASET_ID}", "modified": modified},
        "files": files,
        "coverage": coverage,
        "sources": status,
        "skipped": skipped,
    }
    if hotspots:
        index["hotspots"] = hotspots
    if approaches:
        index["approaches"] = approaches
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
    total = sum(f["count"] for f in files.values())
    print(f"共 {total} 筆，{len(files)} 個分檔，略過 {skipped} 筆；變動：{', '.join(sorted(changed))}")
    return 0


SCHOOL_M = 150  # 離校地外框多近算學區


def mark_schools(groups: dict[str, list]) -> None:
    """離學校 150 公尺內的測速點加上 flags 16（學區）。學校清單 data/_schools.json 由 scripts/schools.py 產生；沒有檔案就不標。"""
    path = OUT / "_schools.json"
    if not path.exists():
        return
    import math
    cell = 0.01
    grid: dict[tuple[int, int], list] = {}
    for b in json.loads(path.read_text(encoding="utf-8")):
        for i in range(math.floor(b[0] / cell) - 1, math.floor(b[2] / cell) + 2):
            for j in range(math.floor(b[1] / cell) - 1, math.floor(b[3] / cell) + 2):
                grid.setdefault((i, j), []).append(b)
    n = 0
    for slug, rows in groups.items():
        rows = groups[slug] = [list(r) for r in rows]  # 複製：不要改到縣市快取裡的同一筆
        for r in rows:
            lat, lng = r[0], r[1]
            # 國道、快速道路、交流道、高架上沒有上下學的學童
            if slug == "freeway" or re.search(r"國道|快速|高架|交流道|匝道|台6[1-8](?!\d)|臺6[1-8](?!\d)", r[5] or ""):
                r[4] &= ~county.F_SCHOOL
                continue
            dlat = SCHOOL_M / 111000
            dlng = SCHOOL_M / (111000 * math.cos(math.radians(lat)))
            near = any(b[0] - dlat <= lat <= b[2] + dlat and b[1] - dlng <= lng <= b[3] + dlng
                       for b in grid.get((math.floor(lat / cell), math.floor(lng / cell)), []))
            r[4] = (r[4] | county.F_SCHOOL) if near else (r[4] & ~county.F_SCHOOL)
            n += near
    print(f"學區測速點 {n} 處")


def diff_counts(old_cams: list, new_cams: list) -> tuple[int, int, int]:
    """新增、移除、修改幾筆：緯度、經度、方向、種類相同算同一個點；同一個點的速限、地址、說明改了算「修改」
    學區標記（flags 16）是夜梟自己算的，不算官方資料變動"""
    plain = lambda c: [*c[:4], c[4] & ~county.F_SCHOOL, *c[5:]]
    key = lambda c: (c[0], c[1], c[3], c[4] & ~county.F_SCHOOL)
    before = {key(c): plain(c) for c in old_cams}
    after = {key(c): plain(c) for c in new_cams}
    modified = sum(1 for k in before.keys() & after.keys() if before[k] != after[k])
    return len(after.keys() - before.keys()), len(before.keys() - after.keys()), modified


if __name__ == "__main__":
    sys.exit(main())
