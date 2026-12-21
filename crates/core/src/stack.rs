use std::collections::{BTreeMap, BTreeSet};

#[derive(Default)]
pub struct PullRequestStack<Id: Ord> {
    bases: BTreeMap<Id, BTreeSet<Id>>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Cycle;

impl<Id: Ord + Clone> PullRequestStack<Id> {
    pub fn depends_on(&mut self, child: Id, base: Id) -> Result<(), Cycle> {
        if child == base || self.ancestors(&base).contains(&child) {
            return Err(Cycle);
        }
        self.bases.entry(child).or_default().insert(base);
        Ok(())
    }

    pub fn ancestors(&self, child: &Id) -> BTreeSet<Id> {
        let mut seen = BTreeSet::new();
        let mut visit = vec![child];
        while let Some(next) = visit.pop() {
            if let Some(parents) = self.bases.get(next) {
                for parent in parents {
                    if seen.insert(parent.clone()) {
                        visit.push(parent);
                    }
                }
            }
        }
        seen
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sibling_is_not_a_prerequisite() {
        let mut stack = PullRequestStack::default();
        for (child, base) in [('B', 'A'), ('C', 'A'), ('D', 'B'), ('E', 'B')] {
            stack.depends_on(child, base).unwrap();
        }
        assert_eq!(stack.ancestors(&'D'), BTreeSet::from(['A', 'B']));
        assert_eq!(stack.ancestors(&'E'), BTreeSet::from(['A', 'B']));
        assert_eq!(stack.ancestors(&'C'), BTreeSet::from(['A']));
        assert_eq!(stack.depends_on('A', 'E'), Err(Cycle));
        assert!(stack.ancestors(&'A').is_empty());
    }

    #[test]
    fn repeated_and_shared_bases_are_visited_once() {
        let mut stack = PullRequestStack::default();
        for (child, base) in [('B', 'A'), ('C', 'A'), ('D', 'B'), ('D', 'C'), ('D', 'C')] {
            stack.depends_on(child, base).unwrap();
        }
        assert_eq!(stack.ancestors(&'D'), BTreeSet::from(['A', 'B', 'C']));
        assert_eq!(stack.depends_on('D', 'D'), Err(Cycle));
    }
}
