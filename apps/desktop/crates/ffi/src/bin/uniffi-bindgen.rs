//! Swift/Kotlin binding generator for `ppipac-core-ffi`.
//!
//! Run from `apps/desktop`:
//!
//! ```sh
//! cargo run -p ppipac-core-ffi --features cli --bin uniffi-bindgen -- \
//!   generate --library target/debug/libppipac_core_ffi.so \
//!   --language swift --out-dir ../ios/Rust/include
//! ```

fn main() {
    uniffi::uniffi_bindgen_main()
}
