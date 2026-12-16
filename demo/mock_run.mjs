// Local mock run of wallet_demo.js main flow.
// No network, no wallet, no packages installed: SDK + Freighter are fakes
// injected into runDemoFlow(). Asserts ScVal conversion, step order,
// constant CONTRACT_ID (env must be ignored) and getTransaction polling.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { CONFIG, pollTransaction, runDemoFlow } from "./wallet_demo.js";

process.env.CONTRACT_ID = "C_ENV_MUST_BE_IGNORED";
const MOCK_CONTRACT_ID = "C_MOCK_CONTRACT_ID_FROM_CONSTANT_CONFIG";
const CLIENT = "GCLIENTMOCKADDRESS0000000000000000000000000000000000000";
const ENGINEER = "GENGINEERMOCKADDRESS00000000000000000000000000000000000";
const TOKEN = "C_NATIVEXLMSAC_MOCK";

const calls = []; // { method, args } as passed to contract.call
const polls = new Map(); // hash -> getTransaction count
let txSeq = 0;

const scVal = (kind, value) => ({ __scval: true, kind, value });

const mockSdk = {
  Networks: { TESTNET: CONFIG.NETWORK_PASSPHRASE },
  Address: class {
    constructor(address) { this.address = address; }
    toScVal() { return scVal("address", this.address); }
  },
  nativeToScVal: (value, { type }) => scVal(type, value),
  xdr: {
    ScVal: {
      scvVec: (items) => scVal("vec", items),
      scvBytes: (bytes) => scVal("bytes", bytes),
    },
  },
  Asset: { native: () => ({ contractId: () => TOKEN }) },
  Contract: class {
    constructor(id) {
      assert.equal(id, MOCK_CONTRACT_ID, "CONTRACT_ID must come from config constant, not env");
      this.id = id;
    }
    call(method, ...args) {
      for (const arg of args) assert.equal(arg.__scval, true, `${method} arg not ScVal-converted`);
      calls.push({ method, args });
      return { method };
    }
  },
  TransactionBuilder: class {
    constructor(account, opts) { this.account = account; this.opts = opts; }
    addOperation(op) { this.op = op; return this; }
    setTimeout() { return this; }
    build() { return { toXDR: () => `xdr:${this.op.method}` }; }
    static fromXDR(xdr) { return { xdr }; }
  },
  rpc: {
    Server: class {
      async getAccount(address) { return { address }; }
      async prepareTransaction(tx) { return tx; }
      async sendTransaction() {
        txSeq += 1;
        return { status: "PENDING", hash: `mockhash${txSeq}` };
      }
      async getTransaction(hash) {
        const n = (polls.get(hash) ?? 0) + 1;
        polls.set(hash, n);
        return { status: n === 1 ? "PENDING" : "SUCCESS" }; // forces >=2 polls
      }
    },
  },
};

const addressQueue = [CLIENT, ENGINEER, CLIENT, ENGINEER, CLIENT];
const mockFreighter = {
  isConnected: async () => ({ isConnected: true }),
  requestAccess: async () => ({ address: addressQueue.shift() }),
  signTransaction: async (xdr) => ({ signedTxXdr: `signed:${xdr}` }),
};

const proofHash = createHash("sha256").update("foundation-inspection-report").digest();
const results = await runDemoFlow({
  sdk: mockSdk,
  freighter: mockFreighter,
  config: { ...CONFIG, CONTRACT_ID: MOCK_CONTRACT_ID, POLL_INTERVAL_MS: 0 },
  engineerAddress: ENGINEER,
  proofHash,
  deadline: 1_800_000_000,
  sleep: async () => {},
  waitForDeadline: async () => {},
  log: (line) => console.log(line),
});

// Step order: full main flow including refund.
assert.deepEqual(
  calls.map((c) => c.method),
  ["init", "submit_proof", "approve", "submit_proof", "dispute", "refund_expired"],
);
assert.equal(results.length, 6);
assert.ok(results.every((r) => r.status === "SUCCESS"));

// init args: Address, Address, Address(token), Vec<i128>[400,350,250 XLM], u64.
const init = calls[0].args;
assert.deepEqual(init.map((a) => a.kind), ["address", "address", "address", "vec", "u64"]);
assert.equal(init[0].value, CLIENT);
assert.equal(init[1].value, ENGINEER);
assert.equal(init[2].value, TOKEN);
assert.deepEqual(init[3].value.map((a) => a.kind), ["i128", "i128", "i128"]);
assert.deepEqual(
  init[3].value.map((a) => a.value),
  [4_000_000_000n, 3_500_000_000n, 2_500_000_000n],
);
assert.equal(init[4].value, 1_800_000_000n);

// submit_proof args: u32 idx + BytesN<32>.
for (const [call, idx] of [[calls[1], 0], [calls[3], 1]]) {
  assert.deepEqual(call.args.map((a) => a.kind), ["u32", "bytes"]);
  assert.equal(call.args[0].value, idx);
  assert.equal(call.args[1].value.length, 32);
}

// Polling really happened: every tx polled at least twice (PENDING -> SUCCESS).
assert.equal(polls.size, 6);
for (const [hash, n] of polls) assert.ok(n >= 2, `${hash} polled only ${n}x`);

// Polling failure path: FAILED must throw, not hang or pass silently.
await assert.rejects(
  pollTransaction(
    { getTransaction: async () => ({ status: "FAILED" }) },
    "mockhash-failed",
    { sleep: async () => {} },
  ),
  /FAILED/,
);

console.log("MOCK OK: 6 steps, ScVal args verified, polling PENDING->SUCCESS x6, FAILED throws");
