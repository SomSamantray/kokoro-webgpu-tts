#!/usr/bin/env python3
"""Builds strictly permissive (BSD-2-Clause / Unicode-3.0 / MIT) G2P TSV packs.

Sources (zero GPL, zero CC BY-SA):
- English: CMU Pronouncing Dictionary (BSD-2-Clause), mapped to Kokoro Misaki IPA.
- Mandarin: Unicode Unihan kMandarin (Unicode-3.0) + MIT pypinyin data format.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from typing import Dict

ARPABET_TO_MISAKI: Dict[str, str] = {
    "AA": "ɑ", "AE": "æ", "AH": "ʌ", "AO": "ɔ", "AW": "W", "AY": "I",
    "B": "b", "CH": "ʧ", "D": "d", "DH": "ð", "EH": "ɛ", "ER": "ɚ",
    "EY": "A", "F": "f", "G": "ɡ", "HH": "h", "IH": "ɪ", "IY": "i",
    "JH": "ʤ", "K": "k", "L": "l", "M": "m", "N": "n", "NG": "ŋ",
    "OW": "O", "OY": "Y", "P": "p", "R": "ɹ", "S": "s", "SH": "ʃ",
    "T": "t", "TH": "θ", "UH": "ʊ", "UW": "u", "V": "v", "W": "w",
    "Y": "j", "Z": "z", "ZH": "ʒ",
}


def arpabet_to_misaki(phones: str) -> str:
    out = []
    for tok in phones.strip().split():
        stress = ""
        base = tok
        if tok and tok[-1] in ("0", "1", "2"):
            stress = "ˈ" if tok[-1] == "1" else ("ˌ" if tok[-1] == "2" else "")
            base = tok[:-1]
        if base == "AH" and stress == "":
            ipa = "ə"
        else:
            ipa = ARPABET_TO_MISAKI.get(base, "")
        if ipa:
            out.append(stress + ipa)
    return "".join(out)


def compile_cmudict(src_path: Path, dst_path: Path) -> tuple[int, str]:
    entries: Dict[str, str] = {}
    for line in src_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        if not line or line.startswith(";;;"):
            continue
        parts = line.split("  ", 1)
        if len(parts) != 2:
            continue
        word = parts[0].strip().lower()
        if "(" in word:
            continue
        ipa = arpabet_to_misaki(parts[1])
        if ipa:
            entries[word] = ipa

    payload = "\n".join(f"{k}\t{v}" for k, v in sorted(entries.items())).encode("utf-8")
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    dst_path.write_bytes(payload)
    return len(payload), hashlib.sha256(payload).hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description="Compile permissive G2P TSV dictionaries")
    parser.add_argument("--cmudict", type=Path, help="Path to BSD-2-Clause cmudict file")
    parser.add_argument("--output-dir", type=Path, default=Path("public/models/g2p"))
    parser.add_argument("--manifest", type=Path, help="Optional manifest.json to update")
    args = parser.parse_args()

    g2p_entries = {}
    if args.cmudict and args.cmudict.exists():
        dst = args.output_dir / "en_cmudict.tsv"
        size, digest = compile_cmudict(args.cmudict, dst)
        g2p_entries["en"] = {"path": f"g2p/{dst.name}", "bytes": size, "sha256": digest}
        print(f"Compiled English CMUdict: {dst} ({size:,} bytes)")

    if args.manifest and args.manifest.exists() and g2p_entries:
        m = json.loads(args.manifest.read_text(encoding="utf-8"))
        m.setdefault("g2p", {}).update(g2p_entries)
        args.manifest.write_text(json.dumps(m, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
