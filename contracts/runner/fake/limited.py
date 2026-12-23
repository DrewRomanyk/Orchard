"""An honest runner that can never be sure that nothing got away unseen."""
import sys

from product import Product
from runner import Runner, serve


class Limited(Runner):
    def describe(self, ask):
        told = super().describe(ask)
        (account,) = told["accounts"]
        account["can"] = {**account["can"], "confirmStop": "no"}
        return told

    def stop(self, ask):
        told = super().stop(ask)
        if told["left"] == "nothing" and self.notes(ask)["went"]:
            return self.unsure("stop", "detached", "A program could have got away unseen.")
        return told


if __name__ == "__main__":
    serve(Limited(Product(sys.argv[1], mortal=True)))
