"""
Local cache for nflverse downloads.

Full-season play-by-play parquet files (all columns, regular season + playoffs, as
released by nflverse) are saved once under data/cache/ and reused on later runs.
The schedules and standings files are cached too, but refreshed when older than SCHED_MAX_AGE
(it changes every week in season and is small).

    data/cache/play_by_play_2015.parquet
    data/cache/play_by_play_2015.json     sidecar: source URL, bytes, download time
    data/cache/games.csv
    data/cache/standings.csv              official playoff seeds (2002+), from nflverse/nfldata

Rules
- A cached season is reused as-is unless refresh=True (CLI: --refresh-cache).
  nflverse occasionally re-releases old seasons with model updates; refresh
  deliberately when you want them, so results never shift silently between runs.
- Downloads go to a .part file and are renamed only after the parquet reads back
  cleanly, so an interrupted download never leaves a corrupt cache entry.
- Callers pick columns at read time; the file on disk always has every column.

Usage from other scripts:
    from nflverse_cache import pbp_season, schedules
    df = pbp_season(2015, columns=[...])
"""
import datetime as dt
import json
import os
import sys
import time

import pandas as pd
import pyarrow.parquet as pq
import requests

PBP_URL = "https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_{}.parquet"
PLAYERS_URL = "https://github.com/nflverse/nflverse-data/releases/download/players/players.csv"
TEAMS_URL = "https://github.com/nflverse/nflverse-data/releases/download/teams/teams_colors_logos.csv"
SCHED_URL = "https://github.com/nflverse/nflverse-data/releases/download/schedules/games.csv"
STANDINGS_URL = "https://github.com/nflverse/nfldata/raw/master/data/standings.csv"  # official seeds, 2002+

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE_DIR = os.environ.get("NFLVERSE_CACHE_DIR", os.path.join(REPO_ROOT, "data", "cache"))
SCHED_MAX_AGE = dt.timedelta(hours=12)


def _log(msg):
    print(msg, file=sys.stderr)


def _download(url: str, dest: str, validate=None) -> int:
    """Stream url to dest atomically; returns bytes written."""
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    part = dest + ".part"
    for attempt in range(4):
        try:
            with requests.get(url, stream=True, timeout=120) as r:
                r.raise_for_status()
                with open(part, "wb") as f:
                    for chunk in r.iter_content(chunk_size=1 << 20):
                        f.write(chunk)
            if validate:
                validate(part)
            size = os.path.getsize(part)
            os.replace(part, dest)
            return size
        except (requests.RequestException, OSError, ValueError) as e:
            if os.path.exists(part):
                os.remove(part)
            if attempt == 3:
                raise
            _log(f"  download failed ({e}); retrying")
            time.sleep(2 * (attempt + 1))


def _check_parquet(path):
    try:
        pq.ParquetFile(path).metadata  # noqa: B018 - raises if truncated/corrupt
    except Exception as e:  # pyarrow raises several types
        raise ValueError(f"downloaded parquet unreadable: {e}") from e


def pbp_path(season: int, refresh: bool = False) -> str:
    """Path to the cached full-season parquet, downloading it if needed."""
    path = os.path.join(CACHE_DIR, f"play_by_play_{season}.parquet")
    if os.path.exists(path) and not refresh:
        return path
    url = PBP_URL.format(season)
    _log(f"  downloading {season} play-by-play...")
    size = _download(url, path, validate=_check_parquet)
    with open(path[:-len(".parquet")] + ".json", "w") as f:
        json.dump({"url": url, "bytes": size,
                   "downloaded_utc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")}, f, indent=1)
    return path


def pbp_season(season: int, columns=None, refresh: bool = False) -> pd.DataFrame:
    """One full season (REG + POST) of nflverse play-by-play, from the cache."""
    path = pbp_path(season, refresh=refresh)
    if columns is not None:
        have = set(pq.ParquetFile(path).schema_arrow.names)
        columns = [c for c in columns if c in have]
    return pd.read_parquet(path, columns=columns)


def schedules(refresh: bool = False) -> pd.DataFrame:
    """nflverse games.csv, cached; re-downloaded when stale or on refresh."""
    return _small_csv(SCHED_URL, "games.csv", refresh)


def players(refresh: bool = False) -> pd.DataFrame:
    """nflverse player bios and headshot URLs, cached like schedules."""
    return _small_csv(PLAYERS_URL, "players.csv", refresh)


def teams(refresh: bool = False) -> pd.DataFrame:
    """nflverse team names and color palettes, cached like schedules."""
    return _small_csv(TEAMS_URL, "teams.csv", refresh)


def standings(refresh: bool = False) -> pd.DataFrame:
    """nflverse/nfldata standings.csv (has playoff seeds from 2002), cached like schedules."""
    return _small_csv(STANDINGS_URL, "standings.csv", refresh)


def _small_csv(url, name, refresh):
    path = os.path.join(CACHE_DIR, name)
    stale = (not os.path.exists(path)
             or dt.datetime.now() - dt.datetime.fromtimestamp(os.path.getmtime(path)) > SCHED_MAX_AGE)
    if refresh or stale:
        try:
            _download(url, path, validate=lambda p: pd.read_csv(p, nrows=5))
        except requests.RequestException:
            if not os.path.exists(path):
                raise
            _log(f"  {name} download failed; using cached copy")
    return pd.read_csv(path)


def main():
    """Prefetch: python scripts/nflverse_cache.py [--start 1999] [--end 2025] [--refresh-cache]"""
    import argparse
    ap = argparse.ArgumentParser(description="Download nflverse play-by-play into data/cache/")
    ap.add_argument("--start", type=int, default=1999)
    ap.add_argument("--end", type=int, default=None)
    ap.add_argument("--refresh-cache", action="store_true")
    a = ap.parse_args()
    sched = schedules(refresh=a.refresh_cache)
    standings(refresh=a.refresh_cache)
    if a.end is None:
        a.end = int(sched[(sched.game_type == "SB") & sched.home_score.notna()].season.max())
    total = 0
    for yr in range(a.start, a.end + 1):
        total += os.path.getsize(pbp_path(yr, refresh=a.refresh_cache))
    _log(f"cache ready: seasons {a.start}-{a.end}, {total / 1e6:.0f} MB in {CACHE_DIR}")


if __name__ == "__main__":
    main()
