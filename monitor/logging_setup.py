"""Shared logging configuration for the job monitor."""

import os
import sys
import logging
from logging.handlers import RotatingFileHandler


def setup_logging(base_dir: str, logger_name: str = "job_monitor") -> logging.Logger:
    """Configure root logging (file + stdout) and return a named logger."""
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(message)s",
        handlers=[
            RotatingFileHandler(os.path.join(base_dir, "job_fetcher.log"), maxBytes=2_000_000, backupCount=3, encoding="utf-8"),
            logging.StreamHandler(sys.stdout),
        ],
    )
    return logging.getLogger(logger_name)