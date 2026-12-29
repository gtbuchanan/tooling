use gtbuchanan_test_utils::Sandbox;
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
