# Demo flow (testnet, ~3 minutes)

Setup: two Freighter wallets (Client, Engineer) funded from Friendbot;
contract deployed to testnet, `CONTRACT_ID` set in `demo/wallet_demo.js`.

1. **Fund** — Client calls `init(client, engineer, native XLM SAC,
   [400, 350, 250] XLM in stroops, deadline)`. Show 1000 XLM leaving the
   client wallet into the contract; `milestones()` shows 3 × Funded.
2. **Proof** — Engineer hashes the foundation inspection report (SHA-256)
   and calls `submit_proof(0, hash)`. Status → ProofSubmitted.
3. **Release** — Client reviews the report off-chain, calls `approve(0)`.
   Engineer balance +400 XLM; event `released(0, 4000000000)`.
4. **Dispute** — Engineer submits proof for milestone 1; client calls
   `dispute(1)`. Show `approve(1)` now fails — funds frozen, nobody can
   unilaterally take them.
5. **Refund** — After the deadline, client calls `refund_expired()`:
   350 (disputed) + 250 (untouched) = 600 XLM back, contract balance 0.

Offline fallback if testnet is down: `python3 demo/simulate.py` runs the
identical scenario and guard checks locally.
