//! Construction milestone escrow on Stellar (Soroban).
//! Client locks XLM (via the native asset contract) for a project split into
//! milestones. Engineer submits a proof hash per milestone; client approves
//! to release that milestone's amount, or disputes to freeze it. Unreleased
//! funds can be refunded by the client after the deadline.
//! NOTE: written against soroban-sdk 22 API; compiled locally 2026-12-15
//! (cargo check/build --release --offline, wasm32v1-none, 20,453 B) but
//! NOT deployed - testnet deployment waits on wallet authorization.
//! Known design limits: a disputed milestone has no resolution path other
//! than client refund after the deadline; proof submission and approval
//! remain possible after the deadline (approve races refund_expired).
#![no_std]
use soroban_sdk::{contract, contractimpl, contracttype, token, Address, BytesN, Env, Symbol, Vec};

#[contracttype]
#[derive(Clone, PartialEq)]
pub enum Status { Funded, ProofSubmitted, Released, Disputed, Refunded }

#[contracttype]
#[derive(Clone)]
pub struct Milestone { pub amount: i128, pub status: Status, pub proof: Option<BytesN<32>> }

#[contracttype]
pub enum DataKey { Client, Engineer, Token, Deadline, Milestones }

#[contract]
pub struct MilestoneEscrow;

#[contractimpl]
impl MilestoneEscrow {
    /// Initialize and fund: pulls sum(amounts) from client into the contract.
    pub fn init(env: Env, client: Address, engineer: Address, token_addr: Address,
                amounts: Vec<i128>, deadline: u64) {
        client.require_auth();
        if env.storage().instance().has(&DataKey::Client) { panic!("already initialized"); }
        let total: i128 = amounts.iter().sum();
        assert!(total > 0 && !amounts.is_empty(), "empty milestones");
        assert!(amounts.iter().all(|a| a > 0), "milestone amount must be positive");
        assert!(deadline > env.ledger().timestamp(), "deadline must be in future");
        token::Client::new(&env, &token_addr)
            .transfer(&client, &env.current_contract_address(), &total);
        let mut ms: Vec<Milestone> = Vec::new(&env);
        for a in amounts.iter() {
            ms.push_back(Milestone { amount: a, status: Status::Funded, proof: None });
        }
        let s = env.storage().instance();
        s.set(&DataKey::Client, &client);
        s.set(&DataKey::Engineer, &engineer);
        s.set(&DataKey::Token, &token_addr);
        s.set(&DataKey::Deadline, &deadline);
        s.set(&DataKey::Milestones, &ms);
        env.events().publish((Symbol::new(&env, "funded"),), total);
    }

    pub fn submit_proof(env: Env, idx: u32, proof: BytesN<32>) {
        let engineer: Address = env.storage().instance().get(&DataKey::Engineer).unwrap();
        engineer.require_auth();
        Self::update(&env, idx, |m| {
            assert!(m.status == Status::Funded, "not awaiting proof");
            m.status = Status::ProofSubmitted; m.proof = Some(proof);
        });
        env.events().publish((Symbol::new(&env, "proof"), idx), ());
    }

    pub fn approve(env: Env, idx: u32) {
        let client: Address = env.storage().instance().get(&DataKey::Client).unwrap();
        client.require_auth();
        let (amount, engineer, token_addr) = Self::settle(&env, idx, Status::Released);
        token::Client::new(&env, &token_addr)
            .transfer(&env.current_contract_address(), &engineer, &amount);
        env.events().publish((Symbol::new(&env, "released"), idx), amount);
    }

    pub fn dispute(env: Env, idx: u32) {
        let client: Address = env.storage().instance().get(&DataKey::Client).unwrap();
        client.require_auth();
        Self::update(&env, idx, |m| {
            assert!(m.status == Status::ProofSubmitted, "nothing to dispute");
            m.status = Status::Disputed;
        });
        env.events().publish((Symbol::new(&env, "disputed"), idx), ());
    }

    /// After deadline, client reclaims every not-yet-released milestone.
    pub fn refund_expired(env: Env) {
        let client: Address = env.storage().instance().get(&DataKey::Client).unwrap();
        client.require_auth();
        let deadline: u64 = env.storage().instance().get(&DataKey::Deadline).unwrap();
        assert!(env.ledger().timestamp() > deadline, "deadline not reached");
        let token_addr: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        let mut ms: Vec<Milestone> = env.storage().instance().get(&DataKey::Milestones).unwrap();
        let mut back: i128 = 0;
        for i in 0..ms.len() {
            let mut m = ms.get(i).unwrap();
            if m.status != Status::Released && m.status != Status::Refunded {
                back += m.amount; m.status = Status::Refunded; ms.set(i, m);
            }
        }
        env.storage().instance().set(&DataKey::Milestones, &ms);
        if back > 0 {
            token::Client::new(&env, &token_addr)
                .transfer(&env.current_contract_address(), &client, &back);
        }
        env.events().publish((Symbol::new(&env, "refunded"),), back);
    }

    pub fn milestones(env: Env) -> Vec<Milestone> {
        env.storage().instance().get(&DataKey::Milestones).unwrap()
    }

    fn update(env: &Env, idx: u32, f: impl FnOnce(&mut Milestone)) {
        let mut ms: Vec<Milestone> = env.storage().instance().get(&DataKey::Milestones).unwrap();
        let mut m = ms.get(idx).expect("bad milestone index");
        f(&mut m); ms.set(idx, m);
        env.storage().instance().set(&DataKey::Milestones, &ms);
    }

    fn settle(env: &Env, idx: u32, to: Status) -> (i128, Address, Address) {
        let mut amount = 0;
        Self::update(env, idx, |m| {
            assert!(m.status == Status::ProofSubmitted, "no proof to approve");
            amount = m.amount; m.status = to;
        });
        (amount,
         env.storage().instance().get(&DataKey::Engineer).unwrap(),
         env.storage().instance().get(&DataKey::Token).unwrap())
    }
}
