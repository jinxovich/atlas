"""Resolve itinerary photos from Wikipedia and Wikimedia Commons."""

import json
import re
from datetime import date
from functools import lru_cache
from html.parser import HTMLParser
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

from pydantic import BaseModel

USER_AGENT = "TripJinx/0.1 (https://atlas.jinxovich.dev/)"
RASTER_IMAGES = {"image/jpeg", "image/png", "image/webp"}


class PlacePhoto(BaseModel):
    thumbnail_url: str
    source_url: str
    artist: str | None
    license: str
    license_url: str | None


class MetadataText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts: list[str] = []

    def handle_data(self, data: str):
        self.parts.append(data)


def wiki_payload(host: str, action: str = "query", **parameters) -> dict:
    query = urlencode(
        {"action": action, "format": "json", "formatversion": 2, **parameters}
    )
    request = Request(
        f"https://{host}/w/api.php?{query}",
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
    )
    with urlopen(request, timeout=5) as response:
        return json.load(response)


def wiki_pages(host: str, **parameters) -> list[dict]:
    return wiki_payload(host, **parameters).get("query", {}).get("pages", [])


def linked_url(value: str, *hosts: str) -> str | None:
    try:
        parts = urlsplit(value)
        if (
            parts.scheme == "https"
            and parts.hostname
            and (not hosts or parts.hostname in hosts)
            and parts.username is None
            and parts.password is None
        ):
            return value
    except ValueError:
        pass
    return None


def metadata_text(metadata: dict, key: str) -> str:
    raw = metadata.get(key, {}).get("value", "")
    if not isinstance(raw, str):
        return ""
    parser = MetadataText()
    parser.feed(raw)
    return " ".join(" ".join(parser.parts).split())


def commons_photo(file_name: str) -> PlacePhoto | None:
    if file_name.lower().endswith(".svg"):
        return None
    files = wiki_pages(
        "commons.wikimedia.org",
        titles="File:" + file_name,
        redirects=1,
        prop="imageinfo",
        iiprop="url|mime|extmetadata",
        iiurlwidth=500,
        iiextmetadatafilter="Artist|LicenseShortName|LicenseUrl|Attribution|AttributionRequired",
        iiextmetadatalanguage="en",
    )
    images = files[0].get("imageinfo", []) if files else []
    if not images or images[0].get("mime") not in RASTER_IMAGES:
        return None
    image = images[0]
    thumbnail = linked_url(
        image.get("thumburl", ""), "upload.wikimedia.org", "thumb.wikimedia.org"
    )
    source = linked_url(image.get("descriptionurl", ""), "commons.wikimedia.org")
    metadata = image.get("extmetadata", {})
    license_name = metadata_text(metadata, "LicenseShortName")
    artist = metadata_text(metadata, "Attribution") or metadata_text(metadata, "Artist")
    if not (thumbnail and source and license_name):
        return None
    if not artist and metadata_text(metadata, "AttributionRequired").lower() == "true":
        return None
    return PlacePhoto(
        thumbnail_url=thumbnail,
        source_url=source,
        artist=artist or None,
        license=license_name,
        license_url=linked_url(metadata_text(metadata, "LicenseUrl")),
    )


@lru_cache(maxsize=384)
def article_photo(title: str, _day: date) -> PlacePhoto | None:
    primary = "ru" if re.search(r"[А-Яа-яЁё]", title) else "en"
    pages = wiki_pages(
        f"{primary}.wikipedia.org",
        titles=title,
        redirects=1,
        prop="pageimages|pageprops",
        ppprop="disambiguation|wikibase_item",
        piprop="name",
        pilicense="free",
    )
    if not pages:
        return None
    props = pages[0].get("pageprops", {})
    if "disambiguation" in props:
        return None

    file_name = pages[0].get("pageimage")
    if file_name and (photo := commons_photo(file_name)):
        return photo

    entity = props.get("wikibase_item", "")
    if not re.fullmatch(r"Q\d+", entity):
        return None
    claims = (
        wiki_payload(
            "www.wikidata.org", action="wbgetclaims", entity=entity, property="P18"
        )
        .get("claims", {})
        .get("P18", [])
    )
    preferred_first = sorted(claims, key=lambda claim: claim.get("rank") != "preferred")
    for claim in preferred_first[:3]:
        file_name = claim.get("mainsnak", {}).get("datavalue", {}).get("value")
        if (
            claim.get("rank") != "deprecated"
            and isinstance(file_name, str)
            and (photo := commons_photo(file_name))
        ):
            return photo
    return None


def find_photo(title: str) -> PlacePhoto | None:
    title = title.strip()
    if not title or "|" in title:
        return None
    try:
        return article_photo(title, date.today())
    except (OSError, ValueError):
        return None
