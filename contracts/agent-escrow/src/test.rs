#![cfg(test)]

use super::*;
use soroban_sdk::testutils::{Address as _, Events as _, Ledger as _};
use soroban_sdk::{token, vec, Address, Env};

const START_TIME: u64 = 1_800_000_000;
const DAY: u64 = 86_400;

struct Setup {
    env: Env,
    contract_id: Address,
    client_addr: Address,
    worker_addr: Address,
    token_id: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START_TIME);

    let contract_id = env.register(AgentEscrow, ());
    let client_addr = Address::generate(&env);
    let worker_addr = Address::generate(&env);

    let token_admin = Address::generate(&env);
    let token_contract = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = token_contract.address();
    token::StellarAssetClient::new(&env, &token_id).mint(&client_addr, &1_000_000);

    Setup {
        env,
        contract_id,
        client_addr,
        worker_addr,
        token_id,
    }
}

fn escrow_client(s: &Setup) -> AgentEscrowClient<'_> {
    AgentEscrowClient::new(&s.env, &s.contract_id)
}

fn token_client(s: &Setup) -> token::Client<'_> {
    token::Client::new(&s.env, &s.token_id)
}

fn two_milestones(env: &Env) -> Vec<MilestoneInput> {
    vec![
        env,
        MilestoneInput {
            amount: 100,
            deadline: START_TIME + DAY,
        },
        MilestoneInput {
            amount: 250,
            deadline: START_TIME + 2 * DAY,
        },
    ]
}

fn create_and_fund(s: &Setup) -> u64 {
    let client = escrow_client(s);
    let id = client.create_escrow(
        &s.client_addr,
        &s.worker_addr,
        &s.token_id,
        &two_milestones(&s.env),
    );
    client.fund(&s.client_addr, &id);
    id
}

#[test]
fn happy_path_full_lifecycle() {
    let s = setup();
    let client = escrow_client(&s);
    let token = token_client(&s);

    let id = client.create_escrow(
        &s.client_addr,
        &s.worker_addr,
        &s.token_id,
        &two_milestones(&s.env),
    );
    assert_eq!(id, 1);
    assert_eq!(client.escrow_count(), 1);
    assert_eq!(client.get_escrow(&id).status, EscrowStatus::Created);
    assert_eq!(client.get_escrow(&id).total_amount, 350);
    assert_eq!(client.remaining_amount(&id), 0);

    client.fund(&s.client_addr, &id);
    assert_eq!(client.get_escrow(&id).status, EscrowStatus::Funded);
    assert_eq!(token.balance(&s.contract_id), 350);
    assert_eq!(client.remaining_amount(&id), 350);

    // Milestone 0: client approves, worker claims the release.
    client.approve_milestone(&s.client_addr, &id, &0);
    assert!(client.get_milestone(&id, &0).approved);
    client.release_milestone(&s.worker_addr, &id, &0);
    assert_eq!(token.balance(&s.worker_addr), 100);
    assert_eq!(token.balance(&s.contract_id), 250);
    assert_eq!(client.get_escrow(&id).released_amount, 100);

    // Milestone 1: client approves and pushes the release.
    client.approve_milestone(&s.client_addr, &id, &1);
    client.release_milestone(&s.client_addr, &id, &1);
    assert_eq!(token.balance(&s.worker_addr), 350);
    assert_eq!(token.balance(&s.contract_id), 0);
    assert_eq!(client.get_escrow(&id).status, EscrowStatus::Completed);
    assert_eq!(client.remaining_amount(&id), 0);
}

#[test]
fn double_release_fails() {
    let s = setup();
    let client = escrow_client(&s);
    let id = create_and_fund(&s);

    client.approve_milestone(&s.client_addr, &id, &0);
    client.release_milestone(&s.client_addr, &id, &0);

    let result = client.try_release_milestone(&s.client_addr, &id, &0);
    assert_eq!(result, Err(Ok(Error::AlreadyReleased)));
    assert_eq!(token_client(&s).balance(&s.worker_addr), 100);
}

#[test]
fn release_before_approval_fails() {
    let s = setup();
    let client = escrow_client(&s);
    let id = create_and_fund(&s);

    let result = client.try_release_milestone(&s.worker_addr, &id, &0);
    assert_eq!(result, Err(Ok(Error::NotApproved)));
    assert_eq!(token_client(&s).balance(&s.worker_addr), 0);
    assert_eq!(token_client(&s).balance(&s.contract_id), 350);
}

#[test]
fn refund_before_deadline_fails() {
    let s = setup();
    let client = escrow_client(&s);
    let id = create_and_fund(&s);

    // Still before every milestone deadline.
    let result = client.try_refund(&s.client_addr, &id);
    assert_eq!(result, Err(Ok(Error::DeadlineNotReached)));

    // Past the first deadline but not the second: the second milestone is
    // not yet due, so a full refund is still refused.
    s.env.ledger().set_timestamp(START_TIME + DAY + 1);
    let result = client.try_refund(&s.client_addr, &id);
    assert_eq!(result, Err(Ok(Error::DeadlineNotReached)));
    assert_eq!(token_client(&s).balance(&s.contract_id), 350);
}

#[test]
fn refund_after_deadline_returns_remaining_funds() {
    let s = setup();
    let client = escrow_client(&s);
    let token = token_client(&s);
    let id = create_and_fund(&s);
    let client_balance_before = token.balance(&s.client_addr);

    // First milestone is delivered and paid; the second never is.
    client.approve_milestone(&s.client_addr, &id, &0);
    client.release_milestone(&s.worker_addr, &id, &0);

    s.env.ledger().set_timestamp(START_TIME + 2 * DAY + 1);
    let refunded = client.refund(&s.client_addr, &id);
    assert_eq!(refunded, 250);
    assert_eq!(token.balance(&s.client_addr), client_balance_before + 250);
    assert_eq!(token.balance(&s.worker_addr), 100);
    assert_eq!(token.balance(&s.contract_id), 0);

    let escrow = client.get_escrow(&id);
    assert_eq!(escrow.status, EscrowStatus::Refunded);
    assert_eq!(escrow.refunded_amount, 250);
    assert!(escrow.milestones.get(1).unwrap().refunded);
    assert!(!escrow.milestones.get(0).unwrap().refunded);
    assert_eq!(client.remaining_amount(&id), 0);

    // A refunded escrow cannot be refunded or released again.
    assert_eq!(
        client.try_refund(&s.client_addr, &id),
        Err(Ok(Error::InvalidStatus))
    );
}

#[test]
fn wrong_callers_are_rejected() {
    let s = setup();
    let client = escrow_client(&s);
    let stranger = Address::generate(&s.env);
    let id = create_and_fund(&s);

    // Only the client can approve.
    assert_eq!(
        client.try_approve_milestone(&s.worker_addr, &id, &0),
        Err(Ok(Error::Unauthorized))
    );
    assert_eq!(
        client.try_approve_milestone(&stranger, &id, &0),
        Err(Ok(Error::Unauthorized))
    );

    // Only the client can refund or cancel.
    s.env.ledger().set_timestamp(START_TIME + 3 * DAY);
    assert_eq!(
        client.try_refund(&s.worker_addr, &id),
        Err(Ok(Error::Unauthorized))
    );
    assert_eq!(
        client.try_cancel(&s.worker_addr, &id),
        Err(Ok(Error::Unauthorized))
    );

    // A third party cannot release even an approved milestone.
    client.approve_milestone(&s.client_addr, &id, &0);
    assert_eq!(
        client.try_release_milestone(&stranger, &id, &0),
        Err(Ok(Error::Unauthorized))
    );
    assert_eq!(token_client(&s).balance(&s.worker_addr), 0);
}

#[test]
fn wrong_caller_cannot_fund() {
    let s = setup();
    let client = escrow_client(&s);
    let id = client.create_escrow(
        &s.client_addr,
        &s.worker_addr,
        &s.token_id,
        &two_milestones(&s.env),
    );
    assert_eq!(
        client.try_fund(&s.worker_addr, &id),
        Err(Ok(Error::Unauthorized))
    );
    assert_eq!(client.get_escrow(&id).status, EscrowStatus::Created);
}

#[test]
fn cancel_before_funding() {
    let s = setup();
    let client = escrow_client(&s);
    let id = client.create_escrow(
        &s.client_addr,
        &s.worker_addr,
        &s.token_id,
        &two_milestones(&s.env),
    );

    client.cancel(&s.client_addr, &id);
    assert_eq!(client.get_escrow(&id).status, EscrowStatus::Cancelled);

    // A cancelled escrow can no longer be funded or cancelled again.
    assert_eq!(
        client.try_fund(&s.client_addr, &id),
        Err(Ok(Error::InvalidStatus))
    );
    assert_eq!(
        client.try_cancel(&s.client_addr, &id),
        Err(Ok(Error::InvalidStatus))
    );
}

#[test]
fn cancel_after_funding_fails() {
    let s = setup();
    let client = escrow_client(&s);
    let id = create_and_fund(&s);
    assert_eq!(
        client.try_cancel(&s.client_addr, &id),
        Err(Ok(Error::InvalidStatus))
    );
    assert_eq!(token_client(&s).balance(&s.contract_id), 350);
}

#[test]
fn approve_twice_fails() {
    let s = setup();
    let client = escrow_client(&s);
    let id = create_and_fund(&s);
    client.approve_milestone(&s.client_addr, &id, &0);
    assert_eq!(
        client.try_approve_milestone(&s.client_addr, &id, &0),
        Err(Ok(Error::AlreadyApproved))
    );
}

#[test]
fn invalid_milestone_index_fails() {
    let s = setup();
    let client = escrow_client(&s);
    let id = create_and_fund(&s);
    assert_eq!(
        client.try_approve_milestone(&s.client_addr, &id, &9),
        Err(Ok(Error::MilestoneNotFound))
    );
    assert_eq!(
        client.try_get_milestone(&id, &9),
        Err(Ok(Error::MilestoneNotFound))
    );
}

#[test]
fn unknown_escrow_fails() {
    let s = setup();
    let client = escrow_client(&s);
    assert_eq!(client.try_get_escrow(&42), Err(Ok(Error::EscrowNotFound)));
    assert_eq!(
        client.try_fund(&s.client_addr, &42),
        Err(Ok(Error::EscrowNotFound))
    );
}

#[test]
fn create_validation() {
    let s = setup();
    let client = escrow_client(&s);

    // Empty milestone list.
    assert_eq!(
        client.try_create_escrow(
            &s.client_addr,
            &s.worker_addr,
            &s.token_id,
            &Vec::new(&s.env)
        ),
        Err(Ok(Error::InvalidMilestones))
    );

    // Zero amount.
    assert_eq!(
        client.try_create_escrow(
            &s.client_addr,
            &s.worker_addr,
            &s.token_id,
            &vec![
                &s.env,
                MilestoneInput {
                    amount: 0,
                    deadline: START_TIME + DAY
                }
            ]
        ),
        Err(Ok(Error::InvalidAmount))
    );

    // Deadline in the past.
    assert_eq!(
        client.try_create_escrow(
            &s.client_addr,
            &s.worker_addr,
            &s.token_id,
            &vec![
                &s.env,
                MilestoneInput {
                    amount: 10,
                    deadline: START_TIME - 1
                }
            ]
        ),
        Err(Ok(Error::InvalidDeadline))
    );

    // Deadlines out of order.
    assert_eq!(
        client.try_create_escrow(
            &s.client_addr,
            &s.worker_addr,
            &s.token_id,
            &vec![
                &s.env,
                MilestoneInput {
                    amount: 10,
                    deadline: START_TIME + 2 * DAY
                },
                MilestoneInput {
                    amount: 10,
                    deadline: START_TIME + DAY
                }
            ]
        ),
        Err(Ok(Error::InvalidDeadline))
    );

    // Client and worker must differ.
    assert_eq!(
        client.try_create_escrow(
            &s.client_addr,
            &s.client_addr,
            &s.token_id,
            &two_milestones(&s.env)
        ),
        Err(Ok(Error::SameParty))
    );

    assert_eq!(client.escrow_count(), 0);
}

#[test]
fn events_cover_every_state_change() {
    let s = setup();
    let client = escrow_client(&s);

    // `events().all()` returns the last invocation's events, so check after
    // every call. Token transfers emit their own events; filter to ours.
    let our_event_count = |s: &Setup| {
        s.env
            .events()
            .all()
            .filter_by_contract(&s.contract_id)
            .events()
            .len()
    };

    let id = client.create_escrow(
        &s.client_addr,
        &s.worker_addr,
        &s.token_id,
        &two_milestones(&s.env),
    );
    assert_eq!(our_event_count(&s), 1); // EscrowCreated

    client.fund(&s.client_addr, &id);
    assert_eq!(our_event_count(&s), 1); // EscrowFunded

    client.approve_milestone(&s.client_addr, &id, &0);
    assert_eq!(our_event_count(&s), 1); // MilestoneApproved

    client.release_milestone(&s.worker_addr, &id, &0);
    assert_eq!(our_event_count(&s), 1); // MilestoneReleased

    client.approve_milestone(&s.client_addr, &id, &1);
    assert_eq!(our_event_count(&s), 1); // MilestoneApproved

    client.release_milestone(&s.client_addr, &id, &1);
    assert_eq!(our_event_count(&s), 2); // MilestoneReleased + EscrowCompleted

    // Cancel and refund paths emit their own events too.
    let cancelled_id = client.create_escrow(
        &s.client_addr,
        &s.worker_addr,
        &s.token_id,
        &two_milestones(&s.env),
    );
    client.cancel(&s.client_addr, &cancelled_id);
    assert_eq!(our_event_count(&s), 1); // EscrowCancelled

    let refunded_id = create_and_fund(&s);
    s.env.ledger().set_timestamp(START_TIME + 3 * DAY);
    client.refund(&s.client_addr, &refunded_id);
    assert_eq!(our_event_count(&s), 1); // EscrowRefunded
}

#[test]
fn refund_at_exact_deadline_fails() {
    let s = setup();
    let client = escrow_client(&s);
    let id = create_and_fund(&s);

    // Ledger time exactly at the latest unreleased deadline: refund is
    // still refused (the contract requires now > deadline).
    s.env.ledger().set_timestamp(START_TIME + 2 * DAY);
    assert_eq!(
        client.try_refund(&s.client_addr, &id),
        Err(Ok(Error::DeadlineNotReached))
    );

    s.env.ledger().set_timestamp(START_TIME + 2 * DAY + 1);
    assert_eq!(client.refund(&s.client_addr, &id), 350);
}

#[test]
fn approve_and_release_after_deadline_still_pay() {
    let s = setup();
    let client = escrow_client(&s);
    let token = token_client(&s);
    let id = create_and_fund(&s);

    // Past every deadline, but the client has not refunded: approval
    // still records delivered work, and the worker's claim still pays.
    // Whichever of release/refund lands first wins; delivered work that
    // the client approved stays paid.
    s.env.ledger().set_timestamp(START_TIME + 3 * DAY);
    client.approve_milestone(&s.client_addr, &id, &0);
    client.release_milestone(&s.worker_addr, &id, &0);
    assert_eq!(token.balance(&s.worker_addr), 100);

    // The remaining unreleased milestone is still refundable.
    assert_eq!(client.refund(&s.client_addr, &id), 250);
    assert_eq!(token.balance(&s.contract_id), 0);
}

#[test]
fn fund_after_deadlines_then_refund() {
    let s = setup();
    let client = escrow_client(&s);
    let token = token_client(&s);
    let id = client.create_escrow(
        &s.client_addr,
        &s.worker_addr,
        &s.token_id,
        &two_milestones(&s.env),
    );

    // Funding is not deadline-gated: it succeeds, and the refund path
    // is immediately open because every deadline has passed.
    s.env.ledger().set_timestamp(START_TIME + 3 * DAY);
    client.fund(&s.client_addr, &id);
    assert_eq!(token.balance(&s.contract_id), 350);
    assert_eq!(client.refund(&s.client_addr, &id), 350);
    assert_eq!(client.get_escrow(&id).status, EscrowStatus::Refunded);
}

#[test]
fn create_total_overflow_fails() {
    let s = setup();
    let client = escrow_client(&s);
    assert_eq!(
        client.try_create_escrow(
            &s.client_addr,
            &s.worker_addr,
            &s.token_id,
            &vec![
                &s.env,
                MilestoneInput {
                    amount: i128::MAX,
                    deadline: START_TIME + DAY
                },
                MilestoneInput {
                    amount: 1,
                    deadline: START_TIME + 2 * DAY
                }
            ]
        ),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(client.escrow_count(), 0);
}

#[test]
fn escrow_ids_increment() {
    let s = setup();
    let client = escrow_client(&s);
    let first = client.create_escrow(
        &s.client_addr,
        &s.worker_addr,
        &s.token_id,
        &two_milestones(&s.env),
    );
    let second = client.create_escrow(
        &s.client_addr,
        &s.worker_addr,
        &s.token_id,
        &two_milestones(&s.env),
    );
    assert_eq!(first, 1);
    assert_eq!(second, 2);
    assert_eq!(client.escrow_count(), 2);
}
