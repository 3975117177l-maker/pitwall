#!/usr/bin/env python3
import csv
import gzip
import json
import os
import re
from bisect import bisect_right
from functools import lru_cache
from ipaddress import ip_address
from pathlib import Path
from socket import AF_INET, AF_INET6, inet_pton
import subprocess
import time
from collections import Counter, defaultdict, deque
from datetime import date, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

CST = timezone(timedelta(hours=8))
LAUNCH_DATE = date(2026, 12, 14)
LAUNCH_DT = datetime(2026, 12, 14, 0, 0, 0, tzinfo=CST)

PLAY_FUNNEL_PATH = '/telemetry/play-v1.txt'
PLAY_FUNNEL_QUERY = re.compile(r'visit=([0-9a-f]{32})&stages=(1|3|7|11|15)')
STATIC_PREFIXES = ('/assets/', '/images/', '/_stats', '/telemetry/')
STATIC_EXACT = ('/favicon.ico', '/robots.txt', '/sitemap.xml')
VALID_SPA_PATHS = ('/', '/index.html')
BOT_KEYWORDS = (
    'bot', 'spider', 'crawl', 'curl', 'wget', 'python', 'headless',
    'monitor', 'uptime', 'scan', 'zgrab', 'nikto', 'go-http-client',
)

SITE_HOSTS = ('pitwall.47-84-122-212.sslip.io', '47.84.122.212')
GEO_DB = Path(os.environ.get(
    'PITWALL_GEO_DB', '/var/lib/pitwall-stats/dbip-country-lite.csv.gz',
))
WORLD_MAP = Path(os.environ.get(
    'PITWALL_WORLD_MAP', str(Path(__file__).with_name('pitwall-world-map.json')),
))
DIRECT = '直接或未知'

# UTM values are mapped to known names. Arbitrary query values never become labels.
CHANNELS = {
    'douyin': '抖音', 'tiktok': 'TikTok', 'wechat': '微信',
    'wechat_moments': '微信朋友圈', 'weixin': '微信', 'qq': 'QQ',
    'xiaohongshu': '小红书', 'xhs': '小红书', 'bilibili': '哔哩哔哩',
    'weibo': '微博', 'reddit': 'Reddit', 'x': 'X', 'twitter': 'X',
    'discord': 'Discord', 'telegram': 'Telegram', 'email': '邮件',
    'google': 'Google', 'baidu': '百度', 'bing': 'Bing',
    'zhihu': '知乎', 'facebook': 'Facebook', 'instagram': 'Instagram',
}
REFERRER_DOMAINS = {
    '抖音': ('douyin.com', 'iesdouyin.com'),
    'TikTok': ('tiktok.com',),
    '微信': ('weixin.qq.com', 'wechat.com'),
    'QQ': ('qq.com',),
    '小红书': ('xiaohongshu.com', 'xhslink.com'),
    '哔哩哔哩': ('bilibili.com', 'b23.tv'),
    '微博': ('weibo.com', 't.cn'),
    'Reddit': ('reddit.com',),
    'X': ('x.com', 'twitter.com', 't.co'),
    'Discord': ('discord.com', 'discordapp.com'),
    'Telegram': ('t.me', 'telegram.org'),
    '知乎': ('zhihu.com',),
    'Facebook': ('facebook.com', 'fb.com'),
    'Instagram': ('instagram.com',),
}
SEARCH_DOMAINS = ('google.com', 'google.com.hk', 'google.co.jp', 'baidu.com',
                  'bing.com', 'duckduckgo.com', 'so.com', 'sogou.com')
MEDIA_TYPES = {
    'social': '社交平台', 'share': '分享链接', 'referral': '外部引荐',
    'email': '邮件', 'organic': '搜索引擎', 'search': '搜索引擎',
    'cpc': '付费推广', 'paid': '付费推广', 'paid_social': '付费推广',
}

CACHE = {}
CACHE_TTL_SEC = 5.0


def is_page_view(uri: str, method: str, status: int) -> bool:
    if method != 'GET' or status not in (200, 304):
        return False
    path = uri.split('?', 1)[0]
    if any(path.startswith(pref) for pref in STATIC_PREFIXES):
        return False
    if path in STATIC_EXACT or path.endswith((
        '.js', '.css', '.png', '.jpg', '.jpeg', '.svg', '.ico', '.webp', '.woff2', '.map',
    )):
        return False
    return True


def is_bot(ua: str, uri: str = '/') -> bool:
    path = uri.split('?', 1)[0]
    if path not in VALID_SPA_PATHS:
        return True
    low = ua.lower()
    return (not low.strip()) or any(k in low for k in BOT_KEYWORDS)


def device_type(ua: str) -> str:
    low = ua.lower()
    if any(k in low for k in ('iphone', 'android', 'mobile', 'ipad', 'harmonyos')):
        return '移动端'
    return '桌面端'



@lru_cache(maxsize=1)
def geo_ranges():
    ranges = {4: [], 6: []}
    if not GEO_DB.is_file():
        return {}
    with gzip.open(GEO_DB, 'rt', encoding='utf-8', newline='') as source:
        for first, last, country in csv.reader(source):
            version, family = (6, AF_INET6) if ':' in first else (4, AF_INET)
            start = int.from_bytes(inet_pton(family, first), 'big')
            end = int.from_bytes(inet_pton(family, last), 'big')
            ranges[version].append((start, end, country))
    return {
        version: (tuple(row[0] for row in rows), rows)
        for version, entries in ranges.items() if (rows := sorted(entries))
    }


def region_code(raw_ip: str) -> str:
    try:
        addr = ip_address(raw_ip)
    except ValueError:
        return 'ZZ'
    if addr.version == 6 and addr.ipv4_mapped:
        addr = addr.ipv4_mapped
    family = geo_ranges().get(addr.version)
    if not addr.is_global or not family:
        return 'ZZ'
    starts, rows = family
    value = int(addr)
    index = bisect_right(starts, value) - 1
    if index >= 0 and value <= rows[index][1]:
        country = rows[index][2]
        if len(country) == 2 and country.isascii() and country.isalpha():
            return country.upper()
    return 'ZZ'


def belongs_to(host, domains):
    return any(host == domain or host.endswith('.' + domain) for domain in domains)


def attribution(uri, referrer):
    params = parse_qs(urlparse(uri).query)
    source = (params.get('utm_source') or [''])[0].strip().lower()
    medium = (params.get('utm_medium') or [''])[0].strip().lower()
    try:
        host = (urlparse(referrer).hostname or '').lower().rstrip('.')
    except ValueError:
        host = ''
    platform = next((label for label, domains in REFERRER_DOMAINS.items()
                     if belongs_to(host, domains)), '')
    if source:
        channel = CHANNELS.get(source, '其他 UTM 渠道')
        default_category = '社交平台' if channel in REFERRER_DOMAINS else 'UTM 标记'
        return MEDIA_TYPES.get(medium, default_category), channel
    if medium:
        return MEDIA_TYPES.get(medium, 'UTM 标记'), '未标记平台'
    if platform:
        return '社交平台', platform
    if belongs_to(host, SEARCH_DOMAINS):
        return '搜索引擎', '未标记平台'
    if host in SITE_HOSTS:
        return '站内访问', '未标记平台'
    if host:
        return '外部引荐', '未标记平台'
    return DIRECT, '未标记平台'


def ranked_breakdown(counts, total, limit=8):
    rows = [{'name': key, 'count': value} for key, value in counts.most_common(limit)]
    remainder = total - sum(row['count'] for row in rows)
    if remainder:
        rows.append({'name': '其他', 'count': remainder})
    return rows


def visitor_key(raw_ip):
    try:
        address = ip_address(raw_ip)
    except ValueError:
        return None
    if address.version == 6 and address.ipv4_mapped:
        return address.ipv4_mapped
    return address


def summarize_retention(visit_dates, start_date, today_date):
    active = returning = 0
    cohorts = {n: {'eligible': 0, 'returned': 0} for n in (1, 7)}
    offsets = {n: timedelta(days=n) for n in cohorts}
    for dates in visit_dates.values():
        if max(dates) < start_date:
            continue
        active += 1
        first = min(dates)
        if len(dates) > 1:
            returning += 1
        if first < start_date:
            continue
        for n, cohort in cohorts.items():
            follow_up = first + offsets[n]
            if follow_up < today_date:
                cohort['eligible'] += 1
                cohort['returned'] += follow_up in dates
    return {
        'active': active,
        'returning': returning,
        'd1': cohorts[1],
        'd7': cohorts[7],
    }


def summarize_play_funnel(visits, start_dt):
    stages = [0, 0, 0, 0]
    for first, mask in visits.values():
        if first < start_dt:
            continue
        for index in range(len(stages)):
            stages[index] += bool(mask & (1 << index))
    return dict(zip(('lobby', 'started', 'pit', 'finished'), stages))


def collect_stats(days: int) -> dict:
    # days == 0 means "since launch (2026-12-14)"
    now = datetime.now(CST)
    today_date = now.date()
    today_str = now.strftime('%Y-%m-%d')

    if days <= 0:
        start_date = LAUNCH_DATE
    else:
        days = max(1, min(365, int(days)))
        start_date = max(LAUNCH_DATE, today_date - timedelta(days=days - 1))

    start_dt = datetime(start_date.year, start_date.month, start_date.day, 0, 0, 0, tzinfo=CST)
    cache_key = (days, start_date.isoformat())
    now_mono = time.monotonic()
    cached = CACHE.get(cache_key)
    if cached and (now_mono - cached[0]) < CACHE_TTL_SEC:
        return cached[1]

    since_arg = LAUNCH_DT.strftime('%Y-%m-%d %H:%M:%S %z')
    proc = subprocess.run(
        ['journalctl', '-u', 'caddy', '--since', since_arg, '-o', 'cat', '--no-pager'],
        capture_output=True, text=True, check=True, timeout=15,
    )

    cutoff_24h = max(LAUNCH_DT, now - timedelta(hours=24))

    pv_human = 0
    uv_human = set()
    daily_pv = defaultdict(int)
    daily_uv = defaultdict(set)
    hourly_24 = defaultdict(int)
    devices = Counter()
    statuses = Counter()
    hosts = Counter()
    paths = Counter()
    recent_human = deque(maxlen=30)
    region_recent = defaultdict(lambda: deque(maxlen=10))
    region_devices = defaultdict(Counter)
    region_sources = defaultdict(Counter)
    regions = Counter()
    region_visitors = defaultdict(set)
    channels = Counter()
    sources = Counter()
    visit_dates = defaultdict(set)
    play_visits = {}

    for line in proc.stdout.splitlines():
        line = line.strip()
        if not line.startswith('{'):
            continue
        try:
            rec = json.loads(line)
        except Exception:
            continue
        if not str(rec.get('logger', '')).startswith('http.log.access'):
            continue
        req = rec.get('request') or {}
        host = req.get('host') or '-'
        if host.lower().rsplit(':', 1)[0] not in SITE_HOSTS:
            continue
        uri = req.get('uri') or '/'
        if uri.startswith('/_stats'):
            continue
        ts = rec.get('ts')
        if ts is None:
            continue

        dt = datetime.fromtimestamp(float(ts), CST)
        if not LAUNCH_DT <= dt <= now:
            continue

        day = dt.strftime('%Y-%m-%d')
        ip = req.get('client_ip') or req.get('remote_ip') or 'unknown'
        method = req.get('method') or 'GET'
        status = int(rec.get('status') or 0)
        headers = req.get('headers') or {}
        ua_list = headers.get('User-Agent') or ['']
        ua = ua_list[0] if isinstance(ua_list, list) and ua_list else str(ua_list)
        request_path, _, query = uri.partition('?')
        if request_path == PLAY_FUNNEL_PATH:
            report = PLAY_FUNNEL_QUERY.fullmatch(query)
            if method == 'GET' and status in (200, 304) and report and not is_bot(ua):
                visit_id, stage_bits = report.groups()
                earliest, mask = play_visits.get(visit_id, (dt, 0))
                play_visits[visit_id] = (min(dt, earliest), mask | int(stage_bits))
            continue
        ref_list = headers.get('Referer') or ['']
        ref = ref_list[0] if isinstance(ref_list, list) and ref_list else str(ref_list)

        if not is_page_view(uri, method, status) or is_bot(ua, uri):
            continue
        visitor = visitor_key(ip)
        if visitor is not None:
            visit_dates[visitor].add(dt.date())
        if dt < start_dt:
            continue

        pv_human += 1
        uv_human.add(ip)
        daily_pv[day] += 1
        daily_uv[day].add(ip)
        dev = device_type(ua)
        devices[dev] += 1
        hosts[host] += 1
        paths[request_path] += 1
        region = region_code(ip)
        source, channel = attribution(uri, ref)
        regions[region] += 1
        region_visitors[region].add(ip)
        channels[channel] += 1
        sources[source] += 1
        statuses[str(status)] += 1
        if dt >= cutoff_24h:
            hourly_24[dt.strftime('%m-%d %H:00')] += 1
        region_devices[region][dev] += 1
        region_sources[region][source] += 1
        visit = {
            'time': dt.strftime('%Y-%m-%d %H:%M:%S'),
            'region': region,
            'device': dev,
            'host': host,
            'uri': request_path,
            'source': source,
            'channel': channel,
        }
        recent_human.append(visit)
        region_recent[region].append(visit)

    daily_series = []
    cur = start_date
    while cur <= today_date:
        d = cur.strftime('%Y-%m-%d')
        daily_series.append({
            'date': d,
            'label': d[5:],
            'pv': daily_pv[d],
            'uv': len(daily_uv[d]),
        })
        cur += timedelta(days=1)

    hourly_series = []
    base_hour = now.replace(minute=0, second=0, microsecond=0)
    for i in range(23, -1, -1):
        h = base_hour - timedelta(hours=i)
        if h < LAUNCH_DT:
            continue
        key = h.strftime('%m-%d %H:00')
        hourly_series.append({
            'hour': h.strftime('%H:00'),
            'full': key,
            'pv': hourly_24[key],
        })

    payload = {
        'generatedAt': now.strftime('%Y-%m-%d %H:%M:%S'),
        'startDate': start_date.strftime('%Y-%m-%d'),
        'launchDate': LAUNCH_DATE.strftime('%Y-%m-%d'),
        'days': days,
        'summary': {
            'pvHuman': pv_human,
            'uvHuman': len(uv_human),
            'todayDate': today_str,
            'todayPv': daily_pv[today_str],
            'todayUv': len(daily_uv[today_str]),
            'desktopPv': devices['桌面端'],
            'mobilePv': devices['移动端'],
        },
        'retention': summarize_retention(visit_dates, start_date, today_date),
        'playFunnel': summarize_play_funnel(play_visits, start_dt),
        'regions': [
            {
                'code': key, 'pv': count, 'uv': len(region_visitors[key]),
                'devices': ranked_breakdown(region_devices[key], count),
                'sources': ranked_breakdown(region_sources[key], count),
                'recent': list(reversed(region_recent[key])),
            }
            for key, count in regions.most_common()
        ],
        'channels': ranked_breakdown(channels, pv_human),
        'sources': ranked_breakdown(sources, pv_human),
        'geoDatabaseAvailable': bool(geo_ranges()),
        'daily': daily_series,
        'hourly24': hourly_series,
        'hosts': [{'name': k, 'count': v} for k, v in hosts.most_common(6)],
        'paths': [{'name': k, 'count': v} for k, v in paths.most_common(8)],
        'statuses': [{'code': k, 'count': v} for k, v in sorted(statuses.items())],
        'recent': list(reversed(recent_human)),
    }

    CACHE[cache_key] = (now_mono, payload)
    return payload


DASHBOARD_HTML = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="robots" content="noindex,nofollow" />
<link rel="icon" href="data:," />
<title>PITWALL · 私有访问量控制台</title>
<style>
  :root {
    --bg: #090a0c;
    --well: #101216;
    --panel: #16191e;
    --elev: #1f232a;
    --border: rgba(255,255,255,.12);
    --border-soft: rgba(255,255,255,.07);
    --text: #f7f8fa;
    --muted: #b4bac4;
    --subtle: #828a96;
    --red: #e10600;
    --red-hover: #f2150e;
    --ok: #34d399;
    --blue: #38bdf8;
    --orange: #fb923c;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .wrap { max-width: 1180px; margin: 0 auto; padding: 20px 18px 42px; }
  .topbar {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 12px; padding-bottom: 16px; border-bottom: 1px solid var(--border);
    margin-bottom: 18px;
  }
  .brand { display: flex; align-items: center; gap: 10px; }
  .brand-slash { width: 10px; height: 22px; background: var(--red); transform: skewX(-18deg); border-radius: 1px; }
  .brand h1 { margin: 0; font-size: 19px; letter-spacing: .04em; font-weight: 800; }
  .brand span { color: var(--muted); font-size: 12px; font-weight: 500; padding: 2px 8px; border-radius: 4px; background: var(--elev); border: 1px solid var(--border-soft); }
  .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .seg { display: inline-flex; background: var(--well); border: 1px solid var(--border); border-radius: 6px; padding: 2px; }
  .seg button {
    border: 0; background: transparent; color: var(--muted); font-size: 12px; font-weight: 600;
    padding: 6px 11px; border-radius: 4px; cursor: pointer;
  }
  .seg button.active { background: var(--elev); color: var(--text); box-shadow: inset 0 -2px 0 var(--red); }
  .btn {
    border: 1px solid var(--border); background: var(--elev); color: var(--text);
    font-size: 12px; font-weight: 600; padding: 7px 12px; border-radius: 5px; cursor: pointer;
  }
  .btn:hover { background: #2a2f38; }
  .btn-primary { background: var(--red); border-color: var(--red); color: #fff; }
  .btn-primary:hover { background: var(--red-hover); }
  .meta-bar { display: flex; justify-content: space-between; align-items: center; font-size: 12px; color: var(--subtle); margin-bottom: 14px; flex-wrap: wrap; gap: 8px; }
  .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 16px; }
  .card {
    background: linear-gradient(180deg, var(--elev), var(--panel) 44px);
    border: 1px solid var(--border-soft);
    border-radius: 8px; padding: 14px 16px;
  }
  .kpi-label { font-size: 12px; color: var(--muted); display: flex; align-items: center; gap: 6px; }
  .kpi-label i { width: 5px; height: 11px; background: var(--red); transform: skewX(-18deg); display: inline-block; }
  .kpi-val { font-size: 30px; font-weight: 800; margin: 6px 0 4px; font-variant-numeric: tabular-nums; letter-spacing: -.01em; }
  .kpi-sub { font-size: 12px; color: var(--subtle); font-variant-numeric: tabular-nums; }
  .grid-2 { display: grid; grid-template-columns: 1.35fr 1fr; gap: 12px; margin-bottom: 16px; }
  .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 16px; }
  .retention { margin-bottom: 16px; }
  .retention .kpis { margin: 0; }
  .retention .card { background: var(--well); min-width: 0; }
  .retention .kpi-val { font-size: clamp(20px, 3vw, 27px); }
  .retention-note { margin: 12px 0 0; line-height: 1.55; }
  .play-funnel { margin-bottom: 16px; }
  .funnel-row { display: grid; grid-template-columns: minmax(112px, 1fr) 3fr minmax(76px, auto); gap: 10px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--border-soft); font-size: 12px; }
  .funnel-bar { appearance: none; width: 100%; height: 6px; border: 0; border-radius: 3px; background: var(--well); overflow: hidden; }
  .funnel-bar::-webkit-progress-bar { background: var(--well); }
  .funnel-bar::-webkit-progress-value { background: var(--red); }
  .funnel-bar::-moz-progress-bar { background: var(--red); }
  .funnel-count { text-align: right; color: var(--muted); font-variant-numeric: tabular-nums; }
  .world-grid { align-items: start; grid-template-columns: minmax(0, 1.9fr) minmax(0, 1fr); }
  .world-map { width: 100%; aspect-ratio: 900 / 365; display: block; background: var(--well); border-radius: 6px; }
  .map-legend a { color: inherit; }
  .map-legend { justify-content: space-between; flex-wrap: wrap; margin: 10px 0; }
  .map-key { display: inline-flex; gap: 4px; align-items: center; }
  .map-key i { width: 16px; height: 8px; border-radius: 2px; }
  .map-status { min-height: 20px; color: var(--muted); font-size: 12px; }
  .region-select { max-width: 60%; background: var(--well); color: var(--text); border: 1px solid var(--border); padding: 5px; border-radius: 5px; }
  .region-pv { font-size: 22px; font-weight: 800; margin: 6px 0; }
  .region-summary { color: var(--muted); font-size: 12px; margin-bottom: 12px; }
  .region-subtitle { font-size: 12px; margin: 14px 0 8px; }
  .region-recent { margin: 0; padding: 0; list-style: none; max-height: 170px; overflow: auto; }
  .region-recent li { padding: 6px 0; border-bottom: 1px solid var(--border-soft); font-size: 12px; overflow-wrap: anywhere; }
  .region-recent time { color: var(--muted); margin-right: 7px; }
  .grid-3 > .card, .grid-2 > .card { min-width: 0; }
  .attribution .list-row { padding: 8px; }
  .attribution .legend { margin-top: 10px; line-height: 1.45; }
  .attribution .legend a { color: inherit; }
  .card-title {
    display: flex; justify-content: space-between; align-items: center;
    font-size: 13px; font-weight: 700; margin: 0 0 12px;
  }
  .card-title .t-left { display: flex; align-items: center; gap: 7px; }
  .card-title .t-left::before { content: ""; width: 6px; height: 13px; background: var(--red); transform: skewX(-18deg); display: inline-block; }
  .card-title .t-sub { font-size: 11px; color: var(--subtle); font-weight: 500; }
  .chart-box { width: 100%; height: 210px; }
  svg { width: 100%; height: 100%; display: block; }
  .legend { display: flex; gap: 14px; font-size: 11px; color: var(--muted); }
  .legend span { display: inline-flex; align-items: center; gap: 5px; }
  .dot { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
  .list { display: flex; flex-direction: column; gap: 8px; }
  .list-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 12px; padding: 6px 8px; background: var(--well); border-radius: 5px; border: 1px solid var(--border-soft); }
  .list-row .k { color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .list-row .v { color: var(--muted); font-variant-numeric: tabular-nums; font-weight: 700; flex-shrink: 0; }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
  th { text-align: left; color: var(--subtle); font-weight: 600; padding: 8px 10px; border-bottom: 1px solid var(--border); white-space: nowrap; }
  td { padding: 8px 10px; border-bottom: 1px solid var(--border-soft); color: var(--muted); white-space: nowrap; }
  td.uri { color: var(--text); max-width: 280px; overflow: hidden; text-overflow: ellipsis; }
  .badge { display: inline-block; padding: 2px 7px; border-radius: 4px; font-size: 11px; font-weight: 600; }
  .badge-desk { background: rgba(56,189,248,.14); color: var(--blue); }
  .badge-mob { background: rgba(251,146,60,.16); color: var(--orange); }
  .empty { color: var(--subtle); font-size: 12px; padding: 18px 0; text-align: center; }
  @media (max-width: 900px) {
    .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .grid-2, .grid-3 { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<div class="wrap">
  <header class="topbar">
    <div class="brand">
      <div class="brand-slash"></div>
      <h1>PITWALL 访问量控制台</h1>
      <span>仅管理员可见</span>
    </div>
    <div class="controls">
      <div class="seg" id="rangeSeg">
        <button data-days="1">今天</button>
        <button data-days="7">近 7 天</button>
        <button data-days="30">近 30 天</button>
        <button data-days="0" class="active">发布以来 (12.14起)</button>
      </div>
      <button class="btn" id="autoBtn">自动刷新：开</button>
      <button class="btn btn-primary" id="refreshBtn">立即刷新</button>
    </div>
  </header>

  <div class="meta-bar">
    <span id="updatedAt">正在加载实时统计...</span>
    <span>统计起点：2026-12-14（仅统计有效真人访问）</span>
  </div>

  <section class="kpis">
    <div class="card">
      <div class="kpi-label"><i></i>访问量（PV）</div>
      <div class="kpi-val" id="kPv">-</div>
      <div class="kpi-sub" id="kPvSub">统计区间：-</div>
    </div>
    <div class="card">
      <div class="kpi-label"><i></i>独立访客（UV）</div>
      <div class="kpi-val" id="kUv">-</div>
      <div class="kpi-sub" id="kUvSub">去重独立 IP</div>
    </div>
    <div class="card">
      <div class="kpi-label"><i></i>今日实时</div>
      <div class="kpi-val" id="kToday">-</div>
      <div class="kpi-sub" id="kTodaySub">今日独立访客：-</div>
    </div>
    <div class="card">
      <div class="kpi-label"><i></i>终端占比</div>
      <div class="kpi-val" id="kDev">-</div>
      <div class="kpi-sub" id="kDevSub">桌面 / 移动</div>
    </div>
  </section>

  <section class="card retention" aria-labelledby="retentionTitle">
    <h2 class="card-title" id="retentionTitle"><span class="t-left">回头客与留存</span><span class="t-sub">北京时间 · 去重 IP 估算</span></h2>
    <div class="kpis">
      <div class="card">
        <div class="kpi-label">回头客</div>
        <div class="kpi-val" id="retReturning">—</div>
        <div class="kpi-sub" id="retReturningSub">所选时段内跨日回访</div>
      </div>
      <div class="card">
        <div class="kpi-label">回头客占比</div>
        <div class="kpi-val" id="retShare">—</div>
        <div class="kpi-sub" id="retShareSub">回访 IP / 活跃 IP</div>
      </div>
      <div class="card">
        <div class="kpi-label">次日留存</div>
        <div class="kpi-val" id="retD1">—</div>
        <div class="kpi-sub" id="retD1Sub">首次到访后的第 1 天</div>
      </div>
      <div class="card">
        <div class="kpi-label">第 7 日留存</div>
        <div class="kpi-val" id="retD7">—</div>
        <div class="kpi-sub" id="retD7Sub">首次到访后的第 7 天</div>
      </div>
    </div>
    <p class="kpi-sub retention-note">同一 IP 在不同日期访问才算回访。留存仅统计所选时段首次出现、且已完整观察到目标日的访客。首次出现以 12 月 14 日起保留的访问日志为准。</p>
  </section>

  <section class="card play-funnel" aria-labelledby="playFunnelTitle">
    <h2 class="card-title" id="playFunnelTitle"><span class="t-left">试玩漏斗</span><span class="t-sub">按打开大厅的时间筛选</span></h2>
    <div id="playFunnel" aria-live="polite"></div>
    <p class="kpi-sub retention-note">每次打开大厅后的首场比赛计入一次。开赛率以大厅为分母；下达进站指令和完赛率以开赛为分母。</p>
  </section>

  <section class="grid-2 world-grid" aria-label="用户地域分布">
    <div class="card">
      <h2 class="card-title"><span class="t-left">世界访问地图</span><span class="t-sub">按 PV 着色</span></h2>
      <canvas class="world-map" id="worldMap" aria-label="世界访问地图" aria-describedby="mapStatus"></canvas>
      <div class="legend map-legend">
        <span class="map-key" aria-label="从无访问到访问量高">无访问
          <i style="background:#282e37"></i><i style="background:#642623"></i><i style="background:#b6322d"></i><i style="background:#ff5445"></i> 高
        </span>
        <span>地域由 IP 估算 · <a href="https://db-ip.com" rel="noreferrer">DB-IP</a> · <a href="https://www.naturalearthdata.com/" rel="noreferrer">Natural Earth</a></span>
      </div>
      <div class="map-status" id="mapStatus">点击地图，查看该地区的访问</div>
    </div>
    <div class="card">
      <h2 class="card-title"><label class="t-left" for="regionSelect">地区详情</label>
        <select class="region-select" id="regionSelect"></select>
      </h2>
      <div id="regionDetail" aria-live="polite"></div>
    </div>
  </section>

  <section class="grid-2">
    <div class="card">
      <div class="card-title">
        <span class="t-left">每日访问趋势</span>
        <span class="legend">
          <span><i class="dot" style="background:var(--red)"></i>PV 访问量</span>
          <span><i class="dot" style="background:var(--blue)"></i>UV 独立访客</span>
        </span>
      </div>
      <div class="chart-box" id="dailyChart"></div>
    </div>
    <div class="card">
      <div class="card-title">
        <span class="t-left">近 24 小时分时访问</span>
        <span class="t-sub">北京时间</span>
      </div>
      <div class="chart-box" id="hourlyChart"></div>
    </div>
  </section>

  <section class="grid-2 attribution" aria-label="访客来源">
    <div class="card">
      <h2 class="card-title"><span class="t-left">分享渠道</span><span class="t-sub">PV · 占比</span></h2>
      <div class="list" id="channelList"></div>
      <div class="legend">识别链接的 utm_source 或平台来源域名</div>
    </div>
    <div class="card">
      <h2 class="card-title"><span class="t-left">来源归类</span><span class="t-sub">PV · 占比</span></h2>
      <div class="list" id="sourceList"></div>
      <div class="legend">无有效来源信息归入直接或未知</div>
    </div>
  </section>

  <section class="grid-3">
    <div class="card">
      <div class="card-title"><span class="t-left">访问入口</span><span class="t-sub">Host</span></div>
      <div class="list" id="hostList"></div>
    </div>
    <div class="card">
      <div class="card-title"><span class="t-left">热门路径</span><span class="t-sub">PV</span></div>
      <div class="list" id="pathList"></div>
    </div>
    <div class="card">
      <div class="card-title"><span class="t-left">响应状态</span><span class="t-sub">页面访问</span></div>
      <div class="list" id="statusList"></div>
    </div>
  </section>

  <section class="card">
    <div class="card-title">
      <span class="t-left">最近 30 条访问记录</span>
      <span class="t-sub" id="recentCount">0 条</span>
    </div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>时间（北京时间）</th><th>国家或地区</th><th>设备</th><th>访问路径</th><th>入口</th><th>来源</th></tr>
        </thead>
        <tbody id="recentBody"></tbody>
      </table>
    </div>
  </section>
</div>

<script>
  let currentDays = 0;
  let autoRefresh = true;
  let timer = null;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  function renderDailyChart(series) {
    const el = document.getElementById('dailyChart');
    if (!series.length) { el.innerHTML = '<div class="empty">暂无数据</div>'; return; }
    const W = 620, H = 200, padL = 34, padR = 14, padT = 16, padB = 28;
    const maxVal = Math.max(1, ...series.map((d) => Math.max(d.pv, d.uv)));
    const innerW = W - padL - padR, innerH = H - padT - padB;
    const step = innerW / series.length;
    const barW = Math.max(10, Math.min(36, step * 0.42));
    let grid = '';
    for (let i = 0; i <= 4; i++) {
      const y = padT + (innerH * i) / 4;
      const v = Math.round(maxVal * (1 - i / 4));
      grid += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(255,255,255,.08)" />`;
      grid += `<text x="${padL - 6}" y="${y + 4}" text-anchor="end" fill="#828a96" font-size="10">${v}</text>`;
    }
    let bars = '', labels = '', uvPts = [];
    const labelEvery = series.length > 16 ? 3 : series.length > 9 ? 2 : 1;
    series.forEach((d, idx) => {
      const cx = padL + step * idx + step / 2;
      const pvH = (d.pv / maxVal) * innerH;
      const uvY = padT + innerH - (d.uv / maxVal) * innerH;
      uvPts.push(`${cx.toFixed(1)},${uvY.toFixed(1)}`);
      bars += `<rect x="${(cx - barW / 2).toFixed(1)}" y="${(padT + innerH - pvH).toFixed(1)}" width="${barW.toFixed(1)}" height="${pvH.toFixed(1)}" rx="2" fill="#e10600" opacity="0.88"><title>${d.date} · PV ${d.pv} / UV ${d.uv}</title></rect>`;
      if (idx % labelEvery === 0 || idx === series.length - 1) {
        labels += `<text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#828a96" font-size="10">${d.label}</text>`;
      }
    });
    const uvLine = series.length > 1 ? `<polyline fill="none" stroke="#38bdf8" stroke-width="2" points="${uvPts.join(' ')}" />` : '';
    const uvDots = series.map((d, idx) => {
      const cx = padL + step * idx + step / 2;
      const uvY = padT + innerH - (d.uv / maxVal) * innerH;
      return `<circle cx="${cx.toFixed(1)}" cy="${uvY.toFixed(1)}" r="3.5" fill="#38bdf8"><title>${d.date} · UV ${d.uv}</title></circle>`;
    }).join('');
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${grid}${bars}${uvLine}${uvDots}${labels}</svg>`;
  }

  function renderHourlyChart(series) {
    const el = document.getElementById('hourlyChart');
    if (!series.length) { el.innerHTML = '<div class="empty">暂无数据</div>'; return; }
    const W = 460, H = 200, padL = 30, padR = 10, padT = 16, padB = 28;
    const maxVal = Math.max(1, ...series.map((d) => d.pv));
    const innerW = W - padL - padR, innerH = H - padT - padB;
    const step = innerW / series.length;
    const barW = Math.max(5, step * 0.62);
    let grid = '';
    for (let i = 0; i <= 4; i++) {
      const y = padT + (innerH * i) / 4;
      const v = Math.round(maxVal * (1 - i / 4));
      grid += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(255,255,255,.08)" />`;
      grid += `<text x="${padL - 5}" y="${y + 4}" text-anchor="end" fill="#828a96" font-size="10">${v}</text>`;
    }
    let bars = '', labels = '';
    series.forEach((d, idx) => {
      const cx = padL + step * idx + step / 2;
      const h = (d.pv / maxVal) * innerH;
      bars += `<rect x="${(cx - barW / 2).toFixed(1)}" y="${(padT + innerH - h).toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${d.pv > 0 ? '#f7f8fa' : 'rgba(255,255,255,.1)'}" opacity="${d.pv > 0 ? '0.88' : '0.4'}"><title>${d.full} · PV ${d.pv}</title></rect>`;
      if (idx % 4 === 0 || idx === series.length - 1) {
        labels += `<text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#828a96" font-size="10">${d.hour}</text>`;
      }
    });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${grid}${bars}${labels}</svg>`;
  }

  function renderList(elId, items, keyField, valField, suffix = '') {
    const el = document.getElementById(elId);
    if (!items || !items.length) { el.innerHTML = '<div class="empty">暂无记录</div>'; return; }
    el.innerHTML = items.map((item) =>
      `<div class="list-row"><span class="k" title="${esc(item[keyField])}">${esc(item[keyField])}</span><span class="v">${esc(item[valField])}${suffix}</span></div>`
    ).join('');
  }

  const regionNames = new Intl.DisplayNames(['zh-CN'], { type: 'region' });
  const regionName = (code) => code === 'ZZ' ? '未知' : regionNames.of(code);

  function renderBreakdown(elId, items, total) {
    const rows = items.map(({ name, count }) => ({
      name, label: `${count} 次 · ${total ? (100 * count / total).toFixed(1) : 0}%`,
    }));
    renderList(elId, rows, 'name', 'label');
  }

  const worldMap = document.getElementById('worldMap');
  const mapContext = worldMap.getContext('2d');
  const mapStatus = document.getElementById('mapStatus');
  const regionSelect = document.getElementById('regionSelect');
  const mapColors = ['#282e37', '#642623', '#90312b', '#b6322d', '#e13f34', '#ff5445'];
  const mapWidth = 900;
  const mapHeight = 365;
  let mapPaths = [];
  let byRegion = new Map();
  let selectedRegion = '';
  let hoveredRegion = '';
  let peakPv = 0;
  let mapFailed = false;

  function paintMap() {
    if (!mapContext) return;
    const {width, height} = worldMap.getBoundingClientRect();
    if (!width || !height) return;
    const density = window.devicePixelRatio || 1;
    worldMap.width = Math.round(width * density);
    worldMap.height = Math.round(height * density);
    mapContext.setTransform(worldMap.width / mapWidth, 0, 0, worldMap.height / mapHeight, 0, 0);
    for (const [code, path] of mapPaths) {
      const pv = byRegion.get(code)?.pv || 0;
      const level = pv ? Math.max(1, Math.ceil(Math.log1p(pv) / Math.log1p(peakPv) * 5)) : 0;
      mapContext.fillStyle = mapColors[level];
      mapContext.strokeStyle = '#101216';
      mapContext.lineWidth = 0.5;
      mapContext.fill(path, 'evenodd');
      mapContext.stroke(path);
    }
    for (const [code, path] of mapPaths) {
      if (code && (code === selectedRegion || code === hoveredRegion)) {
        mapContext.strokeStyle = code === selectedRegion ? '#fff0ed' : '#abb5c4';
        mapContext.lineWidth = 1.3;
        mapContext.stroke(path);
      }
    }
  }

  function regionAt(event) {
    if (!mapContext) return '';
    const box = worldMap.getBoundingClientRect();
    const x = (event.clientX - box.left) * mapWidth / box.width;
    const y = (event.clientY - box.top) * mapHeight / box.height;
    mapContext.save();
    mapContext.resetTransform();
    let code = '';
    for (let index = mapPaths.length - 1; index >= 0; index--) {
      const [candidate, path] = mapPaths[index];
      if (candidate && mapContext.isPointInPath(path, x, y, 'evenodd')) {
        code = candidate;
        break;
      }
    }
    mapContext.restore();
    return code;
  }

  function showMapStatus(code) {
    if (mapFailed) {
      mapStatus.textContent = '地图暂不可用，可通过下拉菜单查看地区';
    } else if (code) {
      const pv = byRegion.get(code)?.pv || 0;
      mapStatus.textContent = regionName(code) + ' · ' + pv + ' 次访问';
    } else {
      mapStatus.textContent = '点击地图，查看该地区的访问';
    }
  }

  function selectRegion(code) {
    selectedRegion = code;
    if (code && !Array.from(regionSelect.options).some(option => option.value === code)) {
      regionSelect.add(new Option(regionName(code), code));
    }
    regionSelect.value = code;
    const detail = document.getElementById('regionDetail');
    const region = byRegion.get(code);
    const name = code ? regionName(code) : '暂无地区';
    if (!region) {
      detail.innerHTML = `<p class="region-pv">${esc(name)}</p><p class="region-summary">此时间段暂无访问</p>`;
    } else {
      const devices = region.devices.map(item => `${item.name} ${item.count} 次`).join(' · ');
      const list = region.recent.map(visit => {
        const source = visit.channel === '未标记平台' ? visit.source : visit.source + ' · ' + visit.channel;
        return `<li><time>${esc(visit.time)}</time><span>${esc(visit.device)} · ${esc(source)}</span></li>`;
      }).join('');
      detail.innerHTML = `
        <p class="region-pv">${esc(name)} · ${region.pv} PV</p>
        <div class="region-summary">${region.uv} 个去重 IP</div>
        <div class="region-summary">${esc(devices)}</div>
        <h3 class="region-subtitle">访问来源</h3>
        <div class="list" id="regionSources"></div>
        <h3 class="region-subtitle">最近访问 · ${region.recent.length} 条</h3>
        <ul class="region-recent">${list}</ul>`;
      renderList('regionSources', region.sources, 'name', 'count', ' 次');
    }
    paintMap();
    showMapStatus(hoveredRegion || code);
  }

  function updateRegions(regions) {
    byRegion = new Map(regions.map(region => [region.code, region]));
    peakPv = Math.max(0, ...regions.map(region => region.pv));
    regionSelect.replaceChildren(...regions.map(region =>
      new Option(regionName(region.code) + ' · ' + region.pv + ' PV', region.code)
    ));
    selectRegion(selectedRegion || regions[0]?.code || '');
  }

  async function loadWorldMap() {
    try {
      const response = await fetch('./world-map.json');
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      mapPaths = Object.entries(data).map(([code, path]) => [code, new Path2D(path)]);
      paintMap();
      worldMap.dataset.ready = 'true';
    } catch (error) {
      mapFailed = true;
      showMapStatus('');
    }
  }

  regionSelect.addEventListener('change', () => selectRegion(regionSelect.value));
  worldMap.addEventListener('click', event => {
    const code = regionAt(event);
    if (code) selectRegion(code);
  });
  worldMap.addEventListener('pointermove', event => {
    const code = regionAt(event);
    if (code === hoveredRegion) return;
    hoveredRegion = code;
    worldMap.style.cursor = code ? 'pointer' : 'default';
    paintMap();
    showMapStatus(code || selectedRegion);
  });
  worldMap.addEventListener('pointerleave', () => {
    hoveredRegion = '';
    paintMap();
    showMapStatus(selectedRegion);
  });
  new ResizeObserver(paintMap).observe(worldMap);
  loadWorldMap();

  function renderRetention(data) {
    const percent = (part, total) => total ? (100 * part / total).toFixed(1) + '%' : '—';
    document.getElementById('retReturning').textContent = data.returning;
    document.getElementById('retReturningSub').textContent = data.returning + ' 个 IP 在所选时段再次到访';
    document.getElementById('retShare').textContent = percent(data.returning, data.active);
    document.getElementById('retShareSub').textContent = data.returning + ' / ' + data.active + ' 个活跃 IP';
    for (const [id, cohort] of [['retD1', data.d1], ['retD7', data.d7]]) {
      document.getElementById(id).textContent = percent(cohort.returned, cohort.eligible);
      document.getElementById(id + 'Sub').textContent = cohort.eligible
        ? cohort.returned + ' / ' + cohort.eligible + ' 个符合观察条件的 IP'
        : '所选时段暂无完整观察样本';
    }
  }

  function renderPlayFunnel(data) {
    const target = document.getElementById('playFunnel');
    if (!data.lobby) {
      target.innerHTML = '<p class="empty">这个时段暂无试玩样本</p>';
      return;
    }
    const stages = [
      ['打开大厅', data.lobby, data.lobby],
      ['开赛或继续存档', data.started, data.lobby],
      ['首次下达进站指令', data.pit, data.started],
      ['完赛', data.finished, data.started],
    ];
    target.innerHTML = stages.map(([label, count, total]) => {
      const percent = total ? (100 * count / total).toFixed(1) + '%' : '—';
      return `<div class="funnel-row"><span>${label}</span><progress class="funnel-bar" value="${count}" max="${total || 1}" aria-label="${label}"></progress><span class="funnel-count">${count} · ${percent}</span></div>`;
    }).join('');
  }

  let latestRequest = 0;

  async function loadStats() {
    const request = ++latestRequest;
    try {
      const res = await fetch(`./api/stats?days=${currentDays}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (request !== latestRequest) return;
      const s = data.summary;
      document.getElementById('updatedAt').textContent = `更新时间（北京时间）：${data.generatedAt} · 统计范围 ${data.startDate} 至 ${s.todayDate}`;
      document.getElementById('kPv').textContent = s.pvHuman;
      document.getElementById('kPvSub').textContent = `起止：${data.startDate} ~ ${s.todayDate}`;
      document.getElementById('kUv').textContent = s.uvHuman;
      document.getElementById('kUvSub').textContent = '区间内去重独立访客';
      document.getElementById('kToday').textContent = `${s.todayPv} PV`;
      document.getElementById('kTodaySub').textContent = `今日独立访客：${s.todayUv} 个 IP（${s.todayDate}）`;
      const devTotal = s.desktopPv + s.mobilePv;
      const deskPct = devTotal ? Math.round((s.desktopPv / devTotal) * 100) : 0;
      const mobPct = devTotal ? 100 - deskPct : 0;
      document.getElementById('kDev').textContent = devTotal ? `${deskPct}% / ${mobPct}%` : '暂无';
      document.getElementById('kDevSub').textContent = `桌面 ${s.desktopPv} 次 · 移动 ${s.mobilePv} 次`;

      renderRetention(data.retention);
      renderPlayFunnel(data.playFunnel);
      renderDailyChart(data.daily);
      renderHourlyChart(data.hourly24);
      updateRegions(data.regions);
      renderBreakdown('channelList', data.channels, s.pvHuman);
      renderBreakdown('sourceList', data.sources, s.pvHuman);
      renderList('hostList', data.hosts, 'name', 'count', ' 次');
      renderList('pathList', data.paths, 'name', 'count', ' 次');
      renderList('statusList', data.statuses, 'code', 'count', ' 次');

      document.getElementById('recentCount').textContent = `${data.recent.length} 条`;
      const body = document.getElementById('recentBody');
      if (!data.recent.length) {
        body.innerHTML = '<tr><td colspan="6" class="empty">当前时间段暂无访问记录</td></tr>';
      } else {
        body.innerHTML = data.recent.map((r) => `
          <tr>
            <td>${esc(r.time)}</td>
            <td>${esc(regionName(r.region))}</td>
            <td><span class="badge ${r.device === '移动端' ? 'badge-mob' : 'badge-desk'}">${esc(r.device)}</span></td>
            <td class="uri" title="${esc(r.uri)}">${esc(r.uri)}</td>
            <td>${esc(r.host)}</td>
            <td class="uri" title="${esc(r.source + (r.channel === '未标记平台' ? '' : ' · ' + r.channel))}">${esc(r.source + (r.channel === '未标记平台' ? '' : ' · ' + r.channel))}</td>
          </tr>
        `).join('');
      }
    } catch (err) {
      if (request !== latestRequest) return;
      document.getElementById('updatedAt').textContent = `加载失败：${err.message}`;
    }
  }

  document.getElementById('rangeSeg').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-days]');
    if (!btn) return;
    currentDays = Number(btn.dataset.days);
    document.querySelectorAll('#rangeSeg button').forEach((b) => b.classList.toggle('active', b === btn));
    loadStats();
  });

  document.getElementById('refreshBtn').addEventListener('click', loadStats);
  document.getElementById('autoBtn').addEventListener('click', (e) => {
    autoRefresh = !autoRefresh;
    e.target.textContent = `自动刷新：${autoRefresh ? '开' : '关'}`;
  });

  loadStats();
  timer = setInterval(() => { if (autoRefresh) loadStats(); }, 30000);
</script>
</body>
</html>
"""


class StatsHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path in ('', '/', '/index.html'):
            body = DASHBOARD_HTML.encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == '/world-map.json':
            try:
                body = WORLD_MAP.read_bytes()
            except OSError:
                self.send_error(404, 'Map unavailable')
                return
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'private, max-age=3600')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == '/api/stats':
            qs = parse_qs(parsed.query)
            try:
                days = int((qs.get('days') or ['0'])[0])
            except ValueError:
                days = 0
            try:
                data = collect_stats(days)
            except (OSError, ValueError, subprocess.SubprocessError):
                self.send_error(503, 'Statistics unavailable')
                return
            body = json.dumps(data, ensure_ascii=False).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        self.send_response(404)
        self.end_headers()


if __name__ == '__main__':
    port = int(os.environ.get('PITWALL_STATS_PORT', '18788'))
    geo_ranges()
    server = ThreadingHTTPServer(('127.0.0.1', port), StatsHandler)
    server.serve_forever()
