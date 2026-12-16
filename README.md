# Milestone Escrow — construction progress payments on Stellar

A client locks XLM in a Soroban contract split into milestones; the
engineer submits a proof hash per milestone; the client approves to
release payment or disputes to freeze it; unreleased funds refund to the
client after the deadline. Built for real cross-border construction
payments (progress payments without trusting an intermediary), by a civil
engineer who has run milestone-based site payments for six years.

**Demo video:** [demo-video.mp4](demo-video.mp4) (54s, full testnet run)

**Who it's for:** cross-border construction progress payments — a client
funds milestones up front, the engineer proves each stage with a hash,
payment releases on approval, disputes freeze instead of vanishing, and
unreleased money refunds automatically after the deadline. No trusted
intermediary holding the cash.

```
Funded --submit_proof--> ProofSubmitted --approve--> Released
   |                           |
   |                           +--dispute--> Disputed --deadline--> Refunded
   +--deadline--> Refunded
```


## Live on Stellar testnet (deployed 2026-12-16)

- **Contract ID:** `CANOG4OTL6P2NWNJ4BMPBDSWCI5DC5WFVQWPAKAUFUJ3YKXIYY5UZ4EU`
- Explorer: https://stellar.expert/explorer/testnet/contract/CANOG4OTL6P2NWNJ4BMPBDSWCI5DC5WFVQWPAKAUFUJ3YKXIYY5UZ4EU
- Client wallet: `GDMKUIVD76CFUN6LPW4FEEQBPPXDCSOA6IYBJ4XFIFPB4XWOP5MHCXLB`
- Engineer wallet: `GBQIA6N2X323624BIAUEIGXIQM4YK3ICF5XHYHK46KJVRLECX2N5FLIP`

Full dual-wallet run executed on testnet, every step SUCCESS:

| Step | Tx hash |
|---|---|
| upload wasm | `6ae750853286c5901fd49c8ec145c7a1ce3221a8a05e3e34d217a62e6ba97894` |
| create contract | `b79593a4c16762f1b68ed97625c97ceb6de4382bbb6a6a8bbfae88154859e017` |
| init 400/350/250 XLM | `b804154b7926eb78f5efec90745deb11bab93201f26080b389465898af3f39ca` |
| submit_proof(0) | `1cfe7b7574e52e7b5870f1c3dc740986996fbe1e864d8c1158701b6bcf6693c9` |
| approve(0) → 400 released | `02c3b8fc11cf9adc956932f68fa09be09342a23c7321275fa3aa6247ff61c183` |
| submit_proof(1) | `9c89f8cf54385432fbd709d06a326161826f4451234d95e274c9a72f9481aed1` |
| dispute(1) → 350 frozen | `0e0d3943ee66d92c318da4f846672d42a44fae7a632dc8df7a63cd73bf353663` |
| approve(1) disputed | correctly rejected on-chain (HostError) |
| refund_expired → 600 back | `00eca900b7f731c0be5f6c918f9f72174369d117a15004fa43e7fc68d38b0b94` |

Final state: milestones = [400 Released, 350 Refunded, 250 Refunded],
engineer balance 10,399.99 testnet XLM (10,000 + 400 released),
client 9,593.49 (10,000 − 400 released − fees).

## Layout
- `contracts/milestone_escrow/src/lib.rs` — Soroban contract (soroban-sdk 22):
  `init` (fund), `submit_proof`, `approve`, `dispute`, `refund_expired`,
  `milestones`; auth checks on every mutating call, events on every transition.
- `demo/simulate.py` — offline mirror of the exact state machine + guards.
- `demo/wallet_demo.js` — Freighter + stellar-sdk testnet flow, CONTRACT_ID filled.
- `demo/mock_run.mjs` — runs the whole wallet flow locally with mocks.
- `DEMO_FLOW.md` — step-by-step demo script.

## How to run
```bash
# offline state machine (no network, no wallet)
python3 demo/simulate.py
# wallet flow with mocks (no network)
cd demo && npm install && node mock_run.mjs
# build the contract
cd contracts/milestone_escrow
cargo build --release --target wasm32v1-none
```

## Honest limitations
- Disputed milestones have no on-chain adjudication path; they refund to
  the client after the deadline.
- After the deadline, approve and refund_expired race; first caller wins.
- Testnet only; not audited; do not use with real funds.
