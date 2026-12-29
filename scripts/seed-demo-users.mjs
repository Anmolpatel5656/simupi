import { createClient } from "@supabase/supabase-js";
import argon2 from "argon2";
import {
  createHmac,
  randomBytes,
  randomInt
} from "node:crypto";
import {
  mkdir,
  readFile,
  writeFile,
  rename
} from "node:fs/promises";

const PROJECT_REF = "khnzhlmhkjlvqvktytvc";
const INITIAL_BALANCE_PAISE = 1_000_000;

const MANIFEST_PATH = "private/demo-accounts.credentials.json";
const SHEET_PATH = "private/demo-accounts.credentials.txt";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SECRET_KEY =
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY;
const PEPPER_TEXT = process.env.UPI_PIN_PEPPER;

function requireValue(name, value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Missing or invalid environment variable: ${name}`);
  }
}

requireValue("SUPABASE_URL", SUPABASE_URL);
requireValue("SUPABASE_SECRET_KEY", SECRET_KEY);
requireValue("UPI_PIN_PEPPER", PEPPER_TEXT);

const parsedUrl = new URL(SUPABASE_URL);

if (parsedUrl.hostname !== `${PROJECT_REF}.supabase.co`) {
  throw new Error("Supabase URL does not match the expected project.");
}

const pepper = Buffer.from(PEPPER_TEXT, "base64");

if (pepper.length < 32) {
  throw new Error("UPI_PIN_PEPPER must decode to at least 32 bytes.");
}

const supabase = createClient(SUPABASE_URL, SECRET_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
    detectSessionInUrl: false
  }
});

const demoUsers = Array.from({ length: 10 }, (_, index) => {
  const number = String(index + 1).padStart(2, "0");
  const username = `demo${number}`;

  return {
    username,
    mobile_number: String(9000000000 + index + 1),
    upi_id: `${username}@dummyupi`,
    email: `${username}@users.virtualupi.test`
  };
});

function generatePassword() {
  return randomBytes(32).toString("base64url");
}

function generatePins() {
  const pins = new Set();

  while (pins.size < 10) {
    const pin = String(randomInt(0, 10000)).padStart(4, "0");

    if (
      new Set(pin).size === 1 ||
      pin === "0123" ||
      pin === "1234" ||
      pin === "4321" ||
      pin === "9876"
    ) {
      continue;
    }

    pins.add(pin);
  }

  return [...pins];
}

function pepperPin(pin) {
  return createHmac("sha256", pepper)
    .update(pin, "utf8")
    .digest();
}

async function saveManifest(manifest) {
  const tempPath = `${MANIFEST_PATH}.tmp`;

  await writeFile(
    tempPath,
    JSON.stringify(manifest, null, 2),
    { encoding: "utf8" }
  );

  await rename(tempPath, MANIFEST_PATH);
}

async function loadManifest() {
  try {
    return JSON.parse(
      await readFile(MANIFEST_PATH, "utf8")
    );
  } catch (error) {
    if (error.code === "ENOENT") return null;

    throw new Error(
      `Could not read credentials manifest: ${error.message}`
    );
  }
}

async function listAllAuthUsers() {
  const users = [];

  for (let page = 1; page <= 50; page++) {
    const { data, error } =
      await supabase.auth.admin.listUsers({
        page,
        perPage: 100
      });

    if (error) {
      throw new Error(`Auth listing failed: ${error.message}`);
    }

    const batch = data.users ?? [];
    users.push(...batch);

    if (batch.length < 100) break;
  }

  return users;
}

async function getPinState(userId) {
  const { data, error } = await supabase.rpc(
    "get_upi_pin_auth_state",
    { p_user_id: userId }
  );

  if (error) {
    throw new Error(`PIN state lookup failed: ${error.message}`);
  }

  return Array.isArray(data) ? data[0] ?? null : data ?? null;
}

async function initializePin(account, userId) {
  let state = await getPinState(userId);

  if (!state) {
    const hash = await argon2.hash(pepperPin(account.upi_pin), {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
      hashLength: 32,
      salt: randomBytes(16)
    });

    const { data, error } = await supabase.rpc(
      "store_upi_pin_hash",
      {
        p_user_id: userId,
        p_pin_hash: hash
      }
    );

    if (error) {
      throw new Error(`PIN storage failed: ${error.message}`);
    }

    if (data !== true) {
      console.warn(
        `PIN was already configured for ${account.username}; checking existing hash.`
      );
    }

    state = await getPinState(userId);
  }

  if (!state?.pin_hash) {
    throw new Error(
      `UPI PIN was not initialized for ${account.username}.`
    );
  }

  const valid = await argon2.verify(
    state.pin_hash,
    pepperPin(account.upi_pin)
  );

  if (!valid) {
    throw new Error(
      `Stored PIN does not match the saved credential for ${account.username}.`
    );
  }
}

async function verifyAccount(account, userId) {
  const { data: profile, error: profileError } =
    await supabase
      .from("profiles")
      .select("id, username, mobile_number, upi_id")
      .eq("id", userId)
      .maybeSingle();

  if (profileError || !profile) {
    throw new Error(
      `Profile missing for ${account.username}: ${profileError?.message ?? ""}`
    );
  }

  if (
    profile.username !== account.username ||
    profile.mobile_number !== account.mobile_number ||
    profile.upi_id !== account.upi_id
  ) {
    throw new Error(
      `Profile identity mismatch for ${account.username}.`
    );
  }

  const { data: wallet, error: walletError } =
    await supabase
      .from("wallet_accounts")
      .select("id, user_id, balance_paise, status")
      .eq("user_id", userId)
      .maybeSingle();

  if (walletError || !wallet) {
    throw new Error(
      `Wallet missing for ${account.username}: ${walletError?.message ?? ""}`
    );
  }

  const { data: openingTransactions, error: txError } =
    await supabase
      .from("virtual_transactions")
      .select("id, transaction_ref, amount_paise, status")
      .eq("receiver_user_id", userId)
      .eq("transaction_type", "INITIAL_CREDIT")
      .limit(2);

  if (txError) {
    throw new Error(`Opening transaction lookup failed: ${txError.message}`);
  }

  if (
    openingTransactions?.length !== 1 ||
    Number(openingTransactions[0].amount_paise) !== INITIAL_BALANCE_PAISE ||
    openingTransactions[0].status !== "SUCCESS"
  ) {
    throw new Error(
      `Opening balance transaction is invalid for ${account.username}.`
    );
  }

  const opening = openingTransactions[0];

  const { data: entries, error: ledgerError } =
    await supabase
      .from("ledger_entries")
      .select("id, amount_paise, entry_type")
      .eq("transaction_id", opening.id)
      .eq("wallet_account_id", wallet.id)
      .eq("entry_type", "CREDIT");

  if (ledgerError) {
    throw new Error(`Opening ledger lookup failed: ${ledgerError.message}`);
  }

  if (
    entries?.length !== 1 ||
    Number(entries[0].amount_paise) !== INITIAL_BALANCE_PAISE
  ) {
    throw new Error(
      `Opening ledger entry is invalid for ${account.username}.`
    );
  }

  return {
    current_balance_paise: Number(wallet.balance_paise),
    account_status: wallet.status,
    transaction_ref: opening.transaction_ref
  };
}

async function writeCredentialSheet(manifest) {
  const lines = [
    "DUMMY UPI PORTAL - DEMO ACCOUNT CREDENTIALS",
    "============================================",
    `Project: ${PROJECT_REF}`,
    `Generated: ${new Date().toISOString()}`,
    "",
    "WARNING: PRIVATE FILE. DO NOT COMMIT OR SHARE PUBLICLY.",
    "All accounts are virtual simulation accounts.",
    ""
  ];

  for (const account of manifest.accounts) {
    lines.push(
      `ACCOUNT: ${account.username}`,
      `Mobile: ${account.mobile_number}`,
      `UPI ID: ${account.upi_id}`,
      `Internal login email: ${account.email}`,
      `Login password: ${account.password}`,
      `UPI PIN: ${account.upi_pin}`,
      "Opening balance: INR 10,000.00",
      `Current balance: INR ${(account.current_balance_paise / 100).toFixed(2)}`,
      `Account status: ${account.account_status}`,
      `Auth user ID: ${account.auth_user_id}`,
      `Opening transaction: ${account.opening_transaction_ref}`,
      "",
      "--------------------------------------------",
      ""
    );
  }

  await writeFile(SHEET_PATH, lines.join("\r\n"), {
    encoding: "utf8"
  });
}

async function main() {
  await mkdir("private", { recursive: true });

  let manifest = await loadManifest();

  const authUsers = await listAllAuthUsers();
  const usersByEmail = new Map(
    authUsers
      .filter(user => user.email)
      .map(user => [user.email.toLowerCase(), user])
  );

  if (!manifest) {
    const preexisting = demoUsers.filter(
      account => usersByEmail.has(account.email)
    );

    if (preexisting.length > 0) {
      throw new Error(
        `Existing demo Auth identities found without a credentials manifest: ${preexisting.map(x => x.username).join(", ")}. Reconcile them before provisioning.`
      );
    }

    const pins = generatePins();

    manifest = {
      version: 1,
      project_ref: PROJECT_REF,
      created_at: new Date().toISOString(),
      accounts: demoUsers.map((user, index) => ({
        ...user,
        password: generatePassword(),
        upi_pin: pins[index],
        auth_user_id: null,
        provisioned: false
      }))
    };

    // Persist all credentials before making remote changes.
    await saveManifest(manifest);
    console.log("Generated credentials saved in the private manifest.");
  }

  if (manifest.project_ref !== PROJECT_REF ||
      manifest.accounts?.length !== 10) {
    throw new Error("Credentials manifest project or account count mismatch.");
  }

  for (const expected of demoUsers) {
    const account = manifest.accounts.find(
      item => item.username === expected.username
    );

    if (
      !account ||
      account.mobile_number !== expected.mobile_number ||
      account.upi_id !== expected.upi_id ||
      account.email !== expected.email ||
      !/^\d{4}$/.test(account.upi_pin) ||
      !account.password
    ) {
      throw new Error(`Invalid credentials manifest for ${expected.username}.`);
    }
  }

  const seenPins = new Set(
    manifest.accounts.map(account => account.upi_pin)
  );

  if (seenPins.size !== 10) {
    throw new Error("Demo UPI PINs are not unique.");
  }

  const verifiedResults = [];

  console.log("\nStarting sequential demo-account provisioning...\n");

  for (const account of manifest.accounts) {
    console.log(`Processing ${account.username}...`);

    let authUser = usersByEmail.get(account.email.toLowerCase());

    if (account.auth_user_id && authUser &&
        account.auth_user_id !== authUser.id) {
      throw new Error(`Auth identity mismatch for ${account.username}.`);
    }

    if (account.auth_user_id && !authUser) {
      throw new Error(
        `Saved Auth user ${account.username} is missing. Manual reconciliation required.`
      );
    }

    if (!authUser) {
      const { data, error } =
        await supabase.auth.admin.createUser({
          email: account.email,
          password: account.password,
          email_confirm: true,
          user_metadata: {
            username: account.username,
            mobile_number: account.mobile_number
          }
        });

      if (error || !data.user) {
        throw new Error(
          `Auth creation failed for ${account.username}: ${error?.message ?? "No user returned"}`
        );
      }

      authUser = data.user;
      usersByEmail.set(account.email.toLowerCase(), authUser);
    }

    account.auth_user_id = authUser.id;
    await saveManifest(manifest);

    await initializePin(account, authUser.id);

    const result = await verifyAccount(account, authUser.id);

    account.provisioned = true;
    account.current_balance_paise = result.current_balance_paise;
    account.account_status = result.account_status;
    account.opening_transaction_ref = result.transaction_ref;
    account.provisioned_at ??= new Date().toISOString();

    await saveManifest(manifest);

    verifiedResults.push({
      username: account.username,
      upi_id: account.upi_id,
      current_balance: `INR ${(result.current_balance_paise / 100).toFixed(2)}`,
      status: result.account_status,
      verified: true
    });

    console.log(`Verified ${account.username}.`);
  }

  await writeCredentialSheet(manifest);

  console.log("\n========== PROVISIONING SUMMARY ==========");
  console.table(verifiedResults);

  console.log("\nAll 10 accounts successfully verified.");
  console.log(`Credentials sheet: ${SHEET_PATH}`);
  console.log(`Private recovery manifest: ${MANIFEST_PATH}`);
  console.log("No account balances or existing PINs were reset.");
}

main().catch(error => {
  console.error("\nPROVISIONING FAILED:", error.message);
  console.error("Existing private manifest preserved for safe recovery.");
  process.exitCode = 1;
});