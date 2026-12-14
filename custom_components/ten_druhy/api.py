"""Small async client for the Ten druhý API."""

from __future__ import annotations

from typing import Any

import aiohttp

from .const import TIMEOUT


class TenDruhyError(Exception):
    """Raised when the API answers with an error."""


class TenDruhyAuthError(TenDruhyError):
    """Raised when the API key is wrong."""


class TenDruhyClient:
    """Talks to a Ten druhý server."""

    def __init__(self, session: aiohttp.ClientSession, url: str, api_key: str) -> None:
        self._session = session
        self._url = url.rstrip("/")
        self._key = api_key

    async def _request(self, method: str, path: str, body: dict[str, Any] | None = None) -> Any:
        try:
            async with self._session.request(
                method,
                f"{self._url}{path}",
                json=body,
                headers={"Authorization": f"Bearer {self._key}"},
                timeout=aiohttp.ClientTimeout(total=TIMEOUT),
            ) as resp:
                if resp.status == 401:
                    raise TenDruhyAuthError("invalid API key")
                data = await resp.json(content_type=None)
                if resp.status >= 400:
                    raise TenDruhyError(data.get("error") if isinstance(data, dict) else str(resp.status))
                return data
        except aiohttp.ClientError as err:
            raise TenDruhyError(str(err)) from err

    async def health(self) -> dict[str, Any]:
        return await self._request("GET", "/health")

    async def check_key(self) -> None:
        """A key is valid when an unknown turn gives 404, not 401."""
        try:
            await self._request("GET", "/v1/turns/0")
        except TenDruhyAuthError:
            raise
        except TenDruhyError:
            return

    async def turn(self, body: dict[str, Any]) -> dict[str, Any]:
        return await self._request("POST", "/v1/turn", body)

    async def notify(self, body: dict[str, Any]) -> dict[str, Any]:
        return await self._request("POST", "/v1/notifications", body)

    async def announce(self, body: dict[str, Any]) -> dict[str, Any]:
        return await self._request("POST", "/v1/announce", body)
