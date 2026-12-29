/* Empty, for the OUT_DIR Cargo gives a crate with a build script: the
 * dependent's own build directory, where the library builds test-stub. */
fn main() {
    println!("cargo::rerun-if-changed=build.rs");
}
