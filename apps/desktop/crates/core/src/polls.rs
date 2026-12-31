//! Pure poll ballot and card display rules, ported from the mobile
//! `lib/poll-text.ts`, `lib/poll-select.ts` and `lib/poll-composer.ts`.
//!
//! Keeping the math and labels here means the native card, the composer and
//! the votes panel agree with mobile without a renderer in the test.

use std::collections::HashSet;

use chrono::{DateTime, Local, Utc};

use crate::models::{Capabilities, Poll, PollVoter};

/// What the ballot looks like this render.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PollVoteAffordance {
    /// This card is the ballot and a tap does something.
    Vote,
    /// This account already voted; a tap can still move or take back the ballot.
    Settled,
    /// Closed, expired, or this chat cannot cast a vote here: results only.
    ReadOnly,
}

/// The card's two control shapes: a square checkbox for multi-choice and a
/// round radio for single-choice.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PollChoiceShape {
    Square,
    Circle,
}

/// Per-option counts exactly as the poll reports them plus the tally state.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PollTally {
    pub counts: Vec<(String, u64)>,
    pub total: u64,
    pub partial: bool,
    /// False when a partial native tally counted nothing: the count is unknown
    /// and must render as a dash, never as zero.
    pub known: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PollAvatar {
    /// Identity for the sender avatar fetch; never rendered as text.
    pub id: String,
    /// Display label used for initials and the votes panel.
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PollAvatarStack {
    pub avatars: Vec<PollAvatar>,
    pub overflow: usize,
    pub total: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PollOptionRow {
    pub id: String,
    pub text: String,
    pub count: u64,
    /// The option's bare count or a dash — never a percentage.
    pub count_label: String,
    pub checked: bool,
    pub avatars: Vec<PollAvatar>,
    pub avatar_overflow: usize,
    pub voter_total: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PollVoterSummary {
    pub labels: Vec<String>,
    pub extra: usize,
}

/// Per-option counts for the local poll shape: the local server may return
/// votes without totals, while native polls trust the server's totals.
#[must_use]
pub fn poll_totals(poll: &Poll) -> Vec<(String, u64)> {
    let mut counts: Vec<(String, u64)> = poll
        .options
        .iter()
        .map(|option| (option.id.clone(), 0))
        .collect();
    for total in &poll.totals {
        if let Some((_, count)) = counts
            .iter_mut()
            .find(|(option_id, _)| option_id == &total.option_id)
        {
            *count += total.count;
        }
    }
    if !poll.native && !poll.votes.is_empty() {
        let mut from_votes: Vec<(String, u64)> = poll
            .options
            .iter()
            .map(|option| (option.id.clone(), 0))
            .collect();
        for vote in &poll.votes {
            if let Some((_, count)) = from_votes
                .iter_mut()
                .find(|(option_id, _)| option_id == &vote.option_id)
            {
                *count += 1;
            }
        }
        let differs = from_votes.iter().any(|(id, count)| {
            counts.iter().find(|(known, _)| known == id).map(|(_, c)| c) != Some(count)
        });
        if differs {
            return from_votes;
        }
    }
    counts
}

/// Merge this instance's own ballot into the network's per-option totals: the
/// network total is the count, and the local ballot only fills zeros the
/// network clearly never saw.
#[must_use]
pub fn merge_poll_totals(poll: &Poll) -> Vec<(String, u64)> {
    let totals = poll_totals(poll);
    if !poll.native || poll.votes.is_empty() {
        return totals;
    }
    let mut own: Vec<(String, u64)> = poll
        .options
        .iter()
        .map(|option| (option.id.clone(), 0))
        .collect();
    for vote in &poll.votes {
        if let Some((_, count)) = own
            .iter_mut()
            .find(|(option_id, _)| option_id == &vote.option_id)
        {
            *count += 1;
        }
    }
    totals
        .into_iter()
        .map(|(option_id, count)| {
            let mine = own
                .iter()
                .find(|(id, _)| id == &option_id)
                .map(|(_, count)| *count)
                .unwrap_or(0);
            (option_id, mine.max(count))
        })
        .collect()
}

#[must_use]
pub fn poll_vote_count(poll: &Poll) -> u64 {
    if poll.native {
        return merge_poll_totals(poll)
            .iter()
            .map(|(_, count)| *count)
            .sum();
    }
    if !poll.votes.is_empty() {
        if poll.multiple {
            return poll_totals(poll).iter().map(|(_, count)| *count).sum();
        }
        let voters: HashSet<&str> = poll
            .votes
            .iter()
            .map(|vote| vote.voter_id.as_str())
            .collect();
        return voters.len() as u64;
    }
    poll_totals(poll).iter().map(|(_, count)| *count).sum()
}

#[must_use]
pub fn poll_tally(poll: &Poll) -> PollTally {
    let partial = poll.native && poll.counts_partial;
    let counts = merge_poll_totals(poll);
    let total = poll_vote_count(poll);
    let network: u64 = poll_totals(poll).iter().map(|(_, count)| *count).sum();
    PollTally {
        counts,
        total,
        partial,
        known: !partial || network > 0,
    }
}

/// The count for one option, or a dash when the tally is unknown.
#[must_use]
pub fn poll_count_label(count: u64, tally: &PollTally) -> String {
    if tally.known {
        count.to_string()
    } else {
        "–".to_owned()
    }
}

#[must_use]
pub fn poll_choice_shape(poll: &Poll) -> PollChoiceShape {
    if poll.multiple {
        PollChoiceShape::Square
    } else {
        PollChoiceShape::Circle
    }
}

#[must_use]
pub fn poll_prompt(poll: &Poll) -> String {
    let choice = if poll.multiple {
        "Select one or more"
    } else {
        "Select one option"
    };
    if poll.anonymous {
        format!("{choice} · anonymous")
    } else {
        choice.to_owned()
    }
}

#[must_use]
pub fn poll_votes_count_label(tally: &PollTally) -> String {
    if !tally.known {
        "No votes seen on this device".to_owned()
    } else if tally.total == 1 {
        "1 vote".to_owned()
    } else {
        format!("{} votes", tally.total)
    }
}

#[must_use]
pub fn poll_votes_label(tally: &PollTally) -> String {
    let count = poll_votes_count_label(tally);
    if tally.known && tally.partial {
        format!("{count} · partial")
    } else {
        count
    }
}

#[must_use]
pub fn poll_votes_link_label(tally: &PollTally) -> String {
    format!("{} ›", poll_votes_label(tally))
}

/// Closed/expiry note for the card footer; empty when the poll never expires
/// or the source has no close/expiry state (WhatsApp native polls always stay
/// open, so stale cached `closed`/`expires_at` values are hidden).
#[must_use]
pub fn poll_expiry_text(poll: &Poll, source: &str, now: DateTime<Utc>) -> String {
    if poll.ignores_provider_state(source) {
        return String::new();
    }
    if poll.is_closed_for(source) {
        return "Closed".to_owned();
    }
    let Some(expires_at) = poll.expires_at.as_deref() else {
        return String::new();
    };
    let Ok(expires) = DateTime::parse_from_rfc3339(expires_at) else {
        return String::new();
    };
    let expires = expires.with_timezone(&Utc);
    if poll.is_expired_at_for(source, now) {
        return "Expired".to_owned();
    }
    let remaining_ms = (expires - now).num_milliseconds();
    let minutes = ((remaining_ms as f64) / 60_000.0).round().max(1.0) as i64;
    if minutes < 60 {
        return format!("Closes in {minutes} min");
    }
    let hours = ((minutes as f64) / 60.0).round() as i64;
    if hours < 48 {
        return format!("Closes in {hours} h");
    }
    let local = expires.with_timezone(&Local);
    format!("Closes {}", local.format("%-d %b"))
}

#[must_use]
pub fn poll_voter_label(voter: &PollVoter, unknown_label: &str) -> String {
    voter
        .name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| unknown_label.to_owned())
}

/// The people a poll shows as having picked one option, preferring the native
/// `voters` list and falling back to the local `votes` rows.
#[must_use]
pub fn voters_for_option(poll: &Poll, option_id: &str) -> Vec<PollVoter> {
    if !poll.voters.is_empty() {
        return poll
            .voters
            .iter()
            .filter(|voter| voter.options.iter().any(|id| id == option_id))
            .cloned()
            .collect();
    }
    let mut voters: Vec<PollVoter> = Vec::new();
    for vote in &poll.votes {
        if vote.option_id != option_id {
            continue;
        }
        if let Some(existing) = voters.iter_mut().find(|voter| voter.id == vote.voter_id) {
            let incoming = vote
                .voter_name
                .as_deref()
                .map(str::trim)
                .filter(|name| !name.is_empty());
            if existing
                .name
                .as_deref()
                .map(str::trim)
                .is_none_or(str::is_empty)
            {
                existing.name = incoming.map(str::to_owned);
            }
            continue;
        }
        voters.push(PollVoter {
            id: vote.voter_id.clone(),
            name: vote
                .voter_name
                .as_deref()
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .map(str::to_owned),
            options: vec![option_id.to_owned()],
        });
    }
    voters
}

fn poll_avatar_label(
    voter: &PollVoter,
    unknown_label: &str,
    lookup: Option<&dyn Fn(&str) -> Option<String>>,
) -> String {
    lookup
        .and_then(|lookup| lookup(&voter.id))
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| poll_voter_label(voter, unknown_label))
}

/// Distinct voters only, capped at `limit`, with a contact lookup able to fill
/// a name the bridge missed. An unnamed voter still gets initials under the
/// fallback label; the raw id is never shown.
#[must_use]
pub fn poll_avatar_stack(
    voters: &[PollVoter],
    unknown_label: &str,
    limit: usize,
    lookup: Option<&dyn Fn(&str) -> Option<String>>,
) -> PollAvatarStack {
    let mut unique: Vec<PollVoter> = Vec::new();
    for voter in voters {
        let id = voter.id.trim();
        if id.is_empty() {
            continue;
        }
        if let Some(existing) = unique.iter_mut().find(|existing| existing.id == id) {
            let existing_named = existing
                .name
                .as_deref()
                .map(str::trim)
                .is_some_and(|name| !name.is_empty());
            let incoming_named = voter
                .name
                .as_deref()
                .map(str::trim)
                .is_some_and(|name| !name.is_empty());
            if !existing_named && incoming_named {
                existing.name = voter.name.clone();
            }
            continue;
        }
        unique.push(PollVoter {
            id: id.to_owned(),
            name: voter.name.clone(),
            options: voter.options.clone(),
        });
    }
    let total = unique.len();
    let avatars: Vec<PollAvatar> = unique
        .iter()
        .take(limit)
        .map(|voter| PollAvatar {
            id: voter.id.clone(),
            label: poll_avatar_label(voter, unknown_label, lookup),
        })
        .collect();
    PollAvatarStack {
        overflow: total.saturating_sub(avatars.len()),
        total,
        avatars,
    }
}

/// The card's option rows as one pure display model: labels, selection, bare
/// vote counts and the voter stack for each option.
#[must_use]
pub fn poll_option_rows(
    poll: &Poll,
    tally: &PollTally,
    selected: &[String],
    unknown_label: &str,
    avatar_limit: usize,
    lookup: Option<&dyn Fn(&str) -> Option<String>>,
) -> Vec<PollOptionRow> {
    poll.options
        .iter()
        .map(|option| {
            let count = tally
                .counts
                .iter()
                .find(|(id, _)| id == &option.id)
                .map(|(_, count)| *count)
                .unwrap_or(0);
            let stack = poll_avatar_stack(
                &voters_for_option(poll, &option.id),
                unknown_label,
                avatar_limit,
                lookup,
            );
            PollOptionRow {
                id: option.id.clone(),
                text: option.text.clone(),
                count,
                count_label: poll_count_label(count, tally),
                checked: selected.iter().any(|id| id == &option.id),
                avatars: stack.avatars,
                avatar_overflow: stack.overflow,
                voter_total: stack.total,
            }
        })
        .collect()
}

/// Inline voter labels, capped at `limit`; unnamed voters share one `×N` label.
#[must_use]
pub fn poll_voter_summary(
    voters: &[PollVoter],
    unknown_label: &str,
    limit: usize,
) -> PollVoterSummary {
    let mut labels: Vec<String> = Vec::new();
    let mut named: HashSet<String> = HashSet::new();
    let mut unnamed = 0usize;
    let mut covered = 0usize;
    for voter in voters {
        let name = voter.name.as_deref().map(str::trim).unwrap_or("");
        if name.is_empty() {
            unnamed += 1;
            continue;
        }
        if !named.insert(name.to_owned()) {
            continue;
        }
        if labels.len() < limit {
            labels.push(name.to_owned());
            covered += 1;
        }
    }
    if unnamed > 0 && labels.len() < limit {
        if unnamed == 1 {
            labels.push(unknown_label.to_owned());
        } else {
            labels.push(format!("{unknown_label} ×{unnamed}"));
        }
        covered += unnamed;
    }
    PollVoterSummary {
        labels,
        extra: voters.len().saturating_sub(covered),
    }
}

/// Number of distinct known voters across every option (anonymous polls
/// included), used to decide whether the votes link can open anything.
#[must_use]
pub fn poll_known_voter_count(poll: &Poll) -> usize {
    let mut ids: HashSet<String> = HashSet::new();
    for option in &poll.options {
        for voter in voters_for_option(poll, &option.id) {
            let id = voter.id.trim();
            if !id.is_empty() {
                ids.insert(id.to_owned());
            }
        }
    }
    ids.len()
}

#[must_use]
pub fn poll_vote_affordance(
    poll: &Poll,
    voter_id: &str,
    voting_enabled: bool,
    source: &str,
    now: DateTime<Utc>,
) -> PollVoteAffordance {
    if !voting_enabled || !poll.can_vote_at_for(source, now) {
        return PollVoteAffordance::ReadOnly;
    }
    if poll.has_voted(voter_id) {
        PollVoteAffordance::Settled
    } else {
        PollVoteAffordance::Vote
    }
}

#[must_use]
pub fn poll_hint(
    poll: &Poll,
    affordance: PollVoteAffordance,
    source: &str,
    now: DateTime<Utc>,
) -> Option<String> {
    match affordance {
        PollVoteAffordance::Settled => Some("You voted".to_owned()),
        PollVoteAffordance::ReadOnly if poll.is_open_at_for(source, now) => {
            Some("Results only".to_owned())
        }
        _ => None,
    }
}

/// Local polls can be closed by their author while open. Native polls are
/// owned/closed by the network (WhatsApp cannot close at all); the source-aware
/// open check keeps a stale cached WhatsApp poll from claiming a close action.
#[must_use]
pub fn poll_can_close(
    poll: &Poll,
    caps: &Capabilities,
    is_mine: bool,
    source: &str,
    now: DateTime<Utc>,
) -> bool {
    if !is_mine || !poll.is_open_at_for(source, now) {
        return false;
    }
    if poll.native {
        return false;
    }
    caps.local_polls
}

/// The selection a tap produces. Single choice replaces or clears; multiple
/// choice toggles the tapped option.
#[must_use]
pub fn next_poll_ballot(poll: &Poll, current: &[String], tapped: &str) -> Vec<String> {
    if !poll.options.iter().any(|option| option.id == tapped) {
        return current.to_vec();
    }
    if poll.multiple {
        let mut next = current.to_vec();
        if let Some(index) = next.iter().position(|id| id == tapped) {
            next.remove(index);
        } else {
            next.push(tapped.to_owned());
        }
        next
    } else if current.iter().any(|id| id == tapped) {
        Vec::new()
    } else {
        vec![tapped.to_owned()]
    }
}

/// Order-insensitive comparison of two ballots.
#[must_use]
pub fn same_ballot(left: &[String], right: &[String]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    let seen: HashSet<&str> = left.iter().map(String::as_str).collect();
    right.iter().all(|id| seen.contains(id.as_str()))
}

/// Presentation rules for the poll composer, matching mobile: the audience
/// choice is real everywhere, while WhatsApp and Matrix native wires have no
/// expiry field (local polls on those sources still expire normally).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PollComposerPresentation {
    pub native: bool,
    pub show_audience_options: bool,
    pub show_expiry_options: bool,
    pub default_anonymous: bool,
}

#[must_use]
pub fn poll_composer_presentation(native_polls: bool, source: &str) -> PollComposerPresentation {
    let native = native_polls;
    PollComposerPresentation {
        native,
        show_audience_options: true,
        show_expiry_options: !(native && matches!(source, "whatsapp" | "matrix")),
        default_anonymous: false,
    }
}

/// Fixed expiry choices in the composer, mirroring mobile's `POLL_EXPIRY_CHOICES`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PollExpiryChoice {
    NoExpiry,
    OneHour,
    OneDay,
    ThreeDays,
    OneWeek,
}

pub const POLL_EXPIRY_CHOICES: [PollExpiryChoice; 5] = [
    PollExpiryChoice::NoExpiry,
    PollExpiryChoice::OneHour,
    PollExpiryChoice::OneDay,
    PollExpiryChoice::ThreeDays,
    PollExpiryChoice::OneWeek,
];

impl PollExpiryChoice {
    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            Self::NoExpiry => "No expiry",
            Self::OneHour => "1 hour",
            Self::OneDay => "1 day",
            Self::ThreeDays => "3 days",
            Self::OneWeek => "1 week",
        }
    }

    #[must_use]
    pub fn value(self) -> &'static str {
        match self {
            Self::NoExpiry => "none",
            Self::OneHour => "1h",
            Self::OneDay => "1d",
            Self::ThreeDays => "3d",
            Self::OneWeek => "7d",
        }
    }

    /// Hours string for the desktop form's existing expiry input.
    #[must_use]
    pub fn hours(self) -> Option<u32> {
        match self {
            Self::NoExpiry => None,
            Self::OneHour => Some(1),
            Self::OneDay => Some(24),
            Self::ThreeDays => Some(72),
            Self::OneWeek => Some(168),
        }
    }
}

/// Match the form's hours input to one of the fixed chips.
#[must_use]
pub fn poll_expiry_choice_for_hours(input: &str) -> Option<PollExpiryChoice> {
    let value = input.trim();
    if value.is_empty() {
        return Some(PollExpiryChoice::NoExpiry);
    }
    let hours: f64 = value.parse().ok()?;
    if !hours.is_finite() || hours < 0.0 {
        return None;
    }
    POLL_EXPIRY_CHOICES.into_iter().find(|choice| {
        choice
            .hours()
            .is_some_and(|choice_hours| (choice_hours as f64 - hours).abs() < f64::EPSILON)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{PollVote, PollVoter};
    use serde_json::json;

    fn poll(overrides: serde_json::Value) -> Poll {
        let mut value = json!({
            "id": "poll",
            "question": "Where do we eat?",
            "options": [
                {"id": "a", "text": "Thai"},
                {"id": "b", "text": "Pizza"}
            ],
            "multiple": false,
            "anonymous": false,
            "expires_at": null,
            "closed": false,
            "native": false,
            "votes": [],
            "totals": []
        });
        if let (Some(base), Some(extra)) = (value.as_object_mut(), overrides.as_object()) {
            for (key, value) in extra {
                base.insert(key.clone(), value.clone());
            }
        }
        serde_json::from_value(value).expect("poll")
    }

    fn now() -> DateTime<Utc> {
        DateTime::parse_from_rfc3339("2026-12-13T12:00:00Z")
            .expect("time")
            .with_timezone(&Utc)
    }

    #[test]
    fn prompt_and_choice_shape_follow_multi_select_and_anonymity() {
        assert_eq!(poll_prompt(&poll(json!({}))), "Select one option");
        assert_eq!(
            poll_prompt(&poll(json!({"multiple": true}))),
            "Select one or more"
        );
        assert_eq!(
            poll_prompt(&poll(json!({"anonymous": true}))),
            "Select one option · anonymous"
        );
        assert_eq!(poll_choice_shape(&poll(json!({}))), PollChoiceShape::Circle);
        assert_eq!(
            poll_choice_shape(&poll(json!({"multiple": true}))),
            PollChoiceShape::Square
        );
    }

    #[test]
    fn footer_labels_count_votes_and_qualify_partial_tallies() {
        let empty = poll(json!({}));
        let tally = poll_tally(&empty);
        assert_eq!(poll_votes_label(&tally), "0 votes");
        assert_eq!(poll_votes_link_label(&tally), "0 votes ›");
        assert_eq!(
            poll_votes_label(&poll_tally(&poll(
                json!({"totals": [{"option_id": "a", "count": 1}]})
            ))),
            "1 vote"
        );
        let unknown = poll(json!({"native": true, "counts_partial": true}));
        let hidden = poll_tally(&unknown);
        assert!(!hidden.known);
        assert_eq!(poll_votes_label(&hidden), "No votes seen on this device");
        assert_eq!(poll_count_label(0, &hidden), "–");
        let seen = poll(json!({
            "native": true,
            "counts_partial": true,
            "totals": [{"option_id": "a", "count": 7}, {"option_id": "b", "count": 2}]
        }));
        let lower = poll_tally(&seen);
        assert!(lower.known);
        assert_eq!(poll_votes_label(&lower), "9 votes · partial");
        assert_eq!(poll_votes_link_label(&lower), "9 votes · partial ›");
        assert_eq!(poll_count_label(7, &lower), "7");
    }

    #[test]
    fn expiry_text_matches_relative_and_closed_states() {
        let at = now();
        assert_eq!(poll_expiry_text(&poll(json!({})), "telegram", at), "");
        let closes = (at + chrono::Duration::hours(3)).to_rfc3339();
        let active = poll(json!({"expires_at": closes}));
        assert_eq!(poll_expiry_text(&active, "telegram", at), "Closes in 3 h");
        let soon = poll(json!({
            "expires_at": (at + chrono::Duration::minutes(30)).to_rfc3339()
        }));
        assert_eq!(poll_expiry_text(&soon, "telegram", at), "Closes in 30 min");
        let closed = poll(json!({"expires_at": closes, "closed": true}));
        assert_eq!(poll_expiry_text(&closed, "telegram", at), "Closed");
        let expired = poll(json!({"expires_at": (at - chrono::Duration::minutes(1)).to_rfc3339()}));
        assert_eq!(poll_expiry_text(&expired, "telegram", at), "Expired");
    }

    #[test]
    fn whatsapp_native_hides_stale_closed_and_expiry_state() {
        let at = now();
        let stale = poll(json!({
            "native": true,
            "closed": true,
            "expires_at": (at - chrono::Duration::hours(1)).to_rfc3339()
        }));
        assert!(stale.ignores_provider_state("whatsapp"));
        assert!(!stale.is_closed_for("whatsapp"));
        assert!(!stale.is_expired_at_for("whatsapp", at));
        assert!(stale.is_open_at_for("whatsapp", at));
        assert!(stale.can_vote_at_for("whatsapp", at));
        assert_eq!(stale.state_label_for("whatsapp", at), "Open");
        assert_eq!(poll_expiry_text(&stale, "whatsapp", at), "");
        let caps = Capabilities::for_source("whatsapp");
        assert!(!poll_can_close(&stale, &caps, true, "whatsapp", at));
        assert_eq!(
            poll_vote_affordance(&stale, "u1", true, "whatsapp", at),
            PollVoteAffordance::Vote
        );

        // A local poll on WhatsApp still expires/closes normally.
        let local = poll(json!({
            "native": false,
            "closed": true,
            "expires_at": (at - chrono::Duration::hours(1)).to_rfc3339()
        }));
        assert_eq!(poll_expiry_text(&local, "whatsapp", at), "Closed");
        assert_eq!(local.state_label_for("whatsapp", at), "Closed");
        assert!(!local.is_open_at_for("whatsapp", at));
    }

    #[test]
    fn provider_closed_and_expiry_state_respected_outside_whatsapp() {
        let at = now();
        let closer = (at + chrono::Duration::hours(2)).to_rfc3339();
        let instagram_closed = poll(json!({"native": true, "closed": true}));
        assert_eq!(instagram_closed.state_label_for("instagram", at), "Closed");
        assert_eq!(
            poll_expiry_text(&instagram_closed, "instagram", at),
            "Closed"
        );
        assert_eq!(
            poll_vote_affordance(&instagram_closed, "u1", true, "instagram", at),
            PollVoteAffordance::ReadOnly
        );

        let telegram_closed = poll(json!({"native": true, "closed": true}));
        assert_eq!(telegram_closed.state_label_for("telegram", at), "Closed");

        let discord_closed = poll(json!({"native": true, "closed": true}));
        assert_eq!(discord_closed.state_label_for("discord", at), "Closed");
        let discord_expired = poll(json!({
            "native": true,
            "expires_at": (at - chrono::Duration::minutes(5)).to_rfc3339()
        }));
        assert_eq!(discord_expired.state_label_for("discord", at), "Expired");
        assert_eq!(poll_expiry_text(&discord_expired, "discord", at), "Expired");
        let discord_active = poll(json!({"native": true, "expires_at": closer}));
        assert_eq!(discord_active.state_label_for("discord", at), "Open");
        assert_eq!(
            poll_expiry_text(&discord_active, "discord", at),
            "Closes in 2 h"
        );

        let matrix_closed = poll(json!({"native": true, "closed": true}));
        assert_eq!(matrix_closed.state_label_for("matrix", at), "Closed");
        assert!(!matrix_closed.is_open_at_for("matrix", at));
    }

    #[test]
    fn only_local_polls_can_be_closed_by_their_open_author() {
        let at = now();
        let caps = Capabilities::for_source("whatsapp");
        let local = poll(json!({}));
        assert!(poll_can_close(&local, &caps, true, "whatsapp", at));
        assert!(!poll_can_close(&local, &caps, false, "whatsapp", at));
        let no_local = Capabilities {
            local_polls: false,
            ..Capabilities::for_source("whatsapp")
        };
        assert!(!poll_can_close(&local, &no_local, true, "whatsapp", at));
        let closed = poll(json!({"closed": true}));
        assert!(!poll_can_close(&closed, &caps, true, "whatsapp", at));
        let native = poll(json!({"native": true}));
        for source in ["whatsapp", "telegram", "discord", "matrix"] {
            assert!(!poll_can_close(&native, &caps, true, source, at));
        }
    }

    #[test]
    fn affordance_distinguishes_offer_settled_and_read_only() {
        let mut p = poll(json!({"native": true}));
        let at = now();
        assert_eq!(
            poll_vote_affordance(&p, "u1", true, "telegram", at),
            PollVoteAffordance::Vote
        );
        p.votes.push(PollVote {
            option_id: "a".to_owned(),
            voter_id: "u1".to_owned(),
            voter_name: Some("Ada".to_owned()),
            at: "2026-12-13T10:00:00Z".to_owned(),
        });
        assert_eq!(
            poll_vote_affordance(&p, "u1", true, "telegram", at),
            PollVoteAffordance::Settled
        );
        assert_eq!(
            poll_vote_affordance(&p, "u1", false, "telegram", at),
            PollVoteAffordance::ReadOnly
        );
        assert_eq!(
            poll_hint(&p, PollVoteAffordance::Settled, "telegram", at).as_deref(),
            Some("You voted")
        );
        assert_eq!(
            poll_hint(&p, PollVoteAffordance::ReadOnly, "telegram", at).as_deref(),
            Some("Results only")
        );
        p.closed = true;
        assert_eq!(
            poll_vote_affordance(&p, "u1", true, "telegram", at),
            PollVoteAffordance::ReadOnly
        );
        assert_eq!(
            poll_hint(&p, PollVoteAffordance::ReadOnly, "telegram", at),
            None
        );
        // A stale cached WhatsApp native poll still offers the ballot.
        assert_eq!(
            poll_vote_affordance(&p, "u1", true, "whatsapp", at),
            PollVoteAffordance::Settled
        );
        assert_eq!(
            poll_vote_affordance(&p, "u2", true, "whatsapp", at),
            PollVoteAffordance::Vote
        );
        assert_eq!(
            poll_hint(&p, PollVoteAffordance::ReadOnly, "whatsapp", at).as_deref(),
            Some("Results only")
        );
    }

    #[test]
    fn avatar_stack_dedupes_limits_and_resolves_contact_names() {
        let voters = vec![
            PollVoter {
                id: "u1".to_owned(),
                name: Some("Ada".to_owned()),
                options: vec!["a".to_owned()],
            },
            PollVoter {
                id: "u2".to_owned(),
                name: None,
                options: vec!["a".to_owned()],
            },
            PollVoter {
                id: "u1".to_owned(),
                name: Some("Ada".to_owned()),
                options: vec!["a".to_owned()],
            },
            PollVoter {
                id: "u3".to_owned(),
                name: Some("Cy".to_owned()),
                options: vec!["a".to_owned()],
            },
            PollVoter {
                id: "u4".to_owned(),
                name: Some("Dee".to_owned()),
                options: vec!["a".to_owned()],
            },
        ];
        let lookup = |id: &str| (id == "u2").then(|| "Bea".to_owned());
        let stack = poll_avatar_stack(&voters, "Unknown voter", 3, Some(&lookup));
        assert_eq!(stack.total, 4);
        assert_eq!(stack.overflow, 1);
        assert_eq!(
            stack.avatars,
            vec![
                PollAvatar {
                    id: "u1".to_owned(),
                    label: "Ada".to_owned()
                },
                PollAvatar {
                    id: "u2".to_owned(),
                    label: "Bea".to_owned()
                },
                PollAvatar {
                    id: "u3".to_owned(),
                    label: "Cy".to_owned()
                },
            ]
        );
        let nameless = poll_avatar_stack(
            &[PollVoter {
                id: "1234567890@s.whatsapp.net".to_owned(),
                name: None,
                options: vec!["a".to_owned()],
            }],
            "Unknown voter",
            3,
            None,
        );
        assert_eq!(nameless.avatars[0].label, "Unknown voter");
    }

    #[test]
    fn option_rows_have_bare_counts_and_checked_state() {
        let p: Poll = serde_json::from_value(json!({
            "id": "p",
            "question": "Eat?",
            "options": [{"id": "a", "text": "Thai"}, {"id": "b", "text": "Pizza"}],
            "native": true,
            "totals": [{"option_id": "a", "count": 5}, {"option_id": "b", "count": 6}],
            "voters": [
                {"id": "u1", "name": "Ada", "options": ["a"]},
                {"id": "u2", "name": "Bea", "options": ["a"]},
                {"id": "u3", "name": "Cy", "options": ["a"]},
                {"id": "u4", "name": "Dee", "options": ["a"]},
                {"id": "u5", "name": "Eve", "options": ["b"]}
            ]
        }))
        .expect("poll");
        let tally = poll_tally(&p);
        let rows = poll_option_rows(&p, &tally, &["b".to_owned()], "Unknown voter", 3, None);
        assert_eq!(
            rows.iter().map(|row| row.text.as_str()).collect::<Vec<_>>(),
            vec!["Thai", "Pizza"]
        );
        assert_eq!(
            rows.iter()
                .map(|row| row.count_label.as_str())
                .collect::<Vec<_>>(),
            vec!["5", "6"]
        );
        assert_eq!(
            rows.iter().map(|row| row.checked).collect::<Vec<_>>(),
            vec![false, true]
        );
        assert_eq!(rows[0].avatars.len(), 3);
        assert_eq!(rows[0].avatar_overflow, 1);
        assert_eq!(rows[0].voter_total, 4);
        assert_eq!(rows[1].avatars.len(), 1);
        assert!(!rows.iter().any(|row| row.count_label.contains('%')));
        assert_eq!(poll_known_voter_count(&p), 5);
    }

    #[test]
    fn voter_summary_collapses_unnamed_and_duplicate_names() {
        let voters = vec![
            PollVoter {
                id: "u1".to_owned(),
                name: Some("Ada".to_owned()),
                options: vec![],
            },
            PollVoter {
                id: "u2".to_owned(),
                name: None,
                options: vec![],
            },
            PollVoter {
                id: "u3".to_owned(),
                name: Some("Cy".to_owned()),
                options: vec![],
            },
            PollVoter {
                id: "u4".to_owned(),
                name: Some("Dee".to_owned()),
                options: vec![],
            },
            PollVoter {
                id: "u5".to_owned(),
                name: Some("Eve".to_owned()),
                options: vec![],
            },
        ];
        let summary = poll_voter_summary(&voters, "Unknown voter", 4);
        assert_eq!(summary.labels, vec!["Ada", "Cy", "Dee", "Eve"]);
        assert_eq!(summary.extra, 1);
        let unnamed = poll_voter_summary(
            &[
                PollVoter {
                    id: "u1".to_owned(),
                    name: None,
                    options: vec![],
                },
                PollVoter {
                    id: "u2".to_owned(),
                    name: None,
                    options: vec![],
                },
                PollVoter {
                    id: "u3".to_owned(),
                    name: None,
                    options: vec![],
                },
            ],
            "Unknown voter",
            4,
        );
        assert_eq!(unnamed.labels, vec!["Unknown voter ×3"]);
        assert_eq!(unnamed.extra, 0);
    }

    #[test]
    fn ballot_tapping_replaces_single_and_toggles_multiple() {
        let single = poll(json!({}));
        assert_eq!(next_poll_ballot(&single, &[], "a"), vec!["a"]);
        assert_eq!(next_poll_ballot(&single, &["a".to_owned()], "b"), vec!["b"]);
        assert_eq!(
            next_poll_ballot(&single, &["a".to_owned()], "a"),
            Vec::<String>::new()
        );
        assert_eq!(
            next_poll_ballot(&single, &["a".to_owned()], "missing"),
            vec!["a"]
        );
        let multi = poll(json!({"multiple": true}));
        assert_eq!(
            next_poll_ballot(&multi, &["a".to_owned()], "b"),
            vec!["a", "b"]
        );
        assert!(same_ballot(
            &["a".to_owned(), "b".to_owned()],
            &["b".to_owned(), "a".to_owned()]
        ));
        assert!(!same_ballot(&["a".to_owned()], &["b".to_owned()]));
    }

    #[test]
    fn composer_presentation_hides_whatsapp_expiry_and_keeps_audience() {
        let whatsapp = poll_composer_presentation(true, "whatsapp");
        assert!(whatsapp.native);
        assert!(whatsapp.show_audience_options);
        assert!(!whatsapp.show_expiry_options);
        assert!(!whatsapp.default_anonymous);
        let local = poll_composer_presentation(false, "whatsapp");
        assert!(!local.native);
        assert!(local.show_expiry_options);
        assert!(!poll_composer_presentation(true, "matrix").show_expiry_options);
        assert!(poll_composer_presentation(false, "matrix").show_expiry_options);
        assert!(poll_composer_presentation(true, "telegram").show_expiry_options);
    }

    #[test]
    fn expiry_choice_chips_map_to_the_hours_input() {
        assert_eq!(
            poll_expiry_choice_for_hours(""),
            Some(PollExpiryChoice::NoExpiry)
        );
        assert_eq!(
            poll_expiry_choice_for_hours("24"),
            Some(PollExpiryChoice::OneDay)
        );
        assert_eq!(
            poll_expiry_choice_for_hours("168"),
            Some(PollExpiryChoice::OneWeek)
        );
        assert_eq!(poll_expiry_choice_for_hours("3"), None);
        assert_eq!(PollExpiryChoice::ThreeDays.hours(), Some(72));
        assert_eq!(PollExpiryChoice::NoExpiry.value(), "none");
    }
}
