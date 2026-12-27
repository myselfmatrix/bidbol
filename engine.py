"""Bridge between Python and the C code in core/core.c.

The C file is compiled into a shared library the first time it is needed
(.dll on Windows, .so on Linux). Run `python engine.py` to compile it by hand.
"""

import ctypes
import hashlib
import os
import shutil
import subprocess
import sys
from ctypes import POINTER, c_int, c_int32, c_int64, c_size_t
from pathlib import Path

CORE_DIR = Path(__file__).resolve().parent / "core"
SOURCE = CORE_DIR / "core.c"
BUILD_DIR = CORE_DIR / "build"

# These numbers match the enums in core.c.
BID_OK, BID_CLOSED, BID_OWN_ITEM, BID_ALREADY_TOP, BID_TOO_LOW, BID_NOT_STARTED = range(6)
WINNER_NONE, WINNER_TIE = -1, -2


class Bid(ctypes.Structure):
    _fields_ = [("id", c_int64), ("amount", c_int64)]


def build():
    """Compile core.c if this exact version is not compiled yet."""
    # The name contains a hash of the source, so editing core.c gives a new
    # file instead of overwriting a library that is already loaded.
    digest = hashlib.sha256(SOURCE.read_bytes()).hexdigest()[:12]
    suffix = ".dll" if sys.platform == "win32" else ".so"
    library = BUILD_DIR / f"core-{digest}{suffix}"
    if library.exists():
        return library

    compiler = shutil.which(os.environ.get("CC", "gcc")) or shutil.which("cc")
    if compiler is None:
        raise RuntimeError(
            "No C compiler found. Install gcc and make sure `gcc --version` works."
        )

    BUILD_DIR.mkdir(exist_ok=True)
    unfinished = BUILD_DIR / f"{os.getpid()}{suffix}"
    command = [compiler, "-std=c11", "-O2", "-Wall", "-Wextra", "-shared"]
    if sys.platform != "win32":
        command.append("-fPIC")
    command += [str(SOURCE), "-o", str(unfinished)]

    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"core.c did not compile:\n{result.stderr}")
    try:
        os.replace(unfinished, library)
    except PermissionError:
        # Windows: another copy of the site finished first and is using the file.
        if not library.exists():
            raise
        unfinished.unlink()
    return library


def _load():
    lib = ctypes.CDLL(str(build()))

    lib.minimum_bid.argtypes = [c_int64, c_int64, c_int64]
    lib.minimum_bid.restype = c_int64

    lib.check_bid.argtypes = [c_int64] * 7 + [c_int, c_int]
    lib.check_bid.restype = c_int

    lib.closing_time.argtypes = [c_int64, c_int64, c_int64]
    lib.closing_time.restype = c_int64

    lib.rank_bids.argtypes = [POINTER(Bid), c_size_t]
    lib.rank_bids.restype = None

    lib.count_votes.argtypes = [POINTER(c_int32), c_size_t, POINTER(c_int32), c_size_t]
    lib.count_votes.restype = c_int32

    lib.find_winner.argtypes = [POINTER(c_int32), c_size_t]
    lib.find_winner.restype = c_int32

    lib.vote_percentages.argtypes = [POINTER(c_int32), POINTER(c_int32), c_size_t]
    lib.vote_percentages.restype = None
    return lib


_lib = _load()


def minimum_bid(start_price, highest, increment):
    return _lib.minimum_bid(start_price, highest, increment)


def check_bid(
    amount, start_price, highest, increment, now, starts_at, ends_at, is_owner, is_top_bidder
):
    return _lib.check_bid(
        amount, start_price, highest, increment, now, starts_at, ends_at, is_owner, is_top_bidder
    )


def closing_time(now, ends_at, window):
    """When the auction closes after a bid at `now`: a late bid adds time."""
    return _lib.closing_time(now, ends_at, window)


def rank_bids(bids):
    """Take (id, amount) pairs and return the ids, winning bid first."""
    array = (Bid * len(bids))(*[Bid(bid_id, amount) for bid_id, amount in bids])
    _lib.rank_bids(array, len(bids))
    return [bid.id for bid in array]


def tally(choices, option_count):
    """Count votes. Returns (counts, percentages, winner)."""
    votes = (c_int32 * len(choices))(*choices)
    counts = (c_int32 * option_count)()
    _lib.count_votes(votes, len(choices), counts, option_count)
    return list(counts), *shares(list(counts))


def shares(counts):
    """For votes that are already counted. Returns (percentages, winner)."""
    votes = (c_int32 * len(counts))(*counts)
    percent = (c_int32 * len(counts))()
    _lib.vote_percentages(votes, percent, len(counts))
    return list(percent), _lib.find_winner(votes, len(counts))


if __name__ == "__main__":
    print("Compiled:", build())
