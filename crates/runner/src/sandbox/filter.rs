//! What the kernel refuses a check, as a small program for seccomp. Namespaces close files, the
//! network and other processes. This closes what they leave open.

use libc::{c_long, c_uint};

/// Keyrings hold logins, and a check would inherit the owner's.
const KEYRINGS: [c_long; 3] = [libc::SYS_keyctl, libc::SYS_add_key, libc::SYS_request_key];
/// Nothing that a project's checks need, and often where the holes of the kernel are.
const RISKY: [c_long; 6] = [
    libc::SYS_bpf,
    libc::SYS_perf_event_open,
    libc::SYS_userfaultfd,
    libc::SYS_io_uring_setup,
    libc::SYS_io_uring_enter,
    libc::SYS_io_uring_register,
];

/// The number of this processor in the kernel's own list.
#[cfg(target_arch = "x86_64")]
const PROCESSOR: Option<u32> = Some(0xC000_003E);
#[cfg(target_arch = "aarch64")]
const PROCESSOR: Option<u32> = Some(0xC000_00B7);
#[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
const PROCESSOR: Option<u32> = None;

/// On Intel processors, the same calls once more with other numbers.
const SECOND_SET: u32 = 0x4000_0000;

/// The network namespace of a check has nothing to do with other kinds, such as the ones between a
/// virtual machine and the computer it runs on.
const SOCKETS: [libc::c_int; 4] = [
    libc::AF_UNIX,
    libc::AF_INET,
    libc::AF_INET6,
    libc::AF_NETLINK,
];

const CALL: u32 = 0;
const KIND: u32 = 4;
/// Where an argument starts. Its lower half comes first on both kinds of processor.
const ARGUMENT: [u32; 3] = [16, 24, 32];
const UPPER_HALF: u32 = 4;
/// `RLIMIT_CORE`
const COPY_OF_MEMORY: u32 = 4;

const LOAD: c_uint = libc::BPF_LD | libc::BPF_W | libc::BPF_ABS;
const IF_EQUAL: c_uint = libc::BPF_JMP | libc::BPF_JEQ | libc::BPF_K;
const IF_AT_LEAST: c_uint = libc::BPF_JMP | libc::BPF_JGE | libc::BPF_K;
const IF_ANY_BIT: c_uint = libc::BPF_JMP | libc::BPF_JSET | libc::BPF_K;
const ANSWER: c_uint = libc::BPF_RET | libc::BPF_K;

/// `None` on a processor whose calls nobody has looked up yet.
pub(super) fn filter() -> Option<Vec<u8>> {
    let mut code = Vec::new();
    // One step: what to do, how many steps to skip if yes and if no, and a value.
    let mut step = |what: c_uint, yes: u8, no: u8, value: u32| {
        code.extend(u16::try_from(what).unwrap_or(u16::MAX).to_ne_bytes());
        code.extend([yes, no]);
        code.extend(value.to_ne_bytes());
    };
    let number = |call: c_long| u32::try_from(call).unwrap_or(u32::MAX);
    let error = |error: i32| libc::SECCOMP_RET_ERRNO | error.unsigned_abs();
    let refuse = error(libc::EPERM);

    // Programs for another processor have other numbers, so they end.
    step(LOAD, 0, 0, KIND);
    step(IF_EQUAL, 1, 0, PROCESSOR?);
    step(ANSWER, 0, 0, libc::SECCOMP_RET_KILL_PROCESS);
    step(LOAD, 0, 0, CALL);
    step(IF_AT_LEAST, 0, 1, SECOND_SET);
    step(ANSWER, 0, 0, error(libc::ENOSYS));
    for call in KEYRINGS.into_iter().chain(RISKY) {
        step(IF_EQUAL, 0, 1, number(call));
        step(ANSWER, 0, 0, refuse);
    }
    // In a user namespace of its own a check would have rights that it does not have here.
    for call in [libc::SYS_clone, libc::SYS_unshare] {
        step(IF_EQUAL, 0, 4, number(call));
        step(LOAD, 0, 0, ARGUMENT[0]);
        step(IF_ANY_BIT, 0, 1, libc::CLONE_NEWUSER.unsigned_abs());
        step(ANSWER, 0, 0, refuse);
        step(LOAD, 0, 0, CALL);
    }
    for call in [libc::SYS_socket, libc::SYS_socketpair] {
        step(IF_EQUAL, 0, 7, number(call));
        step(LOAD, 0, 0, ARGUMENT[0]);
        for (kind, skip) in SOCKETS.into_iter().zip([4, 3, 2, 1]) {
            step(IF_EQUAL, skip, 0, kind.unsigned_abs());
        }
        step(ANSWER, 0, 0, error(libc::EAFNOSUPPORT));
        step(LOAD, 0, 0, CALL);
    }
    // The leash set the limit that keeps the system from saving the memory of a crash. Reading it
    // is fine, so the newer call is only refused with a new value.
    step(IF_EQUAL, 0, 4, number(libc::SYS_setrlimit));
    step(LOAD, 0, 0, ARGUMENT[0]);
    step(IF_EQUAL, 0, 1, COPY_OF_MEMORY);
    step(ANSWER, 0, 0, refuse);
    step(LOAD, 0, 0, CALL);
    step(IF_EQUAL, 0, 8, number(libc::SYS_prlimit64));
    step(LOAD, 0, 0, ARGUMENT[1]);
    step(IF_EQUAL, 0, 5, COPY_OF_MEMORY);
    step(LOAD, 0, 0, ARGUMENT[2]);
    step(IF_EQUAL, 0, 2, 0);
    step(LOAD, 0, 0, ARGUMENT[2] + UPPER_HALF);
    step(IF_EQUAL, 1, 0, 0);
    step(ANSWER, 0, 0, refuse);
    step(LOAD, 0, 0, CALL);
    // Its arguments cannot be read here. Told that it does not exist, programs use `clone`.
    step(IF_EQUAL, 0, 1, number(libc::SYS_clone3));
    step(ANSWER, 0, 0, error(libc::ENOSYS));
    step(ANSWER, 0, 0, libc::SECCOMP_RET_ALLOW);
    Some(code)
}
