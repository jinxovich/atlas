import json
import socket

from pydantic import BaseModel


class PublicPage(BaseModel):
    url: str
    title: str
    text: str


def read_public_page(socket_path: str, url: str) -> dict:
    request = json.dumps({"url": url}).encode() + b"\n"
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
            connection.settimeout(23)
            connection.connect(socket_path)
            connection.sendall(request)
            connection.shutdown(socket.SHUT_WR)
            with connection.makefile("rb") as response:
                result = json.loads(response.readline(48_000))
        if isinstance(result, dict) and isinstance(result.get("error"), str):
            return {"error": result["error"]}
        return PublicPage.model_validate(result).model_dump()
    except (OSError, ValueError):
        return {"error": "Браузер временно недоступен. Попробуй ещё раз."}
