# /// script
# requires-python = ">=3.10"
# ///
"""夜梟：下載警政署「測速執法設置點」並轉成 App 用的格式。

輸出：
  data/index.json      目錄（每個分檔的版本 hash、筆數、各縣市涵蓋狀況）
  data/<slug>.json     按縣市分檔（國道另成一檔 freeway）

每筆測速點：[lat, lng, limit, dir, flags, addr]
  dir   ：被拍攝車輛的行進方位角（0=北 90=東 180=南 270=西），null = 雙向或看不出方向
  flags ：1 = 區間測速，2 = 兼闖紅燈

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
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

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


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "nightowl-data-bot"})
    with urllib.request.urlopen(req, timeout=60) as r:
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
    old = {}
    if (OUT / "index.json").exists():
        old = json.loads((OUT / "index.json").read_text(encoding="utf-8")).get("files", {})

    files = {}
    coverage = []
    for name, slug in [FREEWAY] + CITIES:
        cams = sorted(groups.get(slug, []))
        section = sum(1 for c in cams if c[4] & 1)
        coverage.append({"name": name, "slug": slug, "fixed": len(cams), "section": section})
        if not cams:
            continue
        body = json.dumps(cams, ensure_ascii=False, separators=(",", ":"))
        h = hashlib.sha1(body.encode()).hexdigest()[:12]
        (OUT / f"{slug}.json").write_text(body, encoding="utf-8")
        files[slug] = {"name": name, "hash": h, "count": len(cams)}

    changed = {k for k in files if old.get(k, {}).get("hash") != files[k]["hash"]} | (old.keys() - files.keys())
    for gone in old.keys() - files.keys():
        (OUT / f"{gone}.json").unlink(missing_ok=True)

    if not changed and (OUT / "index.json").exists():
        print("資料沒有變動")
        return 0

    index = {
        "version": hashlib.sha1("".join(f"{k}{v['hash']}" for k, v in sorted(files.items())).encode()).hexdigest()[:12],
        "built": datetime.now(TW).strftime("%Y-%m-%d %H:%M"),
        "source": {"name": "警政署 測速執法設置點", "url": f"https://data.gov.tw/dataset/{DATASET_ID}", "modified": modified},
        "files": files,
        "coverage": coverage,
        "skipped": skipped,
    }
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
    total = sum(f["count"] for f in files.values())
    print(f"共 {total} 筆，{len(files)} 個分檔，略過 {skipped} 筆；變動：{', '.join(sorted(changed))}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
