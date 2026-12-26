#!/usr/bin/env python3
"""Writes backend/src/potential/lakeFish.generated.ts: what fish surveys say about each lake.

Usage: python3 -I scripts/build-lake-fish.py <empty folder for the downloads> [--offline]
       npx prettier --write backend/src/potential/lakeFish.generated.ts

Six open Darwin Core archives (NTNU University Museum and NINA, CC BY 4.0 or CC0) that carry NVE's
lake number, so a row belongs to one lake and never to "somewhere near". Kept per lake and species:

  +2019   found            +1996s  found, and the stock was reported as put out by people
  -2019   asked about, and not mentioned                 x1996   the stock was reported as lost
  +1918-2019  found in 1918, and not mentioned in 2019

"Not mentioned" is weak: the 2019 survey counts a fish as absent when no informant spoke of it. It
therefore never cancels a record, and the card never calls it "not there". Only a stock reported as
lost does. Absences from 1918 are left out: a century is long enough for fish to be moved.
"""
import collections, csv, io, os, re, sys, urllib.request, zipfile

csv.field_size_limit(10**9)
SOURCES = {
    "nordic1996": "https://gbif.vm.ntnu.no/archive.do?r=fish_status_survey_of_nordic_lakes",
    "east2019": "https://gbif.vm.ntnu.no/archive.do?r=huitfeldt-kaas_resampling_south-eastern_norway_2019",
    "nina2015": "https://ipt.nina.no/archive.do?r=freshwater_lake_fish_inventory",
    "kaas1918": "https://gbif.vm.ntnu.no/archive.do?r=huitfeldt-kaas_1918",
    "gillnet": "https://gbif.vm.ntnu.no/archive.do?r=freshwater_fish_survey_resurrection_dwca",
    "trondheim2014": "https://gbif.vm.ntnu.no/archive.do?r=trondheim_freswhater_fish_survey",
}
# The ids of FISH_SPECIES in packages/potential/src/species.ts.
SPECIES = {
    "Salmo trutta": "orret",
    "Salvelinus alpinus": "roye",
    "Thymallus thymallus": "harr",
    "Coregonus lavaretus": "sik",
    "Perca fluviatilis": "abbor",
    "Esox lucius": "gjedde",
    "Sander lucioperca": "gjors",
    "Stizostedion lucioperca": "gjors",
    "Lota lota": "lake",
}
# These asked about every fish in the lake, so a species they do not list was not mentioned.
COMPLETE = {"nordic1996"}

folder = sys.argv[1]


def table(source, name):
    path = os.path.join(folder, f"{source}.zip")
    if not os.path.exists(path):
        if "--offline" in sys.argv:
            sys.exit(f"missing {path}")
        request = urllib.request.Request(SOURCES[source], headers={"User-Agent": "atlas-maps"})
        with urllib.request.urlopen(request, timeout=120) as answer, open(path, "wb") as out:
            out.write(answer.read())
    raw = zipfile.ZipFile(path).open(name)
    return list(csv.DictReader(io.TextIOWrapper(raw, "utf8"), delimiter="\t", quoting=csv.QUOTE_NONE))


def lake_number(text):
    found = re.search(r"vatn_?lnr:(\d+)", text or "", re.I)
    return int(found[1]) if found else None


evidence = collections.defaultdict(list)  # (lake, species) -> [(year, sign, stocked)]
for source in SOURCES:
    events = {}
    for event in table(source, "event.txt"):
        if event.get("countryCode", "NO") not in ("NO", ""):
            continue
        lake = lake_number(event["locationID"])
        year = re.search(r"(?:19|20)\d\d(?!.*(?:19|20)\d\d)", event.get("year") or event.get("eventDate") or "")
        if lake and year:
            events[event["id"]] = (lake, 1996 if source == "nordic1996" else int(year[0]))
    seen = collections.defaultdict(set)
    for row in table(source, "occurrence.txt"):
        event = events.get(row["id"])
        species = SPECIES.get(" ".join(row["scientificName"].split()[:2]))
        if not event or not species:
            continue
        lake, year = event
        remarks = row.get("occurrenceRemarks") or ""
        there = row["occurrenceStatus"] != "absent"
        seen[row["id"]].add(species)
        if there:
            stocked = row.get("establishmentMeans") == "introduced" or bool(re.search("stocked|Kultiveres", remarks))
            evidence[lake, species].append((year, "+", stocked))
        elif "lost" in remarks:
            evidence[lake, species].append((year, "x", False))
        elif source != "kaas1918":
            evidence[lake, species].append((year, "-", False))
    if source in COMPLETE:
        for event_id, (lake, year) in events.items():
            for species in set(SPECIES.values()) - seen[event_id]:
                evidence[lake, species].append((year, "-", False))

lakes = collections.defaultdict(list)
counts = collections.Counter()
for (lake, species), rows in sorted(evidence.items()):
    newest = {sign: max((y for y, s, _ in rows if s == sign), default=0) for sign in "+-x"}
    if newest["x"] > newest["+"]:
        sign, entry = "x", f"x{newest['x']}"
    elif newest["+"]:
        sign = "+"
        entry = f"+{newest['+']}{'s' if any(stocked for _, _, stocked in rows) else ''}"
        if newest["-"] > newest["+"]:
            entry += f"-{newest['-']}"
    else:
        sign, entry = "-", f"-{newest['-']}"
    lakes[lake].append(species + entry)
    counts[species, sign] += 1

target = os.path.join(os.path.dirname(__file__), "..", "backend/src/potential/lakeFish.generated.ts")
with open(target, "w", encoding="utf8") as out:
    out.write(
        "// Written by scripts/build-lake-fish.py from open fish surveys (NTNU University Museum and NINA,\n"
        "// CC BY 4.0 and CC0). Do not edit. The notation is explained in the script.\n"
        "export const LAKE_FISH_TABLE = `\n"
    )
    for lake in sorted(lakes):
        out.write(f"{lake} {' '.join(lakes[lake])}\n")
    out.write("`;\n")
print(len(lakes), "lakes", dict(counts))
