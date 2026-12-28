from uuid import UUID

from fastapi import HTTPException

from app.db.models import Device
from app.modules.auth.sessions import Account, utcnow
from app.modules.devices import repository
from app.modules.devices.schemas import DeviceInfo
from app.modules.identities.service import revoke_binding


def describe(account: Account, device: Device) -> DeviceInfo:
    return DeviceInfo(
        id=device.id, device_name=device.device_name, platform=device.platform,
        created_at=device.created_at, last_seen_at=device.last_seen_at,
        current=device.id == account.identity.device_id,
        has_active_session=any(d.id == device.id for _, d in account.active),
    )


async def registered(account: Account) -> list[DeviceInfo]:
    devices = await repository.list_devices(account.repo.db, account.user.id)
    return [describe(account, device) for device in devices]


async def owned(account: Account, device_id: UUID) -> Device:
    device = await repository.owned_device(account.repo.db, account.user.id, device_id)
    if not device:
        raise HTTPException(404, "Device not found")
    return device


async def rename(account: Account, device_id: UUID, name: str) -> DeviceInfo:
    device = await owned(account, device_id)
    device.device_name = name
    await account.repo.save(device)
    return describe(account, device)


async def revoke(account: Account, device_id: UUID):
    device = await owned(account, device_id)
    now = utcnow()
    ids = [session.id for session, d in account.rows if d.id == device.id]
    await account.repo.revoke(ids, "device_revoked", now)
    device.revoked_at = now
    await revoke_binding(account.repo.db, device.id, now)
    await account.repo.save(device)
