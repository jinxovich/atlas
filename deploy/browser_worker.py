"""Read the visible text of a public page in a fresh Chromium context."""

import asyncio
import ipaddress
import json
import socket
import sys
from urllib.parse import urlsplit

from playwright.async_api import Error as BrowserError
from playwright.async_api import TimeoutError as BrowserTimeout
from playwright.async_api import async_playwright

PUBLIC_PAGE_ERROR = "Укажи адрес общедоступной страницы HTTP или HTTPS."


def page_address(url: str) -> tuple[str, int]:
    if len(url) > 2048 or any(
        character.isspace() or ord(character) < 32 for character in url
    ):
        raise ValueError(PUBLIC_PAGE_ERROR)
    try:
        parts = urlsplit(url)
        port = (
            parts.port
            if parts.port is not None
            else (443 if parts.scheme == "https" else 80)
        )
    except ValueError:
        raise ValueError(PUBLIC_PAGE_ERROR) from None
    if (
        parts.scheme not in ("http", "https")
        or not parts.hostname
        or parts.username is not None
        or parts.password is not None
        or port not in (80, 443)
    ):
        raise ValueError(PUBLIC_PAGE_ERROR)
    return parts.hostname, port


async def require_public(url: str) -> None:
    host, port = page_address(url)
    addresses = await asyncio.to_thread(
        socket.getaddrinfo, host, port, type=socket.SOCK_STREAM
    )
    if not addresses or any(
        not ipaddress.ip_address(address[4][0].split("%", 1)[0]).is_global
        for address in addresses
    ):
        raise ValueError(PUBLIC_PAGE_ERROR)


async def route_public_reads(route) -> None:
    request = route.request
    if (
        request.method in ("GET", "HEAD")
        and request.url.startswith(("http://", "https://"))
        and request.resource_type
        in ("document", "script", "stylesheet", "xhr", "fetch")
    ):
        await route.continue_()
    else:
        await route.abort()


async def close_websocket(connection) -> None:
    await connection.close()


async def read_page(url: str) -> dict:
    async with asyncio.timeout(19):
        await require_public(url)
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(
                headless=True,
                chromium_sandbox=True,
                timeout=5000,
                args=["--disable-quic"],
            )
            try:
                context = await browser.new_context(
                    accept_downloads=False,
                    service_workers="block",
                )
                await context.route("**/*", route_public_reads)
                await context.route_web_socket("**/*", close_websocket)
                page = await context.new_page()
                response = await page.goto(
                    url, wait_until="domcontentloaded", timeout=11000
                )
                if response is None or response.status >= 400:
                    return {"error": "Сайт не открыл страницу в Chromium."}
                await require_public(page.url)
                body = page.locator("body")
                text = await body.inner_text(timeout=1800)
                if len(text.strip()) < 160:
                    try:
                        await page.wait_for_load_state("networkidle", timeout=1600)
                    except BrowserTimeout:
                        pass
                    text = await body.inner_text(timeout=1800)
                main = page.locator("main, [role='main']").first
                if await main.count():
                    main_text = await main.inner_text(timeout=1000)
                    if len(main_text.strip()) >= 160:
                        text = main_text
                text = "\n".join(
                    line.strip() for line in text.splitlines() if line.strip()
                )
                if not text:
                    return {"error": "Chromium не нашёл читаемого текста на странице."}
                return {
                    "url": page.url,
                    "title": (await page.title())[:220],
                    "text": text[:7500],
                }
            finally:
                await browser.close()


def main():
    try:
        request = json.loads(sys.stdin.buffer.readline(4096))
        if not isinstance(request, dict) or not isinstance(request.get("url"), str):
            raise TypeError(PUBLIC_PAGE_ERROR)
        result = asyncio.run(read_page(request["url"]))
    except (ValueError, TypeError):
        result = {"error": PUBLIC_PAGE_ERROR}
    except (OSError, BrowserError, TimeoutError):
        result = {"error": "Не удалось прочитать страницу в Chromium."}
    sys.stdout.write(json.dumps(result, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
