# TASK

The reviews on branch `{{BRANCH}}` raised the decisions below, each while its own ticket was the only one
merged so far. Later tickets may have settled some of them. Check each against the lane as it is now.
**Read only**: change no file and make no commit.

- Diff: `git diff {{BASE}}...HEAD`. Read only the files a decision names.
- Commits: `git log {{BASE}}..HEAD --format='%h %s%n%b'`

<decisions>

{{DECISIONS}}

</decisions>

A decision is **settled** when the lane's code now does what both of its sources ask, so there is nothing left
for a person to choose. Examples: the field it worried about is gone, the later slice it waited for has
landed, or the spec's wording now holds in the code. A decision is **open** when a person still has to pick
between its options. Open is the default: mark a decision settled only when you've read the code that settles
it and can name the commit or file.

Done when every decision is marked settled, with its evidence, or left open.

# OUTPUT

Your last message is only the block below, then <promise>COMPLETE</promise>. List only the settled decisions,
by their number. `by` is one line: what settles it and where (a commit hash or `file:line`).

<recheck>
{"settled": [{"index": 3, "by": "a1b2c3d: round.ts now defers a shared ticket instead of dropping it"}]}
</recheck>
