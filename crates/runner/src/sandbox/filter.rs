//! What the kernel refuses a check or an agent in a room, as a small program for seccomp. Namespaces
//! close files, the network and other processes. This closes what they leave open.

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
const SOCKETS: [libc::c_int; 3] = [libc::AF_UNIX, libc::AF_INET, libc::AF_INET6];
/// Programs ask the kernel with this which networks there are. All its other protocols lead to more
/// of the kernel, such as its firewall and its modules.
const NETWORKS: (libc::c_int, libc::c_int) = (libc::AF_NETLINK, libc::NETLINK_ROUTE);

/// The old ways to change the firewall, by level and option: for IP version 4, for addresses in the
/// local network, for bridges, and for IP version 6. An agent has the rights for that in a network
/// that it makes itself, and this is much of the kernel that nobody there needs. The numbers are
/// from `linux/netfilter*`. Close to them, 66 and 67 for version 6 are ordinary ones.
const FIREWALLS: [(libc::c_int, u32); 8] = [
    (libc::SOL_IP, 64),
    (libc::SOL_IP, 65),
    (libc::SOL_IP, 96),
    (libc::SOL_IP, 97),
    (libc::SOL_IP, 128),
    (libc::SOL_IP, 129),
    (libc::SOL_IPV6, 64),
    (libc::SOL_IPV6, 65),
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Whose {
    Check,
    /// It closes in its own commands, so it may make namespaces. Codex also sets the limit for
    /// copies of its memory, and ends if it may not.
    Agent,
}

/// `None` on a processor whose calls nobody has looked up yet.
pub(super) fn filter(whose: Whose) -> Option<Vec<u8>> {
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
    let closed = [libc::SYS_clone, libc::SYS_unshare];
    for call in closed.into_iter().filter(|_| whose == Whose::Check) {
        step(IF_EQUAL, 0, 4, number(call));
        step(LOAD, 0, 0, ARGUMENT[0]);
        step(IF_ANY_BIT, 0, 1, libc::CLONE_NEWUSER.unsigned_abs());
        step(ANSWER, 0, 0, refuse);
        step(LOAD, 0, 0, CALL);
    }
    for call in [libc::SYS_socket, libc::SYS_socketpair] {
        step(IF_EQUAL, 0, 9, number(call));
        step(LOAD, 0, 0, ARGUMENT[0]);
        for (kind, skip) in SOCKETS.into_iter().zip([6, 5, 4]) {
            step(IF_EQUAL, skip, 0, kind.unsigned_abs());
        }
        step(IF_EQUAL, 0, 2, NETWORKS.0.unsigned_abs());
        step(LOAD, 0, 0, ARGUMENT[2]);
        step(IF_EQUAL, 1, 0, NETWORKS.1.unsigned_abs());
        step(ANSWER, 0, 0, error(libc::EAFNOSUPPORT));
        step(LOAD, 0, 0, CALL);
    }
    if whose == Whose::Agent {
        for (level, option) in FIREWALLS {
            step(IF_EQUAL, 0, 6, number(libc::SYS_setsockopt));
            step(LOAD, 0, 0, ARGUMENT[1]);
            step(IF_EQUAL, 0, 3, level.unsigned_abs());
            step(LOAD, 0, 0, ARGUMENT[2]);
            step(IF_EQUAL, 0, 1, option);
            step(ANSWER, 0, 0, refuse);
            step(LOAD, 0, 0, CALL);
        }
        step(ANSWER, 0, 0, libc::SECCOMP_RET_ALLOW);
        return Some(code);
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

/// Attacks show that the kernel takes the filter and uses it, see `tests/sandbox_linux.rs`. Some of
/// its answers they cannot tell from the kernel's own: most kernels do not know the second set of
/// numbers either, and no program for another processor starts here anyway. So this reads the filter
/// as the kernel does.
#[cfg(test)]
mod tests {
    use super::*;

    const REFUSED: u32 = libc::SECCOMP_RET_ERRNO | 1;
    const UNKNOWN: u32 = libc::SECCOMP_RET_ERRNO | 38;
    const NO_SUCH_KIND: u32 = libc::SECCOMP_RET_ERRNO | 97;
    const ALLOWED: u32 = libc::SECCOMP_RET_ALLOW;

    /// The answer to one call, with whole arguments.
    fn answer(processor: u32, call: u32, arguments: [u64; 3]) -> u32 {
        answer_to(Whose::Check, processor, call, arguments)
    }

    fn answer_to(whose: Whose, processor: u32, call: u32, arguments: [u64; 3]) -> u32 {
        let mut asked = Vec::new();
        asked.extend(call.to_le_bytes());
        asked.extend(processor.to_le_bytes());
        asked.extend([0; 8]);
        asked.extend(arguments.into_iter().flat_map(u64::to_le_bytes));
        let word = |bytes: &[u8]| u32::from_ne_bytes(bytes.try_into().unwrap());
        let code = filter(whose).unwrap();
        let steps: Vec<_> = code.chunks(8).collect();
        let (mut at, mut value) = (0, 0);
        loop {
            let step = steps[at];
            let what = c_uint::from(u16::from_ne_bytes([step[0], step[1]]));
            let k = word(&step[4..]);
            let yes = match what {
                LOAD => {
                    let from = usize::try_from(k).unwrap();
                    value = word(&asked[from..from + 4]);
                    at += 1;
                    continue;
                }
                ANSWER => return k,
                IF_EQUAL => value == k,
                IF_AT_LEAST => value >= k,
                IF_ANY_BIT => value & k != 0,
                _ => panic!("{what}"),
            };
            at += 1 + usize::from(step[if yes { 2 } else { 3 }]);
        }
    }

    fn asked(call: c_long, arguments: [u64; 3]) -> u32 {
        answer(PROCESSOR.unwrap(), call.try_into().unwrap(), arguments)
    }

    #[test]
    fn numbers_of_other_programs_are_not_taken_for_these() {
        let ours = PROCESSOR.unwrap();
        let getpid: u32 = libc::SYS_getpid.try_into().unwrap();
        assert_eq!(answer(ours, getpid, [0; 3]), ALLOWED);
        // The programs with 32 bits of both, and the other one.
        for other in [0x4000_0003, 0x4000_0028, ours ^ 0x89] {
            let end = libc::SECCOMP_RET_KILL_PROCESS;
            assert_eq!(answer(other, getpid, [0; 3]), end, "{other:x}");
        }
        for call in [getpid, 0, 512, 0x3FFF_FFFF] {
            assert_eq!(answer(ours, SECOND_SET | call, [0; 3]), UNKNOWN, "{call}");
        }
    }

    #[test]
    fn every_call_gets_its_own_answer() {
        // Named once more, so that none can go missing. Around a container there is often another
        // filter that gives the same answer, and then no attack can tell.
        for call in [
            libc::SYS_keyctl,
            libc::SYS_add_key,
            libc::SYS_request_key,
            libc::SYS_bpf,
            libc::SYS_perf_event_open,
            libc::SYS_userfaultfd,
            libc::SYS_io_uring_setup,
            libc::SYS_io_uring_enter,
            libc::SYS_io_uring_register,
        ] {
            assert_eq!(asked(call, [0; 3]), REFUSED, "{call}");
        }
        for call in [libc::SYS_clone, libc::SYS_unshare] {
            assert_eq!(asked(call, [0x1000_0011, 0, 0]), REFUSED);
            assert_eq!(asked(call, [0x11, 0, 0]), ALLOWED);
        }
        assert_eq!(asked(libc::SYS_clone3, [0; 3]), UNKNOWN);
        assert_eq!(asked(libc::SYS_openat, [4, 4, 1]), ALLOWED);
    }

    #[test]
    fn only_four_kinds_of_sockets_are_open() {
        for call in [libc::SYS_socket, libc::SYS_socketpair] {
            for kind in 0..64 {
                for protocol in 0..32 {
                    let open = [1, 2, 10].contains(&kind) || (kind, protocol) == (16, 0);
                    let expected = if open { ALLOWED } else { NO_SUCH_KIND };
                    let said = asked(call, [kind, 1, protocol]);
                    assert_eq!(said, expected, "{call} {kind} {protocol}");
                }
            }
        }
    }

    #[test]
    fn an_agent_gets_the_same_answers_but_for_its_own_sandbox() {
        let calls = (0..600).chain([SECOND_SET, SECOND_SET | 39]);
        for call in calls {
            for arguments in [
                [0; 3],
                [1, 1, 0],
                [16, 3, 0],
                [16, 3, 12],
                [38, 1, 0],
                [40, 1, 0],
            ] {
                let own = [
                    libc::SYS_setrlimit,
                    libc::SYS_prlimit64,
                    libc::SYS_clone,
                    libc::SYS_clone3,
                    libc::SYS_unshare,
                ];
                let ours = PROCESSOR.unwrap();
                let said = answer_to(Whose::Agent, ours, call, arguments);
                if own.contains(&call.into()) {
                    assert_eq!(said, ALLOWED, "{call}");
                } else {
                    assert_eq!(said, answer(ours, call, arguments), "{call} {arguments:?}");
                }
            }
        }
        for flags in [0x1000_0011, 0x11] {
            let clone = libc::SYS_clone.try_into().unwrap();
            let said = answer_to(Whose::Agent, PROCESSOR.unwrap(), clone, [flags, 0, 0]);
            assert_eq!(said, ALLOWED);
        }
    }

    #[test]
    fn an_agent_changes_no_firewall_the_old_way() {
        for level in 0..256 {
            for option in 0..256 {
                let call = libc::SYS_setsockopt.try_into().unwrap();
                let said = answer_to(Whose::Agent, PROCESSOR.unwrap(), call, [3, level, option]);
                let closed = match level {
                    0 => [64, 65, 96, 97, 128, 129].contains(&option),
                    41 => [64, 65].contains(&option),
                    _ => false,
                };
                assert_eq!(
                    said,
                    if closed { REFUSED } else { ALLOWED },
                    "{level} {option}"
                );
            }
        }
    }

    #[test]
    fn the_limit_for_copies_of_memory_can_only_be_read() {
        assert_eq!(asked(libc::SYS_setrlimit, [4, 1, 0]), REFUSED);
        assert_eq!(asked(libc::SYS_setrlimit, [7, 1, 0]), ALLOWED);
        // The third is where the new value is, in either half of an address.
        for value in [1, 1 << 32, u64::MAX] {
            assert_eq!(asked(libc::SYS_prlimit64, [0, 4, value]), REFUSED);
            assert_eq!(asked(libc::SYS_prlimit64, [0, 7, value]), ALLOWED);
        }
        assert_eq!(asked(libc::SYS_prlimit64, [0, 4, 0]), ALLOWED);
    }
}
