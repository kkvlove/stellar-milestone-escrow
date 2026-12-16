"""Offline mirror of the Soroban contract state machine (same transitions,
same guards) so the demo logic is testable without a chain or wallet.
Run: python3 simulate.py  -> prints scenario ledger + assertions."""
class Escrow:
    def __init__(self, client, engineer, amounts, deadline):
        assert amounts and all(a > 0 for a in amounts)
        self.client, self.engineer, self.deadline = client, engineer, deadline
        self.ms = [{"amount": a, "status": "Funded", "proof": None} for a in amounts]
        self.balances = {client: -sum(amounts), engineer: 0, "contract": sum(amounts)}
    def _pay(self, frm, to, amt):
        self.balances[frm] -= amt; self.balances[to] += amt
    def submit_proof(self, who, idx, proof):
        assert who == self.engineer and self.ms[idx]["status"] == "Funded"
        self.ms[idx].update(status="ProofSubmitted", proof=proof)
    def approve(self, who, idx):
        assert who == self.client and self.ms[idx]["status"] == "ProofSubmitted"
        self.ms[idx]["status"] = "Released"
        self._pay("contract", self.engineer, self.ms[idx]["amount"])
    def dispute(self, who, idx):
        assert who == self.client and self.ms[idx]["status"] == "ProofSubmitted"
        self.ms[idx]["status"] = "Disputed"
    def refund_expired(self, who, now):
        assert who == self.client and now > self.deadline
        back = 0
        for m in self.ms:
            if m["status"] not in ("Released", "Refunded"):
                back += m["amount"]; m["status"] = "Refunded"
        self._pay("contract", self.client, back); return back

if __name__ == "__main__":
    e = Escrow("client", "engineer", [400, 350, 250], deadline=1000)  # 1000 XLM, 3 milestones
    e.submit_proof("engineer", 0, "sha256:foundation-photo-report")
    e.approve("client", 0)                       # +400 to engineer
    e.submit_proof("engineer", 1, "sha256:frame-inspection")
    e.dispute("client", 1)                       # frozen, no payment
    for bad in (lambda: e.approve("engineer", 1),          # wrong signer
                lambda: e.approve("client", 1),            # disputed, not approvable
                lambda: e.submit_proof("engineer", 0, "x"),  # already released
                lambda: e.refund_expired("client", 999)):  # before deadline
        try: bad(); raise SystemExit("guard failed!")
        except AssertionError: pass
    refunded = e.refund_expired("client", 1001)  # 350 disputed + 250 untouched
    assert refunded == 600 and e.balances == {"client": -400, "engineer": 400, "contract": 0}
    print("scenario OK: funded 1000 XLM, released 400, disputed 350, refunded 600, contract 0")
    print("guards OK: wrong-signer / disputed-approve / double-proof / early-refund all rejected")
    print("final milestones:", [(m["amount"], m["status"]) for m in e.ms])
