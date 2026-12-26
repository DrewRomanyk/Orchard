//! Puts the files of the demo into every build, and the built web client into a release build. Other
//! builds read `web/dist` at startup, so a change there needs no new build of the Host.

use std::{env, error::Error, fmt::Write, fs, path::Path};

fn main() -> Result<(), Box<dyn Error>> {
    println!("cargo:rerun-if-changed=build.rs");
    let mut list = String::new();
    if env::var("PROFILE")? == "release" {
        let dist = Path::new(&env::var("CARGO_MANIFEST_DIR")?).join("../../web/dist");
        println!("cargo:rerun-if-changed={}", dist.display());
        if dist.is_dir() {
            add(&dist, "/", &mut list)?;
        } else {
            println!("cargo:warning=web/dist is missing, so this build has no web client");
        }
    }
    write("web.rs", &list)?;
    println!("cargo:rerun-if-changed=demo");
    let mut list = String::new();
    add(Path::new("demo"), "", &mut list)?;
    write("demo.rs", &list)
}

fn write(name: &str, list: &str) -> Result<(), Box<dyn Error>> {
    let code = format!("pub static FILES: &[(&str, &[u8])] = &[\n{list}];\n");
    fs::write(Path::new(&env::var("OUT_DIR")?).join(name), code)?;
    Ok(())
}

fn add(folder: &Path, prefix: &str, list: &mut String) -> Result<(), Box<dyn Error>> {
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let name = entry.file_name().into_string().map_err(|_| "file name")?;
        let name = format!("{prefix}{name}");
        let kind = entry.file_type()?;
        if kind.is_dir() {
            add(&entry.path(), &format!("{name}/"), list)?;
        } else if kind.is_file() {
            let path = entry.path().canonicalize()?;
            writeln!(list, "    ({name:?}, include_bytes!({path:?})),")?;
        }
    }
    Ok(())
}
