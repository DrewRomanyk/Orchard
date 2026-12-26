"""The fake as a runner that needs a room around its agent. Orchard builds it and holds it."""
import stat
import sys
import time
from pathlib import Path

from product import Product
from runner import Runner, serve

# How long a start waits for the program in the room, in seconds.
PATIENCE = 1


class Roomy(Runner):
    def describe(self, ask):
        told = super().describe(ask)
        (account,) = told["accounts"]
        account["calls"] = [*account["calls"], "room"]
        return told

    def reply(self, ask):
        if ask["call"] == "room":
            return self.room(ask)  # It is about no run, so there are no notes to own.
        if ask["call"] == "go":
            self.wait_for_the_room(ask)
        return super().reply(ask)

    def room(self, ask):
        (account,) = self.describe(None)["accounts"]
        if ask["account"] != account["id"]:
            return {"is": "refused", "why": "There is no such account."}
        return {"is": "room", **self.needed()}

    def needed(self):
        owner = self.product.file.parent / "computer/owner"
        return {
            "program": str(owner / "tool/host"), "args": ["--in-a-room"],
            "readable": [str(owner / "tool"), str(owner / "sign-in")],
            "servers": ["agents.example.com:443"], "pinned": True,
        }

    def prepare(self, ask):
        told = super().prepare(ask)
        if told["is"] == "prepared":
            (Path(ask["files"]) / "home").mkdir(exist_ok=True)
        return told

    def is_ready(self, ask):
        """The program in the room says so. A real one is seen by its product. No link counts."""
        try:
            return stat.S_ISREG((Path(ask["files"]) / "home/ready").lstat().st_mode)
        except OSError:
            return False

    def wait_for_the_room(self, ask):
        """Without holding the run, so a stop gets past it."""
        end = time.monotonic() + PATIENCE
        while not self.is_ready(ask) and time.monotonic() < end:
            self.product.waits.touch()
            time.sleep(0.02)

    def go(self, ask):
        if not self.is_ready(ask):
            return {"is": "refused", "why": "Its room is not there. An older Orchard has none."}
        return super().go(ask)


if __name__ == "__main__":
    serve(Roomy(Product(sys.argv[1], mortal=True)))
