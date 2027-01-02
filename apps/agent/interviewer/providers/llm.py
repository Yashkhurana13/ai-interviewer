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


class LLM(Protocol):
    async def complete(self, role: str, messages: list[dict], *, max_tokens: int) -> Result:
        """Return response text and measured usage."""
        ...
