@epic:vette @flow:github-action
Feature: Execute vette from a GitHub pull request workflow
  Repository owners can run a bounded, headless vette review from GitHub Actions.

  Rule: The workflow invokes one review for the pull request change

    @happy @scenario-BDD-VETTE-001
    Scenario: Start vette for a pull request event
      Given a workflow listens for the pull_request opened event
      And the event provides the repository, pull request number, base SHA, and head SHA
      When the workflow invokes the vette action
      Then vette starts one review run for that pull request
      And the run report contains the repository, pull request number, base SHA, and head SHA

    @happy @scenario-BDD-VETTE-002
    Scenario: Review exact revisions without a named local branch
      Given the event provides a base SHA and a head SHA
      When vette builds the review input
      Then it compares those exact revisions
      And it does not require the checkout to have a named branch

    @edge @scenario-BDD-VETTE-003
    Scenario: Reject an empty pull request diff
      Given the resolved base and head revisions contain no changed files
      When vette starts the review
      Then it reports that there is nothing to review
      And it does not invoke any review lane
      And the action exits with the configured empty-diff result

  Rule: The default action is read-only

    @happy @scenario-BDD-VETTE-004
    Scenario: Produce a read-only review by default
      Given the workflow does not enable repair or GitHub posting
      When vette completes its review
      Then it does not modify source files, commits, branches, issues, or pull requests
      And it publishes the configured local report outputs

  Rule: Configuration loading has a deterministic fallback

    @happy @scenario-BDD-VETTE-005
    Scenario: Use built-in defaults when configuration is absent
      Given the trusted configuration path does not exist
      When vette loads its configuration
      Then it uses the documented built-in lane and threshold defaults
      And it records that no repository configuration was loaded

    @sad @scenario-BDD-VETTE-006
    Scenario: Stop before review when trusted configuration is malformed
      Given the trusted configuration file exists but cannot be parsed or validated
      When vette loads its configuration
      Then it reports the configuration error with its file and field context
      And it does not invoke a review lane
      And the action exits with a configuration-error result
