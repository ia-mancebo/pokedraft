"""Genera supabase/seed.sql a partir de data/pokedex.json.

Uso:
    python tools/build_seed_sql.py
    python tools/build_seed_sql.py --check

El seed es idempotente: hace upsert de entries y dataset_meta, y elimina de la
tabla maestra las entradas que ya no estén en el JSON. No toca ligas,
participantes, picks ni historial.
"""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_PATH = ROOT / "data" / "pokedex.json"
SEED_PATH = ROOT / "supabase" / "seed.sql"
BATCH_SIZE = 40


def sql_text(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def sql_array(values: list[str]) -> str:
    if not values:
        return "array[]::text[]"
    return "array[" + ", ".join(sql_text(value) for value in values) + "]::text[]"


def sql_json(value) -> str:
    if value is None:
        return "null"
    payload = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return sql_text(payload) + "::jsonb"


def entry_values(entry: dict) -> str:
    return "(" + ", ".join(
        [
            sql_text(entry["id"]),
            sql_text(entry["name"]),
            str(entry["order"]),
            str(entry["price"]),
            sql_array(entry["types"]),
            sql_json(entry.get("typeSets")),
            "true" if entry["isMega"] else "false",
            sql_text(entry["baseSpecies"]),
            sql_array(entry.get("aliases", [])),
            sql_text(entry["sprite"]) if entry.get("sprite") else "null",
            "true" if entry.get("spriteApproximate") else "false",
        ]
    ) + ")"


def build_seed(data: dict) -> str:
    meta = data["meta"]
    entries = data["entries"]
    digest = hashlib.sha256(DATA_PATH.read_bytes()).hexdigest()

    lines: list[str] = [
        "-- Draft Nacional Dobles — seed generado por tools/build_seed_sql.py.",
        f"-- dataVersion: {meta['dataVersion']}",
        f"-- entries: {len(entries)} · sha256: {digest}",
        "-- No editar a mano: cambia data/pokedex.json y vuelve a generar.",
        "",
        "begin;",
        "",
        "insert into public.dataset_meta (",
        "  singleton, schema_version, data_version, product, format, type_count,",
        "  entry_count, mega_count, min_participants, max_participants,",
        "  recommended_max_participants, rounds, budget, min_spend, types, updated_at",
        ") values (",
        "  true,",
        f"  {int(meta['schemaVersion'])},",
        f"  {sql_text(meta['dataVersion'])},",
        f"  {sql_text(meta['product'])},",
        f"  {sql_text(meta['format'])},",
        f"  {int(meta['typeCount'])},",
        f"  {int(meta['entryCount'])},",
        f"  {int(meta['megaCount'])},",
        f"  {int(meta['minParticipants'])},",
        f"  {int(meta['maxParticipants'])},",
        f"  {int(meta['recommendedMaxParticipants'])},",
        f"  {int(meta['rounds'])},",
        f"  {int(meta['budget'])},",
        f"  {int(meta['minSpend'])},",
        f"  {sql_json(data['types'])},",
        "  now()",
        ") on conflict (singleton) do update set",
        "  schema_version = excluded.schema_version,",
        "  data_version = excluded.data_version,",
        "  product = excluded.product,",
        "  format = excluded.format,",
        "  type_count = excluded.type_count,",
        "  entry_count = excluded.entry_count,",
        "  mega_count = excluded.mega_count,",
        "  min_participants = excluded.min_participants,",
        "  max_participants = excluded.max_participants,",
        "  recommended_max_participants = excluded.recommended_max_participants,",
        "  rounds = excluded.rounds,",
        "  budget = excluded.budget,",
        "  min_spend = excluded.min_spend,",
        "  types = excluded.types,",
        "  updated_at = now();",
        "",
    ]

    columns = (
        "  id, name, entry_order, price, types, type_sets, is_mega, "
        "base_species, aliases, sprite, sprite_approximate"
    )
    update = (
        "do update set\n"
        "  name = excluded.name,\n"
        "  entry_order = excluded.entry_order,\n"
        "  price = excluded.price,\n"
        "  types = excluded.types,\n"
        "  type_sets = excluded.type_sets,\n"
        "  is_mega = excluded.is_mega,\n"
        "  base_species = excluded.base_species,\n"
        "  aliases = excluded.aliases,\n"
        "  sprite = excluded.sprite,\n"
        "  sprite_approximate = excluded.sprite_approximate;"
    )

    for start in range(0, len(entries), BATCH_SIZE):
        batch = entries[start : start + BATCH_SIZE]
        lines.append(f"insert into public.entries ({columns}) values")
        lines.append(",\n".join("  " + entry_values(entry) for entry in batch))
        lines.append(f"on conflict (id) {update}")
        lines.append("")

    ids = ", ".join(sql_text(entry["id"]) for entry in entries)
    lines.extend(
        [
            "delete from public.entries where id <> all (array[",
            "  " + ids,
            "]::text[]);",
            "",
            "-- El admin se crea a mano tras el primer login (ticket 10):",
            "-- insert into public.admins (user_id)",
            "-- select id from auth.users where email = 'admin@example.com';",
            "",
            "commit;",
            "",
        ]
    )
    return "\n".join(lines)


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
