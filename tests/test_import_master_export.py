"""Python checks for the master-list export/import tooling."""

from __future__ import annotations

import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import import_master_export as master  # noqa: E402

POKEDEX = json.loads((ROOT / "data" / "pokedex.json").read_text(encoding="utf-8"))
SEED = (ROOT / "supabase" / "seed.sql").read_text(encoding="utf-8")


def current_export() -> dict:
    return master.normalize_export(master.pokedex_to_export(POKEDEX))


class ImportMasterExportTests(unittest.TestCase):
    def test_pokedex_round_trip(self) -> None:
        self.assertEqual(master.pokedex_payload(current_export()), POKEDEX)

    def test_seed_matches_checked_in(self) -> None:
        self.assertEqual(master.build_seed_sql(current_export()), SEED)

    def test_meowth_replaces_mew(self) -> None:
        names = [entry["name"] for entry in POKEDEX["entries"]]
        self.assertNotIn("Mew", names)
        meowth = next(entry for entry in POKEDEX["entries"] if entry["id"] == "meowth")
        self.assertEqual(meowth["order"], 296)
        self.assertEqual(meowth["price"], 1)
        self.assertEqual(meowth["types"], ["Normal"])
        self.assertEqual(meowth["sprite"], "assets/sprites/meowth.png")
        self.assertNotIn("Mew", meowth["aliases"])

    def test_budget_and_minimum(self) -> None:
        self.assertEqual(POKEDEX["meta"]["budget"], 100)
        self.assertIsNone(POKEDEX["meta"]["minSpend"])
        self.assertEqual(POKEDEX["meta"]["maxParticipants"], 31)
        self.assertEqual(POKEDEX["meta"]["recommendedMaxParticipants"], 31)

    def test_retired_entry_is_snapshot_only(self) -> None:
        raw = copy.deepcopy(master.pokedex_to_export(POKEDEX))
        target = next(entry for entry in raw["entries"] if entry["id"] == "meowth")
        target["retiredAt"] = "2026-12-06T00:00:00Z"
        export = master.normalize_export(raw)

        payload = master.pokedex_payload(export)
        ids = [entry["id"] for entry in payload["entries"]]
        self.assertNotIn("meowth", ids)
        self.assertEqual(payload["meta"]["entryCount"], len(POKEDEX["entries"]) - 1)

        seed = master.build_seed_sql(export)
        self.assertIn("429 activas · 1 retiradas", seed)
        self.assertIn("'2026-12-06T00:00:00Z'", seed)
        self.assertIn("('meowth', 'Meowth', 296", seed)

    def test_duplicate_active_name_rejected(self) -> None:
        raw = copy.deepcopy(master.pokedex_to_export(POKEDEX))
        raw["entries"][1]["name"] = raw["entries"][0]["name"]
        with self.assertRaises(master.ExportError):
            master.normalize_export(raw)

    def test_zero_minimum_normalizes_to_null(self) -> None:
        raw = copy.deepcopy(master.pokedex_to_export(POKEDEX))
        raw["meta"]["minSpend"] = 0
        self.assertIsNone(master.normalize_export(raw)["meta"]["minSpend"])

    def test_seed_has_bootstrap_guard(self) -> None:
        self.assertIn("public.entries ya tiene datos", SEED)
        self.assertIn("do $$", SEED)
        self.assertNotIn("delete from public.entries", SEED)


if __name__ == "__main__":
    unittest.main()
