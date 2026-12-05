#!/usr/bin/env python3
"""Import a master-list export and rebuild the published snapshot and seed.

Usage
-----
    python tools/import_master_export.py export.json
    python tools/import_master_export.py export.json --check

The export is the JSON downloaded from ``/admin`` → «Exportar lista maestra
(JSON)». It contains every entry, active and retired, with ``retiredAt``,
``createdAt`` and ``updatedAt``.

Outputs
-------
- ``data/pokedex.json``: type catalog plus a snapshot of the **active** entries.
- ``supabase/seed.sql``: all entries, including retired ones, and a bootstrap
  guard that refuses to run when ``public.entries`` already has rows.

The script is deterministic: the same master list produces the same files, so
``--check`` can verify that they are up to date.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
POKEDEX_PATH = ROOT / "data" / "pokedex.json"
SEED_PATH = ROOT / "supabase" / "seed.sql"

SCHEMA_VERSION = 1
SOURCE = "init/lista_pokemon.xlsx"
SPRITE_SOURCE = "https://play.pokemonshowdown.com/sprites/gen5/"
BATCH_SIZE = 40
FIXED_TIMESTAMP = "2026-12-05T00:00:00Z"

ID_RE = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
META_KEYS = {
    "product",
    "format",
    "rounds",
    "budget",
    "minSpend",
    "minParticipants",
}
ENTRY_KEYS = {
    "id",
    "name",
    "order",
    "price",
    "types",
    "isMega",
    "baseSpecies",
    "aliases",
    "sprite",
    "spriteApproximate",
    "retiredAt",
    "createdAt",
    "updatedAt",
}


class ExportError(ValueError):
    """The export does not follow the master-list format."""


def strip_text(value: str) -> str:
    return re.sub(r"\s+", " ", value.replace("\u00a0", " ")).strip()


def norm(value: str) -> str:
    value = value.lower()
    return re.sub(r"[^a-z0-9]+", "", value)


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


def parse_timestamp(value, field: str, label: str) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str) or not value.strip():
        raise ExportError(f"{label}: {field} debe ser una fecha ISO o null")
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ExportError(f"{label}: {field} no es una fecha ISO válida") from exc
    return value


def normalize_entry(raw: dict, type_ids: set[str]) -> dict:
    if not isinstance(raw, dict):
        raise ExportError("cada entrada debe ser un objeto")

    missing = sorted(ENTRY_KEYS - set(raw))
    if missing:
        raise ExportError(f"entrada sin campos: {', '.join(missing)}")

    entry_id = raw["id"]
    if not isinstance(entry_id, str) or not ID_RE.fullmatch(entry_id):
        raise ExportError(f"id inválido: {entry_id!r}")

    label = f"entrada {entry_id!r}"
    name = raw["name"]
    if not isinstance(name, str) or not strip_text(name):
        raise ExportError(f"{label}: nombre vacío")
    name = strip_text(name)

    order = raw["order"]
    if not isinstance(order, int) or order < 1:
        raise ExportError(f"{label}: order debe ser un entero positivo")

    price = raw["price"]
    if not isinstance(price, int) or price < 1:
        raise ExportError(f"{label}: precio debe ser un entero positivo")

    types = raw["types"]
    if not isinstance(types, list) or not 1 <= len(types) <= 2:
        raise ExportError(f"{label}: debe tener 1–2 tipos")
    if len(set(types)) != len(types):
        raise ExportError(f"{label}: tipos duplicados")
    for type_id in types:
        if type_id not in type_ids:
            raise ExportError(f"{label}: tipo desconocido {type_id!r}")

    type_sets = raw.get("typeSets")
    if type_sets is not None:
        if not isinstance(type_sets, list) or not type_sets:
            raise ExportError(f"{label}: typeSets inválido")
        for type_set in type_sets:
            if not isinstance(type_set, dict) or set(type_set) != {"label", "types"}:
                raise ExportError(f"{label}: typeSets debe tener label y types")
            if not isinstance(type_set["label"], str) or not type_set["label"]:
                raise ExportError(f"{label}: typeSets con label vacío")
            if not isinstance(type_set["types"], list) or not 1 <= len(
                type_set["types"]
            ) <= 2:
                raise ExportError(f"{label}: typeSets con tipos inválidos")
            for type_id in type_set["types"]:
                if type_id not in type_ids:
                    raise ExportError(f"{label}: typeSets con tipo desconocido")

    is_mega = raw["isMega"]
    if not isinstance(is_mega, bool):
        raise ExportError(f"{label}: isMega debe ser booleano")

    base_species = raw["baseSpecies"]
    if not isinstance(base_species, str) or not strip_text(base_species):
        raise ExportError(f"{label}: baseSpecies vacío")

    aliases = raw["aliases"]
    if not isinstance(aliases, list):
        raise ExportError(f"{label}: aliases debe ser una lista")
    cleaned_aliases: list[str] = []
    alias_keys: set[str] = set()
    for alias in aliases:
        if not isinstance(alias, str) or not strip_text(alias):
            raise ExportError(f"{label}: alias vacío")
        alias = strip_text(alias)
        key = norm(alias)
        if key == norm(name):
            raise ExportError(f"{label}: un alias repite el nombre")
        if key in alias_keys:
            raise ExportError(f"{label}: alias duplicado {alias!r}")
        alias_keys.add(key)
        cleaned_aliases.append(alias)

    sprite = raw["sprite"]
    if sprite == "":
        sprite = None
    if sprite is not None:
        if not isinstance(sprite, str):
            raise ExportError(f"{label}: sprite debe ser texto o null")
        if not sprite.startswith(("http://", "https://", "/", "assets/")):
            raise ExportError(f"{label}: sprite no permitido {sprite!r}")

    approximate = raw["spriteApproximate"]
    if not isinstance(approximate, bool):
        raise ExportError(f"{label}: spriteApproximate debe ser booleano")

    retired_at = parse_timestamp(raw["retiredAt"], "retiredAt", label)
    created_at = parse_timestamp(raw["createdAt"], "createdAt", label)
    updated_at = parse_timestamp(raw["updatedAt"], "updatedAt", label)

    entry = {
        "id": entry_id,
        "name": name,
        "order": order,
        "price": price,
        "types": list(types),
        "isMega": is_mega,
        "baseSpecies": strip_text(base_species),
        "aliases": cleaned_aliases,
        "sprite": sprite,
        "spriteApproximate": approximate,
        "retiredAt": retired_at,
        "createdAt": created_at,
        "updatedAt": updated_at,
    }
    if type_sets is not None:
        entry["typeSets"] = type_sets
    return entry


def normalize_export(raw: dict) -> dict:
    if not isinstance(raw, dict):
        raise ExportError("el export debe ser un objeto")
    missing = sorted({"schemaVersion", "exportedAt", "dataVersion", "meta", "types", "entries"} - set(raw))
    if missing:
        raise ExportError(f"faltan campos: {', '.join(missing)}")
    if raw["schemaVersion"] != SCHEMA_VERSION:
        raise ExportError(f"schemaVersion no soportada: {raw['schemaVersion']!r}")
    parse_timestamp(raw["exportedAt"], "exportedAt", "export")
    if not isinstance(raw["dataVersion"], str) or not raw["dataVersion"].strip():
        raise ExportError("dataVersion vacío")

    meta = raw["meta"]
    if not isinstance(meta, dict):
        raise ExportError("meta debe ser un objeto")
    missing_meta = sorted(META_KEYS - set(meta))
    if missing_meta:
        raise ExportError(f"meta sin campos: {', '.join(missing_meta)}")
    rounds = meta["rounds"]
    if not isinstance(rounds, int) or not 1 <= rounds <= 20:
        raise ExportError("meta.rounds debe estar entre 1 y 20")
    budget = meta["budget"]
    if not isinstance(budget, int) or budget < 1:
        raise ExportError("meta.budget debe ser un entero positivo")
    min_spend = meta["minSpend"]
    if min_spend is not None:
        if not isinstance(min_spend, int) or min_spend < 0 or min_spend > budget:
            raise ExportError("meta.minSpend debe ser null o estar entre 0 y budget")
        if min_spend == 0:
            min_spend = None
    min_participants = meta["minParticipants"]
    if not isinstance(min_participants, int) or min_participants < 1:
        raise ExportError("meta.minParticipants debe ser un entero positivo")
    for key in ("product", "format"):
        if not isinstance(meta[key], str) or not meta[key].strip():
            raise ExportError(f"meta.{key} vacío")

    types = raw["types"]
    if not isinstance(types, list) or not types:
        raise ExportError("types debe ser una lista no vacía")
    type_ids: set[str] = set()
    for type_row in types:
        if not isinstance(type_row, dict) or set(type_row) != {"id", "name", "color", "ink"}:
            raise ExportError("cada tipo debe tener id, name, color e ink")
        if type_row["id"] in type_ids:
            raise ExportError(f"tipo duplicado {type_row['id']!r}")
        type_ids.add(type_row["id"])

    entries = raw["entries"]
    if not isinstance(entries, list) or not entries:
        raise ExportError("entries debe ser una lista no vacía")
    normalized = sorted(
        (normalize_entry(entry, type_ids) for entry in entries),
        key=lambda entry: entry["order"],
    )

    ids = [entry["id"] for entry in normalized]
    if len(set(ids)) != len(ids):
        raise ExportError("ids duplicados")
    orders = [entry["order"] for entry in normalized]
    if len(set(orders)) != len(orders):
        raise ExportError("entry_order duplicado")

    active = [entry for entry in normalized if entry["retiredAt"] is None]
    active_names: dict[str, str] = {}
    for entry in active:
        name_key = norm(entry["name"])
        if name_key in active_names:
            raise ExportError(
                f"nombre activo duplicado: {entry['name']!r} y {active_names[name_key]!r}"
            )
        active_names[name_key] = entry["name"]

    return {
        "schemaVersion": SCHEMA_VERSION,
        "exportedAt": raw["exportedAt"],
        "dataVersion": raw["dataVersion"],
        "meta": {
            "product": meta["product"],
            "format": meta["format"],
            "rounds": rounds,
            "budget": budget,
            "minSpend": min_spend,
            "minParticipants": min_participants,
        },
        "types": types,
        "entries": normalized,
    }


def capacity(export: dict) -> int:
    active = [entry for entry in export["entries"] if entry["retiredAt"] is None]
    ordered = sorted(entry["price"] for entry in active)
    rounds = export["meta"]["rounds"]
    budget = export["meta"]["budget"]
    min_spend = export["meta"]["minSpend"]
    min_participants = export["meta"]["minParticipants"]
    max_by_entries = len(ordered) // rounds
    best: int | None = None
    for count in range(min_participants, max_by_entries + 1):
        picks = count * rounds
        cheapest = sum(ordered[:picks])
        priciest = sum(ordered[-picks:])
        if cheapest <= count * budget and (
            min_spend is None or priciest >= count * min_spend
        ):
            best = count
    if best is None:
        raise ExportError(
            "la lista activa no permite ninguna capacidad factible con este presupuesto"
        )
    return best


def pokedex_payload(export: dict) -> dict:
    active = [entry for entry in export["entries"] if entry["retiredAt"] is None]
    max_participants = capacity(export)
    entries = []
    for entry in active:
        row = {
            "id": entry["id"],
            "name": entry["name"],
            "order": entry["order"],
            "price": entry["price"],
            "types": entry["types"],
        }
        if "typeSets" in entry:
            row["typeSets"] = entry["typeSets"]
        row.update(
            {
                "isMega": entry["isMega"],
                "baseSpecies": entry["baseSpecies"],
                "aliases": entry["aliases"],
                "sprite": entry["sprite"],
                "spriteApproximate": entry["spriteApproximate"],
            }
        )
        entries.append(row)

    meta = export["meta"]
    return {
        "meta": {
            "schemaVersion": export["schemaVersion"],
            "dataVersion": export["dataVersion"],
            "product": meta["product"],
            "format": meta["format"],
            "source": SOURCE,
            "spriteSource": SPRITE_SOURCE,
            "entryCount": len(entries),
            "megaCount": sum(1 for entry in entries if entry["isMega"]),
            "typeCount": len(export["types"]),
            "minParticipants": meta["minParticipants"],
            "maxParticipants": max_participants,
            "recommendedMaxParticipants": max_participants,
            "rounds": meta["rounds"],
            "budget": meta["budget"],
            "minSpend": meta["minSpend"],
        },
        "types": export["types"],
        "entries": entries,
    }


def pokedex_to_export(pokedex: dict) -> dict:
    """Adapt the legacy snapshot to an export so one generator serves both."""
    meta = pokedex["meta"]
    entries = []
    for entry in pokedex["entries"]:
        row = dict(entry)
        row["retiredAt"] = None
        row["createdAt"] = FIXED_TIMESTAMP
        row["updatedAt"] = FIXED_TIMESTAMP
        entries.append(row)
    return {
        "schemaVersion": pokedex["meta"].get("schemaVersion", SCHEMA_VERSION),
        "exportedAt": FIXED_TIMESTAMP,
        "dataVersion": meta["dataVersion"],
        "meta": {
            "product": meta["product"],
            "format": meta["format"],
            "rounds": meta["rounds"],
            "budget": meta["budget"],
            "minSpend": meta["minSpend"],
            "minParticipants": meta["minParticipants"],
        },
        "types": pokedex["types"],
        "entries": entries,
    }


def seed_digest(export: dict) -> str:
    canonical = {
        "dataVersion": export["dataVersion"],
        "meta": export["meta"],
        "types": export["types"],
        "entries": [
            {
                key: value
                for key, value in entry.items()
                if key not in {"createdAt", "updatedAt"}
            }
            for entry in export["entries"]
        ],
    }
    payload = json.dumps(
        canonical, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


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
            sql_array(entry["aliases"]),
            sql_text(entry["sprite"]) if entry["sprite"] else "null",
            "true" if entry["spriteApproximate"] else "false",
            sql_text(entry["retiredAt"]) if entry["retiredAt"] else "null",
        ]
    ) + ")"


def build_seed_sql(export: dict) -> str:
    meta = export["meta"]
    entries = export["entries"]
    active = sum(1 for entry in entries if entry["retiredAt"] is None)
    retired = len(entries) - active
    max_participants = capacity(export)
    digest = seed_digest(export)

    lines: list[str] = [
        "-- Draft Nacional Dobles — seed generado por tools/import_master_export.py.",
        f"-- dataVersion: {export['dataVersion']}",
        f"-- entries: {len(entries)} ({active} activas · {retired} retiradas) · sha256: {digest}",
        "-- Bootstrap: solo sobre una base nueva; no reejecutar en producción. No editar a mano.",
        "",
        "do $$",
        "begin",
        "  if exists (select 1 from public.entries) then",
        "    raise exception 'El seed solo se aplica sobre una base nueva: public.entries ya tiene datos. Usa el export/import de la lista maestra.';",
        "  end if;",
        "end;",
        "$$;",
        "",
        "insert into public.dataset_meta (",
        "  singleton, schema_version, data_version, product, format, type_count,",
        "  entry_count, mega_count, min_participants, max_participants,",
        "  recommended_max_participants, rounds, budget, min_spend, types, updated_at",
        ") values (",
        "  true,",
        f"  {int(export['schemaVersion'])},",
        f"  {sql_text(export['dataVersion'])},",
        f"  {sql_text(meta['product'])},",
        f"  {sql_text(meta['format'])},",
        f"  {len(export['types'])},",
        f"  {active},",
        f"  {sum(1 for entry in entries if entry['isMega'] and entry['retiredAt'] is None)},",
        f"  {int(meta['minParticipants'])},",
        f"  {max_participants},",
        f"  {max_participants},",
        f"  {int(meta['rounds'])},",
        f"  {int(meta['budget'])},",
        f"  {int(meta['minSpend']) if meta['minSpend'] is not None else 'null'},",
        f"  {sql_json(export['types'])},",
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
        "id, name, entry_order, price, types, type_sets, is_mega, "
        "base_species, aliases, sprite, sprite_approximate, retired_at"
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
        "  sprite_approximate = excluded.sprite_approximate,\n"
        "  retired_at = excluded.retired_at;"
    )

    for start in range(0, len(entries), BATCH_SIZE):
        batch = entries[start : start + BATCH_SIZE]
        lines.append(f"insert into public.entries ({columns}) values")
        lines.append(",\n".join("  " + entry_values(entry) for entry in batch))
        lines.append(f"on conflict (id) {update}")
        lines.append("")

    lines.extend(
        [
            "-- El admin se crea a mano tras el primer login (ticket 10):",
            "-- insert into public.admins (user_id)",
            "-- select id from auth.users where email = 'admin@example.com';",
            "",
            "commit;",
            "",
        ]
    )
    return "\n".join(lines)


def pokedex_text(pokedex: dict) -> str:
    return json.dumps(pokedex, ensure_ascii=False, indent=2) + "\n"


def seed_text(seed: str) -> str:
    return seed if seed.endswith("\n") else seed + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Generate data/pokedex.json and supabase/seed.sql from a master export"
    )
    parser.add_argument("export", type=Path, help="master-list export JSON")
    parser.add_argument(
        "--check",
        action="store_true",
        help="fail if the generated files are not already on disk",
    )
    args = parser.parse_args()

    try:
        raw = json.loads(args.export.read_text(encoding="utf-8"))
        export = normalize_export(raw)
        pokedex = pokedex_payload(export)
        seed = seed_text(build_seed_sql(export))
    except (OSError, json.JSONDecodeError, ExportError) as exc:
        raise SystemExit(f"export inválido: {exc}") from exc

    expected_pokedex = pokedex_text(pokedex)
    if args.check:
        current_pokedex = (
            POKEDEX_PATH.read_text(encoding="utf-8") if POKEDEX_PATH.exists() else ""
        )
        current_seed = SEED_PATH.read_text(encoding="utf-8") if SEED_PATH.exists() else ""
        problems = []
        if current_pokedex != expected_pokedex:
            problems.append(str(POKEDEX_PATH.relative_to(ROOT)))
        if current_seed != seed:
            problems.append(str(SEED_PATH.relative_to(ROOT)))
        if problems:
            raise SystemExit(
                "No coinciden: "
                + ", ".join(problems)
                + ". Ejecuta el import sin --check."
            )
        active = sum(1 for entry in export["entries"] if entry["retiredAt"] is None)
        print(
            f"OK: {POKEDEX_PATH.relative_to(ROOT)} + {SEED_PATH.relative_to(ROOT)} | "
            f"{active} activas · {len(export['entries']) - active} retiradas"
        )
        return 0

    POKEDEX_PATH.parent.mkdir(parents=True, exist_ok=True)
    SEED_PATH.parent.mkdir(parents=True, exist_ok=True)
    POKEDEX_PATH.write_text(expected_pokedex, encoding="utf-8", newline="\n")
    SEED_PATH.write_text(seed, encoding="utf-8", newline="\n")
    active = sum(1 for entry in export["entries"] if entry["retiredAt"] is None)
    print(
        f"wrote {POKEDEX_PATH.relative_to(ROOT)} + {SEED_PATH.relative_to(ROOT)} | "
        f"{active} activas · {len(export['entries']) - active} retiradas | "
        f"{SEED_PATH.stat().st_size / 1024:.0f} KB"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
