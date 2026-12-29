# gtbuchanan-test-utils

Helpers for integration tests of a command-line program. Each test gets its own temporary directory, a `Sandbox`. The test puts fake versions of the commands the program calls there, runs the program, and then checks what the fakes were asked to do. Add the crate under `[dev-dependencies]`.

## Running a program in a sandbox

`Sandbox::new()` creates the directory, and dropping the sandbox deletes it. Run the program with `output`, or with `output_with_stdin` to give it input. The program, and every stub it starts, finds the sandbox's path in the `SANDBOX` environment variable. `path_with("bin")` returns a `PATH` that searches the sandbox's `bin` directory first, so the program finds the stubs before the real commands. `read` and `exists` check the files the program wrote.

```rust
use std::process::Command;

use gtbuchanan_test_utils::Sandbox;

#[test]
fn runs_git_once() {
    let sandbox = Sandbox::new();
    sandbox.answering_stub("bin/git", "main\n");

    let output = sandbox.output(
        Command::new(env!("CARGO_BIN_EXE_my-tool")).env("PATH", sandbox.path_with("bin")),
    );

    assert!(output.status.success());
    assert_eq!(sandbox.runs("bin/git"), 1);
}
```

## Native and shell stubs

A stub stands in for a real command. There are two kinds:

- **Native stubs** work on every OS, Windows included. `answering_stub` prints a fixed answer and exits 0. `failing_stub` prints nothing and exits with the code you give it. `answer_when` and `fail_when` change that for one exact list of arguments. Each native stub records its runs, which the test reads back with:
  - `recorded_args`: the arguments of its last run
  - `runs`: how many times it ran
  - `recorded_cwd`: the directory its last run started in
  - `recorded_env`: the value of an environment variable that `record_env` asked it to record
- **Shell stubs** run an `sh` script the test writes, so they work only on Unix. `stub` runs the script, and `recording_stub` also records the arguments for `recorded_args`. When a test should run on Windows too, add what it needs to the native stub instead.

The native stubs are copies of this crate's `test-stub` program. Cargo doesn't build a dependency's programs for your tests, so the crate builds `test-stub` itself, with escargot, the first time a test asks for a native stub.

## Starting processes from parallel tests

Tests run in parallel threads. On Unix, a child process started while another thread is writing a stub inherits that open file, and running the stub then fails with "Text file busy" (ETXTBSY). So writing a stub and starting a process take the same lock. `output` takes it for you. When the code under test starts processes itself, call it inside `sandbox.spawning(|| ...)` so it takes the lock too.
