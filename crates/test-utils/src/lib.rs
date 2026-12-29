//! Fixtures for testing a built program in a temporary directory, against
//! stub commands. [`Sandbox::answering_stub`] and [`Sandbox::failing_stub`]
//! copy in a native program and run on every OS, so an integration test built
//! on them runs on Windows too. `Sandbox::stub` and
//! `Sandbox::recording_stub` take an sh body for behavior the native
//! program lacks, and so run only on Unix; extend the native program rather
//! than reach for them when a test should cover Windows.

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};

mod stub;

/* A child forked while another thread holds a stub open for writing keeps
 * that descriptor until it execs, and exec of a file open for writing fails
 * with ETXTBSY. Writing a stub and spawning a child take this lock, so no
 * fork overlaps a write.
 */
static SPAWN: Mutex<()> = Mutex::new(());

pub(crate) fn spawn_lock() -> MutexGuard<'static, ()> {
    SPAWN.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A temporary directory, removed when dropped.
pub struct Sandbox {
    root: PathBuf,
}

impl Sandbox {
    /// Creates an empty sandbox, unique to this process and call. A
    /// directory a killed run left under the same name is cleared first.
    ///
    /// # Panics
    ///
    /// When the directory can't be created.
    #[must_use]
    pub fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let root = std::env::temp_dir().join(format!(
            "gtbuchanan-sandbox-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed),
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        Self { root }
    }

    /// The sandbox's root directory.
    #[must_use]
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Copies the executable `from` to `relative`, creating its parent
    /// directories, under the lock that keeps forks clear of stub writes.
    ///
    /// # Panics
    ///
    /// When `from` can't be copied.
    pub fn copy_executable(&self, from: &Path, relative: &str) {
        let path = self.root.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let _lock = spawn_lock();
        fs::copy(from, path).unwrap();
    }

    /// Runs `command` to completion and collects its output, spawning it
    /// under the lock that keeps forks clear of stub writes. The command, and
    /// every stub it runs, sees the sandbox's root as `SANDBOX`, so a stub
    /// writes under `"$SANDBOX"` with no path pasted into its script.
    ///
    /// # Panics
    ///
    /// When the command can't be spawned or waited on.
    #[must_use]
    pub fn output(&self, command: &mut Command) -> Output {
        self.output_with_stdin(command, &[])
    }

    /// As [`Sandbox::output`], with `stdin` written to the command's
    /// standard input once it has started.
    ///
    /// # Panics
    ///
    /// When the command can't be spawned, written to, or waited on.
    #[must_use]
    pub fn output_with_stdin(&self, command: &mut Command, stdin: &[u8]) -> Output {
        use std::io::Write;
        let mut child = {
            let _lock = spawn_lock();
            command
                .env("SANDBOX", &self.root)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .unwrap()
        };
        /* A child that exits before reading its input breaks the pipe, and
         * panicking on that would hide its own exit status and stderr. */
        if let Err(error) = child.stdin.take().unwrap().write_all(stdin) {
            assert_eq!(error.kind(), std::io::ErrorKind::BrokenPipe, "{error}");
        }
        child.wait_with_output().unwrap()
    }

    /// Runs `spawning`, code under test that starts processes itself, under
    /// the lock that keeps forks clear of stub writes. Without it, a fork
    /// there can hold another test's stub open for writing, and that test's
    /// exec of it fails with ETXTBSY.
    pub fn spawning<T>(&self, spawning: impl FnOnce() -> T) -> T {
        let _lock = spawn_lock();
        spawning()
    }

    /// PATH with the sandbox's `relative` directory searched first.
    ///
    /// # Panics
    ///
    /// When a PATH entry holds the separator character.
    #[must_use]
    pub fn path_with(&self, relative: &str) -> OsString {
        std::env::join_paths(std::iter::once(self.root.join(relative)).chain(
            std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()),
        ))
        .unwrap()
    }

    /// The contents of `relative`, or `None` when nothing wrote it.
    #[must_use]
    pub fn read(&self, relative: &str) -> Option<String> {
        fs::read_to_string(self.root.join(relative)).ok()
    }

    /// Whether anything wrote `relative`.
    #[must_use]
    pub fn exists(&self, relative: &str) -> bool {
        self.root.join(relative).exists()
    }
}

impl Default for Sandbox {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

#[cfg(test)]
mod tests {
    use super::Sandbox;
    use std::fs;
    use std::process::Command;

    #[test]
    fn runs_a_command_that_sees_the_root_as_sandbox() {
        let sandbox = Sandbox::new();
        let stub = sandbox.answering_stub("bin/tool", "");
        sandbox.record_env("bin/tool", "SANDBOX");

        let _ = sandbox.output(&mut Command::new(stub));

        assert_eq!(
            sandbox.recorded_env("bin/tool", "SANDBOX").map(Into::into),
            Some(sandbox.root().to_path_buf()),
        );
    }

    #[test]
    fn collects_what_the_command_printed() {
        let sandbox = Sandbox::new();
        let stub = sandbox.answering_stub("bin/tool", "printed");

        let output = sandbox.output(&mut Command::new(stub));

        assert_eq!(output.stdout, b"printed");
    }

    #[cfg(unix)]
    #[test]
    fn writes_stdin_to_the_command() {
        let sandbox = Sandbox::new();
        sandbox.stub("bin/echo-in", "cat\n");

        let output = sandbox.output_with_stdin(
            &mut Command::new(sandbox.root().join("bin/echo-in")),
            b"typed",
        );

        assert_eq!(output.stdout, b"typed");
    }

    #[test]
    fn reports_a_command_that_exits_without_reading_its_stdin() {
        let sandbox = Sandbox::new();
        let stub = sandbox.failing_stub("bin/tool", 3);

        /* More than a pipe buffer holds, so the write outlives the child. */
        let output = sandbox.output_with_stdin(&mut Command::new(stub), &vec![b'x'; 1 << 20]);

        assert_eq!(output.status.code(), Some(3));
    }

    #[test]
    fn reads_what_was_written_under_the_root() {
        let sandbox = Sandbox::new();
        fs::write(sandbox.root().join("note"), "written").unwrap();

        assert_eq!(sandbox.read("note").as_deref(), Some("written"));
    }

    #[test]
    fn reads_nothing_where_nothing_was_written() {
        let sandbox = Sandbox::new();

        assert_eq!(sandbox.read("note"), None);
    }

    #[test]
    fn finds_what_was_written_under_the_root() {
        let sandbox = Sandbox::new();
        fs::write(sandbox.root().join("note"), "").unwrap();

        assert!(sandbox.exists("note"));
    }

    #[test]
    fn finds_nothing_where_nothing_was_written() {
        let sandbox = Sandbox::new();

        assert!(!sandbox.exists("note"));
    }

    #[test]
    fn creates_its_root_by_default() {
        let sandbox = Sandbox::default();

        assert!(sandbox.root().is_dir());
    }
}
