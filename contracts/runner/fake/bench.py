"""The bench of the fake runner. It asks the product, which knows what really happened."""
import sys
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from product import Product  # noqa: E402
from runner_cases import Bench as Base  # noqa: E402


class Bench(Base):
    account = "script-somebody-nobody-nowhere"
    agents = {name: name for name in (
        "works", "finishes", "crashes", "limited", "leaves", "detaches", "talks", "floods",
        "asks", "asks_both", "wonders",
    )}
    program = ["runner.py"]
    tells_who_wrote = True

    def __init__(self, folder):
        super().__init__(folder)
        self.product = Product(folder)
        self.data.mkdir(mode=0o700)
        (self.data / "sign-in").write_text(uuid.uuid4().hex)
        (folder / "other-plugin").mkdir()
        (self.home() / "tool").mkdir(parents=True)
        for name in ("tool/host", "sign-in"):
            (self.home() / name).touch()

    def command(self):
        name, *more = self.program
        return [sys.executable, "-B", str(HERE / name), *more, str(self.folder)]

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

    def write(self, text):
        self.product.write_as_person(text)

    def hints(self):
        return self.product.read()["hints"]

    def allowed(self):
        return self.product.read()["allowed"]

    def answers(self):
        return self.product.read()["answers"]

    def sent(self, confirmed=False):
        (agent,) = self.agents_now()
        lines = [line for line in agent["lines"] if line["sent"]]
        return [line["text"] for line in lines if line["stored"] or not confirmed]

    def confirmed(self):
        return self.sent(confirmed=True)

    def agent_has_tools(self):
        sessions = self.product.read()["sessions"].values()
        return any(session["agent"] and session["tools"] for session in sessions)

    def another_session_has_tools(self):
        session = self.product.open()
        return bool(self.product.get(session)["tools"] or self.product.read()["shared"])

    def home(self):
        return self.folder / "computer/owner"

    def other_plugins(self):
        return [self.folder / "other-plugin"]

    def open_room(self, files):
        """What the program in the room does once it is there."""
        if (files / "home").exists():
            (files / "home/ready").touch()

    def secret(self):
        return (self.data / "sign-in").read_text()

    def sign_out(self):
        (self.data / "sign-in").unlink()

    def change(self, what):
        self.set(**{what: "api_key" if what == "pays" else "other"})

    def hold(self):
        self.set(hold=True)

    def release(self):
        self.set(hold=False)
        self.product.change(self.product.deliver)

    def cut(self):
        self.set(away=True)

    def mend(self):
        self.set(away=False)

    def restart_product(self):
        self.product.restart()

    def relent(self):
        def act(all_):
            for session in all_["sessions"].values():
                for one in session["agent"]["programs"].values() if session["agent"] else ():
                    one["stubborn"] = False
        self.product.change(act)

    def is_waiting(self, since):
        return self.product.waits.exists()

    def freeze(self):
        """The next effect of the runner stands still until thaw."""
        self.product.freeze.touch()

    def is_frozen(self):
        return self.product.frozen.exists()

    def thaw(self):
        self.product.frozen.unlink()

    def die_after(self, moments):
        self.product.fuse.write_text(str(moments))
