"""The fake as a runner that needs a room around its agent. Orchard builds it and holds it."""
import sys

from product import Product
from runner import Runner, serve


class Roomy(Runner):
    def describe(self, ask):
        told = super().describe(ask)
        (account,) = told["accounts"]
        account["calls"] = [*account["calls"], "room"]
        return told

    def reply(self, ask):
        """It is about no run, so there are no notes to own."""
        return self.room(ask) if ask["call"] == "room" else super().reply(ask)

    def room(self, ask):
        (account,) = self.describe(None)["accounts"]
        if ask["account"] != account["id"]:
            return {"is": "refused", "why": "There is no such account."}
        owner = self.product.file.parent / "owner"
        return {
            "is": "room", "program": str(owner / "tool/host"), "args": ["--in-a-room"],
            "readable": [str(owner / "tool")], "writable": str(owner / "sign-in"),
            "servers": ["agents.example.com:443"],
        }


if __name__ == "__main__":
    serve(Roomy(Product(sys.argv[1], mortal=True)))
