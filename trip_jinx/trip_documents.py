from datetime import UTC, datetime, timedelta
from typing import Annotated
from urllib.parse import quote
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import delete, func, select

from .auth import CurrentAccount
from .db import Db
from .models import Trip, TripDocument, TripDocumentPart
from .trip_workspace import (
    DocumentInfo,
    access_trip,
    item_index,
    ready_documents,
    trip_items,
)

router = APIRouter(prefix="/api/trips")
CHUNK_SIZE = 24 * 1024  # The existing reverse proxy accepts requests up to 32 KiB.
MAX_PDF_SIZE = 5 * 1024 * 1024
MAX_TRIP_FILES = 24


class UploadRequest(BaseModel):
    item_id: UUID
    name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)
    ]
    size: Annotated[int, Field(ge=8, le=MAX_PDF_SIZE)]


class UploadInfo(BaseModel):
    id: str
    chunk_size: int


def document_for_trip(db: Db, trip: Trip, file_id: UUID) -> TripDocument:
    document = db.get(TripDocument, str(file_id))
    if not document or (document.owner_id, document.trip_id) != (
        trip.account_id,
        trip.id,
    ):
        raise HTTPException(404, "Файл не найден.")
    return document


@router.post("/{trip_id}/documents", response_model=UploadInfo, status_code=201)
def begin_upload(
    trip_id: UUID, payload: UploadRequest, db: Db, account: CurrentAccount
):
    trip = access_trip(db, account.id, trip_id, write=True).trip
    item_index(trip_items(db, trip), payload.item_id)
    if not payload.name.lower().endswith(".pdf") or any(
        ord(char) < 32 for char in payload.name
    ):
        raise HTTPException(422, "Выбери документ PDF.")
    now = datetime.now(UTC)
    scope = (TripDocument.owner_id == trip.account_id, TripDocument.trip_id == trip.id)
    db.execute(
        delete(TripDocument).where(
            *scope,
            ~TripDocument.ready,
            or_expired_or_owned(now, account.id, payload.item_id),
        )
    )
    count = db.scalar(select(func.count()).select_from(TripDocument).where(*scope))
    replacing = db.scalar(
        ready_documents(db, trip).where(TripDocument.item_id == str(payload.item_id))
    )
    if count >= MAX_TRIP_FILES + int(replacing is not None):
        raise HTTPException(422, f"В поездке можно хранить до {MAX_TRIP_FILES} PDF.")
    document = TripDocument(
        id=str(uuid4()),
        owner_id=trip.account_id,
        trip_id=trip.id,
        item_id=str(payload.item_id),
        uploader_id=account.id,
        name=payload.name,
        size=payload.size,
        created_at=now,
    )
    db.add(document)
    db.commit()
    return UploadInfo(id=document.id, chunk_size=CHUNK_SIZE)


def or_expired_or_owned(now: datetime, account_id: int, item_id: UUID):
    return (TripDocument.created_at < now - timedelta(days=1)) | (
        (TripDocument.uploader_id == account_id)
        & (TripDocument.item_id == str(item_id))
    )


async def upload_bytes(request: Request) -> bytes:
    payload = bytearray()
    async for chunk in request.stream():
        if len(payload) + len(chunk) > CHUNK_SIZE:
            raise HTTPException(413, "Слишком большая часть файла.")
        payload.extend(chunk)
    return bytes(payload)


@router.put("/{trip_id}/documents/{file_id}/parts/{index}", status_code=204)
def upload_part(
    trip_id: UUID,
    file_id: UUID,
    index: int,
    db: Db,
    account: CurrentAccount,
    payload: Annotated[bytes, Depends(upload_bytes)],
):
    trip = access_trip(db, account.id, trip_id, write=True).trip
    document = document_for_trip(db, trip, file_id)
    if document.uploader_id != account.id or document.ready:
        raise HTTPException(404, "Загрузка не найдена.")
    if (
        index < 0
        or index * CHUNK_SIZE >= document.size
        or len(payload) != min(CHUNK_SIZE, document.size - index * CHUNK_SIZE)
    ):
        raise HTTPException(422, "Некорректная часть файла.")
    if index == 0 and not payload.startswith(b"%PDF-"):
        raise HTTPException(422, "У файла нет заголовка PDF.")
    previous = db.get(TripDocumentPart, (document.id, index))
    if previous is None:
        db.add(TripDocumentPart(document_id=document.id, index=index, content=payload))
    elif previous.content != payload:
        raise HTTPException(409, "Часть файла уже загружена с другим содержимым.")
    db.commit()
    return Response(status_code=204)


@router.put("/{trip_id}/documents/{file_id}", response_model=DocumentInfo)
def finish_upload(trip_id: UUID, file_id: UUID, db: Db, account: CurrentAccount):
    trip = access_trip(db, account.id, trip_id, write=True).trip
    document = document_for_trip(db, trip, file_id)
    if document.uploader_id != account.id:
        raise HTTPException(404, "Загрузка не найдена.")
    if document.ready:
        return document
    item_index(trip_items(db, trip), UUID(document.item_id))
    stored = db.scalar(
        select(func.count())
        .select_from(TripDocumentPart)
        .where(TripDocumentPart.document_id == document.id)
    )
    if stored != (document.size + CHUNK_SIZE - 1) // CHUNK_SIZE:
        raise HTTPException(409, "Файл загружен не полностью.")
    db.execute(
        delete(TripDocument).where(
            TripDocument.owner_id == trip.account_id,
            TripDocument.trip_id == trip.id,
            TripDocument.item_id == document.item_id,
            TripDocument.ready,
        )
    )
    document.ready = True
    db.commit()
    return document


@router.get("/{trip_id}/documents/{file_id}")
def get_document(trip_id: UUID, file_id: UUID, db: Db, account: CurrentAccount):
    trip = access_trip(db, account.id, trip_id).trip
    document = document_for_trip(db, trip, file_id)
    if not document.ready:
        raise HTTPException(404, "Файл не найден.")
    content = b"".join(
        db.scalars(
            select(TripDocumentPart.content)
            .where(TripDocumentPart.document_id == document.id)
            .order_by(TripDocumentPart.index)
        )
    )
    return Response(
        content,
        media_type="application/pdf",
        headers={
            "Content-Disposition": "attachment; filename*=UTF-8''"
            + quote(document.name, safe="")
        },
    )


@router.delete("/{trip_id}/documents/{file_id}", status_code=204)
def remove_document(trip_id: UUID, file_id: UUID, db: Db, account: CurrentAccount):
    trip = access_trip(db, account.id, trip_id, write=True).trip
    document = document_for_trip(db, trip, file_id)
    if not document.ready and document.uploader_id != account.id:
        raise HTTPException(404, "Загрузка не найдена.")
    db.delete(document)
    db.commit()
    return Response(status_code=204)
