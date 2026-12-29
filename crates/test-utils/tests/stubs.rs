use gtbuchanan_test_utils::Sandbox;
use std::path::Path;
use std::process::{Command, Output};

/// What `program` did when run with `args`, or `None` when it couldn't
/// run at all.
fn run(sandbox: &Sandbox, program: &Path, args: &[&str]) -> Option<Output> {
    sandbox.spawning(|| Command::new(program).args(args).output().ok())
}

fn stdout(output: Option<Output>) -> Option<Vec<u8>> {
    output.map(|output| output.stdout)
}

#[test]
fn copies_an_executable_that_runs() {
    let sandbox = Sandbox::new();
    let from = sandbox.answering_stub("from/hello", "");
    let to = format!("to/hello{}", std::env::consts::EXE_SUFFIX);

    sandbox.copy_executable(&from, &to);

    /* The copy is a stub in its own right, recording under its own name. */
    let _ = run(&sandbox, &sandbox.root().join(to), &["ran"]);
    assert_eq!(sandbox.recorded_args("to/hello"), Some(vec!["ran".into()]));
}

#[test]
fn answers_exactly_what_it_was_given() {
    let sandbox = Sandbox::new();
    let stub = sandbox.answering_stub("bin/dialog", r#"{"text":"it's"}"#);

    assert_eq!(
        stdout(run(&sandbox, &stub, &[])).as_deref(),
        Some(&br#"{"text":"it's"}"#[..])
    );
}

#[test]
fn records_each_argument_it_ran_with() {
    let sandbox = Sandbox::new();
    let stub = sandbox.answering_stub("bin/dialog", "");

    let _ = run(&sandbox, &stub, &["text", "-i", "two words"]);

    assert_eq!(
        sandbox.recorded_args("bin/dialog"),
        Some(vec!["text".into(), "-i".into(), "two words".into()]),
    );
}

#[test]
fn has_no_arguments_when_it_never_ran() {
    let sandbox = Sandbox::new();
    let _ = sandbox.answering_stub("bin/dialog", "");

    assert_eq!(sandbox.recorded_args("bin/dialog"), None);
}

#[test]
fn records_a_variable_it_was_asked_for() {
    let sandbox = Sandbox::new();
    let stub = sandbox.answering_stub("bin/tool", "");
    sandbox.record_env("bin/tool", "TOOL_TOKEN");

    let _ = sandbox.spawning(|| Command::new(&stub).env("TOOL_TOKEN", "t0k").output().ok());

    assert_eq!(
        sandbox.recorded_env("bin/tool", "TOOL_TOKEN").as_deref(),
        Some("t0k")
    );
}

#[test]
fn records_no_value_for_a_variable_that_was_unset() {
    let sandbox = Sandbox::new();
    let stub = sandbox.answering_stub("bin/tool", "");
    sandbox.record_env("bin/tool", "TOOL_TOKEN");

    let _ = sandbox.spawning(|| Command::new(&stub).env_remove("TOOL_TOKEN").output().ok());

    assert_eq!(sandbox.recorded_env("bin/tool", "TOOL_TOKEN"), None);
}

#[test]
fn records_only_the_variables_it_was_asked_for() {
    let sandbox = Sandbox::new();
    let stub = sandbox.answering_stub("bin/tool", "");
    sandbox.record_env("bin/tool", "TOOL_TOKEN");

    let _ = sandbox.spawning(|| {
        Command::new(&stub)
            .env("TOOL_TOKEN", "t0k")
            .env("TOOL_OTHER", "x")
            .output()
            .ok()
    });

    assert_eq!(sandbox.recorded_env("bin/tool", "TOOL_OTHER"), None);
}

#[test]
fn records_what_the_last_run_had() {
    let sandbox = Sandbox::new();
    let stub = sandbox.answering_stub("bin/tool", "");
    sandbox.record_env("bin/tool", "TOOL_TOKEN");

    let _ = sandbox.spawning(|| {
        Command::new(&stub).env("TOOL_TOKEN", "first").output().ok();
        Command::new(&stub).env_remove("TOOL_TOKEN").output().ok()
    });

    assert_eq!(sandbox.recorded_env("bin/tool", "TOOL_TOKEN"), None);
}

#[test]
fn records_the_directory_it_ran_in() {
    let sandbox = Sandbox::new();
    let stub = sandbox.answering_stub("bin/tool", "");
    let dir = sandbox.root().join("wt");
    std::fs::create_dir(&dir).unwrap();

    let _ = sandbox.spawning(|| Command::new(&stub).current_dir(&dir).output().ok());

    assert_eq!(
        sandbox.recorded_cwd("bin/tool"),
        Some(std::fs::canonicalize(dir).unwrap())
    );
}

#[test]
fn has_no_directory_when_it_never_ran() {
    let sandbox = Sandbox::new();
    let _ = sandbox.answering_stub("bin/tool", "");

    assert_eq!(sandbox.recorded_cwd("bin/tool"), None);
}

#[test]
fn counts_each_run() {
    let sandbox = Sandbox::new();
    let stub = sandbox.answering_stub("bin/tool", "");

    let _ = run(&sandbox, &stub, &[]);
    let _ = run(&sandbox, &stub, &[]);

    assert_eq!(sandbox.runs("bin/tool"), 2);
}

#[test]
fn counts_no_runs_when_it_never_ran() {
    let sandbox = Sandbox::new();
    let _ = sandbox.failing_stub("bin/tool", 1);

    assert_eq!(sandbox.runs("bin/tool"), 0);
}

#[test]
fn exits_with_the_code_it_was_given() {
    let sandbox = Sandbox::new();
    let stub = sandbox.failing_stub("bin/tool", 3);

    let code = run(&sandbox, &stub, &[]).and_then(|output| output.status.code());

    assert_eq!(code, Some(3));
}

#[test]
fn answers_the_case_for_its_arguments() {
    let sandbox = Sandbox::new();
    let stub = sandbox.answering_stub("bin/tool", "default");
    sandbox.answer_when("bin/tool", &["ls"], "listed");

    assert_eq!(
        stdout(run(&sandbox, &stub, &["ls"])).as_deref(),
        Some(&b"listed"[..])
    );
}

#[test]
fn answers_as_usual_for_other_arguments() {
    let sandbox = Sandbox::new();
    let stub = sandbox.answering_stub("bin/tool", "default");
    sandbox.answer_when("bin/tool", &["ls"], "listed");

    assert_eq!(
        stdout(run(&sandbox, &stub, &["ls", "-a"])).as_deref(),
        Some(&b"default"[..])
    );
}

#[test]
fn succeeds_in_an_answered_case_of_a_failing_stub() {
    let sandbox = Sandbox::new();
    let stub = sandbox.failing_stub("bin/tool", 1);
    sandbox.answer_when("bin/tool", &["ls"], "listed");

    let code = run(&sandbox, &stub, &["ls"]).and_then(|output| output.status.code());

    assert_eq!(code, Some(0));
}

#[test]
fn exits_with_the_code_of_a_failing_case() {
    let sandbox = Sandbox::new();
    let stub = sandbox.answering_stub("bin/tool", "default");
    sandbox.fail_when("bin/tool", &["ls"], 3);

    let code = run(&sandbox, &stub, &["ls"]).and_then(|output| output.status.code());

    assert_eq!(code, Some(3));
}

#[test]
fn prints_nothing_in_a_failing_case() {
    let sandbox = Sandbox::new();
    let stub = sandbox.answering_stub("bin/tool", "default");
    sandbox.fail_when("bin/tool", &["ls"], 3);

    assert_eq!(
        stdout(run(&sandbox, &stub, &["ls"])).as_deref(),
        Some(&b""[..])
    );
}

#[test]
fn is_found_by_name_through_path() {
    let sandbox = Sandbox::new();
    let _ = sandbox.answering_stub("bin/dialog", "found");

    let output = sandbox.spawning(|| {
        Command::new("dialog")
            .env("PATH", sandbox.path_with("bin"))
            .output()
            .ok()
    });

    assert_eq!(stdout(output).as_deref(), Some(&b"found"[..]));
}

#[cfg(unix)]
#[test]
fn records_the_arguments_before_running_its_body() {
    let sandbox = Sandbox::new();
    let stub = sandbox.recording_stub("bin/tool", "exit 3\n");

    let _ = run(&sandbox, &stub, &["status"]);

    assert_eq!(
        sandbox.recorded_args("bin/tool"),
        Some(vec!["status".into()])
    );
}

#[cfg(unix)]
#[test]
fn runs_its_body_after_recording() {
    let sandbox = Sandbox::new();
    let stub = sandbox.recording_stub("bin/tool", "printf '%s' \"$#\"\n");

    assert_eq!(
        stdout(run(&sandbox, &stub, &["a", "b"])).as_deref(),
        Some(&b"2"[..])
    );
}
