//! Which archives may be deleted from Drive after a new one was uploaded.
//!
//! Deleting on Drive is final, and an automatic archive is made minutes after
//! any change. So the rules assume that the database may have been damaged
//! without anybody noticing yet:
//!
//! - Kept are the newest `keep` archives (the user's setting is a minimum), the
//!   last one of each of the 7 latest days and of the 4 latest weeks that have
//!   an archive. Counting days with archives, not days that passed, means that
//!   time alone never uses up the good ones.
//! - An archive holding more than twice as much as the new one is never
//!   deleted: the database collapsed, and this may be all that is left.
//! - For a day after such a collapse, or after the database was created anew
//!   next to older archives, nothing is deleted at all.

use std::collections::HashSet;

use chrono::Datelike;

use super::MAX_RETENTION_KEEP;
use crate::models::from_ms;

const DAY_MS: i64 = 24 * 60 * 60 * 1000;
const DAILY: usize = 7;
const WEEKLY: usize = 4;
/// A nearly empty archive is mostly overhead; do not compare tiny sizes.
const COMPARABLE_SIZE: u64 = 64 * 1024;

/// An earlier archive on Drive.
#[derive(Debug, Clone, Copy)]
pub struct Archive<'a> {
    pub id: &'a str,
    /// Google's time.
    pub created_at: Option<i64>,
    /// Our time, for archives uploaded over the present link.
    pub recorded_at: Option<i64>,
    pub messages: Option<i64>,
    pub size: Option<u64>,
}

/// The archive that was just uploaded.
#[derive(Debug, Clone, Copy)]
pub struct Newest {
    pub messages: Option<i64>,
    pub db_created_at: Option<i64>,
    pub size: u64,
}

impl Archive<'_> {
    fn made_at(&self) -> Option<i64> {
        self.recorded_at.or(self.created_at)
    }

    /// Does it hold much more than the new archive?
    fn is_richer(&self, newest: Newest) -> bool {
        let by_count = match (self.messages, newest.messages) {
            (Some(old), Some(new)) => old > new.saturating_mul(2),
            _ => false,
        };
        let by_size = self
            .size
            .is_some_and(|size| size > COMPARABLE_SIZE && size > newest.size.saturating_mul(2));
        by_count || by_size
    }
}

/// Ids to delete out of `old`, which does not contain the new archive.
pub fn to_delete<'a>(old: &[Archive<'a>], newest: Newest, keep: i64, now: i64) -> Vec<&'a str> {
    let recent = |at: i64| now.saturating_sub(at) < DAY_MS;
    let new_database = newest.db_created_at.is_some_and(|created| {
        recent(created)
            && old
                .iter()
                .any(|archive| archive.made_at().is_none_or(|at| at < created))
    });
    let just_collapsed = old
        .iter()
        .any(|archive| archive.is_richer(newest) && archive.made_at().is_none_or(recent));
    if new_database || just_collapsed {
        return Vec::new();
    }

    let mut sorted = old.to_vec();
    sorted.sort_by_key(|archive| std::cmp::Reverse(archive.created_at));
    // The new archive takes the first place.
    let keep = usize::try_from(keep.clamp(1, MAX_RETENTION_KEEP)).unwrap_or(10) - 1;
    let today = from_ms(now).date_naive();
    let mut days = HashSet::from([today]);
    let mut weeks = HashSet::from([today.iso_week()]);
    let mut delete = Vec::new();
    for (index, archive) in sorted.iter().enumerate() {
        // Without a time nothing can be said about it.
        let Some(created_at) = archive.created_at else {
            continue;
        };
        let day = from_ms(created_at).date_naive();
        let of_day = days.len() < DAILY && days.insert(day);
        let of_week = weeks.len() < WEEKLY && weeks.insert(day.iso_week());
        if index >= keep && !of_day && !of_week && !archive.is_richer(newest) {
            delete.push(archive.id);
        }
    }
    delete
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: i64 = DAY_MS / 24;
    /// A Wednesday, noon.
    const NOW: i64 = 1_798_027_200_000;

    fn archive(id: &str, age: i64, messages: i64) -> Archive<'_> {
        Archive {
            id,
            created_at: Some(NOW - age),
            recorded_at: None,
            messages: Some(messages),
            size: Some(1_000_000),
        }
    }

    const fn newest(messages: i64) -> Newest {
        Newest {
            messages: Some(messages),
            db_created_at: None,
            size: 1_000_000,
        }
    }

    #[test]
    fn frequent_archives_do_not_push_out_days_and_weeks() {
        let ids: Vec<String> = (0..40 * 24).map(|index| format!("a{index}")).collect();
        let old: Vec<Archive> = ids
            .iter()
            .zip(1..)
            .map(|(id, hours)| archive(id, hours * HOUR, 100))
            .collect();
        let deleted = to_delete(&old, newest(100), 10, NOW);
        let kept: Vec<&Archive> = old
            .iter()
            .filter(|archive| !deleted.contains(&archive.id))
            .collect();
        // Nine recent ones, six more days, and weeks beyond those days.
        assert!(
            kept.len() >= 9 + 6 && kept.len() <= 9 + 6 + 3,
            "{}",
            kept.len()
        );
        assert!(kept
            .iter()
            .any(|kept| kept.created_at < Some(NOW - 14 * DAY_MS)));
        let days: HashSet<_> = kept
            .iter()
            .map(|kept| from_ms(kept.created_at.unwrap()).date_naive())
            .collect();
        assert!(days.len() >= DAILY);
    }

    #[test]
    fn the_setting_is_a_minimum() {
        let ids: Vec<String> = (0..80).map(|index| format!("a{index}")).collect();
        let old: Vec<Archive> = ids
            .iter()
            .zip(1..)
            .map(|(id, minutes)| archive(id, minutes * 60_000, 100))
            .collect();
        for keep in [1_usize, 5, 50] {
            let deleted = to_delete(&old, newest(100), i64::try_from(keep).unwrap(), NOW);
            assert_eq!(old.len() - deleted.len(), keep - 1);
        }
    }

    #[test]
    fn a_collapsed_database_never_costs_a_good_archive() {
        // The good ones are a day and more old, then hundreds of poor ones.
        let poor: Vec<String> = (0..300).map(|index| format!("poor{index}")).collect();
        let mut old: Vec<Archive> = poor
            .iter()
            .zip(1..)
            .map(|(id, minutes)| archive(id, minutes * 5 * 60_000, 3))
            .collect();
        let good = ["good0", "good1", "good2"];
        old.extend(
            good.iter()
                .zip(0..)
                .map(|(id, index)| archive(id, 26 * HOUR + index, 5_000)),
        );
        let deleted = to_delete(&old, newest(4), 2, NOW);
        assert!(deleted.len() > 250);
        assert!(good.iter().all(|id| !deleted.contains(id)));

        // On the first day nothing goes at all.
        old.push(archive("fresh", HOUR, 5_000));
        assert!(to_delete(&old, newest(4), 2, NOW).is_empty());
    }

    #[test]
    fn size_tells_when_the_count_is_unknown() {
        let mut good = archive("good", 40 * DAY_MS, 0);
        good.messages = None;
        let mut small = newest(4);
        small.size = 20_000;
        let old = [good, archive("a", 2 * HOUR, 4), archive("b", 3 * HOUR, 4)];
        let old = old.map(|mut archive| {
            if archive.id != "good" {
                archive.size = Some(20_000);
            }
            archive
        });
        assert_eq!(to_delete(&old, small, 1, NOW), ["a", "b"]);
    }

    #[test]
    fn a_new_database_beside_old_archives_deletes_nothing_for_a_day() {
        let old: Vec<Archive> = ["a", "b", "c"]
            .iter()
            .zip(2..)
            .map(|(id, hours)| archive(id, hours * HOUR, 10))
            .collect();
        let mut fresh = newest(10);
        fresh.db_created_at = Some(NOW - HOUR);
        assert!(to_delete(&old, fresh, 1, NOW).is_empty());
        // Nor does an account that simply started today keep everything.
        fresh.db_created_at = Some(NOW - 5 * HOUR);
        assert_eq!(to_delete(&old, fresh, 1, NOW).len(), 3);
    }
}
