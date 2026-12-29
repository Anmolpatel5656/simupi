"use client";

import { useEffect, useMemo, useState } from "react";

type Screen = "dashboard" | "send" | "transactions" | "profile" | "login" | "register";
type Tx = {
  id: string;
  name: string;
  upi: string;
  amount: number;
  date: string;
  status: "Success" | "Pending" | "Failed";
  type: "sent" | "received";
};

const money = (n: number) => "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

function Icon({ name }: { name: string }) {
  const icons: Record<string, string> = {
    home: "⌂", send: "↗", history: "◷", user: "♙", shield: "♢",
    arrow: "→", plus: "+", search: "⌕", bell: "♧", copy: "▣",
    eye: "◉", logout: "↪", check: "✓", close: "×", wallet: "▤",
    scan: "▦", help: "?", chevron: "›", card: "▣",
  };
  return <span className="icon" aria-hidden="true">{icons[name] || "·"}</span>;
}

function Brand() {
  return <div className="brand-mark"><span className="brand-symbol">u</span><span>sim<span className="brand-accent">UPI</span></span><span className="demo-tag">DEMO</span></div>;
}

export default function Home() {
  const [screen, setScreen] = useState<Screen>("login");
  const [balance, setBalance] = useState(0);
  const [transactions, setTransactions] = useState<Tx[]>([]);
  const [showBalance, setShowBalance] = useState(true);
  const [search, setSearch] = useState("");
  const [receiver, setReceiver] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [pin, setPin] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [stage, setStage] = useState<"details" | "confirm" | "result">("details");
  const [paymentMessage, setPaymentMessage] = useState("");
  const [paymentSuccess, setPaymentSuccess] = useState(false);
  const [userName, setUserName] = useState("");
  const [mobile, setMobile] = useState("");
  const [upiId, setUpiId] = useState("");
  const [authName, setAuthName] = useState("");
  const [authMobile, setAuthMobile] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authPin, setAuthPin] = useState("");
  const [filter, setFilter] = useState("All");
  const [busy, setBusy] = useState(false);
  const [authMessage, setAuthMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [lastReference, setLastReference] = useState("");

  async function refreshAccount() {
    const response = await fetch("/api/account", { cache: "no-store" });
    if (!response.ok) throw new Error("Please sign in to continue.");
    const data = await response.json();
    setUserName(data.profile.username);
    setMobile(data.profile.mobile_number);
    setUpiId(data.profile.upi_id);
    setBalance(data.wallet.balance);
    setTransactions(data.transactions);
  }

  useEffect(() => {
    refreshAccount().then(() => setScreen("dashboard")).catch(() => setScreen("login")).finally(() => setLoading(false));
  }, []);

  const filteredTransactions = useMemo(() => transactions.filter((tx) => {
    const matchesSearch = `${tx.name} ${tx.upi} ${tx.id}`.toLowerCase().includes(search.toLowerCase());
    const matchesFilter = filter === "All" || (filter === "Sent" && tx.type === "sent") || (filter === "Received" && tx.type === "received");
    return matchesSearch && matchesFilter;
  }), [transactions, search, filter]);

  const sentTotal = transactions.filter(t => t.type === "sent" && t.status === "Success").reduce((s, t) => s + t.amount, 0);
  const receivedTotal = transactions.filter(t => t.type === "received" && t.status === "Success").reduce((s, t) => s + t.amount, 0);

  function resetPayment() {
    setReceiver(""); setAmount(""); setNote(""); setPin(""); setIdempotencyKey(""); setStage("details"); setPaymentMessage("");
  }

  function openSend() {
    resetPayment();
    setScreen("send");
  }

  function continuePayment() {
    const value = Number(amount);
    if (!receiver.trim() || !receiver.toLowerCase().endsWith("@dummyupi")) { setPaymentMessage("Enter a valid simulator UPI ID, for example name@dummyupi."); return; }
    if (!Number.isFinite(value) || value <= 0) { setPaymentMessage("Enter an amount greater than ₹0."); return; }
    if (value > balance) { setPaymentMessage("Insufficient simulator balance. Reduce the amount and try again."); return; }
    if (receiver.toLowerCase() === upiId.toLowerCase()) { setPaymentMessage("You cannot send money to your own UPI ID."); return; }
    setPaymentMessage("");
    setStage("confirm");
  }

  async function completePayment() {
    if (!/^\d{4}$/.test(pin)) { setPaymentMessage("Enter your 4-digit UPI PIN."); return; }
    setBusy(true); setPaymentMessage("");
    const requestKey = idempotencyKey || crypto.randomUUID();
    setIdempotencyKey(requestKey);
    try {
      const response = await fetch("/api/transfer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ receiver_upi_id: receiver, amount: Number(amount), pin, idempotency_key: requestKey }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Transfer failed.");
      setLastReference(data.result.transaction_ref);
      await refreshAccount();
      setPaymentSuccess(true); setStage("result"); setPaymentMessage(""); setPin("");
    } catch (error) { setPaymentMessage(error instanceof Error ? error.message : "Transfer failed."); }
    finally { setBusy(false); }
  }


  async function register() {
    setAuthMessage("");
    if (!authName.trim() || !/^\d{10}$/.test(authMobile.replace(/\D/g, "")) || authPassword.length < 10 || !/^\d{4}$/.test(authPin)) { setAuthMessage("Enter a valid username, 10-digit mobile, password (10+ characters) and 4-digit PIN."); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: authName, mobile_number: authMobile.replace(/\D/g, ""), password: authPassword, pin: authPin }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Registration failed.");
      await refreshAccount(); setScreen("dashboard"); setAuthPassword(""); setAuthPin("");
    } catch (error) { setAuthMessage(error instanceof Error ? error.message : "Registration failed."); }
    finally { setBusy(false); }
  }

  async function login() {
    setAuthMessage("");
    if (!authMobile.trim() || !authPassword.trim()) { setAuthMessage("Enter your username/mobile number and password."); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ identifier: authMobile, password: authPassword }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Login failed.");
      await refreshAccount(); setScreen("dashboard"); setAuthPassword("");
    } catch (error) { setAuthMessage(error instanceof Error ? error.message : "Login failed."); }
    finally { setBusy(false); }
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setUserName(""); setMobile(""); setUpiId(""); setBalance(0); setTransactions([]); setAuthPassword(""); setScreen("login");
  }


  function navigate(next: Screen) {
    setScreen(next);
    if (next === "send") resetPayment();
  }

  const isAuth = screen === "login" || screen === "register";

  if (loading) return <main className="app-shell"><div className="auth-screen"><div className="auth-card"><h2>Loading your secure account…</h2></div></div></main>;

  return (
    <main className="app-shell">
      {!isAuth && (
        <aside className="sidebar">
          <div className="side-brand"><Brand /></div>
          <div className="workspace-label">WORKSPACE</div>
          <nav className="side-nav">
            <button className={screen === "dashboard" ? "nav-item active" : "nav-item"} onClick={() => navigate("dashboard")}><Icon name="home" />Overview</button>
            <button className={screen === "send" ? "nav-item active" : "nav-item"} onClick={openSend}><Icon name="send" />Send money</button>
            <button className={screen === "transactions" ? "nav-item active" : "nav-item"} onClick={() => navigate("transactions")}><Icon name="history" />Transactions</button>
          </nav>
          <div className="workspace-label account-label">ACCOUNT</div>
          <nav className="side-nav">
            <button className={screen === "profile" ? "nav-item active" : "nav-item"} onClick={() => navigate("profile")}><Icon name="user" />My profile</button>
          </nav>
          <div className="sidebar-bottom">
            <div className="secure-note"><span className="secure-icon"><Icon name="shield" /></span><div><strong>Safe demo environment</strong><small>No real money involved</small></div></div>
            <button className="nav-item logout-button" onClick={logout}><Icon name="logout" />Log out</button>
            <div className="sidebar-foot">simUPI · Simulator v1.0</div>
          </div>
        </aside>
      )}

      <section className="main-area">
        {!isAuth && (
          <header className="topbar">
            <div className="mobile-brand"><Brand /></div>
            <div className="breadcrumb">Workspace <span>/</span> <strong>{screen === "dashboard" ? "Overview" : screen === "send" ? "Send money" : screen === "transactions" ? "Transactions" : "My profile"}</strong></div>
            <div className="topbar-right">
              <span className="environment-pill"><i /> Simulation mode</span>
              <button className="icon-button notification-button" aria-label="Notifications"><Icon name="bell" /></button>
              <button className="user-chip" onClick={() => navigate("profile")}><span className="avatar">{userName.charAt(0).toUpperCase()}</span><span>{userName}</span><Icon name="chevron" /></button>
            </div>
          </header>
        )}

        {screen === "dashboard" && (
          <div className="page-content">
            <div className="welcome-row"><div><div className="eyebrow">MONDAY, 29 DECEMBER 2026</div><h1>Good morning, {userName} <span className="wave">✳</span></h1><p className="subheading">Here&apos;s what&apos;s happening with your virtual account today.</p></div><button className="primary-button" onClick={openSend}><Icon name="send" />Send money</button></div>
            <section className="balance-card">
              <div className="balance-card-top"><div className="balance-label"><span className="balance-icon"><Icon name="wallet" /></span>Available balance</div><button className="balance-eye" onClick={() => setShowBalance(v => !v)}><Icon name="eye" />{showBalance ? "Hide balance" : "Show balance"}</button></div>
              <div className="balance-amount">{showBalance ? money(balance) : "₹ ••••••"}</div>
              <div className="balance-bottom"><div><span className="balance-caption">Virtual UPI ID</span><div className="upi-inline">{upiId}<button onClick={() => navigator.clipboard?.writeText(upiId)} title="Copy UPI ID"><Icon name="copy" /></button></div></div><span className="balance-status"><i />Account active</span></div>
              <div className="balance-decoration decoration-one" /><div className="balance-decoration decoration-two" />
            </section>
            <div className="quick-actions">
              <button className="quick-action" onClick={openSend}><span className="quick-icon green"><Icon name="send" /></span><span><strong>Send money</strong><small>Pay using UPI ID</small></span><Icon name="chevron" /></button>
              <button className="quick-action" onClick={() => navigate("transactions")}><span className="quick-icon blue"><Icon name="history" /></span><span><strong>View history</strong><small>Track transactions</small></span><Icon name="chevron" /></button>
              <button className="quick-action" onClick={() => navigate("profile")}><span className="quick-icon violet"><Icon name="user" /></span><span><strong>My account</strong><small>Manage your profile</small></span><Icon name="chevron" /></button>
            </div>
            <div className="section-heading"><div><h2>Account activity</h2><p>A quick look at your simulator account.</p></div><span className="period-label">ALL TIME</span></div>
            <div className="stats-grid">
              <div className="stat-card"><div className="stat-top"><span>Money sent</span><span className="stat-icon sent-icon">↗</span></div><strong>{money(sentTotal)}</strong><small className="stat-foot">Across successful transfers</small></div>
              <div className="stat-card"><div className="stat-top"><span>Money received</span><span className="stat-icon received-icon">↙</span></div><strong>{money(receivedTotal)}</strong><small className="stat-foot">Across successful credits</small></div>
              <div className="stat-card"><div className="stat-top"><span>Total transactions</span><span className="stat-icon count-icon">⌁</span></div><strong>{transactions.length}</strong><small className="stat-foot">From your account history</small></div>
            </div>
            <section className="panel transaction-panel">
              <div className="panel-heading"><div><h2>Recent transactions</h2><p>Your latest account activity</p></div><button className="text-button" onClick={() => navigate("transactions")}>View all <Icon name="arrow" /></button></div>
              <TransactionList transactions={transactions.slice(0, 4)} />
            </section>
            <div className="demo-disclaimer"><span>ⓘ</span><p><strong>Simulation environment.</strong> This portal uses virtual funds only. No bank account or UPI network is connected.</p></div>
          </div>
        )}

        {screen === "send" && (
          <div className="page-content narrow-content">
            <div className="page-title-row"><div><div className="eyebrow">PAYMENTS</div><h1>Send money</h1><p className="subheading">Transfer virtual funds to another simulator account.</p></div><button className="back-button" onClick={() => navigate("dashboard")}>← Back</button></div>
            <div className="payment-layout">
              <section className="panel payment-panel">
                <div className="step-indicator"><span className={stage === "details" ? "step active-step" : "step done-step"}>1</span><i /><span className={stage === "confirm" ? "step active-step" : stage === "result" ? "step done-step" : "step"}>2</span><i /><span className={stage === "result" ? "step active-step" : "step"}>3</span></div>
                {stage === "details" && <>
                  <div className="form-heading"><h2>Enter payment details</h2><p>Who would you like to pay?</p></div>
                  <label className="field-label" htmlFor="receiver">Recipient UPI ID</label>
                  <div className="input-wrap"><span className="input-prefix">@</span><input id="receiver" value={receiver} onChange={e => { setReceiver(e.target.value); setIdempotencyKey(""); }} placeholder="username@dummyupi" autoComplete="off" /></div>
                  <p className="field-hint">Use a registered simulator UPI ID.</p>
                  <label className="field-label amount-label" htmlFor="amount">Amount</label>
                  <div className="amount-input-wrap"><span>₹</span><input id="amount" type="number" min="1" value={amount} onChange={e => { setAmount(e.target.value); setIdempotencyKey(""); }} placeholder="0.00" /></div>
                  <div className="amount-shortcuts">{[100, 200, 500, 1000].map(v => <button key={v} onClick={() => { setAmount(String(v)); setIdempotencyKey(""); }}>+ ₹{v}</button>)}</div>
                  <label className="field-label note-label" htmlFor="note">Add a note <span>Optional</span></label>
                  <input className="standard-input" id="note" value={note} onChange={e => setNote(e.target.value)} placeholder="What's this payment for?" maxLength={60} />
                  <div className="available-row"><span>Available balance</span><strong>{money(balance)}</strong></div>
                  {paymentMessage && <div className="form-error">{paymentMessage}</div>}
                  <button className="primary-button full-button" onClick={continuePayment}>Review payment <Icon name="arrow" /></button>
                </>}
                {stage === "confirm" && <>
                  <div className="form-heading"><span className="confirm-symbol">↗</span><h2>Review your payment</h2><p>Please check the details before confirming.</p></div>
                  <div className="review-amount">{money(Number(amount))}</div>
                  <div className="review-card"><div className="review-row"><span>To</span><strong>{receiver.split("@")[0]}</strong></div><div className="review-row"><span>UPI ID</span><strong>{receiver}</strong></div><div className="review-row"><span>Note</span><strong>{note || "—"}</strong></div><div className="review-row"><span>From</span><strong>{upiId}</strong></div><div className="review-row total-row"><span>Amount</span><strong>{money(Number(amount))}</strong></div></div>
                  <label className="field-label pin-label" htmlFor="pin">Enter your 4-digit demo PIN</label>
                  <input className="pin-input" id="pin" type="password" inputMode="numeric" maxLength={4} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="••••" />
                  <p className="field-hint">Your PIN is verified securely by the server.</p>
                  {paymentMessage && <div className="form-error">{paymentMessage}</div>}
                  <button className="primary-button full-button" disabled={busy} onClick={completePayment}>{busy ? "Processing…" : "Confirm & pay"} <Icon name="arrow" /></button>
                  <button className="secondary-button full-button" onClick={() => { setStage("details"); setPin(""); setPaymentMessage(""); }}>Go back</button>
                </>}
                {stage === "result" && <div className="result-view"><div className="success-mark"><Icon name="check" /></div><div className="eyebrow">PAYMENT COMPLETE</div><h2>Payment successful!</h2><p>The transfer was confirmed and recorded by Supabase.</p><div className="result-amount">{money(Number(amount))}</div><div className="review-card"><div className="review-row"><span>Paid to</span><strong>{receiver}</strong></div><div className="review-row"><span>Reference ID</span><strong>{lastReference}</strong></div><div className="review-row"><span>Status</span><strong className="success-text">Successful</strong></div></div><button className="primary-button full-button" onClick={() => navigate("transactions")}>View transactions <Icon name="arrow" /></button><button className="secondary-button full-button" onClick={() => { resetPayment(); setScreen("dashboard"); }}>Back to dashboard</button></div>}
              </section>
              <aside className="payment-side">
                <div className="side-info-card"><span className="side-info-icon"><Icon name="shield" /></span><h3>Secure by design</h3><p>This is a closed demo environment. No real money moves and no external UPI network is contacted.</p></div>
                <div className="side-info-card"><span className="side-info-icon blue"><Icon name="wallet" /></span><h3>Your demo balance</h3><strong className="side-balance">{money(balance)}</strong><p>Available virtual funds in your simulator wallet.</p></div>
              </aside>
            </div>
          </div>
        )}

        {screen === "transactions" && (
          <div className="page-content">
            <div className="page-title-row"><div><div className="eyebrow">YOUR ACTIVITY</div><h1>Transactions</h1><p className="subheading">Review your virtual payments and incoming transfers.</p></div><button className="primary-button" onClick={openSend}><Icon name="send" />Send money</button></div>
            <div className="transaction-summary"><div><span>Total transactions</span><strong>{transactions.length}</strong></div><div><span>Total sent</span><strong>{money(sentTotal)}</strong></div><div><span>Total received</span><strong>{money(receivedTotal)}</strong></div></div>
            <section className="panel full-history-panel"><div className="history-toolbar"><div><h2>All transactions</h2><p>Your account statement</p></div><div className="history-controls"><div className="search-box"><Icon name="search" /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search transactions" /></div><select value={filter} onChange={e => setFilter(e.target.value)} aria-label="Filter transactions"><option>All</option><option>Sent</option><option>Received</option></select></div></div><TransactionList transactions={filteredTransactions} empty /></section>
            <div className="demo-disclaimer"><span>ⓘ</span><p>Transactions are loaded from your persisted account history.</p></div>
          </div>
        )}

        {screen === "profile" && (
          <div className="page-content narrow-content">
            <div className="eyebrow">ACCOUNT SETTINGS</div><h1>My profile</h1><p className="subheading">Your simulator account information.</p>
            <section className="panel profile-card"><div className="profile-hero"><span className="profile-avatar">{userName.charAt(0).toUpperCase()}</span><div><h2>{userName}</h2><p>simUPI member</p><span className="profile-active"><i /> Active account</span></div></div><div className="profile-details"><div className="detail-row"><div><span>Username</span><strong>{userName}</strong></div><span className="detail-symbol">♙</span></div><div className="detail-row"><div><span>Mobile number</span><strong>{mobile}</strong></div><span className="detail-symbol">⌕</span></div><div className="detail-row"><div><span>Virtual UPI ID</span><strong>{upiId}</strong></div><button className="copy-button" onClick={() => navigator.clipboard?.writeText(upiId)}><Icon name="copy" />Copy</button></div><div className="detail-row"><div><span>Account balance</span><strong>{money(balance)}</strong></div><span className="detail-symbol">₹</span></div><div className="detail-row"><div><span>Account type</span><strong>Virtual simulator account</strong></div><span className="detail-symbol">▤</span></div></div></section>
            <div className="security-callout"><Icon name="shield" /><div><strong>Your account is protected</strong><p>Your profile, wallet and transaction history are loaded from the database. Your UPI PIN is verified server-side.</p></div></div>
            <button className="secondary-button profile-logout" onClick={logout}><Icon name="logout" />Log out</button>
          </div>
        )}

        {screen === "login" && (
          <div className="auth-screen"><div className="auth-brand"><Brand /></div><div className="auth-card"><div className="auth-icon">↗</div><div className="eyebrow">WELCOME BACK</div><h1>Sign in to simUPI</h1><p>Access your virtual payment account.</p><label className="field-label" htmlFor="login-mobile">Mobile number or username</label><input className="standard-input" id="login-mobile" value={authMobile} onChange={e => setAuthMobile(e.target.value)} placeholder="Enter mobile number or username" /><label className="field-label auth-field" htmlFor="login-password">Password</label><input className="standard-input" id="login-password" type="password" value={authPassword} onChange={e => setAuthPassword(e.target.value)} placeholder="Enter your password" /><button disabled={busy} className="primary-button full-button auth-submit" onClick={login}>{busy ? "Signing in…" : "Sign in"} <Icon name="arrow" /></button><div className="auth-switch">New to simUPI? <button onClick={() => setScreen("register")}>Create an account</button></div><div className="auth-demo-note">Use your registered username or dummy mobile number.</div>{authMessage && <div className="form-error">{authMessage}</div>}</div><div className="auth-footer">simUPI is a virtual payment simulator. No real payments.</div></div>
        )}

        {screen === "register" && (
          <div className="auth-screen"><div className="auth-brand"><Brand /></div><div className="auth-card register-card"><div className="eyebrow">GET STARTED</div><h1>Create your account</h1><p>Set up your virtual UPI identity in a few steps.</p><label className="field-label" htmlFor="reg-name">Username</label><input className="standard-input" id="reg-name" value={authName} onChange={e => setAuthName(e.target.value)} placeholder="Choose a username" /><label className="field-label auth-field" htmlFor="reg-mobile">Dummy mobile number</label><input className="standard-input" id="reg-mobile" value={authMobile} onChange={e => setAuthMobile(e.target.value)} placeholder="10-digit mobile number" inputMode="numeric" /><label className="field-label auth-field" htmlFor="reg-password">Password</label><input className="standard-input" id="reg-password" type="password" value={authPassword} onChange={e => setAuthPassword(e.target.value)} placeholder="At least 6 characters" /><label className="field-label auth-field" htmlFor="reg-pin">Create 4-digit UPI PIN</label><input className="standard-input" id="reg-pin" type="password" inputMode="numeric" maxLength={4} value={authPin} onChange={e => setAuthPin(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="••••" /><div className="initial-credit"><span>Welcome credit</span><strong>₹10,000</strong><small>Initial virtual balance</small></div><button disabled={busy} className="primary-button full-button auth-submit" onClick={register}>{busy ? "Creating account…" : "Create account"} <Icon name="arrow" /></button><div className="auth-switch">Already registered? <button onClick={() => setScreen("login")}>Sign in</button></div>{authMessage && <div className="form-error">{authMessage}</div>}</div><div className="auth-footer">simUPI is a virtual payment simulator. No real payments.</div></div>
        )}
      </section>

      {!isAuth && <nav className="mobile-nav"><button className={screen === "dashboard" ? "mobile-nav-active" : ""} onClick={() => navigate("dashboard")}><Icon name="home" /><span>Home</span></button><button className={screen === "send" ? "mobile-nav-active" : ""} onClick={openSend}><Icon name="send" /><span>Pay</span></button><button className={screen === "transactions" ? "mobile-nav-active" : ""} onClick={() => navigate("transactions")}><Icon name="history" /><span>Activity</span></button><button className={screen === "profile" ? "mobile-nav-active" : ""} onClick={() => navigate("profile")}><Icon name="user" /><span>Profile</span></button></nav>}
    </main>
  );
}

function TransactionList({ transactions, empty = false }: { transactions: Tx[]; empty?: boolean }) {
  if (transactions.length === 0) return <div className="empty-state"><span>◷</span><strong>No transactions found</strong><p>{empty ? "Try changing your search or filter." : "Your payment activity will appear here."}</p></div>;
  return <div className="transaction-list">{transactions.map(tx => <div className="transaction-row" key={tx.id}><div className={tx.type === "sent" ? "transaction-avatar sent-avatar" : "transaction-avatar received-avatar"}>{tx.type === "sent" ? "↗" : "↙"}</div><div className="transaction-person"><strong>{tx.name}</strong><span>{tx.upi}</span><small>{tx.date} · {tx.id}</small></div><div className="transaction-value"><strong className={tx.type === "sent" ? "sent-amount" : "received-amount"}>{tx.type === "sent" ? "−" : "+"}{money(tx.amount)}</strong><span className="status-success"><i />{tx.status}</span></div></div>)}</div>;
}
