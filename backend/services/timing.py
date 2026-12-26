"""Elapsed time for asynchronous service calls."""
import logging
from functools import wraps
from time import perf_counter

logger = logging.getLogger("twiggy.services")


def timed(fn):
    @wraps(fn)
    async def wrapper(*args, **kwargs):
        start = perf_counter()
        try:
            return await fn(*args, **kwargs)
        finally:
            logger.info("service=%s duration_ms=%.2f", fn.__name__, (perf_counter() - start) * 1000)
    return wrapper
