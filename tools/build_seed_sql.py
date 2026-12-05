"""Genera supabase/seed.sql desde data/pokedex.json (legado/bootstrap).

La herramienta documentada para reconstruir la lista maestra es
``tools/import_master_export.py``: parte del export JSON de ``/admin`` y
regenera también ``data/pokedex.json``. Este script se conserva para el
bootstrap inicial desde el snapshot publicado.

Uso:
    python tools/build_seed_sql.py
    python tools/build_seed_sql.py --check
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from import_master_export import build_seed_sql, pokedex_to_export

ROOT = Path(__file__).resolve().parent.parent
DATA_PATH = ROOT / "data" / "pokedex.json"
SEED_PATH = ROOT / "supabase" / "seed.sql"


def build_seed(data: dict) -> str:
    return build_seed_sql(pokedex_to_export(data))


def main() -> int:
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    if data["meta"]["entryCount"] != len(data["entries"]):
        raise SystemExit("meta.entryCount no coincide con entries")
    if len(data["entries"]) != 430:
        raise SystemExit(f"se esperaban 430 entradas, hay {len(data['entries'])}")

    seed = build_seed(data)
    if "--check" in sys.argv:
        current = SEED_PATH.read_text(encoding="utf-8") if SEED_PATH.exists() else ""
        if current != seed:
            raise SystemExit(f"{SEED_PATH.relative_to(ROOT)} no coincide; regenera el seed")
        print(f"OK: {SEED_PATH.relative_to(ROOT)} | {len(data['entries'])} entries")
        return 0

    SEED_PATH.parent.mkdir(parents=True, exist_ok=True)
    SEED_PATH.write_text(seed, encoding="utf-8", newline="\n")
    print(
        f"wrote {SEED_PATH.relative_to(ROOT)} | "
        f"{len(data['entries'])} entries | {SEED_PATH.stat().st_size / 1024:.0f} KB"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
