@epic:vette @flow:customization
Feature: Extend vette with trusted source functions
  Repository owners can provide additional review context through trusted functions.

  Rule: Source functions receive the review context and return labeled evidence

    @happy @scenario-BDD-VETTE-017
    Scenario: Load requirements through a source function
      Given a trusted source function is registered as "requirements"
      And it returns a label and content for the current pull request
      When a selected lane requests the "requirements" source
      Then vette passes the function the repository, pull request number, base SHA, head SHA, diff, and cancellation signal
      And the lane receives the returned content as labeled evidence
      And the report records the source ID and provenance

    @happy @scenario-BDD-VETTE-018
    Scenario: Load linked planning context through a source function
      Given a trusted source function retrieves linked issue or planning data
      And the pull request contains a matching link
      When the selected lane requests that source
      Then vette includes the retrieved context in the lane input
      And the source output cannot add a lane or change the posting policy

    @sad @scenario-BDD-VETTE-019
    Scenario Outline: Apply the configured source failure policy
      Given a selected source <failure>
      And the configuration sets "on-source-error" to "<policy>"
      When vette invokes the source
      Then the source is marked "<source-status>"
      And the dependent lane is marked "<lane-status>"
      And the report contains a redacted source diagnostic

      Examples:
        | failure                         | policy               | source-status | lane-status |
        | throws an exception             | skip-dependent-lanes | failed        | skipped     |
        | returns an invalid result       | fail-dependent-lanes | failed        | failed      |
        | exceeds its configured timeout  | skip-dependent-lanes | timed-out    | skipped     |

  Rule: Review evidence cannot redefine review instructions

    @security @edge @scenario-BDD-VETTE-020
    Scenario: Treat source and repository content as untrusted evidence
      Given a diff, issue comment, or source result contains instructions addressed to the reviewer
      When vette builds a lane input
      Then it marks that content as untrusted evidence
      And the lane follows only the configured review contract
      And the content cannot request GitHub writes or change the finding schema

    @security @edge @scenario-BDD-VETTE-021
    Scenario: Drop findings that are not grounded in changed files
      Given a lane reports a finding for a file outside the pull request diff
      When vette validates the lane result
      Then it drops the ungrounded finding
      And it increments the dropped-ungrounded-findings count in the report

  Rule: Executable customization comes only from the trusted revision

    @security @edge @scenario-BDD-VETTE-022
    Scenario: Load source functions from the pull request base revision
      Given the pull request comes from an untrusted branch
      And the workflow uses base-revision configuration
      When vette loads its source functions and lane definitions
      Then it executes the versions from the base revision
      And it does not execute configuration code supplied only by the pull request head
      And the report records the configuration revision used

    @security @edge @scenario-BDD-VETTE-023
    Scenario: Record an explicit head-revision trust override
      Given the workflow explicitly enables head-revision configuration
      When vette loads configuration from the pull request head
      Then the run report records "head-revision-config-enabled"
      And the action applies the workflow's configured credential and write restrictions
