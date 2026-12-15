"""Private object storage over the S3 API (SeaweedFS locally, any S3 in deployment).

boto3 is synchronous, so calls run in a worker thread.
"""

import asyncio
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path
from typing import Any, Protocol

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from app.core.config import get_settings


class ObjectStore(Protocol):
    async def put(self, key: str, data: bytes, content_type: str) -> None: ...
    async def get(self, key: str) -> bytes: ...
    async def delete(self, key: str) -> None: ...
    async def listing(self, prefix: str) -> list[tuple[str, datetime]]:
        """Keys under a prefix, with when each was last written."""
        ...

    # Big files (videos) go to and from disk in pieces, never whole in memory.
    async def put_file(self, key: str, path: str, content_type: str) -> None: ...
    async def download(self, key: str, path: str) -> None: ...
    async def size(self, key: str) -> int: ...
    async def get_range(self, key: str, start: int, end: int) -> bytes:
        """Bytes start..end (inclusive), for video players that jump around."""
        ...


class S3Store:
    def __init__(self) -> None:
        s = get_settings()
        self.bucket = s.s3_bucket
        self._client: Any = boto3.client(
            "s3",
            endpoint_url=s.s3_endpoint_url,
            aws_access_key_id=s.s3_access_key,
            aws_secret_access_key=s.s3_secret_key,
            region_name=s.s3_region,
            config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
        )
        self._bucket_ready = False

    def _ensure_bucket(self) -> None:
        if self._bucket_ready:
            return
        try:
            self._client.head_bucket(Bucket=self.bucket)
        except ClientError:
            self._client.create_bucket(Bucket=self.bucket)
        self._bucket_ready = True

    def _put(self, key: str, data: bytes, content_type: str) -> None:
        self._ensure_bucket()
        self._client.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType=content_type)

    def _get(self, key: str) -> bytes:
        obj = self._client.get_object(Bucket=self.bucket, Key=key)
        return bytes(obj["Body"].read())

    def _delete(self, key: str) -> None:
        self._client.delete_object(Bucket=self.bucket, Key=key)

    def _listing(self, prefix: str) -> list[tuple[str, datetime]]:
        self._ensure_bucket()
        out: list[tuple[str, datetime]] = []
        for page in self._client.get_paginator("list_objects_v2").paginate(
            Bucket=self.bucket, Prefix=prefix
        ):
            out += [(o["Key"], o["LastModified"]) for o in page.get("Contents", [])]
        return out

    def _put_file(self, key: str, path: str, content_type: str) -> None:
        self._ensure_bucket()
        self._client.upload_file(path, self.bucket, key, ExtraArgs={"ContentType": content_type})

    def _download(self, key: str, path: str) -> None:
        self._client.download_file(self.bucket, key, path)

    def _size(self, key: str) -> int:
        return int(self._client.head_object(Bucket=self.bucket, Key=key)["ContentLength"])

    def _get_range(self, key: str, start: int, end: int) -> bytes:
        obj = self._client.get_object(Bucket=self.bucket, Key=key, Range=f"bytes={start}-{end}")
        return bytes(obj["Body"].read())

    async def put(self, key: str, data: bytes, content_type: str) -> None:
        await asyncio.to_thread(self._put, key, data, content_type)

    async def get(self, key: str) -> bytes:
        return await asyncio.to_thread(self._get, key)

    async def delete(self, key: str) -> None:
        await asyncio.to_thread(self._delete, key)

    async def listing(self, prefix: str) -> list[tuple[str, datetime]]:
        return await asyncio.to_thread(self._listing, prefix)

    async def put_file(self, key: str, path: str, content_type: str) -> None:
        await asyncio.to_thread(self._put_file, key, path, content_type)

    async def download(self, key: str, path: str) -> None:
        await asyncio.to_thread(self._download, key, path)

    async def size(self, key: str) -> int:
        return await asyncio.to_thread(self._size, key)

    async def get_range(self, key: str, start: int, end: int) -> bytes:
        return await asyncio.to_thread(self._get_range, key, start, end)


class MemoryStore:
    """In-process store for tests."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.written: dict[str, datetime] = {}

    async def put(self, key: str, data: bytes, content_type: str) -> None:
        self.objects[key] = data
        self.written[key] = datetime.now(UTC)

    async def get(self, key: str) -> bytes:
        return self.objects[key]

    async def delete(self, key: str) -> None:
        self.objects.pop(key, None)
        self.written.pop(key, None)

    async def listing(self, prefix: str) -> list[tuple[str, datetime]]:
        return [(k, self.written[k]) for k in self.objects if k.startswith(prefix)]

    async def put_file(self, key: str, path: str, content_type: str) -> None:
        await self.put(key, await asyncio.to_thread(Path(path).read_bytes), content_type)

    async def download(self, key: str, path: str) -> None:
        await asyncio.to_thread(Path(path).write_bytes, self.objects[key])

    async def size(self, key: str) -> int:
        return len(self.objects[key])

    async def get_range(self, key: str, start: int, end: int) -> bytes:
        return self.objects[key][start : end + 1]


_override: ObjectStore | None = None


def set_store(store: ObjectStore | None) -> None:
    """Swap the store (tests)."""
    global _override
    _override = store


@lru_cache
def _default_store() -> S3Store:
    return S3Store()


def get_store() -> ObjectStore:
    return _override or _default_store()
