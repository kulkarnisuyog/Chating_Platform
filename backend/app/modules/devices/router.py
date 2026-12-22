from typing import Annotated
from uuid import UUID

from fastapi import APIRouter

from app.modules.auth.dependencies import Current, limited
from app.modules.auth.sessions import Account
from app.modules.devices import service
from app.modules.devices.schemas import DeviceInfo, DeviceRename

router = APIRouter(prefix="/api/v1/devices", tags=["Devices"])


@router.get("")
async def devices(account: Current) -> list[DeviceInfo]:
    return await service.registered(account)


@router.patch("/{device_id}")
async def rename(
    device_id: UUID, changes: DeviceRename, account: Annotated[Account, limited("rename")],
) -> DeviceInfo:
    return await service.rename(account, device_id, changes.device_name)


@router.delete("/{device_id}", status_code=204)
async def revoke(device_id: UUID, account: Current):
    await service.revoke(account, device_id)
