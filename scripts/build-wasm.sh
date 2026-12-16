#!/usr/bin/env bash
# Build rust/crumboff-core to wasm/crumboff_core.wasm (optional component).
# The extension works fully without it (pure-JS fallback); see docs/ARCHITECTURE.md.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH"
CARGO="${CARGO:-cargo}"
"$CARGO" build --release --target wasm32-unknown-unknown --manifest-path rust/crumboff-core/Cargo.toml
mkdir -p wasm
cp rust/crumboff-core/target/wasm32-unknown-unknown/release/crumboff_core.wasm wasm/crumboff_core.wasm
ls -la wasm/crumboff_core.wasm
