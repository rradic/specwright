# Default prompts ship with the engine; a project overrides per file

The implement, review and fix prompts and the default `rules.md` ship with the engine. A project's `.sandcastle/` holds only the files it overrides (plus its Dockerfile and gates); for any prompt it lacks, the engine's default applies. SchInternal keeps every prompt in the repo, but copying them in at onboarding would freeze each project on the version it started with, so an improved default would never reach it. The Library's "Customize" copies a default into the project when someone wants to diverge.
