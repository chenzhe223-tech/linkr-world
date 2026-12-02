#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Link-R World · 同源班次服务

一个进程同时干两件事：
  1. 把构建好的单文件站点（index.html）原样吐出去；
  2. 提供 /api/schedule/{flight,train} —— 真实班次查询。

为什么要后端：班次数据源全部不允许浏览器跨域直连（12306 302 + 无 CORS、
Skiplagged 403、飞常准网关要 Bearer），只有同源代理才能既拿到真数据又不把
密钥暴露在页面里。

设计铁律（对应产品口径「时刻不可编造」）：
  · 只返回真实存在的班次，绝不按用户口述的时刻"凑"一条出来；
  · 每条结果都带 source / fetchedAt / verified，界面据此标注可信度；
  · 查不到就返回空列表 + 说明原因，让前端显示「待选班次」，而不是给个假时刻。

零第三方依赖（纯标准库），避免部署时装包失败把整站拖死。
"""

from __future__ import annotations

import http.cookiejar
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
TZ_CN = timezone(timedelta(hours=8))
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

# 飞常准（可选）：有 token 时优先用官方源。
# 取 token 的顺序：环境变量 → 同目录 _vf_token.txt（非点文件，确保部署打包时不会被忽略）。
# 该文件在 _static_denied() 里被显式拦掉，任何 URL 都取不到内容。
def _read_secret_file() -> str:
    for name in ("_vf_token.txt", ".vf_token"):
        path = os.path.join(BASE_DIR, name)
        try:
            with open(path, "r", encoding="utf-8") as fh:
                return fh.read().strip()
        except Exception:
            continue
    return ""


def _load_vf_token() -> tuple[str, str]:
    token = os.environ.get("VARIFLIGHT_TOKEN", "").strip()
    mcp = os.environ.get("VARIFLIGHT_MCP", "").strip()
    if not token:
        raw = _read_secret_file()
        if raw.startswith("{"):
            try:
                obj = json.loads(raw)
                token = str(obj.get("token") or "").strip()
                mcp = mcp or str(obj.get("mcp") or "").strip()
            except Exception:
                token = ""
        elif raw:
            token = raw
    return token, mcp or "https://c-gw.variflight.com/chat_message/mcp/api/legacy"


VARIFLIGHT_TOKEN, VARIFLIGHT_MCP = _load_vf_token()

# 静态目录里不该被浏览器拿到的东西：源码、密钥、部署配置。
# 站点是同目录 Python 服务，若不拦，任何人 curl /app.py 就能读走全部实现和 token。
_DENY_EXT = {
    ".py", ".pyc", ".pyo", ".md", ".env", ".ini", ".cfg", ".conf",
    ".log", ".sh", ".bat", ".ps1", ".yml", ".yaml", ".pem", ".key",
}
_DENY_NAME = {
    ".vf_token", "_vf_token.txt", "_ds_token.txt", "_linkr_sharecode.txt",
    "app.py", ".env", ".env.local", "package.json", "tsconfig.json",
}


def _static_denied(rel: str) -> bool:
    rel = rel.replace("\\", "/")
    parts = [p for p in rel.split("/") if p]
    if any(p.startswith(".") for p in parts):
        return True
    name = parts[-1].lower() if parts else ""
    if name in _DENY_NAME:
        return True
    return os.path.splitext(name)[1] in _DENY_EXT


# ── DeepSeek 服务端代理 ───────────────────────────────────────
# 2026-12-02 事故：VITE_DEEPSEEK_API_KEY 被内联进前端 bundle 并推到公开仓库，
# Key 被人捡走刷了 ¥92.97 / 4,280 次请求。现在 Key 只留在服务端文件/环境变量里，
# 浏览器永远拿不到，且必须带 sharecode + 每 IP 限流。
DS_ENDPOINT = os.environ.get(
    "DEEPSEEK_ENDPOINT", "https://api.deepseek.com/chat/completions"
).strip()
AI_ALLOWED_MODELS = {"deepseek-chat", "deepseek-reasoner"}
AI_RATE_LIMIT = 30          # 每 10 分钟最多 30 次（一次生成三档 = 3 次）
AI_RATE_WINDOW = 600
_ai_rate: dict[str, list[float]] = {}
_ai_rate_lock = threading.Lock()


def _read_server_secret(*names: str) -> str:
    """只读同目录的私有文件；这些文件名全部在 _static_denied 里被拦。"""
    for name in names:
        path = os.path.join(BASE_DIR, name)
        try:
            with open(path, "r", encoding="utf-8") as fh:
                return fh.read().strip()
        except Exception:
            continue
    return ""


DS_KEY = os.environ.get("DEEPSEEK_API_KEY", "").strip() or _read_server_secret("_ds_token.txt")
DS_SHARECODE = os.environ.get("LINKR_SHARECODE", "").strip() or _read_server_secret("_linkr_sharecode.txt")


def _ai_allow(ip: str) -> bool:
    now = time.time()
    with _ai_rate_lock:
        hits = [t for t in _ai_rate.get(ip, []) if now - t < AI_RATE_WINDOW]
        if len(hits) >= AI_RATE_LIMIT:
            _ai_rate[ip] = hits
            return False
        hits.append(now)
        _ai_rate[ip] = hits
        if len(_ai_rate) > 500:  # 防止长期运行内存缓慢增长
            for k in list(_ai_rate):
                if not _ai_rate[k] or now - _ai_rate[k][-1] > AI_RATE_WINDOW:
                    del _ai_rate[k]
        return True


def _client_ip(handler) -> str:
    fwd = handler.headers.get("X-Forwarded-For", "")
    if fwd:
        return fwd.split(",")[0].strip()
    return handler.client_address[0] if handler.client_address else "unknown"


def call_deepseek(payload: dict) -> tuple[int, bytes]:
    req = urllib.request.Request(
        DS_ENDPOINT,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {DS_KEY}",
            "User-Agent": UA,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except Exception:
        # 绝不回显异常文本（可能含 URL/凭据），只给中文通用文案
        return 0, json.dumps(
            {"ok": False, "reason": "network", "message": "AI 服务暂时连不上，稍后重试。"},
            ensure_ascii=False,
        ).encode("utf-8")


CACHE_TTL_FLIGHT = 6 * 3600
CACHE_TTL_TRAIN = 2 * 3600
CACHE_TTL_STATION = 7 * 24 * 3600

_cache: dict[str, tuple[float, object]] = {}
_cache_lock = threading.Lock()


def cache_get(key: str):
    with _cache_lock:
        hit = _cache.get(key)
        if not hit:
            return None
        ts, val = hit
        if time.time() - ts > (val.get("_ttl", 3600) if isinstance(val, dict) else 3600):
            _cache.pop(key, None)
            return None
        return val


def cache_put(key: str, val, ttl: int):
    if isinstance(val, dict):
        val["_ttl"] = ttl
    with _cache_lock:
        _cache[key] = (time.time(), val)


def http_get(url: str, headers: dict | None = None, timeout: int = 25) -> tuple[int, bytes]:
    req = urllib.request.Request(url, headers=headers or {"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read() if hasattr(e, "read") else b""
    except Exception:
        return 0, b""


# ── 承运人中文名（Skiplagged 只给英文，界面用中文更清楚） ──────────────
CARRIER_CN = {
    "MU": "中国东方航空", "CZ": "中国南方航空", "CA": "中国国际航空",
    "HU": "海南航空", "3U": "四川航空", "ZH": "深圳航空", "MF": "厦门航空",
    "SC": "山东航空", "FM": "上海航空", "HO": "吉祥航空", "9C": "春秋航空",
    "8L": "祥鹏航空", "KY": "昆明航空", "EU": "成都航空", "TV": "西藏航空",
    "GJ": "长龙航空", "DR": "瑞丽航空", "QW": "青岛航空", "GS": "天津航空",
    "PN": "西部航空", "AQ": "九元航空", "KN": "中国联合航空", "NS": "河北航空",
    "RY": "江西航空", "G5": "华夏航空", "BK": "奥凯航空", "Y8": "金鹏航空",
    "DZ": "东海航空", "GT": "桂林航空", "FU": "福州航空", "A6": "湖南航空",
    "CX": "国泰航空", "KA": "国泰港龙", "HX": "香港航空", "UO": "香港快运",
    "NX": "澳门航空", "BR": "长荣航空", "CI": "中华航空", "AE": "华信航空",
    "JL": "日本航空", "NH": "全日空", "MM": "乐桃航空", "GK": "捷星日本",
    "KE": "大韩航空", "OZ": "韩亚航空", "7C": "济州航空", "LJ": "真航空",
    "TG": "泰国国际航空", "FD": "泰国亚航", "SL": "泰国狮航", "WE": "泰国微笑",
    "SQ": "新加坡航空", "TR": "酷航", "MH": "马来西亚航空", "AK": "亚洲航空",
    "PR": "菲律宾航空", "5J": "宿务太平洋", "VN": "越南航空", "VJ": "越捷航空",
    "EK": "阿联酋航空", "QR": "卡塔尔航空", "EY": "阿提哈德航空", "TK": "土耳其航空",
    "SU": "俄罗斯航空", "LH": "汉莎航空", "AF": "法国航空", "KL": "荷兰皇家航空",
    "BA": "英国航空", "AZ": "意大利航空", "IB": "西班牙国家航空", "LX": "瑞士航空",
    "OS": "奥地利航空", "SK": "北欧航空", "AY": "芬兰航空", "A3": "爱琴海航空",
    "UA": "美国联合航空", "AA": "美国航空", "DL": "达美航空", "AC": "加拿大航空",
    "QF": "澳洲航空", "NZ": "新西兰航空", "ET": "埃塞俄比亚航空", "MS": "埃及航空",
    "SA": "南非航空", "KQ": "肯尼亚航空",
}


def carrier_name(code: str, fallback: str | None = None) -> str:
    c = (code or "").upper()
    return CARRIER_CN.get(c) or fallback or c


# ── IATA 解析（城市名 → 机场码）──────────────────────────────────────
# 精简表：只覆盖国内主要城市与常见国际口岸；未命中时按「城市名当 IATA」再试一次。
CITY_IATA = {
    "上海": ["PVG", "SHA"], "北京": ["PEK", "PKX"], "昆明": ["KMG"], "腾冲": ["TCZ"],
    "成都": ["TFU", "CTU"], "重庆": ["CKG"], "广州": ["CAN"], "深圳": ["SZX"],
    "杭州": ["HGH"], "南京": ["NKG"], "苏州": ["SZV"], "无锡": ["WUX"],
    "西安": ["XIY"], "武汉": ["WUH"], "长沙": ["CSX"], "郑州": ["CGO"],
    "青岛": ["TAO"], "济南": ["TNA"], "天津": ["TSN"], "大连": ["DLC"],
    "沈阳": ["SHE"], "哈尔滨": ["HRB"], "长春": ["CGQ"], "合肥": ["HFE"],
    "福州": ["FOC"], "厦门": ["XMN"], "南昌": ["KHN"], "宁波": ["NGB"],
    "温州": ["WNZ"], "三亚": ["SYX"], "海口": ["HAK"], "贵阳": ["KWE"],
    "南宁": ["NNG"], "桂林": ["KWL"], "兰州": ["LHW"], "西宁": ["XNN"],
    "银川": ["INC"], "太原": ["TYN"], "石家庄": ["SJW"], "呼和浩特": ["HET"],
    "乌鲁木齐": ["URC"], "拉萨": ["LXA"], "丽江": ["LJG"], "大理": ["DLU"],
    "西双版纳": ["JHG"], "香格里拉": ["DIG"], "芒市": ["LUM"], "保山": ["BSD"],
    "张家界": ["DYG"], "黄山": ["TXN"], "武夷山": ["WUS"], "敦煌": ["DNH"],
    "九寨沟": ["JZH"], "北海": ["BHY"], "湛江": ["ZHA"], "汕头": ["SWA"],
    "珠海": ["ZUH"], "澳门": ["MFM"], "香港": ["HKG"], "台北": ["TPE", "TSA"],
    "高雄": ["KHH"], "东京": ["NRT", "HND"], "大阪": ["KIX"], "京都": ["KIX"],
    "札幌": ["CTS"], "冲绳": ["OKA"], "福冈": ["FUK"], "名古屋": ["NGO"],
    "首尔": ["ICN", "GMP"], "釜山": ["PUS"], "济州": ["CJU"],
    "曼谷": ["BKK", "DMK"], "清迈": ["CNX"], "普吉": ["HKT"], "甲米": ["KBV"],
    "新加坡": ["SIN"], "吉隆坡": ["KUL"], "雅加达": ["CGK"], "巴厘岛": ["DPS"],
    "马尼拉": ["MNL"], "河内": ["HAN"], "胡志明市": ["SGN"], "岘港": ["DAD"],
    "金边": ["PNH"], "暹粒": ["REP"], "仰光": ["RGN"], "万象": ["VTE"],
    "迪拜": ["DXB"], "阿布扎比": ["AUH"], "多哈": ["DOH"], "伊斯坦布尔": ["IST"],
    "莫斯科": ["SVO"], "圣彼得堡": ["LED"], "伦敦": ["LHR", "LGW"],
    "巴黎": ["CDG"], "罗马": ["FCO"], "米兰": ["MXP"], "威尼斯": ["VCE"],
    "巴塞罗那": ["BCN"], "马德里": ["MAD"], "里斯本": ["LIS"], "波尔图": ["OPO"],
    "阿姆斯特丹": ["AMS"], "法兰克福": ["FRA"], "慕尼黑": ["MUC"], "柏林": ["BER"],
    "苏黎世": ["ZRH"], "日内瓦": ["GVA"], "维也纳": ["VIE"], "布拉格": ["PRG"],
    "布达佩斯": ["BUD"], "华沙": ["WAW"], "哥本哈根": ["CPH"], "斯德哥尔摩": ["ARN"],
    "赫尔辛基": ["HEL"], "奥斯陆": ["OSL"], "雅典": ["ATH"], "都柏林": ["DUB"],
    "布鲁塞尔": ["BRU"], "纽约": ["JFK", "EWR"], "洛杉矶": ["LAX"],
    "旧金山": ["SFO"], "西雅图": ["SEA"], "芝加哥": ["ORD"], "波士顿": ["BOS"],
    "华盛顿": ["IAD"], "温哥华": ["YVR"], "多伦多": ["YYZ"], "墨西哥城": ["MEX"],
    "圣保罗": ["GRU"], "布宜诺斯艾利斯": ["EZE"], "悉尼": ["SYD"],
    "墨尔本": ["MEL"], "布里斯班": ["BNE"], "奥克兰": ["AKL"],
    "开罗": ["CAI"], "开普敦": ["CPT"], "约翰内斯堡": ["JNB"], "内罗毕": ["NBO"],
}


def city_airports(city: str) -> list[str]:
    name = (city or "").strip()
    if not name:
        return []
    hit = CITY_IATA.get(name)
    if hit:
        return hit
    # 允许直接传三字码
    if re.fullmatch(r"[A-Za-z]{3}", name):
        return [name.upper()]
    for k, v in CITY_IATA.items():
        if k in name or name in k:
            return v
    return []


# ── 航班：Skiplagged 聚合（零 key） ─────────────────────────────────
SK_URL = "https://skiplagged.com/api/search.php"


def fetch_skiplagged(frm: str, to: str, date: str) -> tuple[int, dict | None]:
    qs = urllib.parse.urlencode(
        {"format": "v3", "from": frm, "to": to, "depart": date, "sort": "cost"}
    )
    status, body = http_get(
        f"{SK_URL}?{qs}",
        {
            "User-Agent": UA,
            "Accept": "application/json, text/plain, */*",
            "Referer": "https://skiplagged.com/",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        },
        timeout=30,
    )
    if status != 200 or not body:
        return status, None
    try:
        return status, json.loads(body)
    except Exception:
        return status, None


def normalize_skiplagged(data: dict, date: str, max_stops: int = 0) -> list[dict]:
    out: list[dict] = []
    seen: set[tuple] = set()
    for item in (data.get("flights") or {}).values():
        segs = item.get("segments") or []
        if not segs:
            continue
        if len(segs) - 1 > max_stops:
            continue
        first, last = segs[0], segs[-1]
        dep = (first.get("departure") or {}).get("time") or ""
        arr = (last.get("arrival") or {}).get("time") or ""
        if not dep or not arr:
            continue
        if dep[:10] != date:  # 只保留当天起飞的
            continue
        # 代码共享去重：同一物理航班（同航段同起降时刻）只留一条
        key = (
            (first.get("departure") or {}).get("airport"),
            (last.get("arrival") or {}).get("airport"),
            dep,
            arr,
        )
        code = f"{first.get('airline', '')}{first.get('flight_number', '')}"
        if key in seen:
            continue
        seen.add(key)
        stops = len(segs) - 1
        via = ""
        if stops:
            via = "经" + "、".join(
                str((s.get("arrival") or {}).get("airport", "")) for s in segs[:-1]
            )
        out.append(
            {
                "no": code,
                "carrier": carrier_name(first.get("airline", "")),
                "fromCode": (first.get("departure") or {}).get("airport", ""),
                "toCode": (last.get("arrival") or {}).get("airport", ""),
                "depISO": dep[:16],
                "arrISO": arr[:16],
                "stops": stops,
                "via": via,
                "priceCNY": None,
            }
        )
    out.sort(key=lambda x: x["depISO"])
    return out


# ── 火车：12306 官方时刻 ────────────────────────────────────────────
STATION_URL = "https://kyfw.12306.cn/otn/resources/js/framework/station_name.js"


def load_stations() -> dict:
    cached = cache_get("stations")
    if cached:
        return cached
    status, body = http_get(STATION_URL, {"User-Agent": UA, "Referer": "https://kyfw.12306.cn/"})
    table: dict[str, str] = {}
    if status == 200 and body:
        try:
            text = body.decode("utf-8", "ignore")
            for chunk in text.split("@")[1:]:
                parts = chunk.split("|")
                if len(parts) >= 3:
                    table[parts[1]] = parts[2]
        except Exception:
            pass
    cache_put("stations", table, CACHE_TTL_STATION)
    return table


def station_code(city: str, table: dict[str, str]) -> list[str]:
    """城市名 → 12306 站码（注意：查询接口要的是站码，不是站名）"""
    name = (city or "").strip()
    if not name:
        return []
    if name in table:  # 站名直接命中
        return [table[name]]
    # 「上海」→ 上海 / 上海虹桥 / 上海南（按短优先）
    pref = [k for k in table if k.startswith(name)]
    pref.sort(key=lambda k: (len(k), k))
    codes = [table[k] for k in pref[:4]]
    if codes:
        return codes
    # 允许直接传站码
    if re.fullmatch(r"[A-Za-z]{3}", name):
        return [name.upper()]
    return []


_opener = None


def _session_opener():
    """12306 需要 Cookie 会话（JSESSIONID），否则 queryG 会 302 掉。"""
    global _opener
    if _opener is None:
        cj = http.cookiejar.CookieJar()
        _opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
        _opener.addheaders = [
            ("User-Agent", UA),
            ("Referer", "https://kyfw.12306.cn/otn/leftTicket/init"),
            ("Accept", "application/json, text/javascript, */*; q=0.01"),
            ("Accept-Language", "zh-CN,zh;q=0.9"),
        ]
    return _opener


def fetch_12306(frm_codes: list[str], to_codes: list[str], date: str) -> list[dict]:
    op = _session_opener()
    try:
        op.open("https://kyfw.12306.cn/otn/leftTicket/init", timeout=20).read()
    except Exception:
        pass
    out: list[dict] = []
    for f in frm_codes:
        for t in to_codes:
            qs = urllib.parse.urlencode(
                {
                    "leftTicketDTO.train_date": date,
                    "leftTicketDTO.from_station": f,
                    "leftTicketDTO.to_station": t,
                    "purpose_codes": "ADULT",
                }
            )
            body = b""
            for ep in ("queryG", "queryZ", "queryA", "query"):
                try:
                    r = op.open(f"https://kyfw.12306.cn/otn/leftTicket/{ep}?{qs}", timeout=25)
                    body = r.read()
                    if body.startswith(b"{"):
                        break
                except Exception:
                    continue
            if not body.startswith(b"{"):
                continue
            try:
                data = json.loads(body)
            except Exception:
                continue
            rows = ((data.get("data") or {}).get("result")) or []
            name_map = ((data.get("data") or {}).get("map")) or {}
            for row in rows:
                cells = row.split("|")
                if len(cells) < 24:
                    continue
                # 12306 字段：3=车次 4=始发站 5=终点站 6=发站 7=到站 8=发时 9=到时 10=历时
                dep_hm = cells[8][:5]
                arr_hm = cells[9][:5]
                arr_date = date
                # 到达时间小于发车时间 → 跨日
                if arr_hm and dep_hm and arr_hm < dep_hm:
                    arr_date = (datetime.strptime(date, "%Y-%m-%d") + timedelta(days=1)).strftime("%Y-%m-%d")
                out.append(
                    {
                        "no": cells[3],
                        "carrier": "中国铁路",
                        "fromCode": name_map.get(cells[6], cells[6]),
                        "toCode": name_map.get(cells[7], cells[7]),
                        "depISO": f"{date}T{dep_hm}",
                        "arrISO": f"{arr_date}T{arr_hm}",
                        "stops": None,
                        "via": "",
                        "priceCNY": None,
                        "duration": cells[10],
                    }
                )
    dedup: dict[tuple, dict] = {}
    for r in out:
        dedup.setdefault((r["no"], r["depISO"]), r)
    return sorted(dedup.values(), key=lambda x: x["depISO"])


# ── 飞常准（可选，有 token 时优先） ─────────────────────────────────
_vf_session: dict = {"id": None, "tools": None}


def _vf_post(payload: dict, sid: str | None = None) -> tuple[int, dict | None, str | None]:
    data = json.dumps(payload).encode()
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "Authorization": f"Bearer {VARIFLIGHT_TOKEN}",
        "User-Agent": UA,
    }
    if sid:
        headers["Mcp-Session-Id"] = sid
    req = urllib.request.Request(VARIFLIGHT_MCP, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read().decode("utf-8", "ignore")
            new_sid = r.headers.get("Mcp-Session-Id")
    except urllib.error.HTTPError as e:
        return e.code, None, None
    except Exception:
        return 0, None, None
    # streamable HTTP 可能返回 SSE
    if raw.lstrip().startswith("event:") or "\ndata:" in raw:
        payloads = []
        for line in raw.splitlines():
            if line.startswith("data:"):
                payloads.append(line[5:].strip())
        for p in reversed(payloads):
            try:
                return 200, json.loads(p), new_sid
            except Exception:
                continue
        return 200, None, new_sid
    try:
        return 200, json.loads(raw), new_sid
    except Exception:
        return 200, None, new_sid


def vf_ensure() -> bool:
    if not VARIFLIGHT_TOKEN:
        return False
    if _vf_session.get("id") and _vf_session.get("tools"):
        return True
    st, body, sid = _vf_post(
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {"name": "linkr-world", "version": "1.0"},
            },
        }
    )
    if st != 200:
        return False
    _vf_session["id"] = sid
    _vf_post(
        {"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}},
        sid,
    )
    st, body, _ = _vf_post({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}, sid)
    if st != 200 or not body:
        return False
    _vf_session["tools"] = ((body.get("result") or {}).get("tools")) or []
    return bool(_vf_session["tools"])


def _vf_text_result(name: str, args: dict) -> tuple[bool, object]:
    """调用一个 MCP 工具，把 content[].text 里的 JSON 拆出来。"""
    st, body, _ = _vf_post(
        {
            "jsonrpc": "2.0",
            "id": 9,
            "method": "tools/call",
            "params": {"name": name, "arguments": args},
        },
        _vf_session.get("id"),
    )
    if st != 200 or not body:
        return False, None
    content = ((body.get("result") or {}).get("content")) or []
    text = "".join(c.get("text") or "" for c in content if c.get("type") == "text")
    if not text:
        return False, None
    try:
        return True, json.loads(text)
    except Exception:
        m = re.search(r"(\{.*\}|\[.*\])", text, re.S)
        if not m:
            return False, None
        try:
            return True, json.loads(m.group(1))
        except Exception:
            return False, None


def _vf_flight_list(dep: str, arr: str, date: str) -> list[dict]:
    """飞常准 getFlightList：按起降机场 + 日期取当天真实计划班次。"""
    ok, data = _vf_text_result("getFlightList", {"dep": dep, "arr": arr, "date": date})
    if not ok or not isinstance(data, dict):
        return []
    out: list[dict] = []
    for it in data.get("items") or []:
        if not isinstance(it, dict):
            continue
        status = str(it.get("flightStatus") or "")
        if "取消" in status or "CANCEL" in status.upper():
            continue
        no = str(it.get("fnum") or "").strip()
        dep_s = str(it.get("departurePlanTime") or "").strip()
        arr_s = str(it.get("arrivalPlanTime") or "").strip()
        if not no or not dep_s or not arr_s:
            continue
        try:
            d0 = datetime.strptime(dep_s[:16], "%Y-%m-%d %H:%M")
            a0 = datetime.strptime(arr_s[:16], "%Y-%m-%d %H:%M")
        except Exception:
            continue
        mins = int((a0 - d0).total_seconds() // 60)
        if mins <= 0:
            continue
        out.append(
            {
                "no": no,
                "carrier": str(it.get("airlineCnName") or it.get("airlineName") or carrier_name(no[:2])),
                "fromCode": str(it.get("dep") or dep),
                "toCode": str(it.get("arr") or arr),
                "fromName": str(it.get("depAirport") or ""),
                "toName": str(it.get("arrAirport") or ""),
                "depISO": d0.strftime("%Y-%m-%dT%H:%M"),
                "arrISO": a0.strftime("%Y-%m-%dT%H:%M"),
                "stops": 0,
                "via": "",
                "priceCNY": None,
                "duration": f"{mins // 60:02d}:{mins % 60:02d}",
                "status": status,
                "terminal": str(it.get("departureTerminal") or ""),
                "aircraft": str(it.get("airModels") or ""),
            }
        )
    return out


def vf_search_route(frm_codes, to_codes, date: str) -> list[dict]:
    """飞常准官方班次。最多拼 4 组机场对（如 PVG/SHA × KMG），按班次 + 计划起飞去重。

    只认计划时刻（departurePlanTime / arrivalPlanTime），不拿用户口述时刻凑数；
    取消的班次直接剔除，因为"能查到"不等于"能飞"。
    """
    if not vf_ensure():
        return []
    if isinstance(frm_codes, str):
        frm_codes = [frm_codes]
    if isinstance(to_codes, str):
        to_codes = [to_codes]
    tools = {(t.get("name") or "") for t in (_vf_session.get("tools") or [])}
    if "getFlightList" not in tools:
        return []
    out: list[dict] = []
    seen: set[tuple[str, str]] = set()
    combos = 0
    for f in list(frm_codes)[:2]:
        for t in list(to_codes)[:2]:
            if combos >= 4:
                break
            combos += 1
            for r in _vf_flight_list(f, t, date):
                key = (r["no"], r["depISO"])
                if key in seen:
                    continue
                seen.add(key)
                out.append(r)
    out.sort(key=lambda x: x["depISO"])
    return out


# ── 汇总接口 ───────────────────────────────────────────────────────
def query_flight(frm_city: str, to_city: str, date: str, max_stops: int = 0) -> dict:
    key = f"flight|{frm_city}|{to_city}|{date}|{max_stops}"
    cached = cache_get(key)
    if cached:
        cached = dict(cached)
        cached["cached"] = True
        return cached

    frm_codes = city_airports(frm_city)
    to_codes = city_airports(to_city)
    now = datetime.now(TZ_CN).isoformat(timespec="seconds")
    if not frm_codes or not to_codes:
        return {
            "ok": False,
            "reason": "unknown-city",
            "message": f"没有找到「{frm_city if not frm_codes else to_city}」的机场代码，无法查询真实班次",
            "options": [],
            "fetchedAt": now,
        }

    options: list[dict] = []
    source = ""
    blocked = False

    # 1) 飞常准（官方，有 token 时）
    if VARIFLIGHT_TOKEN:
        got = vf_search_route(frm_codes, to_codes, date)
        if got:
            options.extend(got)
            source = "variflight"

    # 2) Skiplagged 聚合（零 key）
    if not options:
        for f in frm_codes[:2]:
            for t in to_codes[:2]:
                st, data = fetch_skiplagged(f, t, date)
                if st == 403:
                    blocked = True
                if not data:
                    continue
                got = normalize_skiplagged(data, date, max_stops)
                if got:
                    options.extend(got)
                    source = source or "skiplagged"
            if options:
                break

    for o in options:
        o["source"] = source
        o["verified"] = source == "variflight"
        o["fetchedAt"] = now

    options.sort(key=lambda x: x.get("depISO", ""))
    if not options:
        if blocked and not VARIFLIGHT_TOKEN:
            reason = "source-blocked"
            message = (
                "航班时刻需要飞常准官方源：当前部署环境的出网 IP 被免费聚合源拦截（403），"
                "配置 VARIFLIGHT_TOKEN 后会自动切换为官方数据。在此之前这段按「待选班次」处理，"
                "不会替你编一个时刻。"
            )
        elif blocked:
            reason = "source-blocked"
            message = "航班数据源被拦截且官方源未返回结果，已按「待选班次」处理"
        elif VARIFLIGHT_TOKEN:
            reason = "no-service"
            message = (
                "飞常准没有返回该日期的计划班次（可能超出排期窗口，或该航线当天不飞），"
                "这段按「待选班次」处理，你可以换个日期或允许中转再查。"
            )
        else:
            reason = "no-service"
            message = "该航线当天没有查到可售班次（可能无直飞或已停飞），请放宽日期 / 允许中转"
    else:
        reason = ""
        message = ""
    res = {
        "ok": bool(options),
        "reason": reason,
        "message": message,
        "from": frm_city,
        "to": to_city,
        "date": date,
        "fromCodes": frm_codes,
        "toCodes": to_codes,
        "source": source or "none",
        "fetchedAt": now,
        "options": options,
    }
    if options:
        cache_put(key, res, CACHE_TTL_FLIGHT)
    return res


def query_train(frm_city: str, to_city: str, date: str) -> dict:
    key = f"train|{frm_city}|{to_city}|{date}"
    cached = cache_get(key)
    if cached:
        cached = dict(cached)
        cached["cached"] = True
        return cached

    now = datetime.now(TZ_CN).isoformat(timespec="seconds")
    table = load_stations()
    if not table:
        return {
            "ok": False,
            "reason": "station-unavailable",
            "message": "12306 车站表暂时取不到，无法核对车次",
            "options": [],
            "fetchedAt": now,
        }
    frm = station_code(frm_city, table)
    to = station_code(to_city, table)
    if not frm or not to:
        return {
            "ok": False,
            "reason": "unknown-city",
            "message": "没有匹配到车站",
            "options": [],
            "fetchedAt": now,
        }
    rows = fetch_12306(frm, to, date)
    for r in rows:
        r["source"] = "12306"
        r["verified"] = True
        r["fetchedAt"] = now
    res = {
        "ok": bool(rows),
        "reason": "" if rows else "no-service",
        "message": "" if rows else "该线路当天没有查到车次",
        "from": frm_city,
        "to": to_city,
        "date": date,
        "source": "12306" if rows else "none",
        "fetchedAt": now,
        "options": rows,
    }
    if rows:
        cache_put(key, res, CACHE_TTL_TRAIN)
    return res


# ── HTTP 服务 ──────────────────────────────────────────────────────
MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "LinkR/1.0"

    def log_message(self, fmt, *args):  # 安静一点
        pass

    def _send(self, code: int, body: bytes, ctype: str, extra: dict | None = None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store" if ctype.startswith("application/json") else "public, max-age=60")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        try:
            self.wfile.write(body)
        except Exception:
            pass

    def _json(self, obj, code: int = 200):
        self._send(code, json.dumps(obj, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        q = urllib.parse.parse_qs(parsed.query)

        if path != "/api/ai/chat":
            return self._json({"ok": False, "reason": "not-found", "message": "接口不存在"}, 404)

        if not DS_KEY:
            return self._json(
                {
                    "ok": False,
                    "reason": "no-key",
                    "message": "服务端尚未配置 DeepSeek Key，请在页面「设置」里填自己的 Key。",
                },
                503,
            )

        ip = _client_ip(self)
        if not _ai_allow(ip):
            return self._json(
                {
                    "ok": False,
                    "reason": "rate",
                    "message": "请求太频繁，请稍后再试（每 10 分钟最多 30 次 AI 请求）。",
                },
                429,
            )

        try:
            size = int(self.headers.get("Content-Length", "0"))
        except Exception:
            size = 0
        if size <= 0 or size > 200_000:
            return self._json({"ok": False, "reason": "bad-request", "message": "请求体不合法"}, 400)
        try:
            payload = json.loads(self.rfile.read(size).decode("utf-8"))
        except Exception:
            return self._json({"ok": False, "reason": "bad-request", "message": "请求体不是合法 JSON"}, 400)
        if not isinstance(payload, dict):
            return self._json({"ok": False, "reason": "bad-request", "message": "请求体不合法"}, 400)

        # 分享码校验：发布网关会吞掉 URL 上的 sharecode，所以前端会把它放进 body。
        # 只有服务端文件/环境里配了才校验，防止链接外泄后被陌生人白嫖。
        if DS_SHARECODE:
            given = (
                str(payload.get("sharecode") or "")
                or (q.get("sharecode") or [""])[0]
                or self.headers.get("X-Sharecode", "")
            )
            if given != DS_SHARECODE:
                return self._json(
                    {"ok": False, "reason": "bad-sharecode", "message": "分享链接已失效，请重新打开完整链接"},
                    403,
                )

        if payload.get("model") not in AI_ALLOWED_MODELS:
            return self._json({"ok": False, "reason": "bad-model", "message": "不支持的 AI 模型"}, 400)
        messages = payload.get("messages")
        if not isinstance(messages, list) or not messages:
            return self._json({"ok": False, "reason": "bad-request", "message": "缺少对话内容"}, 400)
        # 防止有人拿代理当免费万能 AI 接口刷 token
        payload["max_tokens"] = min(int(payload.get("max_tokens") or 8000), 8000)
        payload["stream"] = False

        status, body = call_deepseek(payload)
        if status == 0:
            return self._json(
                {"ok": False, "reason": "network", "message": "AI 服务暂时连不上，稍后重试。"}, 503
            )
        return self._send(status, body, "application/json; charset=utf-8")

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        q = urllib.parse.parse_qs(parsed.query)

        if path == "/api/health":
            return self._json(
                {
                    "ok": True,
                    "variflight": bool(VARIFLIGHT_TOKEN),
                    "deepseek": bool(DS_KEY),
                    "aiSharecode": bool(DS_SHARECODE),
                    "sources": ["variflight" if VARIFLIGHT_TOKEN else None, "skiplagged", "12306"],
                    "time": datetime.now(TZ_CN).isoformat(timespec="seconds"),
                }
            )

        if path == "/api/schedule/flight":
            frm = (q.get("from") or [""])[0]
            to = (q.get("to") or [""])[0]
            date = (q.get("date") or [""])[0]
            stops = int((q.get("maxStops") or ["0"])[0] or 0)
            if not frm or not to or not re.match(r"^\d{4}-\d{2}-\d{2}$", date):
                return self._json({"ok": False, "reason": "bad-request", "message": "缺少 from / to / date", "options": []}, 400)
            try:
                return self._json(query_flight(frm, to, date, stops))
            except Exception as e:
                return self._json({"ok": False, "reason": "internal", "message": str(e), "options": []}, 500)

        if path == "/api/probe":
            # 通用出网探测（只放行白名单域名），避免每换一个源就要改代码重新发布
            raw = (q.get("url") or [""])[0]
            allowed = (
                "google.com", "flightsfrom.com", "trip.com", "ctrip.com",
                "umetrip.com", "variflight.com", "12306.cn", "variflight.cn",
                "airasia.com", "flightaware.com", "avionio.com",
            )
            host = urllib.parse.urlparse(raw).netloc.lower()
            if not raw.startswith("https://") or not any(host.endswith(d) for d in allowed):
                return self._json({"ok": False, "reason": "blocked-host", "host": host}, 400)
            t0 = time.time()
            st, body = http_get(raw, {"User-Agent": UA, "Accept": "text/html,application/json,*/*"}, timeout=25)
            return self._json({
                "ok": st == 200,
                "status": st,
                "bytes": len(body),
                "ms": int((time.time() - t0) * 1000),
                "head": body[:180].decode("utf-8", "ignore"),
            })

        if path == "/api/diag":
            # 出网诊断：把上游状态码如实吐出来，便于判断是"没班次"还是"出不去网"
            probes = {}
            targets = {
                "skiplagged": "https://skiplagged.com/api/search.php?format=v3&from=PVG&to=KMG&depart=2026-12-10&sort=cost",
                "12306_station": "https://kyfw.12306.cn/otn/resources/js/framework/station_name.js",
                "variflight": VARIFLIGHT_MCP,
            }
            for name, url in targets.items():
                t0 = time.time()
                if name == "variflight":
                    st, blen = (0, 0)
                    if VARIFLIGHT_TOKEN:
                        st, _body, _sid = _vf_post(
                            {"jsonrpc": "2.0", "id": 1, "method": "initialize",
                             "params": {"protocolVersion": "2024-11-05", "capabilities": {},
                                        "clientInfo": {"name": "diag", "version": "1"}}}
                        )
                        blen = 1 if st == 200 else 0
                else:
                    try:
                        st, body = http_get(url, {"User-Agent": UA, "Accept": "application/json, text/plain, */*",
                                                 "Referer": "https://skiplagged.com/"}, timeout=20)
                        blen = len(body)
                    except Exception as e:
                        st, blen = -1, 0
                probes[name] = {"status": st, "bytes": blen, "ms": int((time.time() - t0) * 1000)}
            # sharecodeMatch 只回布尔值，绝不泄露分享码本身
            given_sc = (q.get("sharecode") or [""])[0] or self.headers.get("X-Sharecode", "")
            return self._json({
                "ok": True,
                "env": {
                    "python": os.sys.version.split()[0],
                    "variflight": bool(VARIFLIGHT_TOKEN),
                    "deepseek": bool(DS_KEY),
                    "aiSharecode": bool(DS_SHARECODE),
                    "sharecodeLen": len(DS_SHARECODE),
                    "givenSharecodeLen": len(given_sc),
                    "sharecodeMatch": bool(DS_SHARECODE) and given_sc == DS_SHARECODE,
                },
                "probes": probes,
            })

        if path == "/api/schedule/train":
            frm = (q.get("from") or [""])[0]
            to = (q.get("to") or [""])[0]
            date = (q.get("date") or [""])[0]
            if not frm or not to or not re.match(r"^\d{4}-\d{2}-\d{2}$", date):
                return self._json({"ok": False, "reason": "bad-request", "message": "缺少 from / to / date", "options": []}, 400)
            try:
                return self._json(query_train(frm, to, date))
            except Exception as e:
                return self._json({"ok": False, "reason": "internal", "message": str(e), "options": []}, 500)

        # 静态文件
        rel = path.lstrip("/") or "index.html"
        if ".." in rel:
            return self._send(403, b"forbidden", "text/plain")
        if _static_denied(rel):
            return self._send(404, b"not found", "text/plain")
        full = os.path.join(BASE_DIR, rel)
        if os.path.isdir(full):
            full = os.path.join(full, "index.html")
        if not os.path.isfile(full):
            # SPA 回落
            full = os.path.join(BASE_DIR, "index.html")
            if not os.path.isfile(full):
                return self._send(404, b"not found", "text/plain")
        ext = os.path.splitext(full)[1].lower()
        try:
            with open(full, "rb") as fh:
                body = fh.read()
        except Exception:
            return self._send(500, b"read error", "text/plain")
        return self._send(200, body, MIME.get(ext, "application/octet-stream"))


def main():
    port = int(os.environ.get("PORT", "3000"))
    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    print(f"[linkr] serving on 0.0.0.0:{port}  variflight={'on' if VARIFLIGHT_TOKEN else 'off'}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
