use std::{
    env, fmt,
    io::{self, BufRead, IsTerminal},
    path::PathBuf,
    process::ExitCode,
    sync::Arc,
    time::Duration,
};

use orchard_host::{
    Door, Files, Host, Limits, RunFile, Settings, bridge,
    data::DataFolder,
    desk::{OwnerDesk, WorkerDesk},
    own_name,
};

const USAGE: &str = "\
Usage:
  orchard serve [--port 4777] [--data <folder>] [--web <folder>] [--print-link]
      Run Orchard on this computer. The terminal shows a link to sign in.
      --port 0       takes any free port
      --data         keeps everything here instead of the usual private folder
      --web          serves this build of the client
      --print-link   shows the link even if the output is not a terminal

  orchard mcp --run <file>
      Offer the tools of one run to a model over MCP. Orchard starts this itself.";

/// Until the parts behind the Host are joined, every operation says that it is not connected.
struct NotConnected;

impl OwnerDesk for NotConnected {}
impl WorkerDesk for NotConnected {}

fn main() -> ExitCode {
    let mut args = env::args().skip(1);
    let outcome = match args.next().as_deref() {
        Some("serve") => Serve::from_args(args).and_then(serve),
        Some("mcp") => mcp(args),
        Some("help" | "--help" | "-h") => {
            println!("{USAGE}");
            Ok(())
        }
        _ => Err(Stop::Usage("Say what to do.".into())),
    };
    match outcome {
        Ok(()) => ExitCode::SUCCESS,
        Err(stop) => {
            eprintln!("{stop}");
            ExitCode::from(if matches!(stop, Stop::Usage(_)) { 2 } else { 1 })
        }
    }
}

enum Stop {
    Usage(String),
    Failed(String),
}

impl fmt::Display for Stop {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Usage(why) => write!(f, "{why}\n\n{USAGE}"),
            Self::Failed(why) => write!(f, "Orchard cannot run. {why}"),
        }
    }
}

impl From<io::Error> for Stop {
    fn from(error: io::Error) -> Self {
        Self::Failed(error.to_string())
    }
}

struct Serve {
    port: u16,
    data: Option<PathBuf>,
    web: Option<PathBuf>,
    print_link: bool,
}

impl Serve {
    fn from_args(mut args: impl Iterator<Item = String>) -> Result<Self, Stop> {
        let mut serve = Self {
            port: 4777,
            data: DataFolder::standard(),
            web: None,
            print_link: false,
        };
        while let Some(flag) = args.next() {
            let mut value = || {
                let missing = Stop::Usage(format!("{flag} needs a value."));
                args.next().ok_or(missing)
            };
            match flag.as_str() {
                "--port" => serve.port = port(&value()?)?,
                "--data" => serve.data = Some(value()?.into()),
                "--web" => serve.web = Some(value()?.into()),
                "--print-link" => serve.print_link = true,
                _ => return Err(Stop::Usage(format!("Orchard does not know {flag}."))),
            }
        }
        Ok(serve)
    }
}

/// Browsers leave port 80 out of the address, and the Host compares the address exactly.
fn port(text: &str) -> Result<u16, Stop> {
    let port = text.parse().ok().filter(|port| *port != 80);
    port.ok_or_else(|| Stop::Usage(format!("{text} is not a port Orchard can use.")))
}

fn serve(serve: Serve) -> Result<(), Stop> {
    let place = serve.data.as_ref().ok_or_else(|| {
        Stop::Usage("There is no home folder, so say where to keep data with --data.".into())
    })?;
    let data = DataFolder::open(place)?;
    let runtime = tokio::runtime::Runtime::new()?;
    let outcome = runtime.block_on(host(&serve, &data));
    // Before the folder is given back, so nothing of this Host can still write to it.
    runtime.shutdown_timeout(Duration::from_secs(1));
    drop(data);
    outcome
}

async fn host(serve: &Serve, data: &DataFolder) -> Result<(), Stop> {
    let files = match &serve.web {
        Some(folder) => Files::read(folder),
        None => Files::standard(),
    };
    let settings = Settings {
        port: serve.port,
        owner: env::var("USER").unwrap_or_else(|_| "Owner".into()),
        files: files?,
        limits: Limits::default(),
        key: data.host_key()?,
    };
    let host = Host::bind(settings, Arc::new(NotConnected)).await?;
    let stop = told_to_stop()?;
    println!("Orchard runs at http://{}", own_name(host.port()));
    println!("It keeps its data in {}", data.path().display());
    if serve.print_link || io::stdout().is_terminal() {
        offer_links(host.door(), host.port());
    } else {
        eprintln!(
            "The sign-in link is not shown, because this output is not a terminal. Whoever can \
             read the output, such as a log file, could sign in with it. Run Orchard in a \
             terminal, or add --print-link if only you can read the output."
        );
    }
    if !host.run(stop).await {
        eprintln!("Orchard stopped before everything in progress was finished.");
    }
    Ok(())
}

/// Ready when someone presses Ctrl-C or the system asks Orchard to end.
#[cfg(unix)]
fn told_to_stop() -> io::Result<impl Future<Output = ()>> {
    use tokio::signal::unix::{SignalKind, signal};
    let mut interrupt = signal(SignalKind::interrupt())?;
    let mut terminate = signal(SignalKind::terminate())?;
    Ok(async move {
        tokio::select! {
            _ = interrupt.recv() => {}
            _ = terminate.recv() => {}
        }
    })
}

#[cfg(not(unix))]
fn told_to_stop() -> io::Result<impl Future<Output = ()>> {
    Ok(async {
        let _ = tokio::signal::ctrl_c().await;
    })
}

/// Shows a link now and another one for each Enter. Nothing else ever contains a code.
fn offer_links(door: Arc<Door>, port: u16) {
    show_link(&door, port);
    std::thread::spawn(move || {
        for _ in io::stdin().lock().lines().map_while(Result::ok) {
            show_link(&door, port);
        }
    });
}

fn show_link(door: &Door, port: u16) {
    println!(
        "\nSign in: http://{}/#code={}",
        own_name(port),
        door.new_code()
    );
    println!("It works once, for 10 minutes. Press Enter for a new link.");
}

fn mcp(mut args: impl Iterator<Item = String>) -> Result<(), Stop> {
    let (Some("--run"), Some(path), None) = (args.next().as_deref(), args.next(), args.next())
    else {
        return Err(Stop::Usage(
            "`orchard mcp` needs --run and the file of the run.".into(),
        ));
    };
    let run = RunFile::read(path.as_ref())
        .map_err(|error| Stop::Failed(format!("The run file {path} cannot be used: {error}")))?;
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    let outcome = runtime.block_on(bridge::run(run));
    // Reading standard input cannot be interrupted, so do not wait for it.
    runtime.shutdown_background();
    Ok(outcome?)
}
