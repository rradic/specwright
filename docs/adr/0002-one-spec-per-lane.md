# One spec per lane

A lane carries exactly one spec (`spec-<n>-<slug>`), unlike SchInternal's sandcastle, where several specs can share a lane (`sandcastle/spec-23-25`) so their cross-blocking tickets build together. One spec per lane keeps the lane, its PR and its spec in one-to-one correspondence in the IDE. The cost: a ticket blocked by another spec's ticket waits until that spec's lane is merged into the main branch. Ticket branches are `issue-<n>`, with no `sandcastle/` prefix.
