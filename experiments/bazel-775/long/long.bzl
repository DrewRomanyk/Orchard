load("@rules_rust//rust:defs.bzl", "rust_binary", "rust_library", "rust_test")
load("@rules_shell//shell:sh_test.bzl", "sh_test")

def library(name, deps, extra = [], data = [], env = {}):
    rust_library(
        name = "orchard_" + name,
        srcs = native.glob(["crates/" + name + "/src/**/*.rs"], exclude = ["crates/" + name + "/src/export.rs", "crates/" + name + "/src/main.rs"]),
        crate_root = "crates/" + name + "/src/lib.rs",
        edition = "2024",
        version = "0.1.0",
        rustc_flags = ["--forbid=unsafe_code", "-Cdebuginfo=line-tables-only"],
        rustc_env = env,
        compile_data = data,
        deps = extra + ["@crates//:" + d for d in deps],
    )

def journey(name, file, case, deps, data):
    rust_test(
        name = name + "_bin",
        tags = ["manual"],
        crate_root = "journeys/" + file + ".rs",
        srcs = ["journeys/" + file + ".rs", "journeys/program/mod.rs", "journeys/lasting.rs"] + [
            "crates/runner/tests/common/" + d + ".rs"
            for d in ["alone", "own_program", "protection", "written_program"]
        ],
        rustc_env = {"CARGO_BIN_EXE_orchard": "target/debug/orchard", "CARGO_TARGET_TMPDIR": "target/tmp"},
        edition = "2024",
        rustc_flags = ["--forbid=unsafe_code", "-Cdebuginfo=line-tables-only"],
        deps = [":orchard_host"] + deps + ["@crates//:tempfile", "@crates//:sqlx"],
    )
    sh_test(
        name = name,
        srcs = ["run-long.sh"],
        args = ["$(rootpath :" + name + "_bin)", case],
        data = [":" + name + "_bin"] + data,
        tags = ["no-cache", "external"],
    )

def desktop(name, file, data):
    sh_test(
        name = name,
        srcs = ["run-long.sh"],
        args = ["page", file],
        data = data + ["web/tests/host/" + file + ".spec.ts"],
        tags = ["no-cache", "external"],
    )
