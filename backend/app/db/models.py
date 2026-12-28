"""Load all mapped tables for Alembic and schema checks."""

from app.modules.auth.models import RefreshToken, Session
from app.db import checkpoints  # Register migration 0007 metadata.
from app.modules.devices.models import Device
from app.modules.identities.models import Challenge, DeviceIdentity
from app.modules.users.models import User

__all__ = ["User", "Device", "Session", "RefreshToken", "Challenge", "DeviceIdentity"]
