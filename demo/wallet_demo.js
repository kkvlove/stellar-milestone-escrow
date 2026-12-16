// Freighter wallet demo flow (Stellar testnet) — milestone escrow.
//
// Fixes vs. the original helper-only version:
//   1. package.json declares the two dependencies (see package.json).
//   2. CONTRACT_ID is a plain constant below (no process.env — that does
//      not exist in a browser). Fill it in after `stellar contract deploy`.
//   3. runDemoFlow() is the full five-step main flow, not just helpers.
//   4. Every argument is converted to ScVal before contract.call()
//      (Address / Vec<i128> / BytesN<32> / u32 / u64).
//   5. After sending, getTransaction is polled until SUCCESS / FAILED.
//
// The core takes its SDK + Freighter objects as injected dependencies, so
// `node mock_run.mjs` can run the whole flow locally with mocks — no
// network, no wallet, no real transaction. In a browser, call
// window.runStellarDemo() (registered at the bottom) after bundling or
// serving this file with an import map for the two packages.

// ---------------------------------------------------------------- config
export const CONFIG = {
  // TODO after deploy: paste the C... contract id here (constant injection).
  CONTRACT_ID: "CANOG4OTL6P2NWNJ4BMPBDSWCI5DC5WFVQWPAKAUFUJ3YKXIYY5UZ4EU",
  RPC_URL: "https://soroban-testnet.stellar.org",
  // StellarSdk.Networks.TESTNET; kept as a literal so config needs no SDK.
  NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
  FEE: "100000",
  TX_TIMEOUT_SECONDS: 60,
  POLL_INTERVAL_MS: 2000,
  POLL_MAX_ATTEMPTS: 30,
  // 400 / 350 / 250 XLM in stroops (1 XLM = 10^7 stroops).
  AMOUNTS_STROOPS: [4_000_000_000n, 3_500_000_000n, 2_500_000_000n],
};

const sleepDefault = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ------------------------------------------------------- ScVal conversion
export function addressScVal(sdk, address) {
  return new sdk.Address(address).toScVal();
}

export function u32ScVal(sdk, value) {
  return sdk.nativeToScVal(value, { type: "u32" });
}

export function u64ScVal(sdk, value) {
  return sdk.nativeToScVal(BigInt(value), { type: "u64" });
}

export function i128VecScVal(sdk, amounts) {
  return sdk.xdr.ScVal.scvVec(
    amounts.map((amount) => sdk.nativeToScVal(BigInt(amount), { type: "i128" })),
  );
}

export function bytesN32ScVal(sdk, hash) {
  const bytes = hash instanceof Uint8Array ? hash : new Uint8Array(hash);
  if (bytes.length !== 32) {
    throw new Error(`proof hash must be 32 bytes (BytesN<32>), got ${bytes.length}`);
  }
  return sdk.xdr.ScVal.scvBytes(bytes);
}

// ---------------------------------------------------------------- wallet
export async function connectWallet(freighter) {
  if (!(await freighter.isConnected()).isConnected) {
    throw new Error("Freighter not installed");
  }
  const { address } = await freighter.requestAccess(); // user approves in Freighter
  if (!address) throw new Error("Freighter returned no address (access denied?)");
  return address;
}

// ------------------------------------------------------------- tx polling
export async function pollTransaction(server, hash, options = {}) {
  const {
    intervalMs = CONFIG.POLL_INTERVAL_MS,
    maxAttempts = CONFIG.POLL_MAX_ATTEMPTS,
    sleep = sleepDefault,
    log = () => {},
  } = options;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const result = await server.getTransaction(hash);
    log(`poll ${hash} attempt ${attempt}: ${result.status}`);
    if (result.status === "SUCCESS") return result;
    if (result.status === "FAILED") {
      throw new Error(`transaction ${hash} FAILED on-chain`);
    }
    // NOT_FOUND / PENDING: not final yet, keep polling.
    if (attempt < maxAttempts) await sleep(intervalMs);
  }
  throw new Error(`transaction ${hash} not final after ${maxAttempts} polls`);
}

// ------------------------------------------------------------ contract call
export async function callContract(deps, address, method, scValArgs) {
  const { sdk, freighter, config = CONFIG, server, sleep, log } = deps;
  const rpcServer = server ?? new sdk.rpc.Server(config.RPC_URL);
  const account = await rpcServer.getAccount(address);
  const contract = new sdk.Contract(config.CONTRACT_ID);
  let tx = new sdk.TransactionBuilder(account, {
    fee: config.FEE,
    networkPassphrase: config.NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...scValArgs))
    .setTimeout(config.TX_TIMEOUT_SECONDS)
    .build();
  tx = await rpcServer.prepareTransaction(tx); // simulation + footprint
  const { signedTxXdr } = await freighter.signTransaction(tx.toXDR(), {
    networkPassphrase: config.NETWORK_PASSPHRASE,
  });
  if (!signedTxXdr) throw new Error(`Freighter did not sign ${method} (rejected?)`);
  const sent = await rpcServer.sendTransaction(
    sdk.TransactionBuilder.fromXDR(signedTxXdr, config.NETWORK_PASSPHRASE),
  );
  if (sent.status === "ERROR") {
    throw new Error(`sendTransaction(${method}) returned ERROR`);
  }
  const final = await pollTransaction(rpcServer, sent.hash, {
    intervalMs: config.POLL_INTERVAL_MS,
    maxAttempts: config.POLL_MAX_ATTEMPTS,
    sleep,
    log,
  });
  return { hash: sent.hash, status: final.status };
}

// --------------------------------------------------------------- main flow
// deps: { sdk, freighter, config?, server?, sleep?, log?,
//         proofHash: Uint8Array(32), deadline: number (unix seconds),
//         tokenAddr?: string (defaults to native XLM SAC id),
//         onSwitchAccount?: async (role) => void  // prompt to switch
//           the active Freighter account before that role signs,
//         waitForDeadline?: async () => void }    // omit to skip refund
export async function runDemoFlow(deps) {
  const { sdk, freighter, config = CONFIG, log = console.log } = deps;
  if (!config.CONTRACT_ID || config.CONTRACT_ID.includes("REPLACE")) {
    throw new Error("CONFIG.CONTRACT_ID is still the placeholder — deploy first, paste the C... id");
  }
  const tokenAddr =
    deps.tokenAddr ?? sdk.Asset.native().contractId(config.NETWORK_PASSPHRASE);
  const results = [];
  const step = async (role, address, method, args) => {
    log(`[${role}] ${method} from ${address}`);
    const result = await callContract(deps, address, method, args);
    log(`[${role}] ${method} ${result.status} hash=${result.hash}`);
    results.push({ role, method, ...result });
    return result;
  };
  const asRole = async (role) => {
    if (deps.onSwitchAccount) await deps.onSwitchAccount(role);
    return connectWallet(freighter);
  };

  // 1. Client locks 400/350/250 XLM into the escrow.
  const client = await asRole("client");
  await step("client", client, "init", [
    addressScVal(sdk, client),
    // Engineer address is needed before init; ask Freighter after switching.
    addressScVal(sdk, await peekEngineerAddress(deps)),
    addressScVal(sdk, tokenAddr),
    i128VecScVal(sdk, config.AMOUNTS_STROOPS),
    u64ScVal(sdk, deps.deadline),
  ]);

  // 2. Engineer submits proof for milestone 0; 3. client approves (400 out).
  const engineer = await asRole("engineer");
  await step("engineer", engineer, "submit_proof", [
    u32ScVal(sdk, 0),
    bytesN32ScVal(sdk, deps.proofHash),
  ]);
  const clientAgain = await asRole("client");
  await step("client", clientAgain, "approve", [u32ScVal(sdk, 0)]);

  // 4. Engineer submits proof for milestone 1; client disputes (350 frozen).
  const engineerAgain = await asRole("engineer");
  await step("engineer", engineerAgain, "submit_proof", [
    u32ScVal(sdk, 1),
    bytesN32ScVal(sdk, deps.proofHash),
  ]);
  const clientFinal = await asRole("client");
  await step("client", clientFinal, "dispute", [u32ScVal(sdk, 1)]);

  // 5. After the deadline, unreleased funds (350 + 250) refund to client.
  if (deps.waitForDeadline) {
    await deps.waitForDeadline();
    await step("client", clientFinal, "refund_expired", []);
  } else {
    log("refund_expired skipped (no waitForDeadline supplied; run after deadline)");
  }
  return results;
}

// init needs the engineer address while the client is the active signer.
// deps.engineerAddress may supply it directly (mock / known address);
// otherwise prompt a switch to the engineer account, read it, switch back.
async function peekEngineerAddress(deps) {
  if (deps.engineerAddress) return deps.engineerAddress;
  if (deps.onSwitchAccount) await deps.onSwitchAccount("engineer");
  const address = await connectWallet(deps.freighter);
  if (deps.onSwitchAccount) await deps.onSwitchAccount("client");
  return address;
}

// ------------------------------------------------------------ browser entry
// Only in a real browser: lazily import the declared packages and expose a
// runner. Importing this file in Node (mock test) has no side effects.
if (typeof window !== "undefined") {
  window.runStellarDemo = async ({ proofHash, deadlineSecondsFromNow = 900 } = {}) => {
    const [sdk, freighter] = await Promise.all([
      import("@stellar/stellar-sdk"),
      import("@stellar/freighter-api"),
    ]);
    const hash =
      proofHash ??
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode("foundation-inspection-report"),
        ),
      );
    return runDemoFlow({
      sdk,
      freighter,
      proofHash: hash,
      deadline: Math.floor(Date.now() / 1000) + deadlineSecondsFromNow,
      onSwitchAccount: async (role) => {
        // eslint-disable-next-line no-alert
        alert(`Switch Freighter to the ${role} account (testnet), then click OK`);
      },
      waitForDeadline: async () => {
        // eslint-disable-next-line no-alert
        alert("Wait until the deadline passes, then click OK to refund");
      },
    });
  };
}
