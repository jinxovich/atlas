import argparse
import csv
import gzip
import io
import json
import re
import shutil
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen
from zipfile import ZipFile

import shapefile
from shapely import make_valid, set_precision
from shapely.geometry import MultiPolygon, Point, mapping, shape
from shapely.strtree import STRtree

from trip_jinx.journal import normalize

SOURCES = {
    "countries.zip": "https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_admin_0_countries.zip",
    "regions.zip": "https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_admin_1_states_provinces.zip",
    "cities500.zip": "https://download.geonames.org/export/dump/cities500.zip",
    "alternateNamesV2.zip": "https://download.geonames.org/export/dump/alternateNamesV2.zip",
    "airports.csv": "https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv",
}
CITY_POPULATION_MINIMUM = 10_000
CITY_CENTRE_CODES = {"PPLC", "PPLA", "PPLG"}
CITY_SETTLEMENT_CODES = {"PPL", "PPLA2", "PPLA3", "PPLA4", "PPLA5"}
RUNWAY_AIRPORT_TYPES = {"large_airport", "medium_airport", "small_airport"}
CLOSED_AIRPORT_TYPES = {"closed", "closed_airport"}
AIRPORT_TYPES = RUNWAY_AIRPORT_TYPES | CLOSED_AIRPORT_TYPES | {"seaplane_base"}
AIR_BASE_NAME = re.compile(
    r"\b(?:air\s*(?:force\s+)?base|air station|military airfield|"
    r"afb|raf|raaf base|авиабаза|военный аэродром)\b",
    re.IGNORECASE,
)
# GeoNames codes with no corresponding Natural Earth country. Keep these labels
# separate from the catalog links used to look up entry rules.
TERRITORY_COUNTRIES = {
    "BQ": "NL",
    "CC": "AU",
    "CX": "AU",
    "GF": "FR",
    "GP": "FR",
    "MQ": "FR",
    "RE": "FR",
    "SJ": "NO",
    "TK": "NZ",
    "YT": "FR",
}


def download_sources(directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    for filename, url in SOURCES.items():
        target = directory / filename
        if not target.exists():
            print(f"Downloading {filename}", flush=True)
            request = Request(url, headers={"User-Agent": "Trip-Jinx-geography/1.0"})
            pending = target.with_suffix(target.suffix + ".part")
            try:
                with (
                    urlopen(request, timeout=60) as source,
                    pending.open("wb") as destination,
                ):
                    shutil.copyfileobj(source, destination)
                pending.replace(target)
            finally:
                pending.unlink(missing_ok=True)


def text_value(value) -> str:
    if value is None or str(value).strip() in ("", "-99", "-99.0"):
        return ""
    return str(value).strip()


def first_value(row: dict, *keys: str) -> str:
    for key in keys:
        value = text_value(row.get(key))
        if value:
            return value
    return ""


def place(
    identifier,
    kind,
    name,
    latitude,
    longitude,
    *,
    local="",
    code="",
    country=None,
    territory_country_name=None,
    region=None,
    aliases=(),
    importance=0,
    scheduled_iata=None,
    atlas_listed=True,
):
    terms = dict.fromkeys(
        normalize(str(term)) for term in (name, local, code, *aliases) if term
    )
    return {
        "id": identifier,
        "kind": kind,
        "name": name[:250],
        "name_local": local[:250] if local and local != name else None,
        "search_text": " ".join(terms)[:3000] + " ",
        "country_id": country,
        "territory_country_name": territory_country_name,
        "region_id": region,
        "latitude": round(float(latitude), 5),
        "longitude": round(float(longitude), 5),
        "code": code[:24] or None,
        "scheduled_iata": scheduled_iata,
        "importance": importance,
        "atlas_listed": atlas_listed,
    }


def areas(path: Path, tolerance: float):
    with shapefile.Reader(str(path), encoding="utf-8") as reader:
        for record in reader.iterShapeRecords():
            geometry = shape(record.shape.__geo_interface__)
            if not geometry.is_valid:
                geometry = make_valid(geometry)
            if geometry.geom_type == "GeometryCollection":
                polygons = [
                    polygon
                    for part in geometry.geoms
                    for polygon in (
                        part.geoms if part.geom_type == "MultiPolygon" else (part,)
                    )
                    if polygon.geom_type == "Polygon"
                ]
                geometry = MultiPolygon(polygons)
            if (
                geometry.geom_type not in ("Polygon", "MultiPolygon")
                or geometry.is_empty
            ):
                continue
            geometry = set_precision(geometry.simplify(tolerance), 0.0001)
            if not geometry.is_empty:
                yield (
                    {
                        key.lower(): value
                        for key, value in record.record.as_dict().items()
                    },
                    geometry,
                )


def feature(item: dict, geometry, continent=""):
    return {
        "type": "Feature",
        "id": item["id"],
        "geometry": mapping(geometry),
        "properties": {
            "place_id": item["id"],
            "name": item["name_local"] or item["name"],
            "continent": continent,
            "country_id": item["country_id"],
        },
    }


def russian_names(path: Path) -> tuple[dict[str, str], dict[str, str]]:
    names: dict[str, tuple[bool, bool, str]] = {}
    airport_ids: dict[str, str | None] = {}
    with ZipFile(path) as archive, archive.open("alternateNamesV2.txt") as source:
        for line in source:
            record = line.split(b"\t", 3)
            if len(record) != 4 or record[2] not in (b"ru", b"icao"):
                continue
            _, raw_id, language, details = record
            fields = details.decode("utf-8").rstrip("\r\n").split("\t")
            if len(fields) != 7:
                continue
            name, preferred, short, colloquial, historic, _, end = fields
            if not name or colloquial == "1" or historic == "1" or end:
                continue
            identifier = raw_id.decode("ascii")
            if language == b"ru":
                candidate = (preferred == "1", short == "1", name)
                current = names.get(identifier)
                if current is None or candidate[:2] > current[:2]:
                    names[identifier] = candidate
            else:
                code = name.upper()
                # Ambiguous ICAO codes cannot reliably identify an airport.
                if airport_ids.setdefault(code, identifier) != identifier:
                    airport_ids[code] = None

    by_id = {identifier: name for identifier, (_, _, name) in names.items()}
    by_icao = {
        code: by_id[identifier]
        for code, identifier in airport_ids.items()
        if identifier is not None and identifier in by_id
    }
    return by_id, by_icao


def city_rows(
    path, countries, regions, region_tree, admin_codes, local_names, country_names
):
    with ZipFile(path) as archive, archive.open("cities500.txt") as source:
        for line in io.TextIOWrapper(source, encoding="utf-8"):
            row = line.rstrip("\r\n").split("\t")
            if len(row) < 19:
                continue
            identifier, name, ascii_name, alternative_names = row[:4]
            feature_code = row[7]
            population = int(row[14] or 0)
            atlas_listed = feature_code in CITY_CENTRE_CODES or (
                feature_code in CITY_SETTLEMENT_CODES
                and population >= CITY_POPULATION_MINIMUM
            )
            country_code = row[8]
            country = countries.get(country_code)
            territory_country_name = (
                country_names.get(TERRITORY_COUNTRIES.get(country_code, ""))
                if country is None
                else None
            )
            point = Point(float(row[5]), float(row[4]))
            region = None
            if country:
                for index in region_tree.query(point, predicate="intersects"):
                    candidate = regions[int(index)]
                    if candidate["country_id"] == country:
                        region = candidate["id"]
                        break
                region = region or admin_codes.get(f"{country_code}.{row[10]}")
            aliases = alternative_names.split(",")
            yield place(
                f"city:{identifier}",
                "city",
                name,
                row[4],
                row[5],
                local=local_names.get(identifier, ""),
                country=country,
                territory_country_name=territory_country_name,
                region=region,
                aliases=(ascii_name, *aliases),
                importance=population + 1,
                atlas_listed=atlas_listed,
            )


def civilian_airport_name(name: str) -> str:
    return "/".join(
        part for part in name.split("/") if not AIR_BASE_NAME.search(part)
    ).strip()


def airport_rows(path, countries, airport_regions, local_names):
    rankings = {"large_airport": 250000, "medium_airport": 12000, "small_airport": 600}
    with path.open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source):
            airport_type = row["type"]
            if (
                airport_type not in AIRPORT_TYPES
                or not row["latitude_deg"]
                or not row["longitude_deg"]
            ):
                continue
            scheduled = row["scheduled_service"] == "yes"
            name = row["name"]
            local = local_names.get(row.get("icao_code", row["gps_code"]).upper(), "")
            civilian_name = (
                civilian_airport_name(name)
                if scheduled and airport_type in RUNWAY_AIRPORT_TYPES
                else ""
            )
            yield place(
                f"airport:{row['id']}",
                "airport",
                civilian_name or name,
                row["latitude_deg"],
                row["longitude_deg"],
                local=civilian_airport_name(local) if civilian_name else local,
                code=row["iata_code"] or row["ident"],
                country=countries.get(row["iso_country"]),
                region=airport_regions.get(row["iso_region"]),
                aliases=(
                    row["municipality"],
                    row["ident"],
                    row["gps_code"],
                    row["local_code"],
                    row["keywords"],
                ),
                importance=rankings.get(airport_type, 1),
                atlas_listed=bool(civilian_name),
                scheduled_iata=(
                    row["iata_code"]
                    if scheduled
                    and airport_type not in CLOSED_AIRPORT_TYPES
                    and len(row["iata_code"]) == 3
                    and row["iata_code"].isascii()
                    and row["iata_code"].isalpha()
                    else None
                ),
            )


def build(directory: Path, output: Path) -> None:
    output.mkdir(parents=True, exist_ok=True)
    local_names, airport_names = russian_names(directory / "alternateNamesV2.zip")
    countries: dict[str, str] = {}
    by_iso: dict[str, str] = {}
    country_names: dict[str, str] = {}
    by_airport_region: dict[str, str] = {}
    by_geonames_region: dict[str, str] = {}
    regions, region_geometries = [], []
    country_features, region_features = [], []
    counts: Counter[str] = Counter()

    with gzip.open(output / "places.jsonl.gz", "wt", encoding="utf-8") as data:

        def save(item):
            data.write(
                json.dumps(item, ensure_ascii=False, separators=(",", ":")) + "\n"
            )
            counts[item["kind"]] += 1

        for row, geometry in areas(directory / "countries.zip", 0.09):
            admin = first_value(row, "adm0_a3", "gu_a3")
            name = first_value(row, "name_en", "name_long", "name")
            if not admin or not name or admin in countries:
                continue
            iso = first_value(row, "iso_a2_eh", "iso_a2")
            center = geometry.representative_point()
            item = place(
                f"country:{admin}",
                "country",
                name,
                center.y,
                center.x,
                local=first_value(row, "name_ru"),
                code=iso or admin,
                aliases=(
                    admin,
                    first_value(row, "name", "formal_en"),
                    first_value(row, "name_long"),
                ),
                importance=2_000_000_000 + int(row.get("pop_est") or 0),
            )
            countries[admin] = item["id"]
            # Several territories share the ISO code of the country that administers them.
            if iso and (
                iso not in by_iso or admin == first_value(row, "iso_a3_eh", "iso_a3")
            ):
                by_iso[iso] = item["id"]
                country_names[iso] = item["name_local"] or item["name"]
            save(item)
            country_features.append(
                feature(item, geometry, first_value(row, "continent"))
            )

        seen_regions = set()
        for row, geometry in areas(directory / "regions.zip", 0.025):
            code = first_value(row, "adm1_code")
            country = countries.get(first_value(row, "adm0_a3"))
            name = first_value(row, "name_en", "name", "gn_name")
            if not code or not name or not country or code in seen_regions:
                continue
            iso_code = first_value(row, "iso_3166_2")
            gn_code = first_value(row, "gn_a1_code")
            center = geometry.representative_point()
            item = place(
                f"region:{code}",
                "region",
                name,
                center.y,
                center.x,
                local=first_value(row, "name_ru")
                or local_names.get(first_value(row, "gn_id"), ""),
                country=country,
                code=iso_code or code,
                aliases=(
                    first_value(row, "name"),
                    first_value(row, "name_alt"),
                    first_value(row, "geonunit"),
                ),
                importance=600000 + max(0, 10 - int(row.get("scalerank") or 0)) * 100,
            )
            seen_regions.add(code)
            regions.append(item)
            region_geometries.append(geometry)
            if iso_code:
                by_airport_region[iso_code] = item["id"]
            if gn_code:
                by_geonames_region[gn_code] = item["id"]
            save(item)
            region_features.append(feature(item, geometry))

        tree = STRtree(region_geometries)
        for item in city_rows(
            directory / "cities500.zip",
            by_iso,
            regions,
            tree,
            by_geonames_region,
            local_names,
            country_names,
        ):
            save(item)
        for item in airport_rows(
            directory / "airports.csv", by_iso, by_airport_region, airport_names
        ):
            save(item)

    for name, features in (
        ("countries", country_features),
        ("regions", region_features),
    ):
        payload = {"type": "FeatureCollection", "features": features}
        (output / f"{name}.geojson").write_text(
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
    (output / "catalog.json").write_text(json.dumps(counts), encoding="utf-8")
    print(dict(counts))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=Path("data/geography"))
    parser.add_argument("--sources", type=Path)
    arguments = parser.parse_args()
    if arguments.sources is not None:
        download_sources(arguments.sources)
        build(arguments.sources, arguments.output)
    else:
        with TemporaryDirectory(prefix="tj-source-") as temporary:
            directory = Path(temporary)
            download_sources(directory)
            build(directory, arguments.output)


if __name__ == "__main__":
    main()
