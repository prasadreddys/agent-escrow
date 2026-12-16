#![no_std]

//! AgentEscrow — milestone escrow for AI-agent work on Soroban.
//!
//! A client locks tokens (native XLM via its Stellar Asset Contract, or any
//! SEP-41 token such as USDC) in this contract for work performed by an
//! agent or freelancer. Payment is split into milestones, each with its own
//! amount and deadline. Funds move only when the client approves a
//! milestone and that milestone is released to the worker. If the work is
//! not delivered, the client can reclaim every still-unreleased amount
//! once the relevant deadlines have passed. Every state change emits an
//! event, so the full history of an escrow is auditable on-chain.
//!
//! Written from scratch for Stellar Hacks: Full Orbit (build window
//! 14–30 Dec 2026). AI assistance was used to write this code; see the
//! project README for the disclosure required by the hackathon rules.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env, Vec,
};

/// Maximum number of milestones in a single escrow. Keeps storage and
/// invocation costs bounded and predictable.
const MAX_MILESTONES: u32 = 20;

/// Storage TTL management: bump entries when they have fewer than
/// `TTL_THRESHOLD` ledgers left, extending them by `TTL_EXTEND_TO` ledgers.
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND_TO: u32 = 500_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    EscrowNotFound = 1,
    InvalidStatus = 2,
    Unauthorized = 3,
    InvalidMilestones = 4,
    InvalidAmount = 5,
    InvalidDeadline = 6,
    SameParty = 7,
    MilestoneNotFound = 8,
    NotApproved = 9,
    AlreadyApproved = 10,
    AlreadyReleased = 11,
    DeadlineNotReached = 12,
}

/// Lifecycle of an escrow.
///
/// `Created` → `Funded` → `Completed` is the happy path. `Created` can be
/// `Cancelled` before funding. A `Funded` escrow whose unreleased
/// milestones are all past their deadlines can be `Refunded`.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum EscrowStatus {
    Created = 0,
    Funded = 1,
    Completed = 2,
    Cancelled = 3,
    Refunded = 4,
}

/// A milestone as supplied by the client at creation time.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MilestoneInput {
    pub amount: i128,
    pub deadline: u64,
}

/// A stored milestone with its delivery state.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Milestone {
    pub amount: i128,
    pub deadline: u64,
    pub approved: bool,
    pub released: bool,
    pub refunded: bool,
}

/// A stored escrow agreement.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Escrow {
    pub client: Address,
    pub worker: Address,
    pub token: Address,
    pub milestones: Vec<Milestone>,
    pub status: EscrowStatus,
    pub total_amount: i128,
    pub released_amount: i128,
    pub refunded_amount: i128,
    pub created_at: u64,
}

/// Emitted when an escrow is created.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowCreated {
    #[topic]
    pub escrow_id: u64,
    pub client: Address,
    pub worker: Address,
    pub token: Address,
    pub total_amount: i128,
    pub milestone_count: u32,
}

/// Emitted when an escrow is funded.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowFunded {
    #[topic]
    pub escrow_id: u64,
    pub client: Address,
    pub total_amount: i128,
}

/// Emitted when the client approves a milestone.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MilestoneApproved {
    #[topic]
    pub escrow_id: u64,
    #[topic]
    pub milestone_index: u32,
    pub client: Address,
    pub amount: i128,
}

/// Emitted when an approved milestone is paid to the worker.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MilestoneReleased {
    #[topic]
    pub escrow_id: u64,
    #[topic]
    pub milestone_index: u32,
    pub released_by: Address,
    pub worker: Address,
    pub amount: i128,
}

/// Emitted when the final milestone is released and the escrow completes.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowCompleted {
    #[topic]
    pub escrow_id: u64,
    pub released_amount: i128,
}

/// Emitted when unreleased funds are refunded to the client.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowRefunded {
    #[topic]
    pub escrow_id: u64,
    pub client: Address,
    pub refunded_amount: i128,
}

/// Emitted when an unfunded escrow is cancelled.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowCancelled {
    #[topic]
    pub escrow_id: u64,
    pub client: Address,
}

#[contracttype]
enum DataKey {
    NextId,
    Escrow(u64),
}

#[contract]
pub struct AgentEscrow;

#[contractimpl]
impl AgentEscrow {
    /// Create a new escrow in `Created` (unfunded) state and return its id.
    ///
    /// Only the client may create an escrow for themselves. Milestones must
    /// number 1..=20, carry positive amounts and deadlines in the future,
    /// and have non-decreasing deadlines so the payment schedule reads in
    /// delivery order.
    pub fn create_escrow(
        env: Env,
        client: Address,
        worker: Address,
        token: Address,
        milestones: Vec<MilestoneInput>,
    ) -> Result<u64, Error> {
        client.require_auth();

        if client == worker {
            return Err(Error::SameParty);
        }
        let count = milestones.len();
        if count == 0 || count > MAX_MILESTONES {
            return Err(Error::InvalidMilestones);
        }

        let now = env.ledger().timestamp();
        let mut stored: Vec<Milestone> = Vec::new(&env);
        let mut total: i128 = 0;
        let mut previous_deadline: u64 = 0;
        for input in milestones.iter() {
            if input.amount <= 0 {
                return Err(Error::InvalidAmount);
            }
            if input.deadline <= now || input.deadline < previous_deadline {
                return Err(Error::InvalidDeadline);
            }
            previous_deadline = input.deadline;
            total = total
                .checked_add(input.amount)
                .ok_or(Error::InvalidAmount)?;
            stored.push_back(Milestone {
                amount: input.amount,
                deadline: input.deadline,
                approved: false,
                released: false,
                refunded: false,
            });
        }

        let escrow_id = Self::next_id(&env);
        let escrow = Escrow {
            client: client.clone(),
            worker: worker.clone(),
            token: token.clone(),
            milestones: stored,
            status: EscrowStatus::Created,
            total_amount: total,
            released_amount: 0,
            refunded_amount: 0,
            created_at: now,
        };
        Self::save(&env, escrow_id, &escrow);
        env.storage()
            .instance()
            .set(&DataKey::NextId, &(escrow_id + 1));
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);

        EscrowCreated {
            escrow_id,
            client,
            worker,
            token,
            total_amount: total,
            milestone_count: count,
        }
        .publish(&env);
        Ok(escrow_id)
    }

    /// Fund a `Created` escrow: transfers the full milestone total from the
    /// client into this contract. Client only.
    pub fn fund(env: Env, caller: Address, escrow_id: u64) -> Result<(), Error> {
        caller.require_auth();
        let mut escrow = Self::load(&env, escrow_id)?;
        Self::require_client(&escrow, &caller)?;
        if escrow.status != EscrowStatus::Created {
            return Err(Error::InvalidStatus);
        }

        token::Client::new(&env, &escrow.token).transfer(
            &escrow.client,
            &env.current_contract_address(),
            &escrow.total_amount,
        );
        escrow.status = EscrowStatus::Funded;
        Self::save(&env, escrow_id, &escrow);

        EscrowFunded {
            escrow_id,
            client: caller,
            total_amount: escrow.total_amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Approve a milestone for payment. Client only, funded escrows only.
    /// Approval is the client's on-chain statement that the work was
    /// delivered; it does not move funds by itself.
    pub fn approve_milestone(
        env: Env,
        caller: Address,
        escrow_id: u64,
        milestone_index: u32,
    ) -> Result<(), Error> {
        caller.require_auth();
        let mut escrow = Self::load(&env, escrow_id)?;
        Self::require_client(&escrow, &caller)?;
        if escrow.status != EscrowStatus::Funded {
            return Err(Error::InvalidStatus);
        }
        let mut milestone = Self::milestone(&escrow, milestone_index)?;
        if milestone.released || milestone.refunded {
            return Err(Error::AlreadyReleased);
        }
        if milestone.approved {
            return Err(Error::AlreadyApproved);
        }
        milestone.approved = true;
        escrow.milestones.set(milestone_index, milestone.clone());
        Self::save(&env, escrow_id, &escrow);

        MilestoneApproved {
            escrow_id,
            milestone_index,
            client: caller,
            amount: milestone.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Release an approved milestone's payment to the worker.
    ///
    /// Either party may trigger the release once the client has approved:
    /// the worker can claim without waiting for the client, and the client
    /// can push payment immediately. Nobody else can. Releasing the final
    /// milestone completes the escrow.
    pub fn release_milestone(
        env: Env,
        caller: Address,
        escrow_id: u64,
        milestone_index: u32,
    ) -> Result<(), Error> {
        caller.require_auth();
        let mut escrow = Self::load(&env, escrow_id)?;
        if caller != escrow.client && caller != escrow.worker {
            return Err(Error::Unauthorized);
        }
        if escrow.status != EscrowStatus::Funded {
            return Err(Error::InvalidStatus);
        }
        let mut milestone = Self::milestone(&escrow, milestone_index)?;
        if milestone.released || milestone.refunded {
            return Err(Error::AlreadyReleased);
        }
        if !milestone.approved {
            return Err(Error::NotApproved);
        }

        token::Client::new(&env, &escrow.token).transfer(
            &env.current_contract_address(),
            &escrow.worker,
            &milestone.amount,
        );
        milestone.released = true;
        escrow.milestones.set(milestone_index, milestone.clone());
        escrow.released_amount += milestone.amount;
        let completed = escrow.milestones.iter().all(|m| m.released);
        if completed {
            escrow.status = EscrowStatus::Completed;
        }
        Self::save(&env, escrow_id, &escrow);

        MilestoneReleased {
            escrow_id,
            milestone_index,
            released_by: caller,
            worker: escrow.worker.clone(),
            amount: milestone.amount,
        }
        .publish(&env);
        if completed {
            EscrowCompleted {
                escrow_id,
                released_amount: escrow.released_amount,
            }
            .publish(&env);
        }
        Ok(())
    }

    /// Refund every still-unreleased amount back to the client.
    ///
    /// Client only, funded escrows only, and only once the ledger time is
    /// past the latest deadline among unreleased milestones — a milestone
    /// that is not yet due cannot be clawed back early. Already-released
    /// milestones are untouched: delivered work stays paid.
    pub fn refund(env: Env, caller: Address, escrow_id: u64) -> Result<i128, Error> {
        caller.require_auth();
        let mut escrow = Self::load(&env, escrow_id)?;
        Self::require_client(&escrow, &caller)?;
        if escrow.status != EscrowStatus::Funded {
            return Err(Error::InvalidStatus);
        }

        let now = env.ledger().timestamp();
        let mut refundable: i128 = 0;
        let mut latest_unreleased_deadline: u64 = 0;
        for milestone in escrow.milestones.iter() {
            if !milestone.released {
                refundable += milestone.amount;
                if milestone.deadline > latest_unreleased_deadline {
                    latest_unreleased_deadline = milestone.deadline;
                }
            }
        }
        if refundable == 0 || now <= latest_unreleased_deadline {
            return Err(Error::DeadlineNotReached);
        }

        token::Client::new(&env, &escrow.token).transfer(
            &env.current_contract_address(),
            &escrow.client,
            &refundable,
        );
        let mut updated: Vec<Milestone> = Vec::new(&env);
        for mut milestone in escrow.milestones.iter() {
            if !milestone.released {
                milestone.refunded = true;
            }
            updated.push_back(milestone);
        }
        escrow.milestones = updated;
        escrow.refunded_amount = refundable;
        escrow.status = EscrowStatus::Refunded;
        Self::save(&env, escrow_id, &escrow);

        EscrowRefunded {
            escrow_id,
            client: caller,
            refunded_amount: refundable,
        }
        .publish(&env);
        Ok(refundable)
    }

    /// Cancel an escrow before it is funded. Client only. Once funds are
    /// locked, cancellation is impossible: the refund path is the only way
    /// back, and only after the deadlines.
    pub fn cancel(env: Env, caller: Address, escrow_id: u64) -> Result<(), Error> {
        caller.require_auth();
        let mut escrow = Self::load(&env, escrow_id)?;
        Self::require_client(&escrow, &caller)?;
        if escrow.status != EscrowStatus::Created {
            return Err(Error::InvalidStatus);
        }
        escrow.status = EscrowStatus::Cancelled;
        Self::save(&env, escrow_id, &escrow);

        EscrowCancelled {
            escrow_id,
            client: caller,
        }
        .publish(&env);
        Ok(())
    }

    /// Read a full escrow record.
    pub fn get_escrow(env: Env, escrow_id: u64) -> Result<Escrow, Error> {
        Self::load(&env, escrow_id)
    }

    /// Read one milestone of an escrow.
    pub fn get_milestone(
        env: Env,
        escrow_id: u64,
        milestone_index: u32,
    ) -> Result<Milestone, Error> {
        let escrow = Self::load(&env, escrow_id)?;
        Self::milestone(&escrow, milestone_index)
    }

    /// Amount still locked in the contract for this escrow: funded total
    /// minus released and refunded amounts. Zero before funding.
    pub fn remaining_amount(env: Env, escrow_id: u64) -> Result<i128, Error> {
        let escrow = Self::load(&env, escrow_id)?;
        match escrow.status {
            EscrowStatus::Created | EscrowStatus::Cancelled => Ok(0),
            _ => Ok(escrow.total_amount - escrow.released_amount - escrow.refunded_amount),
        }
    }

    /// Number of escrows ever created (ids run from 1 to this count).
    pub fn escrow_count(env: Env) -> u64 {
        Self::next_id(&env) - 1
    }

    fn next_id(env: &Env) -> u64 {
        env.storage().instance().get(&DataKey::NextId).unwrap_or(1)
    }

    fn load(env: &Env, escrow_id: u64) -> Result<Escrow, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Escrow(escrow_id))
            .ok_or(Error::EscrowNotFound)
    }

    fn save(env: &Env, escrow_id: u64, escrow: &Escrow) {
        let key = DataKey::Escrow(escrow_id);
        env.storage().persistent().set(&key, escrow);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    fn require_client(escrow: &Escrow, caller: &Address) -> Result<(), Error> {
        if *caller != escrow.client {
            return Err(Error::Unauthorized);
        }
        Ok(())
    }

    fn milestone(escrow: &Escrow, milestone_index: u32) -> Result<Milestone, Error> {
        escrow
            .milestones
            .get(milestone_index)
            .ok_or(Error::MilestoneNotFound)
    }
}

mod test;
