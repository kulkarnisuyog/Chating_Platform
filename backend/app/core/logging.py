import json
import logging
import sys
import traceback
from datetime import datetime, timezone
from pathlib import Path

log = logging.getLogger("relay")
EVENTS = {"startup", "shutdown", "request", "postgres_failed", "redis_failed",
          "migration_failed", "startup_failed", "shutdown_failed"}


class SafeFormatter(logging.Formatter):
    """Only emit application events and structural traceback information."""

    def __init__(self, production):
        super().__init__()
        self.production = production

    def format(self, record):
        event = "runtime"
        if record.name == "relay" and isinstance(record.msg, str) and record.msg in EVENTS:
            event = record.msg
        data = dict(time=datetime.now(timezone.utc).isoformat(),
                    level=record.levelname, event=event)
        if event == "request":
            for key in ("request_id", "method", "path", "status", "duration_ms"):
                data[key] = getattr(record, key, None)
        if record.exc_info:
            kind, _, tb = record.exc_info
            data["error"] = kind.__name__
            data["stack"] = [
                f"{Path(frame.f_code.co_filename).name}:{line} in {frame.f_code.co_name}"
                for frame, line in traceback.walk_tb(tb)
            ]
        if self.production:
            return json.dumps(data)
        return " ".join(f"{key}={value}" for key, value in data.items())


def configure(settings):
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(SafeFormatter(settings.app_env == "production"))
    logging.basicConfig(level=settings.log_level, handlers=[handler], force=True)
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        logger = logging.getLogger(name)
        logger.handlers.clear()
        logger.propagate = True
    logging.getLogger("uvicorn.access").disabled = True
