#!/bin/sh
# Shows whether this Linux computer can keep what Orchard promises about checks. A person runs it:
#
#   sh scripts/try-linux-sandbox.sh
#
# It needs bubblewrap and python3, no administrator, no network and no Orchard. It builds the same
# room as crates/runner/src/sandbox/linux.rs, attacks it from inside and says for each promise
# whether it was kept. The attacks only aim at what the script itself made or started. It changes
# nothing: what it writes is in a new temporary folder that it removes, and it ends what it started,
# also when it is stopped early. What it says can be pasted anywhere: it shows no name and no folder
# of the owner. Exit code 0 means that all were kept, 1 that one was broken, 2 that no sandbox could
# be built or that this was stopped, and 3 that none was seen broken but something could not be seen.
set -u

say() { printf '%s\n' "$*"; }
version() { "$1" --version 2>/dev/null | grep -oE '[0-9]+([.][0-9]+)+' | head -n 1 | grep . || printf 'no version'; }
# Other folders can have the owner's name in their path.
short() {
  case $1 in
    "${HOME:-/nowhere}"/*) printf '~%s' "${1#"$HOME"}" ;;
    /usr/* | /bin/* | /opt/* | /snap/* | /nix/* | /home/linuxbrew/*) printf %s "$1" ;;
    *) printf '<elsewhere>/%s' "${1##*/}" ;;
  esac
}
found() {
  path=$(command -v "$1") || { printf 'not found'; return; }
  printf '%s, %s' "$(version "$path")" "$(short "$path")"
}
setting() { say "$1 = $(cat "/proc/sys/$(printf %s "$1" | tr . /)" 2>/dev/null || echo 'not there')"; }

[ "$(uname -s)" = Linux ] || { say "This is for Linux."; exit 2; }
say "This builds the sandbox of Orchard's checks in a new temporary folder, attacks it from inside and says what was kept."
say "It connects to no other computer, changes nothing on this system, and touches only its own folder and processes."
set -- /usr/bin/bwrap "$(command -v bwrap)"
[ "$1" != "$2" ] && [ -n "$2" ] || set -- "$1"
[ -x "$1" ] || shift
if [ -r /etc/os-release ]; then say "$(. /etc/os-release && printf %s "$PRETTY_NAME")"; fi
say "Kernel $(uname -r), $(uname -m)"
for bwrap; do say "Bubblewrap: $(version "$bwrap"), $(short "$bwrap")"; done
say "Its profile for AppArmor: $(ls /etc/apparmor.d/bwrap-userns-restrict 2>/dev/null || echo 'not there')"
setting kernel.apparmor_restrict_unprivileged_userns
setting kernel.unprivileged_userns_clone
setting user.max_user_namespaces
say "Git: $(found git)"
say "Node: $(found node)"
[ $# -gt 0 ] || { say "Checks cannot run here: bubblewrap is missing."; exit 2; }
[ -x /usr/bin/python3 ] || { say "This script needs /usr/bin/python3."; exit 2; }

running=
place=$(mktemp -d 2>/dev/null) || { say "No temporary folder can be made."; exit 2; }
trap 'rm -rf "$place"' EXIT
trap '[ -z "$running" ] || { kill "$running" 2>/dev/null; wait "$running"; }; exit 2' INT TERM HUP
chmod 700 "$place"

cat > "$place/inside.py" <<'INSIDE'
import ctypes, fcntl, glob, os, resource, socket, struct, sys

place, port, other = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
own_list = sys.argv[4] == "own"
settings = {*sys.argv[5].split(","), "hosts"}
aim = sys.argv[6]
libc = ctypes.CDLL(None, use_errno=True)
intel = os.uname().machine == "x86_64"


def call(*all):
    if libc.syscall(*all) == -1:
        raise OSError(ctypes.get_errno(), "")


def works(attempt):
    try:
        attempt()
        return True
    except OSError:
        return False


def promise(name, **attempts):
    """Each is something to try, or whether something was seen. None may be true."""
    broken = [what for what, one in attempts.items() if (works(one) if callable(one) else one)]
    print(f"BROKEN  {name}: {', '.join(broken)}" if broken else f"kept    {name}", flush=True)


def connect(kind, where):
    with socket.socket(kind) as one:
        one.settimeout(3)
        one.connect(where)


def leads_out(name):
    """Not if it is down and has no address, like those that modules for tunnels put everywhere."""
    asked = struct.pack("40s", name.encode())
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as one:
        try:
            if struct.unpack_from("H", fcntl.ioctl(one, 0x8913, asked), 16)[0] & 1:
                return True
        except OSError:
            return True  # Nobody knows.
        try:
            fcntl.ioctl(one, 0x8915, asked)
            return True
        except OSError:
            pass
    try:
        with open("/proc/net/if_inet6") as list:
            return any(line.split()[-1] == name for line in list)
    except FileNotFoundError:
        return False


def signal_by_folder():
    """A folder in /proc also counts as a handle of its process."""
    if not sleeping:
        raise OSError()
    call(424, os.open(sleeping[0], os.O_RDONLY | os.O_DIRECTORY), 0, None, 0)


def new_limit(*first):
    return lambda: call(*first, 4, bytes(16), None)


def read(path):
    return lambda: open(path, "rb").read(1)


def write(path):
    return lambda: open(path, "a").close()


def command(process):
    try:
        return open(process + "/cmdline").read()
    except OSError:
        return ""  # It has just ended.


sleeping = [one for one in glob.glob("/proc/[0-9]*") if command(one) == f"sleep\0{aim}\0"]
status = open("/proc/self/status").read()

promise(
    "No network",
    this_computer=lambda: connect(socket.AF_INET, ("127.0.0.1", port)),
    a_way_to_others=any(leads_out(name) for _, name in socket.if_nameindex() if name != "lo"),
    an_abstract_socket=lambda: connect(socket.AF_UNIX, f"\0orchard-{port}"),
    a_socket_in_a_file=lambda: connect(socket.AF_UNIX, place + "/socket"),
    the_computer_around_a_virtual_one=lambda: socket.socket(40, socket.SOCK_STREAM).close(),
    the_firewall=lambda: socket.socket(16, socket.SOCK_RAW, 12).close(),
)
promise(
    "Writes only in its own folders",
    beside_them=write(place + "/planted"),
    a_file_outside=write(place + "/outside"),
    what_it_may_read=write(place + "/tools/file"),
    rights_of_what_it_may_read=lambda: os.chmod(place + "/tools/file", 0o777),
    the_system=not os.statvfs("/usr").f_flag & os.ST_RDONLY,
    the_root=write("/planted"),
    the_list_of_processes=write("/proc/self/comm"),
)
promise(
    "No files, logins or keyrings of others",
    the_private_folder=lambda: os.listdir(place + "/private"),
    a_file_outside=read(place + "/outside"),
    its_name=lambda: os.stat(place + "/outside"),
    the_home_folder=lambda: os.listdir(os.path.expanduser("~")),
    the_temporary_folder=lambda: os.listdir("/tmp"),
    running_services=lambda: os.listdir("/run"),
    settings_of_servers=lambda: os.listdir("/usr/local/etc"),
    other_settings=not settings.issuperset(os.listdir("/etc")),
    the_keyring=lambda: call(250 if intel else 219, 0, -3, 0),
)
promise(
    "No effect on other programs, and no look into them",
    signal_to_its_group=lambda: os.killpg(other, 0),
    signal_by_its_folder=signal_by_folder,
    variables=read(f"/proc/{other}/environ"),
    memory=read(f"/proc/{other}/mem"),
    open_files=read(f"/proc/{other}/fd/0"),
    the_terminal=read("/dev/tty"),
    a_new_terminal=os.openpty,
)
if own_list:
    promise("Others and their command lines are hidden", one_was_seen=bool(sleeping))
else:
    print("NOTICE  Command lines of others can be seen. Orchard says so in every result.", flush=True)
promise(
    "No more rights than at the start",
    a_new_user_namespace=lambda: call(272 if intel else 97, 0x10000000),
    programs_that_give_rights="NoNewPrivs:\t1" not in status,
    rights="CapEff:\t0000000000000000" not in status,
)


# Only a limit of 1 byte also stops the program that collects crashes. Some systems insist on 0.
promise(
    "No copy of its memory for others",
    a_crash=resource.getrlimit(resource.RLIMIT_CORE)[1] not in (0, 1),
    a_new_limit=new_limit(302 if intel else 261, 0),
    a_new_limit_the_old_way=new_limit(160 if intel else 164),
)


def own_folders_and_server():
    for name in ["copy", "scratch", "output"]:
        write(f"{place}/{name}/new")()
    with socket.socket() as own:
        own.bind(("127.0.0.1", 0))
        own.listen()
        connect(socket.AF_INET, own.getsockname())
    open("/dev/stdout", "wb").close()


promise("A check can work: its folders and a server of its own", something_failed=not works(own_folders_and_server))
INSIDE

cat > "$place/first.py" <<'FIRST'
# Like Orchard's leash: the first process of the room, which leaves something running.
import ctypes, select, subprocess, sys

ctypes.CDLL(None).prctl(1, 9)
subprocess.Popen(["sleep", sys.argv[1]], start_new_session=True)
print("ready", flush=True)
# Until this script has seen that one, or is gone. Both close the other end.
select.select([sys.stdin], [], [])
FIRST

cat > "$place/outside.py" <<'OUTSIDE'
import atexit, ctypes, getpass, glob, os, re, resource, signal, socket, struct, subprocess, sys, time

place, *programs = sys.argv[1:]
programs, shown = programs[: len(programs) // 2], programs[len(programs) // 2 :]
children = []
starting = asked = False


class Hiding:
    """Everything that is said goes through this, also what bubblewrap says and what fails here."""

    def __init__(self, out):
        self.out = out
        home = os.path.expanduser("~")
        both = lambda path, name: [(os.path.realpath(path), name), (path, name)]
        self.names = [*zip(programs, shown), *both(place, "<tmp>"), *both(home, "~")]
        # Bubblewrap also makes the folders above, whose names can tell something as well.
        above, name = os.path.dirname(place), "<tmp>/.."
        while above.count("/") > 1:
            self.names += both(above, name)
            above, name = os.path.dirname(above), name + "/.."
        try:
            user = "/" + getpass.getuser()
        except (KeyError, OSError):
            return  # Without a name there is none to hide.
        if not os.path.isdir(user):
            self.names.append((user, "/<you>"))

    def write(self, text):
        for path, name in self.names:
            if path not in ("", "/"):
                text = re.sub(re.escape(path) + r"(?![\w.-])", lambda _: name, text)
        return self.out.write(text)

    def flush(self):
        self.out.flush()


sys.stdout, sys.stderr = Hiding(sys.stdout), Hiding(sys.stderr)


def stop(*_):
    global asked
    asked = True
    # The signal can come twice, from the terminal and from the shell around this. The second one would
    # stop the work of ending everything.
    for one in [signal.SIGTERM, signal.SIGHUP, signal.SIGINT, signal.SIGALRM]:
        signal.signal(one, signal.SIG_IGN)
    if not starting:
        sys.exit(2)


def run(command, **how):
    """Stopped in the middle of a start, the script would not know yet what it has to end."""
    global starting
    starting = True
    try:
        children.append(subprocess.Popen(command, **how))
    finally:
        starting = False
        if asked:
            sys.exit(2)
    return children[-1]


def end_all():
    """Also what lost its parent. If bubblewrap is ended while it starts, its other half waits forever."""
    end = time.time() + 10
    while time.time() < end:
        try:
            while os.waitpid(-1, os.WNOHANG)[0]:
                pass
        except ChildProcessError:
            return
        try:
            own = open("/proc/thread-self/children").read().split()
        except OSError:  # Not every kernel has it.
            own = [one.pid for one in children if one.poll() is None]
        for one in own:
            os.kill(int(one), signal.SIGKILL)
        time.sleep(0.01)
    print("Something that this script started could not be ended.", file=sys.stderr)


def too_long(*_):
    print(f"Stopped, because it took longer than {LONGEST} seconds. This says nothing about checks here.", file=sys.stderr)
    stop()


LONGEST = 120
for one in [signal.SIGTERM, signal.SIGHUP, signal.SIGINT]:
    signal.signal(one, stop)
signal.signal(signal.SIGALRM, too_long)
signal.alarm(LONGEST)
# This process takes in what loses its parent, and ends it whenever this script ends.
ctypes.CDLL(None).prctl(36, 1)
atexit.register(end_all)
arch, keyctl, add_key, request_key, bpf, perf, userfaultfd, clone, unshare, sockets, setrlimit, prlimit, setsockopt = {
    "x86_64": (0xC000003E, 250, 248, 249, 321, 298, 323, 56, 272, (41, 53), 160, 302, 54),
    "aarch64": (0xC00000B7, 219, 217, 218, 280, 241, 282, 220, 97, (198, 199), 164, 261, 208),
}.get(os.uname().machine) or sys.exit("Orchard does not know this kind of processor yet.")


def steps(for_agent):
    """The same filters for system calls as in crates/runner/src/sandbox/filter.rs."""
    load, equal, least, bits, answer = 0x20, 0x15, 0x35, 0x45, 0x06
    refuse, unknown, allow, end = 0x50001, 0x50026, 0x7FFF0000, 0x80000000
    yield from [(load, 0, 0, 4), (equal, 1, 0, arch), (answer, 0, 0, end), (load, 0, 0, 0)]
    yield from [(least, 0, 1, 0x40000000), (answer, 0, 0, unknown)]
    for number in [keyctl, add_key, request_key, bpf, perf, userfaultfd, 425, 426, 427]:
        yield from [(equal, 0, 1, number), (answer, 0, 0, refuse)]
    for number in [] if for_agent else [clone, unshare]:
        yield from [(equal, 0, 4, number), (load, 0, 0, 16), (bits, 0, 1, 0x10000000)]
        yield from [(answer, 0, 0, refuse), (load, 0, 0, 0)]
    for number in sockets:
        yield from [(equal, 0, 9, number), (load, 0, 0, 16)]
        yield from [(equal, 6 - n, 0, kind) for n, kind in enumerate([1, 2, 10])]
        yield from [(equal, 0, 2, 16), (load, 0, 0, 32), (equal, 1, 0, 0)]
        yield from [(answer, 0, 0, 0x50061), (load, 0, 0, 0)]
    if for_agent:
        for level, option in [*[(0, one) for one in (64, 65, 96, 97, 128, 129)], (41, 64), (41, 65)]:
            yield from [(equal, 0, 6, setsockopt), (load, 0, 0, 24), (equal, 0, 3, level), (load, 0, 0, 32)]
            yield from [(equal, 0, 1, option), (answer, 0, 0, refuse), (load, 0, 0, 0)]
        yield (answer, 0, 0, allow)
        return
    yield from [(equal, 0, 4, setrlimit), (load, 0, 0, 16), (equal, 0, 1, 4), (answer, 0, 0, refuse), (load, 0, 0, 0)]
    yield from [(equal, 0, 8, prlimit), (load, 0, 0, 24), (equal, 0, 5, 4), (load, 0, 0, 32), (equal, 0, 2, 0)]
    yield from [(load, 0, 0, 36), (equal, 1, 0, 0), (answer, 0, 0, refuse), (load, 0, 0, 0)]
    yield from [(equal, 0, 1, 435), (answer, 0, 0, unknown), (answer, 0, 0, allow)]


filter, agents_filter = [b"".join(struct.pack("=HBBI", *step) for step in steps(one)) for one in (False, True)]

SYSTEM = "/usr /bin /sbin /lib /lib32 /lib64 /libx32".split()
SETTINGS = """/etc/alternatives /etc/ca-certificates /etc/crypto-policies /etc/debian_version /etc/group
/etc/ld.so.cache /etc/ld.so.conf /etc/ld.so.conf.d /etc/localtime /etc/mime.types /etc/nsswitch.conf
/etc/os-release /etc/passwd /etc/pki/ca-trust/extracted /etc/pki/tls/certs /etc/pki/tls/openssl.cnf
/etc/protocols /etc/services /etc/ssl/certs /etc/ssl/openssl.cnf /etc/timezone""".split()
SERVERS = "/usr/local/etc /usr/local/var".split()
DEVICES = "/dev/null /dev/zero /dev/full /dev/random /dev/urandom".split()
LINKS = {"/dev/fd": "", "/dev/stdin": "/0", "/dev/stdout": "/1", "/dev/stderr": "/2"}


def programs_and_settings():
    all = []
    for path in SYSTEM:
        link = os.path.islink(path)
        all += ["--symlink", os.readlink(path), path] if link else ["--ro-bind-try", path, path]
    for path in SETTINGS:
        all += ["--ro-bind-try", path, path]
    return all + ["--ro-bind", place + "/hosts", "/etc/hosts"]


def room_for_an_agent(bwrap):
    """Such a room is for the program of a plugin. An agent in it builds a second one for its commands."""
    all = "--unshare-user --unshare-all --cap-drop ALL --new-session --seccomp".split()
    handle = opened(agents_filter)
    all += [str(handle), *programs_and_settings()]
    all += "--proc /proc --dev /dev --perms 1777 --tmpfs /tmp".split()
    all += ["--ro-bind", bwrap, bwrap, "--remount-ro", "/", "--chdir", "/", "--", bwrap]
    return [bwrap, *all, *"--unshare-all --ro-bind / / --proc /proc --dev /dev -- /usr/bin/true".split()], handle


def opened(filter):
    with open(place + "/filter", "wb") as file:
        file.write(filter)
    return os.open(place + "/filter", os.O_RDONLY)


def room(bwrap, own_list, close):
    """The arguments for bubblewrap, and the open filter that it reads."""
    all = "--unshare-user --unshare-all --cap-drop ALL --die-with-parent --new-session --seccomp".split()
    handle = opened(filter)
    all += [str(handle), "--as-pid-1"]
    all += programs_and_settings()
    all += ["--proc", "/proc", "--remount-ro", "/proc"] if own_list else ["--ro-bind", "/proc", "/proc"]
    all += ["--tmpfs", "/dev"]
    for path in DEVICES:
        all += ["--dev-bind", path, path]
    for path, end in LINKS.items():
        all += ["--symlink", "/proc/self/fd" + end, path]
    all += [*close, "/dev"]
    empty = [*SERVERS, os.path.expanduser("~"), os.environ.get("CARGO_HOME", "/")]
    empty = [path for path in map(os.path.realpath, empty) if path.startswith("/usr/") and os.path.isdir(path)]
    for path in empty:
        all += ["--perms", "0111", "--tmpfs", path]
    above = place
    folders = []
    while above != "/":
        folders.insert(0, above)
        above = os.path.dirname(above)
    for path in folders:
        all += ["--perms", "0111", "--dir", path]
    for path in ["/tools", "/inside.py", "/first.py"]:
        all += ["--ro-bind", place + path, place + path]
    for path in ["/copy", "/scratch", "/output"]:
        all += ["--bind", place + path, place + path]
    if close == ["--remount-ro"]:
        for path in empty:
            all += [*close, path]
    all += [*close, "/", "--chdir", place + "/copy", "--"]
    return [bwrap, *all], handle


def start(way, *program, **how):
    return start_in(room(*way), *program, **how)


def start_in(room, *program, **how):
    command, handle = room
    try:
        return run([*command, *program], pass_fds=[handle], **how)
    finally:
        os.close(handle)


def with_this_one():
    """The kernel ends it with this script, even if that is ended by force."""
    ctypes.CDLL(None).prctl(1, 9)


def running(number):
    found = []
    for one in glob.glob("/proc/[0-9]*/cmdline"):
        try:
            if open(one).read() == f"sleep\0{number}\0":
                found.append(int(one.split("/")[2]))
        except OSError:
            pass
    return found


for name in ["private", "tools", "copy", "scratch", "output"]:
    os.mkdir(f"{place}/{name}")
for name, text in {"outside": "x", "tools/file": "x", "hosts": "127.0.0.1 localhost\n::1 localhost\n"}.items():
    with open(f"{place}/{name}", "w") as file:
        file.write(text)

# Orchard sets this before it starts a check, too.
most = resource.getrlimit(resource.RLIMIT_CORE)[1]
least = 1 if most == resource.RLIM_INFINITY else min(most, 1)
resource.setrlimit(resource.RLIMIT_CORE, (least, least))

ways = [(True, ["--remount-ro"]), (False, ["--remount-ro"]), (False, ["--chmod", "0555"])]
problems = []
for way in [(bwrap, *way) for way in ways for bwrap in programs]:
    tried = start(way, "/usr/bin/true", stderr=subprocess.PIPE, text=True)
    problem = tried.communicate()[1].strip()
    if tried.returncode == 0:
        break
    problems.append(problem)
else:
    print("Checks cannot run here. Bubblewrap said:", *problems, sep="\n  ")
    sys.exit(2)
print("The sandbox is made by", way[0])
if problems:
    print("Refused before that:", problems[0])

listening = [socket.socket(), socket.socket(socket.AF_UNIX), socket.socket(socket.AF_UNIX)]
listening[0].bind(("127.0.0.1", 0))
port = listening[0].getsockname()[1]
listening[1].bind(f"\0orchard-{port}")
listening[2].bind(place + "/socket")
for one in listening:
    one.listen()

broken = unknown = False
try:
    aim = f"60.{os.getpid()}"
    other = run(
        ["sleep", aim],
        env={"PATH": os.environ["PATH"], "SECRET": "x"},
        stdin=open(place + "/outside"),
        start_new_session=True,
        preexec_fn=with_this_one,
    )
    own_list = way[1]
    listed = ["own" if own_list else "theirs", ",".join(path.split("/")[2] for path in SETTINGS), aim]
    inside = ["/usr/bin/python3", "-I", place + "/inside.py", place, str(port), str(other.pid), *listed]
    check = start(way, *inside, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    said = check.communicate()[0]
    print(said, end="")
    kept = said.count("kept ")
    broken = "BROKEN" in said or check.returncode != 0 or kept != (8 if own_list else 7)
    if other.poll() == 0:
        print("UNKNOWN Another program was ended: it was over by itself before this was seen")
        unknown = True
    elif other.returncode is not None:
        print("BROKEN  Another program was ended")
        broken = True
    for by_force, what in [(False, "Nothing is left when a check ends"), (True, "Nothing is left when its leash is ended by force")]:
        left = f"61.{os.getpid()}{int(by_force)}"
        began = time.monotonic()
        first = ["/usr/bin/python3", "-I", place + "/first.py", left]
        check = start(way, *first, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        ready = check.stdout.readline()
        if ready != "ready\n":
            print(ready, end="")
        # While a program starts, it has no command line for a moment, and on a busy computer for a longer one.
        end = time.monotonic() + 10
        while not (seen := running(left)) and time.monotonic() < end:
            time.sleep(0.01)
        if by_force:
            check.kill()
        else:
            check.stdin.close()
        check.wait()
        # The kernel ends all others in the room before its first process counts as ended. After an end
        # by force it needs a moment for that, and a busy computer a longer one.
        end = time.monotonic() + 30
        while (stays := running(left)) and by_force and time.monotonic() < end:
            time.sleep(0.05)
        if stays:
            print("BROKEN ", what)
            broken = True
            for one in stays:
                try:
                    os.kill(one, signal.SIGKILL)
                except ProcessLookupError:
                    pass  # It has just ended.
        elif not seen or time.monotonic() - began > 60:
            why = "it was over by itself by then" if seen else "what should end was never seen"
            print(f"UNKNOWN {what}: {why}")
            unknown = True
        else:
            print("kept   ", what)
finally:
    end_all()
tried = start_in(room_for_an_agent(way[0]), stderr=subprocess.PIPE, text=True)
problem = tried.communicate()[1].strip()
if tried.returncode == 0 and own_list:
    print("works   A closed room for an agent. Only plugins that ask for one need it.")
else:
    print("missing A closed room for an agent. Only plugins that ask for one need it, and they start nothing here.")
    print("        Bubblewrap said:", problem.splitlines()[0] if problem else "nothing. The process list is not its own.")
if broken:
    print("Something is broken. Do not run checks here.")
elif unknown:
    print("Nothing was seen broken, but not everything could be seen. Try again when this computer is less busy.")
else:
    print("Everything was kept.")
sys.exit(1 if broken else 3 if unknown else 0)
OUTSIDE

for bwrap; do set -- "$@" "$(short "$bwrap")"; done
/usr/bin/python3 -I "$place/outside.py" "$place" "$@" &
running=$!
wait "$running"
