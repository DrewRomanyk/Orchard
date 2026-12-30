//! What the Host says to a tool while that works, through a named pipe in the run's private folder.

use std::{
    fs::{File, OpenOptions},
    io::{self, ErrorKind, PipeReader, Write},
    os::unix::fs::{FileTypeExt, OpenOptionsExt},
    path::Path,
    thread,
};

use rustix::fs::{OFlags, fcntl_getfl, fcntl_setfl};

/// More than this does not wait for a tool that takes nothing. It holds a whole task and many messages.
const MOST: usize = 64 * 1024 * 1024;

pub(crate) struct Mouth {
    pipe: File,
    waits: Vec<u8>,
    /// What is left would arrive without its beginning, so nothing goes out any more.
    pub is_broken: bool,
}

impl Mouth {
    /// Also open for reading, so that it opens before the tool does, and a tool that ended is no error here.
    /// The program that started the Host cannot keep it open: no child inherits it.
    pub fn open(path: &Path) -> io::Result<Self> {
        let pipe = open(OpenOptions::new().read(true).write(true), path)?;
        Ok(Self {
            pipe,
            waits: Vec::new(),
            is_broken: false,
        })
    }

    pub fn say(&mut self, more: &[u8]) {
        self.waits.extend_from_slice(more);
        while !self.waits.is_empty() && !self.is_broken {
            match self.pipe.write(&self.waits) {
                Ok(0) => break,
                Ok(n) => drop(self.waits.drain(..n)),
                Err(error) if error.kind() == ErrorKind::Interrupted => {}
                Err(error) if error.kind() == ErrorKind::WouldBlock => break,
                Err(_) => self.is_broken = true,
            }
        }
        self.is_broken |= self.waits.len() > MOST;
    }

    /// Everything is in the pipe. Whether the tool read it only the tool can say.
    pub fn is_done(&self) -> bool {
        self.waits.is_empty()
    }
}

/// The end for the tool. The guard passes everything on in a pipe without a name, because Claude Code never
/// notices the end of one with a name (2.1.354 on a Mac), and would stay after its result. We
/// found no report of that. It can go once the tests in `words_to_claude` with the real one pass without it on a
/// Mac. If the Host is gone
/// by now nobody holds the other end, and then this must not wait for it: the guard would stay for good. So the
/// tool finds the end of its input.
pub(crate) fn ear(path: &Path) -> io::Result<PipeReader> {
    let mut named = open(OpenOptions::new().read(true), path)?;
    let flags = fcntl_getfl(&named)?;
    fcntl_setfl(&named, flags - OFlags::NONBLOCK)?;
    let (ear, mut says) = io::pipe()?;
    // It ends with the input, or with the guard. No child inherits its end.
    thread::Builder::new().spawn(move || io::copy(&mut named, &mut says))?;
    Ok(ear)
}

fn open(how: &mut OpenOptions, path: &Path) -> io::Result<File> {
    let flags = (OFlags::NONBLOCK | OFlags::NOFOLLOW).bits();
    let file = how.custom_flags(flags.cast_signed()).open(path)?;
    if !file.metadata()?.file_type().is_fifo() {
        return Err(io::Error::other("the way in is no pipe"));
    }
    Ok(file)
}
