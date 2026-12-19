"""Transport-neutral LLM edge; concrete profile adapters belong to the voice part."""
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class Result:
    text: str
    provider: str
    input_tokens: int
    output_tokens: int
    usd: float
    tool: dict | None = None


class LLM(Protocol):
    async def complete(self, role: str, messages: list[dict], *, tools: list[dict],
                       max_tokens: int) -> Result:
        """Return text, optional single tool call, and measured usage; never execute tools."""
        ...
