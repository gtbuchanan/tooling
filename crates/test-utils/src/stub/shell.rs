//! The sh stubs, which run a script the test writes and so run only on Unix.

use crate::Sandbox;
use std::fs;
use std::path::PathBuf;

impl Sandbox {
    /// Writes an executable shell script at `relative`, creating its parent
    /// directories. Termux has no /bin/sh, so the shebang names the sh on
    /// PATH.
    ///
    /// # Panics
    ///
    /// When PATH holds no sh, or the script can't be written.
    pub fn stub(&self, relative: &str, body: &str) {
        use std::os::unix::fs::PermissionsExt;

        let sh = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
            .map(|dir| dir.join("sh"))
            .find(|candidate| candidate.is_file())
            .expect("an sh on PATH");
        let path = self.root.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let _lock = crate::spawn_lock();
        fs::write(&path, format!("#!{}\n{body}", sh.display())).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    /// A stub at `relative` that records its arguments for
    /// [`recorded_args`](Self::recorded_args), then runs `body`. Its path,
    /// for a caller that runs it by name rather than through PATH.
    ///
    /// # Panics
    ///
    /// When the stub can't be written.
    #[must_use]
    pub fn recording_stub(&self, relative: &str, body: &str) -> PathBuf {
        /* The path is written in, since a stub may run outside the sandbox's
         * environment. The list is renamed into place, so a test polling for
         * a stub run in the background never reads it half written. */
        let path = self.root.join(relative);
        let args = path.with_added_extension("args").display().to_string();
        self.stub(
            relative,
            &format!(
                "for arg in \"$@\"; do printf '%s\\n' \"$arg\"; done >'{args}.partial'\nmv '{args}.partial' '{args}'\n{body}"
            ),
        );
        path
    }
}
