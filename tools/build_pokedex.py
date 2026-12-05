#!/usr/bin/env python3
"""Build and validate the original draft-data snapshot (legacy/bootstrap).

The app's source of truth is ``public.entries`` in Supabase; this script only
rebuilds the checked-in snapshot from the original spreadsheet and the type
research. Use ``tools/import_master_export.py`` when the list has been edited
from ``/admin``.

Sources
-------
- ``init/lista_pokemon.xlsx``: original order, names and prices. Legacy input,
  not the app's source of truth.
- ``.scratch/pokemon-draft/research/pokemon-types.json``: canonical names,
  types, ``isMega`` and ``baseSpecies`` after the ticket 03 corrections.
- ``assets/sprites``: checked-in sprites. The prototype sprite folder is only
  used to seed missing files the first time.

Output
------
``data/pokedex.json`` with only app data (meta, types, entries). No league,
participant, pick, token or demo state.

Usage
-----
    python tools/build_pokedex.py
    python tools/build_pokedex.py --check
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
XLSX_PATH = ROOT / "init" / "lista_pokemon.xlsx"
RESEARCH_PATH = ROOT / ".scratch" / "pokemon-draft" / "research" / "pokemon-types.json"
DATA_PATH = ROOT / "data" / "pokedex.json"
SPRITES_DIR = ROOT / "assets" / "sprites"
PROTOTYPE_SPRITES_DIR = (
    ROOT
    / ".scratch"
    / "pokemon-draft"
    / "prototypes"
    / "draft-ui"
    / "assets"
    / "sprites"
)

SCHEMA_VERSION = 1
DATA_VERSION = "2026-12-05"
EXPECTED_ENTRIES = 430
EXPECTED_MEGAS = 68
EXPECTED_TYPES = 18
EXPECTED_UNIQUE_SPRITES = 422
MIN_PARTICIPANTS = 8
ROUNDS = 10
BUDGET = 100
MIN_SPEND: int | None = None
SPRITE_SOURCE = "https://play.pokemonshowdown.com/sprites/gen5/"

TYPE_NAMES = {
    "Normal": "Normal",
    "Fire": "Fuego",
    "Water": "Agua",
    "Electric": "Eléctrico",
    "Grass": "Planta",
    "Ice": "Hielo",
    "Fighting": "Lucha",
    "Poison": "Veneno",
    "Ground": "Tierra",
    "Flying": "Volador",
    "Psychic": "Psíquico",
    "Bug": "Bicho",
    "Rock": "Roca",
    "Ghost": "Fantasma",
    "Dragon": "Dragón",
    "Dark": "Siniestro",
    "Steel": "Acero",
    "Fairy": "Hada",
}

# `color` is the chip fill; `ink` is a darker, text-safe shade.
TYPE_COLORS = {
    "Normal": ("#8B8B72", "#4E4E3E"),
    "Fire": ("#E05A2B", "#8F2E12"),
    "Water": ("#3C7DC4", "#1F4F82"),
    "Electric": ("#D9A300", "#7A5B00"),
    "Grass": ("#5C9B45", "#356128"),
    "Ice": ("#58B7C8", "#266A76"),
    "Fighting": ("#C04A32", "#7C291A"),
    "Poison": ("#9853A8", "#5F2D6A"),
    "Ground": ("#B48643", "#6B4D19"),
    "Flying": ("#7189CB", "#3E5187"),
    "Psychic": ("#D1507F", "#892D50"),
    "Bug": ("#8A9B31", "#525D17"),
    "Rock": ("#A18B55", "#65552B"),
    "Ghost": ("#665E9E", "#3C3567"),
    "Dragon": ("#5068CE", "#2B3C88"),
    "Dark": ("#66534A", "#3D302A"),
    "Steel": ("#748896", "#40515D"),
    "Fairy": ("#CB639F", "#893661"),
}

# Once an id ships it is frozen. If a canonical name must change, keep the old
# id here and add the new name to the entry's aliases. Do not reuse old ids.
ID_OVERRIDES: dict[str, str] = {}

# Custom Megas with no official sprite. They use the closest official sprite
# and are marked `spriteApproximate: true`.
APPROXIMATE_SPRITES = {
    "Absol-Mega-Z": "Absol-Mega",
    "Lucario-Mega-Z": "Lucario-Mega",
    "Garchomp-Mega-Z": "Garchomp-Mega",
    "Raichu-Mega-X": "Raichu",
    "Raichu-Mega-Y": "Raichu",
    "Staraptor-Mega": "Staraptor",
    "Scovillain-Mega": "Scovillain",
    "Meowstic-Mega": "Meowstic",
    "Tatsugiri-Mega": "Tatsugiri",
    "Eelektross-Mega": "Eelektross",
    "Chesnaught-Mega": "Chesnaught",
    "Scrafty-Mega": "Scrafty",
    "Malamar-Mega": "Malamar",
}

ORICORIO_TYPE_SETS = [
    ("Baile", ["Fire", "Flying"]),
    ("Pom-Pom", ["Electric", "Flying"]),
    ("Pa'u", ["Psychic", "Flying"]),
    ("Sensu", ["Ghost", "Flying"]),
]

EXPECTED_FIELDS = {
    "Bidoof": {"price": 69, "types": ["Normal"], "isMega": False, "baseSpecies": "Bidoof"},
    "Archaludon": {"price": 30, "types": ["Steel", "Dragon"], "isMega": False, "baseSpecies": "Archaludon"},
    "Absol-Mega-Z": {"price": 20, "types": ["Dark", "Ghost"], "isMega": True, "baseSpecies": "Absol"},
    "Lucario-Mega-Z": {"price": 27, "types": ["Fighting", "Steel"], "isMega": True, "baseSpecies": "Lucario"},
    "Tauros-Paldea-Aqua": {"price": 14, "types": ["Fighting", "Water"], "isMega": False, "baseSpecies": "Tauros"},
    "Tauros-Paldea-Blaze": {"price": 13, "types": ["Fighting", "Fire"], "isMega": False, "baseSpecies": "Tauros"},
    "Indeedee-F": {"price": 23, "types": ["Psychic", "Normal"], "isMega": False, "baseSpecies": "Indeedee"},
    "Indeedee-M": {"price": 18, "types": ["Psychic", "Normal"], "isMega": False, "baseSpecies": "Indeedee"},
    "Oricorio": {"price": 12, "types": ["Fire", "Flying"], "isMega": False, "baseSpecies": "Oricorio"},
}

BASE_ENTRY_KEYS = {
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
}
ORICORIO_KEYS = BASE_ENTRY_KEYS | {"typeSets"}
META_KEYS = {
    "schemaVersion",
    "dataVersion",
    "product",
    "format",
    "source",
    "spriteSource",
    "entryCount",
    "megaCount",
    "typeCount",
    "minParticipants",
    "maxParticipants",
    "recommendedMaxParticipants",
    "rounds",
    "budget",
    "minSpend",
}


def strip_text(value: str) -> str:
    return re.sub(r"\s+", " ", value.replace("\u00a0", " ")).strip()


def norm(value: str) -> str:
    value = unicodedata.normalize("NFKD", value)
    value = "".join(ch for ch in value if not unicodedata.combining(ch))
    value = value.lower()
    return re.sub(r"[^a-z0-9]+", "", value)


def slugify(value: str) -> str:
    value = unicodedata.normalize("NFKD", value)
    value = "".join(ch for ch in value if not unicodedata.combining(ch))
    value = value.lower()
    value = re.sub(r"[^a-z0-9]+", "-", value)
    return value.strip("-")


def read_xlsx_rows(path: Path) -> list[tuple[str, int]]:
    if not path.exists():
        raise SystemExit(f"Missing source workbook: {path}")
    ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    with zipfile.ZipFile(path) as archive:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in archive.namelist():
            root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
            for item in root.findall(f"{ns}si"):
                shared.append(
                    "".join(node.text or "" for node in item.iter(f"{ns}t"))
                )
        if "xl/worksheets/sheet1.xml" not in archive.namelist():
            raise SystemExit(f"No sheet1.xml in {path}")
        sheet = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))
        rows = sheet.findall(f".//{ns}sheetData/{ns}row")
        parsed: list[tuple[str, int]] = []
        for row in rows:
            # Rows 1-2 are the tier and column headers.
            if int(row.attrib.get("r", "0")) <= 2:
                continue
            values: dict[str, str] = {}
            for cell in row.findall(f"{ns}c"):
                ref = cell.attrib.get("r", "")
                column_match = re.match(r"([A-Z]+)", ref)
                if not column_match:
                    continue
                column = column_match.group(1)
                kind = cell.attrib.get("t")
                if kind == "inlineStr":
                    value = "".join(
                        node.text or "" for node in cell.iter(f"{ns}t")
                    )
                else:
                    value_node = cell.find(f"{ns}v")
                    if value_node is None or value_node.text is None:
                        continue
                    raw = value_node.text
                    value = shared[int(raw)] if kind == "s" else raw
                values[column] = value
            for name_column, price_column in (
                ("A", "B"),
                ("D", "E"),
                ("G", "H"),
                ("J", "K"),
            ):
                name = values.get(name_column)
                price = values.get(price_column)
                if name is None or price is None:
                    continue
                name = strip_text(name)
                if not name:
                    continue
                try:
                    amount = int(float(price))
                except ValueError as exc:
                    raise SystemExit(
                        f"Invalid price {price!r} for {name!r}"
                    ) from exc
                parsed.append((name, amount))
    return parsed


def read_research(path: Path) -> list[dict]:
    if not path.exists():
        raise SystemExit(f"Missing research file: {path}")
    payload = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(payload, list):
        raise SystemExit(f"Research file must contain a list: {path}")
    return payload


def align_sources(
    xlsx_rows: list[tuple[str, int]], research_rows: list[dict]
) -> list[dict]:
    if len(xlsx_rows) != len(research_rows):
        raise SystemExit(
            "Source mismatch: xlsx has "
            f"{len(xlsx_rows)} rows and research has {len(research_rows)}"
        )
    aligned: list[dict] = []
    for index, ((original, price), raw) in enumerate(
        zip(xlsx_rows, research_rows), start=1
    ):
        research_original = strip_text(str(raw.get("nombreOriginal", "")))
        research_price = int(raw.get("precio", -1))
        if original != research_original or price != research_price:
            raise SystemExit(
                "Source mismatch at row "
                f"{index}: xlsx={original!r} {price}, "
                f"research={research_original!r} {research_price}"
            )
        aligned.append({"original": original, "price": price, "research": raw})
    return aligned


def dedupe_aliases(values: list[str], canonical: str) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    canonical_key = norm(canonical)
    for value in values:
        value = strip_text(value)
        key = norm(value)
        if not value or key == canonical_key or key in seen:
            continue
        seen.add(key)
        result.append(value)
    return result


def normalize_entry(item: dict, order: int) -> dict | None:
    original = item["original"]
    price = item["price"]
    raw = item["research"]
    canonical = strip_text(str(raw["nombreCanonico"]))
    types = [strip_text(str(type_name)) for type_name in raw["tipos"]]
    is_mega = bool(raw["isMega"])
    base = strip_text(str(raw["baseSpecies"]))
    aliases: list[str] = []

    if original == "Dodrio" and price == 10:
        return None

    if original == "Beeduf":
        canonical = "Bidoof"
        types = ["Normal"]
        base = "Bidoof"
        aliases.append("Beeduf")
    elif original == "Indedee":
        canonical = "Indeedee-F"
        base = "Indeedee"
        aliases.append("Indedee")
    elif original == "Indeedee-Male":
        canonical = "Indeedee-M"
        base = "Indeedee"
        aliases.append("Indeedee-Male")
    elif canonical == "Absol-Mega-Z":
        types = ["Dark", "Ghost"]
    elif canonical == "Oricorio":
        types = ["Fire", "Flying"]
        aliases.extend(
            [
                "Oricorio-Todos",
                "Oricorio Baile",
                "Oricorio Pom-Pom",
                "Oricorio Pa'u",
                "Oricorio Pau",
                "Oricorio Sensu",
            ]
        )

    if norm(original) != norm(canonical):
        aliases.append(original)

    if is_mega:
        # Friendly search spelling: "Mega Charizard X", "Charizard Mega X".
        friendly = canonical.replace("-Mega", "").replace("-", " ")
        friendly = re.sub(r"\s+", " ", friendly).strip()
        aliases.append(f"Mega {friendly}")
        aliases.append(canonical.replace("-", " "))
        aliases.append(friendly)

    aliases = dedupe_aliases(aliases, canonical)

    entry: dict = {
        "id": ID_OVERRIDES.get(canonical, slugify(canonical)),
        "name": canonical,
        "order": order,
        "price": price,
        "types": types,
    }
    if canonical == "Oricorio":
        entry["typeSets"] = [
            {"label": label, "types": list(type_set)}
            for label, type_set in ORICORIO_TYPE_SETS
        ]
    entry["isMega"] = is_mega
    entry["baseSpecies"] = base
    entry["aliases"] = aliases
    return entry


def expected_entries() -> list[dict]:
    aligned = align_sources(read_xlsx_rows(XLSX_PATH), read_research(RESEARCH_PATH))
    entries: list[dict] = []
    for item in aligned:
        entry = normalize_entry(item, len(entries) + 1)
        if entry is not None:
            entries.append(entry)
    return entries


def ensure_sprites() -> None:
    SPRITES_DIR.mkdir(parents=True, exist_ok=True)
    if not PROTOTYPE_SPRITES_DIR.exists():
        return
    copied = 0
    for source in sorted(PROTOTYPE_SPRITES_DIR.glob("*.png")):
        target = SPRITES_DIR / source.name
        if target.exists() and target.stat().st_size > 0:
            continue
        shutil.copy2(source, target)
        copied += 1
    if copied:
        print(
            f"copied {copied} sprites to {SPRITES_DIR.relative_to(ROOT)}",
            file=sys.stderr,
        )


def build_sprite_index(directory: Path) -> dict[str, str]:
    index: dict[str, str] = {}
    collisions: list[tuple[str, str]] = []
    for path in sorted(directory.glob("*.png")):
        key = norm(path.stem)
        if key in index:
            if index[key] != path.stem:
                collisions.append((index[key], path.stem))
            continue
        index[key] = path.stem
    if collisions:
        print(
            "warning: sprite names collide after normalization: "
            f"{collisions[:5]}",
            file=sys.stderr,
        )
    return index


def attach_sprites(entries: list[dict], index: dict[str, str]) -> None:
    for entry in entries:
        approximate_name = APPROXIMATE_SPRITES.get(entry["name"])
        sprite: str | None = None
        approximate = False
        if approximate_name:
            stem = index.get(norm(approximate_name))
            if stem:
                sprite = f"assets/sprites/{stem}.png"
                approximate = True
        if sprite is None:
            stem = index.get(norm(entry["name"]))
            if stem:
                sprite = f"assets/sprites/{stem}.png"
        if sprite is None:
            stem = index.get(norm(entry["baseSpecies"]))
            if stem:
                sprite = f"assets/sprites/{stem}.png"
                # A base sprite is only flagged for Megas; non-Mega forms such
                # as Indeedee-M use the base sprite as their correct art.
                approximate = bool(entry["isMega"])
        entry["sprite"] = sprite
        entry["spriteApproximate"] = approximate


def build_types() -> list[dict]:
    return [
        {
            "id": type_id,
            "name": TYPE_NAMES[type_id],
            "color": TYPE_COLORS[type_id][0],
            "ink": TYPE_COLORS[type_id][1],
        }
        for type_id in TYPE_NAMES
    ]


def compute_max_participants(
    prices: list[int],
    *,
    min_participants: int = MIN_PARTICIPANTS,
    rounds: int = ROUNDS,
    budget: int = BUDGET,
    min_spend: int | None = MIN_SPEND,
) -> int:
    """Largest team count whose cheapest/priciest picks can fit the budget.

    This is the capacity bound used by the app: the cheapest ``count * rounds``
    picks must not exceed ``count * budget`` and, when there is a minimum, the
    priciest must reach ``count * min_spend``. It is the recommendation the
    admin sees; a higher maximum can still be forced with a warning.
    """
    ordered = sorted(prices)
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
        raise SystemExit("No feasible participant count")
    return best


def build_meta(entries: list[dict]) -> dict:
    max_participants = compute_max_participants([entry["price"] for entry in entries])
    return {
        "schemaVersion": SCHEMA_VERSION,
        "dataVersion": DATA_VERSION,
        "product": "Draft Nacional Dobles",
        "format": "National Dex Doubles",
        "source": "init/lista_pokemon.xlsx",
        "spriteSource": SPRITE_SOURCE,
        "entryCount": len(entries),
        "megaCount": sum(1 for entry in entries if entry["isMega"]),
        "typeCount": len(TYPE_NAMES),
        "minParticipants": MIN_PARTICIPANTS,
        "maxParticipants": max_participants,
        "recommendedMaxParticipants": max_participants,
        "rounds": ROUNDS,
        "budget": BUDGET,
        "minSpend": MIN_SPEND,
    }


def fail(message: str) -> None:
    raise SystemExit(f"validation failed: {message}")


def validate_payload(payload: dict, sprite_index: dict[str, str]) -> None:
    if not isinstance(payload, dict):
        fail("payload must be an object")
    if set(payload) != {"meta", "types", "entries"}:
        fail(f"unexpected top-level keys: {sorted(payload)}")

    meta = payload["meta"]
    types = payload["types"]
    entries = payload["entries"]
    if not isinstance(meta, dict):
        fail("meta must be an object")
    if not isinstance(types, list):
        fail("types must be a list")
    if not isinstance(entries, list):
        fail("entries must be a list")
    if set(meta) != META_KEYS:
        fail(f"unexpected meta keys: {sorted(meta)}")

    if meta["schemaVersion"] != SCHEMA_VERSION:
        fail("wrong schemaVersion")
    if meta["dataVersion"] != DATA_VERSION:
        fail("wrong dataVersion")
    if meta["product"] != "Draft Nacional Dobles":
        fail("wrong product")
    if meta["format"] != "National Dex Doubles":
        fail("wrong format")
    if meta["source"] != "init/lista_pokemon.xlsx":
        fail("wrong source")
    if meta["spriteSource"] != SPRITE_SOURCE:
        fail("wrong spriteSource")
    if meta["entryCount"] != len(entries):
        fail("entryCount does not match entries")
    if meta["entryCount"] != EXPECTED_ENTRIES:
        fail(f"expected {EXPECTED_ENTRIES} entries")
    if meta["megaCount"] != EXPECTED_MEGAS:
        fail(f"expected {EXPECTED_MEGAS} Megas")
    if sum(1 for entry in entries if entry["isMega"]) != EXPECTED_MEGAS:
        fail("megaCount does not match entries")
    if meta["typeCount"] != EXPECTED_TYPES:
        fail(f"expected {EXPECTED_TYPES} types")
    if meta["minParticipants"] != MIN_PARTICIPANTS:
        fail("wrong minParticipants")
    if meta["recommendedMaxParticipants"] != meta["maxParticipants"]:
        fail("recommendedMaxParticipants must match the capacity bound")
    if meta["rounds"] != ROUNDS:
        fail("wrong rounds")
    if meta["budget"] != BUDGET:
        fail("wrong budget")
    if meta["minSpend"] != MIN_SPEND:
        fail("wrong minSpend")
    if meta["maxParticipants"] != compute_max_participants(
        [entry["price"] for entry in entries]
    ):
        fail("maxParticipants does not match the capacity bound")
    if meta["maxParticipants"] != 31:
        fail("expected 31 max participants with this list")
    if meta["maxParticipants"] * meta["rounds"] > len(entries):
        fail("max participants exceed the entry pool")
    if not (
        meta["minParticipants"]
        <= meta["recommendedMaxParticipants"]
        <= meta["maxParticipants"]
    ):
        fail("participant bounds are inconsistent")

    if len(types) != EXPECTED_TYPES:
        fail(f"expected {EXPECTED_TYPES} type rows")
    if [type_row["id"] for type_row in types] != list(TYPE_NAMES):
        fail("type catalog order does not match the canonical type order")
    for type_row in types:
        if set(type_row) != {"id", "name", "color", "ink"}:
            fail(f"unexpected type keys on {type_row.get('id')!r}")
        type_id = type_row["id"]
        if type_row["name"] != TYPE_NAMES[type_id]:
            fail(f"wrong Spanish name for {type_id}")
        if type_row["color"] != TYPE_COLORS[type_id][0]:
            fail(f"wrong color for {type_id}")
        if type_row["ink"] != TYPE_COLORS[type_id][1]:
            fail(f"wrong ink for {type_id}")
        for key in ("color", "ink"):
            if not re.fullmatch(r"#[0-9A-Fa-f]{6}", type_row[key]):
                fail(f"invalid {key} on {type_id}")

    valid_types = set(TYPE_NAMES)
    used_types: set[str] = set()
    ids: list[str] = []
    normalized_names: list[str] = []
    for index, entry in enumerate(entries):
        if not isinstance(entry, dict):
            fail(f"entry {index} is not an object")
        expected_keys = (
            ORICORIO_KEYS if entry.get("name") == "Oricorio" else BASE_ENTRY_KEYS
        )
        if set(entry) != expected_keys:
            fail(
                f"unexpected keys on {entry.get('name')!r}: "
                f"{sorted(set(entry) ^ expected_keys)}"
            )
        name = entry["name"]
        if not isinstance(name, str) or not name:
            fail(f"entry {index} has no name")
        if any(ord(ch) < 32 for ch in name):
            fail(f"control character in {name!r}")
        if not isinstance(entry["id"], str) or not re.fullmatch(
            r"[a-z0-9]+(?:-[a-z0-9]+)*", entry["id"]
        ):
            fail(f"invalid id {entry['id']!r}")
        expected_id = ID_OVERRIDES.get(name, slugify(name))
        if entry["id"] != expected_id:
            fail(f"id mismatch for {name!r}: {entry['id']!r} != {expected_id!r}")
        ids.append(entry["id"])
        normalized_names.append(norm(name))
        if entry["order"] != index + 1:
            fail(f"order mismatch for {name!r}")
        if not isinstance(entry["price"], int) or entry["price"] <= 0:
            fail(f"invalid price for {name!r}")
        if not isinstance(entry["types"], list) or not 1 <= len(entry["types"]) <= 2:
            fail(f"invalid types for {name!r}")
        if len(set(entry["types"])) != len(entry["types"]):
            fail(f"duplicate types for {name!r}")
        for type_id in entry["types"]:
            if type_id not in valid_types:
                fail(f"unknown type {type_id!r} on {name!r}")
            used_types.add(type_id)
        if entry["name"] == "Oricorio":
            type_sets = entry.get("typeSets")
            if not isinstance(type_sets, list) or len(type_sets) != len(
                ORICORIO_TYPE_SETS
            ):
                fail("Oricorio must have four type sets")
            for type_set, (label, expected_types) in zip(
                type_sets, ORICORIO_TYPE_SETS
            ):
                if set(type_set) != {"label", "types"}:
                    fail("invalid Oricorio type set keys")
                if type_set["label"] != label:
                    fail("invalid Oricorio type set label")
                if type_set["types"] != expected_types:
                    fail(f"invalid Oricorio types for {label}")
                for type_id in type_set["types"]:
                    if type_id not in valid_types:
                        fail(f"unknown Oricorio type {type_id!r}")
                    used_types.add(type_id)
            if entry["types"] != type_sets[0]["types"]:
                fail("Oricorio default types must match the first type set")
        elif "typeSets" in entry:
            fail(f"unexpected typeSets on {name!r}")
        if not isinstance(entry["isMega"], bool):
            fail(f"invalid isMega for {name!r}")
        if not isinstance(entry["baseSpecies"], str) or not entry["baseSpecies"]:
            fail(f"invalid baseSpecies for {name!r}")
        if not isinstance(entry["aliases"], list):
            fail(f"invalid aliases for {name!r}")
        alias_keys: set[str] = set()
        for alias in entry["aliases"]:
            if not isinstance(alias, str) or not alias:
                fail(f"empty alias on {name!r}")
            if any(ord(ch) < 32 for ch in alias):
                fail(f"control character in alias {alias!r}")
            alias_key = norm(alias)
            if not alias_key:
                fail(f"alias without searchable characters on {name!r}")
            if alias_key == norm(name):
                fail(f"alias duplicates the canonical name on {name!r}")
            if alias_key in alias_keys:
                fail(f"duplicate alias {alias!r} on {name!r}")
            alias_keys.add(alias_key)
        if not isinstance(entry["spriteApproximate"], bool):
            fail(f"invalid spriteApproximate for {name!r}")
        sprite = entry["sprite"]
        if sprite is not None:
            if (
                not isinstance(sprite, str)
                or not sprite.startswith("assets/sprites/")
                or not sprite.endswith(".png")
            ):
                fail(f"invalid sprite path for {name!r}: {sprite!r}")
            sprite_path = ROOT / sprite
            if not sprite_path.is_file() or sprite_path.stat().st_size <= 0:
                fail(f"missing sprite file for {name!r}: {sprite}")
            if sprite_path.parent != SPRITES_DIR:
                fail(f"sprite outside assets/sprites for {name!r}")

    if len(set(ids)) != len(ids):
        fail("duplicate ids")
    if len(set(normalized_names)) != len(normalized_names):
        fail("duplicate canonical names")
    if used_types != valid_types:
        fail(f"unused types: {sorted(valid_types - used_types)}")

    approximate_names = {
        entry["name"] for entry in entries if entry["spriteApproximate"]
    }
    if approximate_names != set(APPROXIMATE_SPRITES):
        fail(
            "approximate sprite set mismatch: "
            f"{sorted(approximate_names ^ set(APPROXIMATE_SPRITES))}"
        )
    if sum(1 for entry in entries if entry["sprite"] is None) != 0:
        fail("expected a sprite for every entry")
    if len({entry["sprite"] for entry in entries}) != EXPECTED_UNIQUE_SPRITES:
        fail(f"expected {EXPECTED_UNIQUE_SPRITES} unique sprites")

    by_name = {entry["name"]: entry for entry in entries}
    for name, expected in EXPECTED_FIELDS.items():
        entry = by_name.get(name)
        if entry is None:
            fail(f"missing expected entry {name!r}")
        for key, value in expected.items():
            if entry[key] != value:
                fail(
                    f"{name!r} has {key}={entry[key]!r}, expected {value!r}"
                )

    if not sprite_index:
        fail("empty sprite index")


def build_payload(*, copy_sprites: bool) -> dict:
    if copy_sprites:
        ensure_sprites()
    if not SPRITES_DIR.exists():
        raise SystemExit(f"Missing sprites directory: {SPRITES_DIR}")
    sprite_index = build_sprite_index(SPRITES_DIR)
    entries = expected_entries()
    attach_sprites(entries, sprite_index)
    payload = {
        "meta": build_meta(entries),
        "types": build_types(),
        "entries": entries,
    }
    validate_payload(payload, sprite_index)
    return payload


def first_difference(left, right, path: str = "$"):
    if type(left) is not type(right):
        return (path, left, right)
    if isinstance(left, dict):
        if set(left) != set(right):
            return (path + ".keys", sorted(left), sorted(right))
        for key in left:
            difference = first_difference(left[key], right[key], f"{path}.{key}")
            if difference:
                return difference
        return None
    if isinstance(left, list):
        if len(left) != len(right):
            return (path + ".length", len(left), len(right))
        for index, (left_item, right_item) in enumerate(zip(left, right)):
            difference = first_difference(
                left_item, right_item, f"{path}[{index}]"
            )
            if difference:
                return difference
        return None
    if left != right:
        return (path, left, right)
    return None


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Build or validate data/pokedex.json"
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="validate data/pokedex.json against the sources without writing",
    )
    args = parser.parse_args()

    if args.check:
        if not DATA_PATH.exists():
            raise SystemExit(f"Missing data file: {DATA_PATH}")
        checked = json.loads(DATA_PATH.read_text(encoding="utf-8"))
        expected = build_payload(copy_sprites=False)
        difference = first_difference(checked, expected)
        if difference:
            path, actual, wanted = difference
            raise SystemExit(
                f"{DATA_PATH.relative_to(ROOT)} is out of date at {path}: "
                f"file={actual!r} expected={wanted!r}. "
                "Run python tools/build_pokedex.py"
            )
        print(
            f"OK: {DATA_PATH.relative_to(ROOT)} | "
            f"{expected['meta']['entryCount']} entries | "
            f"{expected['meta']['megaCount']} Megas | "
            f"{expected['meta']['maxParticipants']} max participants"
        )
        return

    payload = build_payload(copy_sprites=True)
    DATA_PATH.parent.mkdir(parents=True, exist_ok=True)
    DATA_PATH.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        f"wrote {DATA_PATH.relative_to(ROOT)} | "
        f"{DATA_PATH.stat().st_size / 1024:.0f} KB"
    )
    print(
        f"entries {payload['meta']['entryCount']} | "
        f"Megas {payload['meta']['megaCount']} | "
        f"types {payload['meta']['typeCount']} | "
        f"max participants {payload['meta']['maxParticipants']}"
    )


if __name__ == "__main__":
    main()
