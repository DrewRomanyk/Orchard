"""A clock for a plugin that its test moves. A busy computer can take seconds to start a program or to answer, and then a limit
in seconds says nothing about the plugin. With this only what a test plays takes time, and what the plugin waits by itself."""
import select
import socket
import time
from pathlib import Path


class Clock:
    def __init__(self, folder):
        self.folder, self.file = folder, folder / "now"
        (folder / "due").mkdir(parents=True)
        self.file.touch()
        self.flags = ["--import", Path(__file__).with_suffix(".mjs").as_uri()]
        self.env = {
            "PLAYED_CLOCK": str(folder), "PLAYED_FROM": str(int(time.time() * 1000)), "PLAYED_PAUSES": "1", "PLAYED_LEAST": "0",
        }

    def without_short_pauses(self):
        """From now on only longer pauses of the plugin move it. How many short ones it needs until something is there says only
        how busy the computer is."""
        self.env["PLAYED_PAUSES"] = "51"

    def each_pause_takes(self, seconds):
        """From now on a pause of the plugin moves it by at least so much. For a test in which the plugin looks again and again
        until its time is over. With pauses of 20 ms that is hundreds of looks, which take a busy computer a minute."""
        self.env["PLAYED_LEAST"] = str(round(seconds * 1000))

    def stands_in(self, seconds):
        """After so much time no pause of the plugin moves it, until `goes_on`. For what a test does at that time: a busy computer
        may take long for it, and the plugin does not wait longer because of that. Returns the time."""
        at, new = round((self.now() + seconds) * 1000), self.folder / "stands.new"
        new.write_text(str(at))
        new.replace(self.folder / "stands")
        return at / 1000

    def goes_on(self):
        (self.folder / "stands").unlink(missing_ok=True)

    def now(self):
        """In seconds, since the test began."""
        return self.file.stat().st_size / 1000

    def on(self, seconds):
        with self.file.open("ab") as file:
            file.write(bytes(max(0, round(seconds * 1000))))

    def passes(self, seconds, asker=None):
        """So long somebody takes for an answer. Each limit of the plugin that ends meanwhile counts at its time, and if the one who
        asked goes because of it, no more time passes. Returns whether they are still there."""
        end = round((self.now() + seconds) * 1000)
        while due := min((one for one in self.limits() if one[0] <= end), default=None):
            self.on(due[0] / 1000 - self.now())
            ended = self.folder / "due" / f"{due[1]}-ended"
            while (due in self.limits() or ended.exists()) and not has_gone(asker):
                time.sleep(0.002)
            if has_gone(asker):
                return False
        self.on(end / 1000 - self.now())
        return True

    def limits(self):
        names = [one.name for one in (self.folder / "due").iterdir()]
        return [(int(name.split("-")[0]), name) for name in names if not name.endswith("-ended")]

    def takes(self, act):
        """In seconds of this clock."""
        began = self.now()
        act()
        return round(self.now() - began, 3)

    def worked(self):
        """How long the last program worked itself, in seconds of a processor."""
        return float((self.folder / "worked").read_text().split()[-1])


def has_gone(asker):
    if asker is None or not select.select([asker], [], [], 0)[0]:
        return False
    try:
        return not asker.recv(1, socket.MSG_PEEK)
    except ConnectionError:
        return True
