# Program build flavors. The feature set decides which instructions exist:
#   devnet-faucet     -> `faucet` (mock USDC minting)
#   authority-oracle  -> `post_price`, replacing Pyth with an authority-signed oracle
DEVNET_FEATURES := devnet-faucet
LOCAL_FEATURES  := devnet-faucet authority-oracle

# The client IDL is the superset of every flavor, so app/keeper/scripts can
# call any instruction a deployed flavor might expose.
IDL_FEATURES := devnet-faucet authority-oracle
IDL_OUT      := target/idl/epoch.json
IDL_COPIES   := app/src/lib/epoch_idl.json keeper/src/epoch_idl.json
# Anchor's TypeScript type for the IDL, used as `Program<Epoch>`.
TYPES_OUT    := target/types/epoch.ts
TYPES_COPIES := app/src/lib/epoch_types.ts keeper/src/epoch_types.ts

.PHONY: check fmt clippy test build build-devnet build-local idl idl-check anchor-test clean

check: fmt clippy test idl-check

fmt:
	cargo fmt --all -- --check

clippy:
	cargo clippy --all-targets -- -D warnings
	cargo clippy -p epoch --all-targets --features "$(LOCAL_FEATURES)" -- -D warnings

# Some test files only compile under a feature, so run every flavor.
test:
	cargo test
	cargo test -p epoch --features "$(DEVNET_FEATURES)"
	cargo test -p epoch --features "$(LOCAL_FEATURES)"

build: build-devnet

# The artifact deployed to devnet.
build-devnet:
	anchor build -- --features "$(DEVNET_FEATURES)"

# The artifact `bun run local:up` deploys to a local validator.
build-local:
	cargo build-sbf --manifest-path programs/epoch/Cargo.toml --features "$(LOCAL_FEATURES)"

# Regenerate the client IDL and copy it everywhere it is consumed.
idl:
	@mkdir -p target/types
	anchor idl build -p epoch -o $(IDL_OUT) -t $(TYPES_OUT) -- --features "$(IDL_FEATURES)"
	@for f in $(IDL_COPIES); do cp $(IDL_OUT) $$f && echo "updated $$f"; done
	@for f in $(TYPES_COPIES); do cp $(TYPES_OUT) $$f && echo "updated $$f"; done

# Fail if a committed IDL copy no longer matches the program source.
idl-check:
	@mkdir -p target/idl target/types
	@anchor idl build -p epoch -o $(IDL_OUT).check -t $(TYPES_OUT).check -- --features "$(IDL_FEATURES)" >target/idl/check.log 2>&1 \
		|| { cat target/idl/check.log; exit 1; }
	@status=0; \
	for f in $(IDL_COPIES); do \
		if cmp -s $(IDL_OUT).check $$f; then echo "ok    $$f"; \
		else echo "STALE $$f (run: make idl)"; status=1; fi; \
	done; \
	for f in $(TYPES_COPIES); do \
		if cmp -s $(TYPES_OUT).check $$f; then echo "ok    $$f"; \
		else echo "STALE $$f (run: make idl)"; status=1; fi; \
	done; rm -f $(IDL_OUT).check $(TYPES_OUT).check; exit $$status

anchor-test:
	anchor test -- --features "$(DEVNET_FEATURES)"

clean:
	cargo clean
