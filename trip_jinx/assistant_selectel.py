from collections.abc import AsyncIterator
from dataclasses import dataclass, field

from openai import AsyncOpenAI
from openai.types import CompletionUsage
from openai.types.chat import ChatCompletion

from .assistant_metrics import TokenUsage

SELECTEL_BASE_URL = "https://api.selectel.ru/aig/v1"


@dataclass
class ToolCall:
    id: str = ""
    name: str = ""
    arguments: str = ""

    def model_input(self) -> dict:
        return {
            "id": self.id,
            "type": "function",
            "function": {"name": self.name, "arguments": self.arguments},
        }


@dataclass
class ChatRound:
    calls: dict[int, ToolCall] = field(default_factory=dict)
    text: list[str] = field(default_factory=list)
    finish_reason: str | None = None
    usage: CompletionUsage | None = None

    async def stream(
        self, client: AsyncOpenAI, model: str, messages: list, schemas: list[dict]
    ) -> AsyncIterator[str]:
        tool_options = {"tools": schemas} if schemas else {}
        stream = await client.chat.completions.create(
            model=model,
            messages=messages,
            max_tokens=4600,
            stream=True,
            stream_options={"include_usage": True},
            extra_body={"reasoning_effort": "off"},
            **tool_options,
        )
        async with stream:
            async for chunk in stream:
                if chunk.usage is not None:
                    self.usage = chunk.usage
                if not chunk.choices:
                    continue
                choice = chunk.choices[0]
                if choice.finish_reason:
                    self.finish_reason = choice.finish_reason
                if choice.delta is None:
                    continue
                if choice.delta.content:
                    self.text.append(choice.delta.content)
                    yield choice.delta.content
                for part in choice.delta.tool_calls or ():
                    call = self.calls.setdefault(part.index, ToolCall())
                    if part.id:
                        call.id = part.id
                    if part.function:
                        call.name += part.function.name or ""
                        call.arguments += part.function.arguments or ""


def chat_tokens(usage: CompletionUsage | None) -> TokenUsage | None:
    if usage is None:
        return None
    return TokenUsage(
        input_tokens=usage.prompt_tokens,
        output_tokens=usage.completion_tokens,
        total_tokens=usage.total_tokens,
    )


async def web_search(client: AsyncOpenAI, model: str, query: str) -> ChatCompletion:
    return await client.chat.completions.create(
        model=model,
        messages=[
            {
                "role": "system",
                "content": (
                    "Проверь этот запрос по веб-источникам. Предпочитай официальные сайты "
                    "и дай короткий ответ с цитатами из поиска. Укажи, какие сведения "
                    "нужно дополнительно подтвердить."
                ),
            },
            {"role": "user", "content": query},
        ],
        max_tokens=420,
        extra_body={
            "reasoning_effort": "off",
            "plugins": [{"id": "web", "max_results": 2}],
        },
    )
