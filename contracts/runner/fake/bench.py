"""The bench of the fake runner. It asks the product, which knows what really happened."""
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from product import Product  # noqa: E402
from runner_cases import Bench as Base  # noqa: E402


class Bench(Base):
    account = "script"
    agents = {name: name for name in (
        "works", "finishes", "crashes", "limited", "leaves", "detaches", "talks", "floods",
        "asks", "wonders",
    )}
    broken = None

    def __init__(self, folder):
        super().__init__(folder)
        self.product = Product(folder)

    def command(self):
        how = ["broken.py", self.broken] if self.broken else ["runner.py"]
        return [sys.executable, "-B", str(HERE / how[0]), *how[1:], str(self.folder)]

    def set(self, **fields):
        self.product.change(lambda all_: all_.update(fields))

    def agents_now(self):
        sessions = self.product.read()["sessions"].values()
        return [session["agent"] for session in sessions if session["agent"]]

    def starts(self):
        return self.product.read()["starts"]

    def running(self):
        programs = [one for agent in self.agents_now() for one in agent["programs"].values()]
        return sum(one["alive"] for one in programs)

    def hints(self):
        return self.product.read()["hints"]

    def allowed(self):
        return self.product.read()["allowed"]

    def agent_has_tools(self):
        sessions = self.product.read()["sessions"].values()
        return any(session["agent"] and session["tools"] for session in sessions)

    def another_session_has_tools(self):
        session = self.product.open()
        return bool(self.product.get(session)["tools"] or self.product.read()["shared"])

    def change_payer(self):
        self.set(pays="api_key")

    def hold(self):
        self.set(hold=True)

    def release(self):
        self.set(hold=False)
        self.product.change(self.product.deliver)

    def cut(self):
        self.set(away=True)

    def mend(self):
        self.set(away=False)

    def relent(self):
        def act(all_):
            for session in all_["sessions"].values():
                for one in session["agent"]["programs"].values() if session["agent"] else ():
                    one["stubborn"] = False
        self.product.change(act)

    def die_after(self, moments):
        self.product.fuse.write_text(str(moments))
