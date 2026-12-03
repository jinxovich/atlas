from collections.abc import Callable
from time import monotonic

from pydantic import BaseModel


def milliseconds_since(start: float) -> int:
    return round((monotonic() - start) * 1000)


class TokenUsage(BaseModel):
    input_tokens: int
    output_tokens: int
    total_tokens: int


class ToolUsage(BaseModel):
    name: str
    elapsed_ms: int | None = None


class ReplyMetrics(BaseModel):
    elapsed_ms: int
    tokens: TokenUsage | None
    partial_tokens: bool
    tools: list[ToolUsage]


class AnswerMetrics:
    def __init__(self, stream_updates: bool) -> None:
        self.stream_updates = stream_updates
        self.started = monotonic()
        self.tokens: TokenUsage | None = None
        self.partial_tokens = False
        self.tools: list[ToolUsage] = []

    def add_usage(self, usage: TokenUsage | None) -> None:
        if usage is None:
            self.partial_tokens = True
        elif self.tokens is None:
            self.tokens = usage
        else:
            self.tokens = TokenUsage(
                input_tokens=self.tokens.input_tokens + usage.input_tokens,
                output_tokens=self.tokens.output_tokens + usage.output_tokens,
                total_tokens=self.tokens.total_tokens + usage.total_tokens,
            )

    def begin_tool(self, name: str) -> Callable[[], None]:
        tool = ToolUsage(name=name)
        start = monotonic()
        self.tools.append(tool)

        def finish() -> None:
            if tool.elapsed_ms is None:
                tool.elapsed_ms = milliseconds_since(start)

        return finish

    def snapshot(self) -> ReplyMetrics:
        return ReplyMetrics(
            elapsed_ms=milliseconds_since(self.started),
            tokens=self.tokens,
            partial_tokens=self.partial_tokens,
            tools=self.tools,
        )
