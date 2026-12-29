//! Stub commands for a [`Sandbox`]: the native stubs, which copy in this
//! crate's `test-stub` program and run on every OS, and the sh stubs, which
//! run only on Unix.

use crate::Sandbox;
use std::fs;

mod native;
#[cfg(unix)]
mod shell;

impl Sandbox {
    /// The arguments the `recording_stub`,
    /// [`answering_stub`](Self::answering_stub) or
    /// [`failing_stub`](Self::failing_stub) at `relative` last ran with,
    /// or `None` when it never ran.
    #[must_use]
    pub fn recorded_args(&self, relative: &str) -> Option<Vec<String>> {
        let args = fs::read_to_string(self.root.join(relative).with_added_extension("args"));
        args.ok()
            .map(|args| args.lines().map(str::to_owned).collect())
    }
}
